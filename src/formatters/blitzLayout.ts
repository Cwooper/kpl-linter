import { Token } from "../parsers/blitz/assembler/lexer";
import { Span } from "../parsers/blitz/assembler/reporting";
import { spacesInOperands } from "./blitzSpacing";
import type { FormatOptions } from "./kplLayout";

/** The BLITZ sources were written with tabs of this width. */
const OLD_TAB_WIDTH = 8;

/** So many lines without code in a row separate what is above and below. */
const SEPARATOR = 2;

/** What can belong to the label of a line above. */
const DATA = new Set([
  ".word",
  ".byte",
  ".ascii",
  ".double",
  ".skip",
  ".align",
]);

/** A line as it was, without the line break.  Offsets are in bytes. */
export interface SourceLine extends Span {
  readonly tokens: readonly Token[];
  /** Without the blanks at its end. */
  readonly comment: Span | undefined;
  /** Whether the lexer could make sense of all of it. */
  readonly isReadable: boolean;
}

/** A part of a line, and the blanks that go in front of it. */
export interface Piece extends Span {
  readonly blanks: string;
}

type Code =
  | { readonly kind: "unknown" }
  | { readonly kind: "label"; readonly label: readonly Token[] }
  | {
      readonly kind: "operation";
      /** The name and the colon, if there is one. */
      readonly label: readonly Token[];
      readonly operation: Token;
      readonly operands: readonly Token[];
    }
  | {
      readonly kind: "equate";
      readonly name: Token;
      readonly equals: Token;
      readonly value: readonly Token[];
    };

interface Line {
  readonly source: SourceLine;
  /** Undefined for a blank line and for a comment on its own. */
  readonly code: Code | undefined;
  readonly pieces: Piece[];
  /** The column after the last piece. */
  end: number;
  /** Where the comments behind the code near it are. */
  commentColumn: number;
}

type Of<K extends Code["kind"]> = Line & { code: Extract<Code, { kind: K }> };

/**
 * Decides where the parts of each line go.
 *
 * The columns are those that most of the programs that come with BLITZ have: 8,
 * 16, and 40 or 48.  If the tab stops are closer than 8, the longest op-code
 * still has to fit in front of the operands.
 */
export class BlitzLayout {
  private readonly lines: readonly Line[];
  private readonly operationColumn: number;
  private readonly operandColumn: number;
  private readonly commentColumn: number;

  /** The text has one character for each byte. */
  constructor(
    private readonly text: string,
    lines: readonly SourceLine[],
    private readonly options: FormatOptions
  ) {
    this.operationColumn = options.tabSize;
    this.operandColumn = this.operationColumn + this.stopsFor(8);
    this.commentColumn = this.operandColumn + this.stopsFor(24);
    this.lines = lines.map((source) => ({
      source,
      code: codeOf(source),
      pieces: [],
      end: 0,
      commentColumn: 0,
    }));
    this.runs().forEach((run) => this.placeRun(run));
    this.placeOwnComments();
  }

  /** The pieces of each line; undefined for one that has to stay as it is. */
  placed(): (readonly Piece[] | undefined)[] {
    return this.lines.map(({ code, pieces }) =>
      code?.kind === "unknown" ? undefined : pieces
    );
  }

  /** Lines that are aligned with each other, such as those of a routine. */
  private runs(): Line[][] {
    const runs: Line[][] = [[]];
    let withoutCode = 0;
    for (const line of this.lines) {
      const { comment, start } = line.source;
      if (line.code) {
        if (withoutCode >= SEPARATOR) {
          runs.push([]);
        }
        withoutCode = 0;
      } else if (!comment || comment.start === start) {
        withoutCode++;
      }
      runs[runs.length - 1].push(line);
    }
    return runs;
  }

  /** Places everything but the comments on their own. */
  private placeRun(run: readonly Line[]): void {
    run
      .filter(isKind("label"))
      .forEach((line) => this.addLabel(line, line.code.label));
    this.placeEquates(run.filter(isKind("equate")));
    tablesOf(run).forEach((table) => this.placeOperations(table));

    const commented = run.filter(
      ({ source, code }) => source.comment && code && code.kind !== "unknown"
    );
    const further = this.commentColumn + this.stopsFor(8);
    const isLong = commented.some(({ end }) => end >= this.commentColumn);
    const column = this.sharedColumn(
      commented,
      isLong ? further : this.commentColumn,
      further
    );
    for (const line of run) {
      line.commentColumn = column;
    }
    for (const line of commented) {
      this.addAtOrBehind(line, line.source.comment as Span, column);
    }
  }

  private placeEquates(lines: readonly Of<"equate">[]): void {
    lines.forEach((line) => this.add(line, line.code.name, 0));
    const equals = this.sharedColumn(lines, 0, this.commentColumn);
    for (const line of lines) {
      this.addAtOrBehind(line, line.code.equals, equals);
      this.addOperands(line, line.code.value, 0);
    }
  }

  private placeOperations(lines: readonly Of<"operation">[]): void {
    lines.forEach((line) => this.addLabel(line, line.code.label));
    const operations = this.sharedColumn(
      lines.filter(({ code }) => code.label.length),
      this.operationColumn,
      this.operandColumn + this.stopsFor(8)
    );
    for (const line of lines) {
      const column = line.end && this.nextStop(line.end);
      this.add(line, line.code.operation, Math.max(operations, column));
    }
    const operands = this.sharedColumn(
      lines,
      this.operandColumn,
      operations + this.stopsFor(8)
    );
    for (const line of lines) {
      this.addOperands(line, line.code.operands, operands);
    }
  }

  /**
   * Places the comments that have a line of their own.  One in the first column
   * stays there.  The others go with the op-codes, or with the comments behind
   * the code if they were that far to the right.
   */
  private placeOwnComments(): void {
    const operations = this.nearbyOperations();
    const columns = this.lines.map(({ source, code }) =>
      !code && source.comment ? this.columnOf(source, source.comment.start) : -1
    );
    const isBehind = (i: number) =>
      columns[i] >= operations[i] + this.stopsFor(8);

    for (let i = 0, end = 0; i < columns.length; i = end) {
      end = i + 1;
      if (columns[i] < 0) {
        continue;
      }
      // Together with those right below, so that a drawing stays one.
      while (
        columns[i] > 0 &&
        columns[end] > 0 &&
        isBehind(end) === isBehind(i)
      ) {
        end++;
      }
      const old = columns.slice(i, end);
      const least = old.reduce((a, b) => Math.min(a, b));
      this.lines.slice(i, end).forEach((line, j) => {
        let column = 0;
        if (isBehind(i)) {
          column = line.commentColumn + old[j] - least;
        } else if (least > 0) {
          // Any further, and the next time it would be behind the code.
          const shift = Math.min(old[j] - least, this.stopsFor(8) - 1);
          column = this.operationColumn + shift;
        }
        this.add(line, line.source.comment as Span, column);
      });
    }
  }

  /** By line, the column that the op-code below it had, or else one above. */
  private nearbyOperations(): number[] {
    const columns = this.lines.map(({ source, code }) =>
      code?.kind === "operation" && !code.label.length
        ? this.columnOf(source, code.operation.start)
        : undefined
    );
    let last: number | undefined;
    const fill = (i: number) => {
      columns[i] ??= last;
      last = columns[i];
    };
    for (let i = columns.length - 1; i >= 0; i--) {
      fill(i);
    }
    columns.forEach((_, i) => fill(i));
    return columns.map((column) => column ?? this.operationColumn);
  }

  /**
   * The first tab stop behind all of the lines, and not before "least".  Lines
   * that need one after "most" only count if they are more than the others.
   */
  private sharedColumn(
    lines: readonly Line[],
    least: number,
    most: number
  ): number {
    const stops = lines.map(({ end }) => this.nextStop(end));
    const usual = stops.filter((stop) => stop <= most);
    return (usual.length * 2 >= stops.length ? usual : stops).reduce(
      (a, b) => Math.max(a, b),
      least
    );
  }

  private addLabel(line: Line, tokens: readonly Token[]): void {
    tokens.forEach((token) => this.addBehind(line, token, 0));
  }

  /** At a column, or a space behind the line if that is there already. */
  private addAtOrBehind(line: Line, span: Span, column: number): void {
    if (line.end < column) {
      this.add(line, span, column);
    } else {
      this.addBehind(line, span, 1);
    }
  }

  /** At a column, or at the first stop behind the line. */
  private addOperands(
    line: Line,
    tokens: readonly Token[],
    column: number
  ): void {
    const spaces = spacesInOperands(tokens);
    const start = Math.max(column, this.nextStop(line.end));
    tokens.forEach((token, i) =>
      i === 0
        ? this.add(line, token, start)
        : this.addBehind(line, token, spaces[i - 1])
    );
  }

  private add(line: Line, span: Span, column: number): void {
    const { insertSpaces, tabSize } = this.options;
    const stops = (end: number) => Math.floor(end / tabSize);
    const tabs = insertSpaces ? 0 : stops(column) - stops(line.end);
    const spaces = column - (tabs ? stops(column) * tabSize : line.end);
    this.push(line, span, "\t".repeat(tabs) + " ".repeat(spaces));
  }

  private addBehind(line: Line, span: Span, spaces: number): void {
    this.push(line, span, " ".repeat(spaces));
  }

  private push(line: Line, { start, end }: Span, blanks: string): void {
    const { tabSize } = this.options;
    line.pieces.push({ start, end, blanks });
    line.end = this.advance(line.end, blanks, tabSize);
    line.end = this.advance(line.end, this.text.slice(start, end), tabSize);
  }

  /** The column of an offset in the text as it was. */
  private columnOf({ start }: SourceLine, offset: number): number {
    const { insertSpaces, tabSize } = this.options;
    const tabWidth = insertSpaces ? OLD_TAB_WIDTH : tabSize;
    return this.advance(0, this.text.slice(start, offset), tabWidth);
  }

  /** The column after a text that starts at another column. */
  private advance(column: number, text: string, tabWidth: number): number {
    for (const char of text) {
      column += char === "\t" ? tabWidth - (column % tabWidth) : 1;
    }
    return column;
  }

  private nextStop(column: number): number {
    const { tabSize } = this.options;
    return (Math.floor(column / tabSize) + 1) * tabSize;
  }

  /** How far apart the tab stops are that have this much between them. */
  private stopsFor(width: number): number {
    const { tabSize } = this.options;
    return Math.ceil(width / tabSize) * tabSize;
  }
}

function isKind<K extends Code["kind"]>(kind: K) {
  return (line: Line): line is Of<K> => line.code?.kind === kind;
}

/** What a line is, if it looks like one of the statements. */
function codeOf({ tokens, isReadable }: SourceLine): Code | undefined {
  if (!isReadable) {
    return { kind: "unknown" };
  } else if (!tokens.length) {
    return undefined;
  }
  const [name, second] = tokens;
  if (name.kind === "name" && second?.kind === "=") {
    return { kind: "equate", name, equals: second, value: tokens.slice(2) };
  }
  const isWord = ({ kind }: Token) => kind === "name" || kind === "operation";
  const labelLength = isWord(name) && second?.kind === ":" ? 2 : 0;
  const label = tokens.slice(0, labelLength);
  const [operation, ...operands] = tokens.slice(labelLength);
  if (!operation) {
    return { kind: "label", label };
  }
  const next = operands[0]?.kind;
  const isMisspelled =
    operation.kind === "name" && next !== undefined && next !== "operation";
  return (operation.kind === "operation" || isMisspelled) &&
    next !== ":" &&
    next !== "="
    ? { kind: "operation", label, operation, operands }
    : { kind: "unknown" };
}

/**
 * The lines with an op-code, with those together that share a column for it: the
 * ones that have a label on the same line, and the data that follows them.
 */
function tablesOf(run: readonly Line[]): Of<"operation">[][] {
  const tables: Of<"operation">[][] = [];
  let table: Of<"operation">[] | undefined;
  let isInside = false;
  for (const line of run) {
    if (isKind("label")(line)) {
      isInside = false;
    } else if (isKind("operation")(line)) {
      const { label, operation } = line.code;
      isInside = label.length > 0 || (isInside && DATA.has(operation.text));
      if (!isInside) {
        table = undefined;
        tables.push([line]);
      } else if (table) {
        table.push(line);
      } else {
        table = [line];
        tables.push(table);
      }
    }
  }
  return tables;
}
