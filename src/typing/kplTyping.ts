import {
  BLOCK_STATEMENTS,
  SPECIAL_STATEMENTS,
} from "../constants/kplStatements";
import { blanks, Edit } from "../formatters/edits";
import { plainText } from "../formatters/kplFormatter";
import {
  FormatOptions,
  HOLDS_DECLARATIONS,
  Layout,
  Line,
} from "../formatters/kplLayout";
import { Op } from "../parsers/kpl/compiler/symbols";
import { Block, SourceTokens } from "../parsers/kpl/sourceTokens";
import {
  Closer,
  continueComment,
  Correction,
  indentOf,
  InsertedCloser,
  Lines,
  NewLine,
  sortedEdits,
  Typed,
  TypingRules,
} from "./correction";

const CLOSERS =
  "until|end(?:Behavior|Class|Code|For|Function|Header|If|Interface|Method|" +
  "Record|Switch|Try|While)";

/** Words that stand at the start of a line, and never in a list above it. */
const STARTERS =
  "if|while|for|switch|do|try|return|break|continue|throw|free|debug|" +
  "case|default|uses|const|var|type|enum|errors|functions|fields|methods|" +
  "function|method|class|interface|behavior|superclass|implements|extends";

/**
 * Lines that have just come to say what they are: a word such as "endIf", one
 * such as "return" and what is behind it, or a name and what tells a statement
 * from a declaration.
 */
const TELLING = new RegExp(
  `^\\s*(?:(?:${CLOSERS}|else|elseIf|catch)|(?:${STARTERS})\\W|` +
    `\\w+\\s*(?:[=(.:,]|\\(\\)))$`
);
const CLOSER = new RegExp(`^\\s*(?:${CLOSERS})$`);
/** The comments above one of these are about the block and not about it. */
const PART = new RegExp(
  `^\\s*(?:${CLOSERS}|else|elseIf|catch|case|default)\\b`
);

/** Blocks that a header can have; the others are in the middle of code. */
const IN_HEADERS = new Set([Op.CLASS, Op.INTERFACE, Op.RECORD]);

const FILE_CLOSERS = new Map([
  [Op.CODE, { end: Op.END_CODE, closer: "endCode" }],
  [Op.HEADER, { end: Op.END_HEADER, closer: "endHeader" }],
]);

const withoutBlanks = (text: string) => text.replace(/\s+/g, " ").trim();

/** What the snippets of more than one line insert. */
const SNIPPETS = new Set(
  [...BLOCK_STATEMENTS, ...SPECIAL_STATEMENTS]
    .filter(({ snippet }) => snippet.includes("\n"))
    .map(({ snippet }) =>
      withoutBlanks(snippet.replace(/\$\{\d:([^}]*)\}|\$\d/g, "$1"))
    )
);

/** What completion inserts for a routine that is declared but not there yet. */
const EMPTY_ROUTINE = /^[^\n]+\n\s*\n\s*end(Function|Method)$/;

/** Indents what is typed, and ends the blocks. */
export const kplTyping: TypingRules = {
  tells: (line) =>
    CLOSER.test(line) ? "always" : TELLING.test(line) ? "if fresh" : undefined,
  isSnippet: (text) =>
    SNIPPETS.has(withoutBlanks(text)) || EMPTY_ROUTINE.test(text),
  correct(text, typed, options) {
    let corrector = new KplCorrector(text, typed, options, []);
    let doubles: readonly number[] = [];
    for (const closer of [...typed.closers].sort((a, b) => a.line - b.line)) {
      if (corrector.isDouble(closer)) {
        doubles = [...doubles, closer.line];
        corrector = new KplCorrector(text, typed, options, doubles);
      }
    }
    return corrector.correct();
  },
};

class KplCorrector {
  private readonly lines: Lines;
  private readonly source: SourceTokens;
  private readonly layout: Layout;
  private readonly newLines: readonly NewLine[];
  private readonly changed: readonly number[];
  /** Of the lines that changed, such as inside of a snippet. */
  private readonly blankLines: readonly number[];
  /** Lines with the rest of a comment, and where the comment above starts. */
  private readonly comments = new Map<number, number>();

  /** The doubles are lines that will not be there. */
  constructor(
    private readonly text: string,
    private readonly typed: Typed,
    private readonly options: FormatOptions,
    private readonly doubles: readonly number[]
  ) {
    const lines = new Lines(text);
    this.lines = lines;
    let plain = plainText(text);
    for (const line of doubles) {
      const [start, end] = [lines.starts[line], lines.end(line)];
      const spaces = " ".repeat(end - start);
      plain = plain.slice(0, start) + spaces + plain.slice(end);
    }
    this.source = new SourceTokens("", plain);
    const isCode = (line: number) => !this.isInside(lines.starts[line]);
    this.newLines = typed.newLines.filter(({ line, isRest }) => {
      const comment = isRest ? this.commentAtEnd(line - 1) : undefined;
      if (comment !== undefined) {
        this.comments.set(line, comment);
      }
      return comment === undefined && isCode(line);
    });
    this.changed = typed.changed.filter(isCode);
    this.blankLines = this.changed.filter((line) => !lines.at(line).trim());
    const moving = new Set([
      ...this.newLines.map(({ line }) => line),
      ...this.changed,
    ]);
    this.layout = new Layout(
      { source: this.source, typeNames: new Set(), valueReturns: new Set() },
      options,
      {
        isSelected: (start) => moving.has(lines.lineOf(start)),
        keepsSpaces: true,
        newLines: [
          ...this.newLines.map(({ line }) => line),
          ...this.blankLines,
        ]
          .map((line) => lines.starts[line])
          .sort((a, b) => a - b),
      }
    );
  }

  correct(): Correction {
    const { layout, lines, text } = this;
    const edits: (Edit & { hasMark?: boolean })[] = [];
    const indent = (line: number, column: number, mark = "") => {
      const start = lines.starts[line];
      const end = start + indentOf(lines.at(line)).length;
      const blank = blanks(column, this.options);
      edits.push({ start, end, text: blank + mark, hasMark: mark !== "" });
    };
    const columns = this.typed.isIndented
      ? this.columns()
      : new Map<number, number>();
    columns.forEach((column, line) => indent(line, column));
    for (const [line, comment] of this.comments) {
      const above = line - 1;
      const now = this.columnAt(above);
      const column =
        layout.advance(0, lines.starts[above], comment) +
        ((columns.get(above) ?? now) - now);
      const mark = `${blanks(column, this.options)}-- `;
      edits.push(...continueComment(lines, line, mark));
    }
    for (const line of this.doubles) {
      const isLast = line + 1 === lines.count;
      edits.push({
        start: isLast ? lines.end(line - 1) : lines.starts[line],
        end: isLast ? text.length : lines.starts[line + 1],
        text: "",
      });
    }
    // Those of inner blocks come first.
    const closers = [...this.newLines]
      .sort((a, b) => b.line - a.line)
      .flatMap((newLine) => this.missingCloser(newLine) ?? []);
    return { edits: sortedEdits(text, edits), closers };
  }

  /** Where the lines start that have to move. */
  private columns(): Map<number, number> {
    const { layout, lines, typed } = this;
    const columns = new Map<number, number>();
    const move = (line: number, column: number) => {
      columns.delete(line);
      if (column !== this.columnAt(line)) {
        columns.set(line, column);
      }
    };
    const isBlank = (line: number) => !lines.at(line).trim();
    for (const { line } of this.newLines) {
      move(line, layout.columnOfNewLine(lines.starts[line]));
    }
    // Only the last one has the cursor.
    for (const { line } of this.newLines) {
      if (typed.fresh.has(line - 1) && isBlank(line - 1)) {
        move(line - 1, 0);
      }
    }
    for (const line of this.blankLines) {
      move(line, layout.columnOfNewLine(lines.starts[line]));
    }
    // More will be typed in front of only a ")".
    const rests = this.newLines.filter(
      ({ line, isRest }) => isRest && /[^\s)\]},]/.test(lines.at(line))
    );
    for (const line of new Set([
      ...this.changed,
      ...rests.map((rest) => rest.line),
    ])) {
      const place = this.layoutLineAt(line);
      const isRest = rests.some((rest) => rest.line === line);
      if (place && (isRest || !place.isRest || place.isSurelyRest)) {
        const [first] = place.pieces;
        const column = layout.columnOf(first);
        move(line, column);
        // What was said about it before it was known where it belongs.
        for (
          let above = PART.test(lines.at(line)) ? -1 : line - 1;
          typed.fresh.has(above) && /^\s*--/.test(lines.at(above));
          above--
        ) {
          if (this.columnAt(above) === first.column) {
            move(above, column);
          }
        }
      }
    }
    return columns;
  }

  /** Undefined if there is no code on a line. */
  private layoutLineAt(line: number): Line | undefined {
    const { source, lines } = this;
    const token = source.firstFrom(lines.starts[line]);
    const place = this.layout.lineOf(token);
    return place && lines.lineOf(place.pieces[0].start) === line
      ? place
      : undefined;
  }

  private columnAt(line: number): number {
    const start = this.lines.starts[line];
    const { length } = indentOf(this.lines.at(line));
    return this.layout.advance(0, start, start + length);
  }

  /** The end for the block that the line above a new one starts. */
  private missingCloser({
    line,
    isRest,
  }: NewLine): Closer | undefined {
    const { source, layout, lines } = this;
    const next = source.firstFrom(lines.end(line - 1));
    const last = source.tokens[next - 1];
    if (
      isRest ||
      !last ||
      last.start < lines.starts[line - 1] ||
      layout.isRest(lines.starts[line])
    ) {
      return undefined;
    }
    let below = line;
    while (this.newLines.some((other) => other.line === below + 1)) {
      below++;
    }
    const file = FILE_CLOSERS.get(source.type(0));
    if (file && next === 2) {
      const { tokens } = source;
      const isAlone = source.firstFrom(lines.end(below)) === tokens.length;
      const hasEnd = tokens.some(({ type }) => type === file.end);
      return isAlone && !hasEnd
        ? { below, text: file.closer, start: tokens[0].start }
        : undefined;
    }
    const block = source.innermostBlock(next);
    if (!block || !this.startsBlock(block, next) || !source.lacksEnd(block)) {
      return undefined;
    }
    const column = layout.columnOfEnd(block);
    const text = blanks(column, this.options) + block.closer;
    return { below, text, start: block.token.start };
  }

  /** Whether a block starts in the statement that ends in front of a token. */
  private startsBlock({ at, token, outer }: Block, next: number): boolean {
    const { source, layout } = this;
    const statementOf = (i: number) => layout.lineOf(i)?.statement;
    const statement = statementOf(next - 1);
    if (
      statementOf(at) !== statement ||
      (outer && statementOf(outer.at) === statement) ||
      (source.type(0) === Op.HEADER && !IN_HEADERS.has(token.type))
    ) {
      return false;
    }
    const isInCode = !outer || !HOLDS_DECLARATIONS.has(outer.token.type);
    switch (token.type) {
      case Op.CLASS:
      case Op.INTERFACE:
      case Op.BEHAVIOR:
        return source.startsLine(at) && source.type(at + 1) === Op.ID;
      case Op.METHOD:
        return outer?.token.type === Op.BEHAVIOR;
      case Op.FUNCTION:
        return source.isNamedFunction(at) || (!!outer && this.isClosure(at));
      case Op.RECORD:
        return true;
      default:
        return isInCode;
    }
  }

  /** Whether a "function" without a name has names for its parameters. */
  private isClosure(at: number): boolean {
    const { source } = this;
    return (
      [Op.EQUAL, Op.L_PAREN, Op.COMMA, Op.RETURN].includes(
        source.type(at - 1)
      ) &&
      source.type(at + 1) === Op.L_PAREN &&
      (source.type(at + 2) === Op.R_PAREN ||
        [Op.COLON, Op.COMMA].includes(source.type(at + 3)))
    );
  }

  /**
   * Whether an inserted end is left over.  Then it ends nothing, or an
   * unfinished block around the one that it was inserted for.
   */
  isDouble({ line, start }: InsertedCloser): boolean {
    const { source, lines } = this;
    const at = source.firstFrom(lines.starts[line]);
    if (source.textAt(at) !== lines.at(line).trim()) {
      return false; // Such as in a comment.
    }
    const file = FILE_CLOSERS.get(source.type(0));
    if (file?.end === source.type(at)) {
      return source.tokens.filter(({ type }) => type === file.end).length > 1;
    }
    const ended = source.openBlocks(at).find(({ end }) => end === at);
    return !ended || ended.token.start < start;
  }

  /** Where a "--" comment starts that the next line has the rest of. */
  private commentAtEnd(line: number): number | undefined {
    const { source, lines } = this;
    const end = lines.end(line);
    const comment = source
      .commentsBefore(source.firstFrom(end))
      .find(({ start }) => lines.starts[line] <= start && start < end);
    return comment &&
      this.text.startsWith("--", comment.start) &&
      !lines.at(line + 1).trim().startsWith("--")
      ? comment.start
      : undefined;
  }

  /** Whether a string or a comment goes on at an offset. */
  private isInside(offset: number): boolean {
    const { source } = this;
    const next = source.firstFrom(offset);
    return [source.tokens[next - 1], ...source.commentsBefore(next)].some(
      (part) => part && part.start < offset && offset < part.end
    );
  }
}
