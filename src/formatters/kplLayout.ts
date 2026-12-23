import { Op } from "../parsers/kpl/compiler/symbols";
import {
  Block,
  Comment,
  OPENERS,
  SourceTokens,
} from "../parsers/kpl/sourceTokens";
import type { IsSelected } from "./edits";
import { isInfix, spacesBefore } from "./kplSpacing";

/** A KPL file without syntax errors, and what only its parser can tell. */
export interface Program {
  readonly source: SourceTokens;
  /** The offsets of the names of classes and types. */
  readonly typeNames: ReadonlySet<number>;
  /** The offsets of the words "return" that a value follows. */
  readonly valueReturns: ReadonlySet<number>;
}

export interface FormatOptions {
  /** The width of one level, and of a tab if tabs are used. */
  readonly tabSize: number;
  readonly insertSpaces: boolean;
}

/** What can be special about a layout. */
export interface LayoutRequest {
  /** Lines that are not inside of this stay as they are. */
  readonly isSelected?: IsSelected;
  /** Whether only the start of a line changes, and not the spaces in it. */
  readonly keepsSpaces?: boolean;
  /** Where lines start that are new, in the order of the text. */
  readonly newLines?: readonly number[];
}

/** How much further in the rest of a statement goes, in levels. */
const CONTINUATION = 2;

/** The KPL sources that have tabs were written with tabs of this width. */
export const OLD_TAB_WIDTH = 8;

/** The lists of declarations, which have no end of their own. */
const SECTIONS = new Set([
  ...[Op.USES, Op.CONST, Op.VAR, Op.TYPE, Op.ENUM, Op.ERRORS, Op.FUNCTIONS],
  ...[Op.FIELDS, Op.METHODS, Op.MESSAGES],
]);

/** What else stands between the declarations of a file or of a class. */
const DECLARATIONS = new Set([
  ...[Op.FUNCTION, Op.CLASS, Op.INTERFACE, Op.BEHAVIOR, Op.METHOD],
  ...[Op.SUPER_CLASS, Op.IMPLEMENTS, Op.EXTENDS],
]);

/** Blocks that hold declarations; the others hold statements. */
export const HOLDS_DECLARATIONS = new Set([
  ...[Op.RECORD, Op.CLASS, Op.INTERFACE, Op.BEHAVIOR],
]);

/** Statements that nothing in the same "case" can follow. */
const EXITS = new Set([Op.BREAK, Op.CONTINUE, Op.RETURN, Op.THROW]);

/** The parts of a block that line up with its start, besides its end. */
const LEVEL_WITH_BLOCK = new Set([Op.ELSE, Op.ELSE_IF, Op.CATCH]);

const FILE_STARTS = new Set([Op.HEADER, Op.CODE]);
const FILE_ENDS = new Set([Op.END_HEADER, Op.END_CODE]);

/** Tokens that something has to follow, even on the next line. */
const UNFINISHED = new Set([
  ...[Op.OPERATOR, Op.EQUAL, Op.COMMA, Op.PERIOD, Op.COLON],
  ...[Op.TO, Op.BY, Op.OF, Op.PTR, Op.ARRAY, Op.RETURNS, Op.RENAMING],
  ...[Op.AS_PTR_TO, Op.IS_INSTANCE_OF, Op.IS_KIND_OF, Op.SIZE_OF],
  ...[Op.NEW, Op.ALLOC, Op.FREE, Op.THROW, Op.CATCH, Op.CASE],
  ...[Op.IF, Op.ELSE_IF, Op.WHILE, Op.UNTIL, Op.FOR, Op.SWITCH],
  ...[Op.FUNCTION, Op.METHOD, Op.INFIX, Op.PREFIX, Op.EXTERNAL],
  ...[Op.CLASS, Op.INTERFACE, Op.BEHAVIOR, Op.HEADER, Op.CODE],
  ...[Op.SUPER_CLASS, Op.IMPLEMENTS, Op.EXTENDS],
]);

/** Tokens that go on with what is before them. */
const CONTINUES = new Set([
  ...[Op.EQUAL, Op.COMMA, Op.PERIOD, Op.COLON, Op.SEMI_COLON],
  ...[Op.L_BRACK, Op.L_BRACE, Op.R_PAREN, Op.R_BRACK, Op.R_BRACE],
  ...[Op.TO, Op.BY, Op.OF, Op.RETURNS, Op.RENAMING],
  ...[Op.AS_PTR_TO, Op.AS_INTEGER, Op.ARRAY_SIZE],
  ...[Op.IS_INSTANCE_OF, Op.IS_KIND_OF],
]);

const OPENING = new Set([Op.L_PAREN, Op.L_BRACK, Op.L_BRACE]);
const CLOSING = new Set([Op.R_PAREN, Op.R_BRACK, Op.R_BRACE]);

/** Blocks that have the same indentation in any style. */
const KINDS = new Map([
  ...[Op.IF, Op.WHILE, Op.FOR, Op.DO, Op.TRY].map(
    (op) => [op, "statement"] as const
  ),
  ...[Op.FUNCTION, Op.METHOD].map((op) => [op, "routine"] as const),
]);

/** A token or a comment. */
export interface Piece {
  readonly start: number;
  readonly end: number;
  /** The place among the tokens; undefined for a comment. */
  readonly token: number | undefined;
  readonly line: Line;
  /** The one before it on the line. */
  readonly previous: Piece | undefined;
  /** Where it starts and ends in the text as it was. */
  readonly column: number;
  readonly endColumn: number;
  /** Whether something before it on the line spans lines. */
  readonly isAfterBreak: boolean;
  /** The pieces of nearby lines that it is aligned with. */
  group?: Group;
  newColumn?: number;
}

interface Group {
  readonly pieces: readonly Piece[];
  /** The smallest one that belongs in front of a piece. */
  readonly gap: number;
  /** Known from the start if one of them cannot move. */
  newColumn?: number;
  readonly isFixed: boolean;
}

/** The white space that a line starts with. */
interface Margin {
  readonly start: number;
  readonly end: number;
  readonly width: number;
}

export interface Line {
  readonly pieces: Piece[];
  readonly above: Line | undefined;
  /** The place among the lines. */
  readonly index: number;
  /** Whether it stays as it is, since it is not selected. */
  isFixed: boolean;
  /** How many line breaks there are between it and the line above. */
  readonly breaks: number;
  /** The line that the statement or declaration on this line starts on. */
  statement: Line;
  /** Whether it is a later line of a statement or declaration. */
  isRest?: boolean;
  /** Whether that is certain even if the program is not finished. */
  isSurelyRest?: boolean;
  place: Place;
  /** The pieces by where they start, up to one that spans lines. */
  byColumn?: ReadonlyMap<number, Piece>;
}

/** Where a line starts: so far from a piece, a line, or a block's start. */
type Place = (
  | { readonly under: Piece }
  | { readonly from: Line | undefined }
  | { readonly inside: Block }
) & {
  readonly by: number;
  /**
   * What it is, such as "routine end", and then what else is as far in if there
   * is none.  Lines that cannot move show how far that is in their style.
   */
  readonly like?: readonly string[];
};

/** What a line is in the block around it. */
type Role = "body" | "intro" | "list" | "part" | "case" | "end";

const OUTERMOST: Place = { from: undefined, by: 0 };

/**
 * Decides where each token and comment goes.  Which line it is on is up to the
 * author, so this is only about the space in front of it.
 */
export class Layout {
  readonly lines: Line[] = [];
  private readonly tabWidth: number;
  /** By the places of the tokens. */
  private readonly pieceOf: Piece[] = [];
  private readonly source: SourceTokens;
  /** The places of the brackets that are open. */
  private readonly brackets: number[] = [];
  /** The place of the bracket that was open until the latest closing one. */
  private lastClosed = -1;
  /** The latest section in each block that is open, or in the file for -1. */
  private readonly sections = new Map<number, number>();
  /** The sections on the line that a block starts on, by the block's place. */
  private readonly listOf = new Map<number, number>();
  /** The sections with more declarations below the one on their line. */
  private readonly hasMore = new Set<number>();
  private lastRenaming = -1;
  /** The last ":" of a "case", "default", or "catch". */
  private lastLabel = -1;
  /** How many brackets were open at the word before that ":". */
  private labelDepth: number | undefined;
  /** What has to wait for the places of all the code. */
  private readonly placeComments: (() => void)[] = [];
  /** Lines that cannot move, by what they are like and also by their block. */
  private examples: ReadonlyMap<string, readonly Line[]> | undefined;
  /** By where the new lines start. */
  private readonly newLines = new Map<number, Line>();

  constructor(
    private readonly program: Program,
    private readonly options: FormatOptions,
    private readonly request: LayoutRequest = {}
  ) {
    this.source = program.source;
    this.tabWidth = options.insertSpaces ? OLD_TAB_WIDTH : options.tabSize;
    this.findLines();
    if (request.isSelected) {
      this.fixLines(request.isSelected);
    }
    this.placeLines();
    this.findGroups();
    this.placeComments.forEach((step) => step());
  }

  /** The column after a part of the text that starts at another column. */
  advance(column: number, from: number, to: number): number {
    const { text } = this.source;
    for (let i = from; i < to; i++) {
      if (text[i] === "\n") {
        column = 0;
      } else if (text[i] === "\t") {
        column += this.tabWidth - (column % this.tabWidth);
      } else {
        column++;
      }
    }
    return column;
  }

  /** The line that a token is on; undefined for the end of the file. */
  lineOf(token: number): Line | undefined {
    return this.pieceOf[token]?.line;
  }

  /** Where code on one of the new lines would start. */
  columnOfNewLine(start: number): number {
    const line = this.newLines.get(start);
    return line ? this.resolve(line.place, line) : 0;
  }

  /** Whether a statement or declaration goes on there. */
  isRest(newLine: number): boolean {
    return !!this.newLines.get(newLine)?.isRest;
  }

  /** Where a line would start that ends a block. */
  columnOfEnd(block: Block): number {
    const { line } = this.pieceOf[block.at];
    return this.resolve(this.inside(block, 0, "end"), line);
  }

  /** The number of spaces between a piece and the one before it. */
  gapBefore(piece: Piece): number {
    return piece.isAfterBreak
      ? this.usualGap(piece)
      : this.columnOf(piece) - this.endOfPrevious(piece);
  }

  /** Where a piece starts now. */
  columnOf(piece: Piece): number {
    // Without recursion, since a line can have more pieces than the stack has
    // room for, and so can a list with each line under the one above.
    const waiting = piece.newColumn === undefined ? [piece] : [];
    while (waiting.length) {
      const last = waiting[waiting.length - 1];
      const unknown = this.basisOf(last).filter(
        ({ newColumn }) => newColumn === undefined
      );
      if (unknown.length) {
        // If two pieces ever depended on each other, this would still end.
        last.newColumn = last.column;
        unknown.forEach((p) => waiting.push(p));
      } else {
        last.newColumn = this.columnFromBasis(last);
        waiting.pop();
      }
    }
    return piece.newColumn as number;
  }

  /** The pieces that decide where another one starts. */
  private basisOf({ line, previous, group }: Piece): Piece[] {
    if (!previous) {
      const start = this.startOf(line.place);
      return start ? [start] : [];
    } else if (!group) {
      return [previous];
    }
    return group.newColumn === undefined
      ? group.pieces.map((p) => p.previous as Piece)
      : [previous];
  }

  private columnFromBasis(piece: Piece): number {
    const { line, previous, group } = piece;
    if (!previous) {
      return this.resolve(line.place, line);
    } else if (this.request.keepsSpaces) {
      return this.endOfPrevious(piece) + gapOf(piece);
    } else if (!group) {
      return this.endOfPrevious(piece) + this.usualGap(piece);
    }
    if (group.newColumn === undefined) {
      const ends = group.pieces.map((p) => this.endOfPrevious(p));
      const [first, last] = ends.reduce(
        ([least, most], end) => [Math.min(least, end), Math.max(most, end)],
        [Infinity, 0]
      );
      const column = last + group.gap;
      if (this.usualGap(piece) === 0 && column - first <= 1) {
        // One space before a ":" does not tell that it is aligned, so the next
        // time this would not be a column.
        group.pieces.forEach((p) => (p.group = undefined));
        return this.columnFromBasis(piece);
      }
      group.newColumn = column;
    }
    return group.isFixed
      ? Math.max(
          group.newColumn,
          this.endOfPrevious(piece) +
            (isTrailing(piece) ? 1 : this.usualGap(piece))
        )
      : group.newColumn;
  }

  private endOfPrevious({ previous }: Piece): number {
    if (!previous) {
      return 0;
    }
    const { start, end } = previous;
    const last = this.movingLines(previous).pop();
    return last
      ? this.advance(last.width + this.shiftOf(previous), last.end, end)
      : this.advance(this.columnOf(previous), start, end);
  }

  /**
   * The white space at the start of the other lines of a comment, which move
   * by as much as the first one.  Blank lines do not count.
   */
  movingLines({ token, start, end }: Piece): Margin[] {
    if (token !== undefined) {
      return []; // The spaces in a string are a part of it.
    }
    const margins = this.source.text
      .slice(start, end)
      .matchAll(/\n([ \t]*)(?=\S)/g);
    return [...margins].map(({ index, 1: space }) => {
      const at = start + index + 1;
      const textAt = at + space.length;
      return { start: at, end: textAt, width: this.advance(0, at, textAt) };
    });
  }

  /** How far the other lines of a comment move. */
  shiftOf(comment: Piece): number {
    const room = this.movingLines(comment).reduce(
      (least, { width }) => Math.min(least, width),
      Infinity
    );
    return Math.max(this.columnOf(comment) - comment.column, -room);
  }

  /** The gap in front of a piece that is not aligned with anything. */
  private usualGap(piece: Piece): number {
    const { token, previous } = piece;
    if (token !== undefined && previous?.token !== undefined) {
      return spacesBefore(this.source, token, this.program.typeNames);
    }
    return isTrailing(piece) ? Math.max(gapOf(piece), 1) : gapOf(piece);
  }

  /** The column for a place; the line only tells which others are close. */
  private resolve(place: Place, { index }: Line): number {
    const start = this.startOf(place);
    const column = start ? this.columnOf(start) : 0;
    const indent = this.usualIndent(place, index, start, column);
    return column + (indent ?? place.by);
  }

  /** How far in lines like this one are, among those that cannot move. */
  private usualIndent(
    { like = [], by }: Place,
    index: number,
    start: Piece | undefined,
    column: number
  ): number | undefined {
    const examples = (this.examples ??= this.findExamples());
    for (const kind of examples.size ? like : []) {
      for (const key of [keyOf(kind, start), kind]) {
        const line = nearest(examples.get(key) ?? [], index);
        if (line) {
          const base = key === kind ? this.startOf(line.place) : start;
          const indent =
            line.pieces[0].column -
            (key === kind ? base?.column ?? 0 : column);
          if (indent > 0 || (indent === 0 && (by === 0 || !base))) {
            return indent;
          }
        }
      }
    }
    return undefined;
  }

  private findExamples(): ReadonlyMap<string, readonly Line[]> {
    const examples = new Map<string, Line[]>();
    for (const line of this.lines) {
      const { isFixed, place } = line;
      const kind = place.like?.[0];
      if (isFixed && kind) {
        const start = this.startOf(place);
        const isWhole = !start || start.line.isFixed;
        for (const key of [keyOf(kind, start), ...(isWhole ? [kind] : [])]) {
          const lines = examples.get(key) ?? [];
          lines.push(line);
          examples.set(key, lines);
        }
      }
    }
    return examples;
  }

  /** What a place is measured from; undefined for the margin. */
  private startOf(place: Place): Piece | undefined {
    if ("under" in place) {
      return place.under;
    } else if ("from" in place) {
      return place.from?.pieces[0];
    }
    const { at } = place.inside;
    const list = this.listOf.get(at);
    // In "var a: record", a "b: int" further down is level with the "a", so
    // the record has to be as well.
    return list !== undefined && this.hasMore.has(list)
      ? this.pieceOf[list + 1]
      : this.pieceOf[at].line.pieces[0];
  }

  private findLines(): void {
    const { source } = this;
    let line: Line | undefined;
    let last: Piece | undefined;
    let end = 0;
    const add = (at: Comment, token?: number) => {
      const breaks = source.text.slice(end, at.start).split("\n").length - 1;
      if (!line || breaks > 0) {
        line = {
          ...{ pieces: [], above: line, breaks, place: OUTERMOST },
          ...{ index: this.lines.length, isFixed: false },
        } as unknown as Line;
        line.statement = line;
        this.lines.push(line);
        last = undefined;
      }
      const column = this.advance(last?.endColumn ?? 0, end, at.start);
      const piece: Piece = {
        ...{ start: at.start, end: at.end, token, line, previous: last },
        column,
        endColumn: this.advance(column, at.start, at.end),
        isAfterBreak: !!last && (last.isAfterBreak || this.spansLines(last)),
      };
      line.pieces.push(piece);
      if (token !== undefined) {
        this.pieceOf[token] = piece;
      }
      last = piece;
      end = at.end;
    };
    for (let i = 0; i <= source.tokens.length; i++) {
      source.commentsBefore(i).forEach((comment) => add(comment));
      if (source.tokens[i]) {
        add(source.tokens[i], i);
      }
    }
  }

  private fixLines(isSelected: IsSelected): void {
    for (const line of this.lines) {
      const { pieces } = line;
      line.isFixed = !isSelected(
        pieces[0].start,
        pieces[pieces.length - 1].end
      );
      if (line.isFixed) {
        pieces.forEach((piece) => (piece.newColumn = piece.column));
      }
    }
  }

  private spansLines(piece: Piece): boolean {
    return this.textOf(piece).includes("\n");
  }

  /** What starts at a column of a line, unless something spans lines before. */
  private pieceAt(line: Line, column: number): Piece | undefined {
    line.byColumn ??= new Map(
      line.pieces.filter((p) => !p.isAfterBreak).map((p) => [p.column, p])
    );
    return line.byColumn.get(column);
  }

  /**
   * Finds what the author aligned by hand: comments behind the lines of a
   * paragraph, and tokens in lines next to each other that have more than one
   * space in front.  It stays aligned, as close to the code as it was.
   */
  private findGroups(): void {
    let comments = new Map<number, Piece[]>();
    const align = (pieces: readonly Piece[], usualGap: number) => {
      const least = pieces.reduce((n, p) => Math.min(n, gapOf(p)), Infinity);
      const isFixed = pieces.some(({ line }) => line.isFixed);
      const group: Group = {
        ...{ pieces, gap: Math.max(usualGap, least), isFixed },
        newColumn: isFixed ? pieces[0].column : undefined,
      };
      pieces.forEach((piece) => (piece.group = group));
    };
    const endParagraph = () => {
      comments.forEach((pieces) => align(pieces, 1));
      comments = new Map();
    };
    this.lines.forEach((line, n) => {
      if (line.breaks > 1) {
        endParagraph();
      }
      for (const piece of line.pieces) {
        if (isTrailing(piece) && !piece.isAfterBreak) {
          const pieces = comments.get(piece.column) ?? [];
          comments.set(piece.column, pieces);
          pieces.push(piece);
        } else if (!piece.group && gapOf(piece) > 1 && this.isCell(piece)) {
          const pieces = this.column(n, piece);
          if (pieces.length > 1) {
            align(pieces, this.usualGap(piece));
          }
        }
      }
    });
    endParagraph();
  }

  /** Whether a piece can be a part of a table. */
  private isCell(piece: Piece): boolean {
    const { token, previous, line, isAfterBreak } = piece;
    const { place, pieces } = line;
    return (
      token !== undefined &&
      previous?.token !== undefined &&
      !isAfterBreak &&
      // A line that has to move is not in a table yet.  Without this, it could
      // go under a piece that in turn is aligned with one in this line, or
      // that follows such a piece and a comment that spans lines.
      !(
        "under" in place &&
        (place.under.isAfterBreak || place.under.column !== pieces[0].column)
      ) &&
      (this.usualGap(piece) === 1 || this.source.type(token) === Op.COLON) &&
      // The first name in a list is what the other ones are aligned with.
      !SECTIONS.has(this.source.type(previous.token))
    );
  }

  /** The tokens of the same kind right above and below another. */
  private column(n: number, piece: Piece): Piece[] {
    const { source, lines } = this;
    const typeOf = ({ token }: Piece) => source.type(token as number);
    const inLine = (line: Line | undefined) => {
      const p = line && this.pieceAt(line, piece.column);
      return p && this.isCell(p) && !p.group && typeOf(p) === typeOf(piece)
        ? p
        : undefined;
    };
    const pieces = [piece];
    for (let i = n; lines[i].breaks === 1; i--) {
      const above = inLine(lines[i - 1]);
      if (!above) {
        break;
      }
      pieces.unshift(above);
    }
    for (let i = n + 1; lines[i]?.breaks === 1; i++) {
      const below = inLine(lines[i]);
      if (!below) {
        break;
      }
      pieces.push(below);
    }
    return pieces;
  }

  private placeLines(): void {
    const newLines = [...(this.request.newLines ?? [])];
    let comments: Line[] = [];
    let at = 0;
    const placeNewLines = (end: number, next: number) => {
      while (newLines.length && newLines[0] <= end) {
        const start = newLines.shift() as number;
        this.newLines.set(start, this.newLine(start, next));
      }
    };
    for (const line of this.lines) {
      const first = line.pieces.find(({ token }) => token !== undefined)?.token;
      if (first === undefined) {
        comments.push(line);
        continue;
      }
      for (; at < first; at++) {
        this.pass(at);
      }
      placeNewLines(line.pieces[0].start, first);
      const intro = this.placeOfIntro(first);
      const placeOf = this.placeOfComments(first, line, intro);
      line.statement = this.openerOf(first)?.line.statement ?? line;
      line.place = this.placeOf(first, line);
      comments.forEach((comment) => {
        const under = this.placeUnderComment(comment);
        if (under) {
          comment.place = under;
        } else if (comment.isFixed) {
          comment.place = intro ?? comment.place;
        } else {
          this.placeComments.push(() => {
            comment.place = placeOf(comment.pieces[0].column);
          });
        }
      });
      comments = [];
    }
    comments.forEach((comment) => {
      comment.place = this.placeUnderComment(comment) ?? OUTERMOST;
    });
    if (newLines.length) {
      for (; at < this.source.tokens.length; at++) {
        this.pass(at);
      }
      placeNewLines(Infinity, at);
    }
  }

  /** A line without anything on it, in front of a token. */
  private newLine(start: number, next: number): Line {
    const { source } = this;
    const above = this.pieceOf[next - 1]?.line;
    const { length } = source.text.slice(start).match(/^[ \t]*/)?.[0] ?? "";
    const line = {
      ...{ pieces: [], above, place: OUTERMOST, isFixed: false },
      index: (above?.index ?? -1) + 1,
    } as unknown as Line;
    line.pieces.push({
      column: this.advance(0, start, start + length),
    } as Piece);
    line.statement = line;
    line.place = this.placeOfNew(line, start, next);
    return line;
  }

  private placeOfNew(line: Line, start: number, next: number): Place {
    const { source } = this;
    const last = source.type(next - 1);
    const block = source.innermostBlock(next);
    const bracket = this.brackets[this.brackets.length - 1] ?? -1;
    if (!next || FILE_ENDS.has(last)) {
      return OUTERMOST;
    } else if (bracket > (block?.at ?? -1)) {
      return this.placeOfRest(line, next, bracket);
    } else if (UNFINISHED.has(last) && next - 1 !== this.lastLabel) {
      return this.placeOfRest(line, next);
    }
    const above = this.pieceOf[next - 1].line.statement;
    const isIn = (place: number) => this.pieceOf[place]?.line === above;
    if (block?.token.type === Op.SWITCH) {
      const word = above.pieces.find(({ token }) => token !== undefined);
      if (isIn(block.at) || EXITS.has(source.type(word?.token ?? -1))) {
        return this.inside(block, 1, "case");
      }
    }
    const section = this.sections.get(block?.at ?? -1) ?? -1;
    const isRoutine = block && KINDS.get(block.token.type) === "routine";
    const isBelowBlank = /\n[ \t]*\n$/.test(source.text.slice(0, start));
    const isDone =
      // More of these would be behind a comma.
      [Op.USES, Op.ENUM].includes(source.type(section)) ||
      // Most routines have one line of variables if that is behind the "var".
      (isIn(section) && (isRoutine || isBelowBlank));
    return isDone && section !== next - 1
      ? this.inside(block, 1, "body")
      : this.placeOfNext(block);
  }

  /** The start of the block that a token such as "endRecord" ends. */
  private openerOf(i: number): Piece | undefined {
    const type = this.source.type(i);
    const block = this.source.innermostBlock(i);
    // The condition after an "until" is a statement of its own.
    return block && OPENERS.has(type) && type !== Op.UNTIL
      ? this.pieceOf[block.at]
      : undefined;
  }

  /** Keeps track of brackets and sections while going through the tokens. */
  private pass(i: number): void {
    const type = this.source.type(i);
    const block = this.source.innermostBlock(i)?.at ?? -1;
    if (this.source.innermostBlock(i + 1)?.at === i) {
      this.findListOf(i, block);
    }
    if (OPENING.has(type)) {
      this.brackets.push(i);
    } else if (CLOSING.has(type)) {
      this.lastClosed = this.brackets.pop() ?? -1;
    } else if (type === Op.RENAMING) {
      this.lastRenaming = i;
    } else if ([Op.CASE, Op.DEFAULT, Op.CATCH].includes(type)) {
      this.labelDepth = this.brackets.length;
    } else if (type === Op.COLON && this.labelDepth === this.brackets.length) {
      this.lastLabel = i;
      this.labelDepth = undefined;
    } else if (SECTIONS.has(type)) {
      this.sections.set(block, i);
    } else if (
      DECLARATIONS.has(type) &&
      // A list goes on after a closure or a type in it.
      (type !== Op.FUNCTION || this.source.startsRoutine(i))
    ) {
      this.sections.delete(block);
    }
  }

  /** Finds the list that the line of a block's first token starts with. */
  private findListOf(opener: number, outer: number): void {
    const { line } = this.pieceOf[opener];
    const section = this.sections.get(outer) ?? -1;
    if (this.pieceOf[section]?.line === line) {
      this.listOf.set(opener, section);
    } else if (this.pieceOf[outer]?.line === line && this.listOf.has(outer)) {
      this.listOf.set(opener, this.listOf.get(outer) as number);
    }
  }

  private placeOf(i: number, line: Line): Place {
    const { source } = this;
    const type = source.type(i);
    const block = source.innermostBlock(i);
    if (i === 0 || FILE_STARTS.has(type) || FILE_ENDS.has(type)) {
      return OUTERMOST;
    } else if (OPENERS.has(type)) {
      return this.inside(block, 0, "end");
    } else if (LEVEL_WITH_BLOCK.has(type)) {
      return this.inside(block, 0, "part");
    } else if (type === Op.CASE || type === Op.DEFAULT) {
      return this.inside(block, 1, "case");
    }
    const bracket = this.brackets[this.brackets.length - 1] ?? -1;
    if (bracket > (block?.at ?? -1)) {
      return this.placeOfRest(line, i, bracket);
    } else if (this.continues(i, block)) {
      return this.placeOfRest(line, i);
    } else if (SECTIONS.has(type) || (DECLARATIONS.has(type) && !block)) {
      return this.inside(block, 1, "list");
    }
    const isListed =
      !block ||
      HOLDS_DECLARATIONS.has(block.token.type) ||
      [Op.COLON, Op.COMMA].includes(source.type(i + 1));
    if (!isListed || DECLARATIONS.has(type)) {
      this.sections.delete(block?.at ?? -1); // The end of the "var".
    }
    const section = this.sections.get(block?.at ?? -1);
    if (section !== undefined) {
      this.hasMore.add(section);
    }
    return this.placeOfNext(block);
  }

  /** Where one more statement or declaration would go. */
  private placeOfNext(block: Block | undefined): Place {
    const section = this.sections.get(block?.at ?? -1);
    if (section === undefined) {
      const levels = block?.token.type === Op.SWITCH ? 2 : 1;
      return this.inside(block, levels, "body");
    }
    const { line } = this.pieceOf[section];
    const item = this.pieceOf[section + 1];
    return item?.line === line
      ? { under: item, by: 0 }
      : {
          ...{ from: line, by: this.options.tabSize },
          like: ["item"],
        };
  }

  /** Some levels further in than the start of a block. */
  private inside(block: Block | undefined, levels: number, role: Role): Place {
    const by = levels * this.options.tabSize;
    if (!block) {
      return { from: undefined, by, like: levels ? ["file"] : [] };
    }
    const { type } = block.token;
    const kind = KINDS.get(type) ?? type;
    // Many KPL sources have the "var" of a function further out than its code.
    const roles =
      role === "list" || role === "intro" ? [role, "body"] : [role];
    return { inside: block, by, like: roles.map((r) => `${kind} ${r}`) };
  }

  /** Whether a token at the start of a line goes on with the line before. */
  private continues(i: number, block: Block | undefined): boolean {
    const { source } = this;
    const [before, type] = [source.type(i - 1), source.type(i)];
    if (UNFINISHED.has(before) && i - 1 !== this.lastLabel) {
      return true;
    } else if (before === Op.RETURN) {
      return this.program.valueReturns.has(source.tokens[i - 1].start);
    }
    const isInStatements = block && !HOLDS_DECLARATIONS.has(block.token.type);
    if (type === Op.ID && source.type(i + 1) === Op.COLON) {
      // As in "x at: 1", with "put: 2" on the next line.  Between declarations
      // only "at: (x: int)" goes on, and "foo (x: int)" does not.
      return (
        (!!isInStatements && !this.sections.has(block.at)) ||
        (before === Op.R_PAREN && source.type(this.lastClosed - 1) === Op.COLON)
      );
    } else if (type === Op.L_PAREN) {
      // In a statement it starts another one, unless it has to follow.
      return (
        !isInStatements ||
        [Op.FUNCTION, Op.METHOD, Op.THROW, Op.CATCH].includes(
          source.type(i - 2)
        )
      );
    }
    return CONTINUES.has(type) || isInfix(source, i);
  }

  /**
   * The rest of a statement stays where the author put it, as seen from the
   * start of the statement or from what it was aligned with.  It only has to be
   * further in than the statement.
   */
  private placeOfRest(line: Line, i: number, bracket?: number): Place {
    const { source } = this;
    const { statement } = this.pieceOf[bracket ?? i - 1].line;
    line.statement = statement;
    line.isRest = true;
    line.isSurelyRest =
      bracket !== undefined || UNFINISHED.has(source.type(i - 1));
    if (source.type(i - 1) === Op.COMMA && bracket === undefined) {
      const first = this.firstOfList(statement, i);
      if (first) {
        return { under: first, by: 0 };
      }
    }
    const { column } = line.pieces[0];
    const { line: previous } = this.pieceOf[i - 1];
    const isOperator = (n: number) =>
      [Op.OPERATOR, Op.EQUAL].includes(source.type(n));
    const inBracket =
      bracket === undefined ? undefined : this.pieceOf[bracket + 1];
    const under = [
      inBracket,
      previous.statement === statement
        ? this.pieceAt(previous, column)
        : undefined,
      this.pieceAt(statement, column),
    ].find(
      (p) =>
        p &&
        p !== statement.pieces[0] &&
        p.line !== line &&
        p.column === column &&
        !p.isAfterBreak &&
        !isTrailing(p) &&
        // A value is under an operator only by chance.
        (p.token === undefined || !isOperator(p.token) || isOperator(i))
    );
    const by = column - statement.pieces[0].column;
    const isNew = line.pieces[0].line !== line;
    if (under) {
      return { under, by: 0 };
    } else if (by > 0) {
      return { from: statement, by };
    } else if (CLOSING.has(source.type(i)) && !isNew) {
      return { from: statement, by: 0 };
    } else if (inBracket?.line === statement && !inBracket.isAfterBreak) {
      return { under: inBracket, by: 0 };
    }
    return { from: statement, by: CONTINUATION * this.options.tabSize };
  }

  /** The first of the things with commas in between that a token is one of. */
  private firstOfList(statement: Line, i: number): Piece | undefined {
    const { source } = this;
    const section = this.sections.get(source.innermostBlock(i)?.at ?? -1) ?? -1;
    if (source.type(section) === Op.USES && source.type(i + 1) === Op.TO) {
      return this.pieceOf[this.lastRenaming + 1];
    } else if ([Op.ENUM, Op.USES].includes(source.type(section))) {
      return this.pieceOf[section + 1];
    }
    return statement.pieces.find(
      ({ token }) =>
        token !== undefined &&
        source.type(token) === Op.ID &&
        source.type(token + 1) === Op.COMMA
    );
  }

  /** For the comments between the first line of a routine and its first code. */
  private placeOfIntro(next: number): Place | undefined {
    const block = this.source.innermostBlock(next);
    const isFirst =
      block &&
      KINDS.get(block.token.type) === "routine" &&
      this.pieceOf[next - 1].line.statement ===
        this.pieceOf[block.at].line.statement;
    return isFirst ? this.inside(block, 1, "intro") : undefined;
  }

  /**
   * Comments on lines of their own go with the code below them.  At the end of
   * a block or a list they can also belong to the code above, and do if they
   * were further in than the code below, or not further out than that above.
   *
   * Those in the first column stay there, unless the code was there as well:
   * they divide the file, or take out a part of it.
   */
  private placeOfComments(
    next: number,
    below: Line,
    intro: Place | undefined
  ): (column: number) => Place {
    const { source } = this;
    const type = source.type(next);
    const block = source.innermostBlock(next);
    const isEnd = OPENERS.has(type) || FILE_ENDS.has(type);
    const inner = this.placeOfNext(block);
    const last = this.openerOf(next - 1) ?? this.pieceOf[next - 1];
    const above = last?.line.statement;
    const indentOf = ({ pieces: [first] }: Line) => this.columnOf(first);
    return (column) => {
      const beside = isEnd ? above : below;
      if (column === 0 && beside?.pieces[0].column && indentOf(beside)) {
        return OUTERMOST;
      }
      const outer =
        intro ?? (isEnd ? this.inside(block, 1, "body") : below.place);
      const level = this.resolve(inner, below);
      if (
        !above ||
        (!isEnd && below.statement !== below) ||
        level <= this.resolve(outer, below) ||
        FILE_STARTS.has(type)
      ) {
        return outer;
      }
      const columnAbove = above.pieces[0].column;
      const isInner = !isEnd
        ? column > below.pieces[0].column
        : indentOf(above) < level
        ? column > columnAbove
        : column >= columnAbove;
      return isInner ? inner : outer;
    };
  }

  /** For the second line of a comment that starts behind something else. */
  private placeUnderComment({
    pieces: [{ column }],
    above,
    breaks,
  }: Line): Place | undefined {
    const comment = above?.pieces[above.pieces.length - 1];
    if (!comment || comment.token !== undefined || breaks > 1) {
      return undefined;
    }
    const text = this.textOf(comment);
    const by = column - comment.column;
    const isUnderStart = by === 0 && (comment.previous || isUnder(above.place));
    const isUnderInner =
      by > 0 &&
      text.startsWith("--", by) &&
      text[by - 1] === " " &&
      !text.slice(0, by).includes("\t");
    return isUnderStart || isUnderInner ? { under: comment, by } : undefined;
  }

  private textOf({ start, end }: Piece): string {
    return this.source.text.slice(start, end);
  }
}

/** For the lines of only one block or list. */
function keyOf(kind: string, start: Piece | undefined): string {
  return `${kind} at ${start?.start}`;
}

/** The last line at or before a place among the lines, or else the first. */
function nearest(lines: readonly Line[], index: number): Line | undefined {
  let low = 0;
  let high = lines.length;
  while (low < high) {
    const middle = Math.floor((low + high) / 2);
    if (lines[middle].index <= index) {
      low = middle + 1;
    } else {
      high = middle;
    }
  }
  return lines[Math.max(low - 1, 0)];
}

function isUnder(place: Place): boolean {
  return "under" in place;
}

function gapOf({ column, previous }: Piece): number {
  return column - (previous?.endColumn ?? 0);
}

/** Whether a piece is a comment behind some code. */
function isTrailing(piece: Piece): boolean {
  const { token, line, previous } = piece;
  return (
    token === undefined &&
    previous !== undefined &&
    piece === line.pieces[line.pieces.length - 1]
  );
}
