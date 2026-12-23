import { Token } from "../parsers/blitz/assembler/lexer";
import { Span } from "../parsers/blitz/assembler/reporting";
import { spacesInOperands } from "./blitzSpacing";
import type { FormatOptions } from "./kplLayout";

/** The BLITZ sources were written with tabs of this width. */
const OLD_TAB_WIDTH = 8;

/** So many blank lines, or comments in the first column, in a row end a run. */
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
  /** Without the blanks at its end.  None if a line break is in front of it. */
  readonly comment: Span | undefined;
  /** Whether the lexer could make sense of all of it. */
  readonly isReadable: boolean;
}

/** A part of a line, and the blanks that go in front of it. */
export interface Piece extends Span {
  readonly blanks: string;
  readonly column: number;
}

/** The column of something in the text as it was, and the one that it gets. */
interface Place {
  readonly before: number;
  readonly now: number;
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
  /** Whether it stays as it is, since it is not selected. */
  readonly isFixed: boolean;
}

/** What can have a column of its own. */
type Part =
  | "label"
  | "operation"
  | "operation after a label"
  | "operands"
  | "name"
  | "equals"
  | "value"
  | "comment";

interface LinePart {
  readonly part: Part;
  readonly first: Span;
  /** The other tokens, and the spaces in front of each. */
  readonly rest: readonly Token[];
  readonly spaces: readonly number[];
}

/** Where a style has a part of a line. */
type Habit =
  | { readonly column: number; readonly insertSpaces: boolean }
  | { readonly blanks: string };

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
  private readonly firstStop: Place;
  /**
   * No line makes others start further to the right, or else a single long one
   * could make a file many times as large.
   */
  private readonly limit: number;
  /**
   * For the text as it was and as it will be, or else a tab that stays, in a
   * character constant, would move things the next time.
   */
  private readonly tabWidth: number;
  /** What the lines that stay in the whole file do. */
  private readonly fileHabits = new Map<Part, Habit>();

  /**
   * The text has one character for each byte.  Without "isSelected", which gets
   * the index of a line, all lines can move.
   */
  constructor(
    private readonly text: string,
    lines: readonly SourceLine[],
    private readonly options: FormatOptions,
    isSelected?: (line: number) => boolean
  ) {
    this.operationColumn = options.tabSize;
    this.operandColumn = this.operationColumn + this.stopsFor(8);
    this.commentColumn = this.operandColumn + this.stopsFor(24);
    this.firstStop = { before: options.tabSize, now: options.tabSize };
    this.limit = this.commentColumn + this.stopsFor(80);
    this.tabWidth = options.insertSpaces ? OLD_TAB_WIDTH : options.tabSize;
    this.lines = lines.map((source, i) => ({
      ...{ source, code: codeOf(source), pieces: [], end: 0 },
      isFixed: !!isSelected && !isSelected(i),
    }));
    for (const run of this.runs()) {
      this.placeCode(run);
      this.placeOwnComments(run);
      if (run.some((line) => line.isFixed && this.hasMoved(line))) {
        this.fitIn(run);
      }
    }
  }

  /** The pieces of each line; undefined for one that has to stay as it is. */
  placed(): (readonly Piece[] | undefined)[] {
    return this.lines.map(({ code, pieces }) =>
      code?.kind === "unknown" ? undefined : pieces
    );
  }

  private hasMoved({ source, pieces }: Line): boolean {
    return pieces.some(
      ({ start, column }) => column !== this.columnOf(source, start)
    );
  }

  /**
   * Places the selected lines among others that have another style, which they
   * take on as far as it can be told.
   */
  private fitIn(run: readonly Line[]): void {
    for (const line of run) {
      line.pieces.length = 0;
      line.end = 0;
      if (line.isFixed) {
        this.keep(line);
      }
    }
    const fixed = run.filter(({ isFixed }) => isFixed);
    const habits = new Map<Part, Habit>();
    const habitOf = (part: Part): Habit => {
      const habit =
        habits.get(part) ??
        this.findHabit(part, fixed) ??
        this.fileHabit(part);
      habits.set(part, habit);
      return habit;
    };
    for (const line of run) {
      if (!line.isFixed && line.code) {
        partsOf(line).forEach(({ part, first, rest, spaces }) => {
          this.placeLike(line, first, habitOf(part));
          rest.forEach((token, i) => this.addBehind(line, token, spaces[i]));
        });
      }
    }
    this.placeOwnComments(run);
  }

  /** Places the parts of a line where they are. */
  private keep(line: Line): void {
    const { source, pieces } = line;
    const { tokens, comment } = source;
    let { start } = source;
    for (const span of [...tokens, ...(comment ? [comment] : [])]) {
      const blanks = this.text.slice(start, span.start);
      this.push(line, span, blanks);
      start = span.end;
    }
    line.end = pieces.length ? line.end : 0;
  }

  /** What most of the lines do. */
  private findHabit(part: Part, lines: readonly Line[]): Habit | undefined {
    const counts = new Map<string, { habit: Habit; count: number }>();
    let most = 0;
    let usual: Habit | undefined;
    let hasTabs = false;
    const count = (habit: Habit) => {
      const key = JSON.stringify(habit);
      const entry = counts.get(key) ?? { habit, count: 0 };
      counts.set(key, entry);
      entry.count++;
      if (entry.count > most) {
        most = entry.count;
        usual = habit;
      }
    };
    for (const line of lines) {
      const found = partsOf(line).find((p) => p.part === part);
      if (found) {
        const { start } = found.first;
        const before = this.text.slice(line.source.start, start);
        const blanks = /[ \t]*$/.exec(before)?.[0] ?? "";
        hasTabs ||= blanks.includes("\t");
        count({
          column: this.columnOf(line.source, start),
          insertSpaces: true,
        });
        count({ blanks });
      }
    }
    return usual && "column" in usual
      ? { ...usual, insertSpaces: !hasTabs }
      : usual;
  }

  private fileHabit(part: Part): Habit {
    const habit =
      this.fileHabits.get(part) ??
      this.findHabit(
        part,
        this.lines.filter(({ isFixed }) => isFixed)
      ) ??
      this.ownHabit(part);
    this.fileHabits.set(part, habit);
    return habit;
  }

  private ownHabit(part: Part): Habit {
    const columns: { readonly [P in Part]?: number } = {
      operation: this.operationColumn,
      "operation after a label": this.operationColumn,
      operands: this.operandColumn,
      comment: this.commentColumn,
    };
    const { insertSpaces } = this.options;
    return { column: columns[part] ?? 0, insertSpaces };
  }

  private placeLike(line: Line, span: Span, habit: Habit): void {
    if ("blanks" in habit) {
      this.push(line, span, habit.blanks);
    } else if (!line.end || line.end < habit.column) {
      this.add(line, span, habit.column, habit.insertSpaces);
    } else {
      this.addBehind(line, span, 1);
    }
  }

  /** Lines that are aligned with each other, such as those of a routine. */
  private runs(): Line[][] {
    const runs: Line[][] = [[]];
    let between = 0;
    for (const line of this.lines) {
      if (!line.code && !isIndentedComment(line)) {
        between++;
      } else {
        if (between >= SEPARATOR) {
          runs.push([]);
        }
        between = 0;
      }
      runs[runs.length - 1].push(line);
    }
    return runs;
  }

  /** Places everything but the comments on their own. */
  private placeCode(run: readonly Line[]): void {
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
   * Places the comments on lines of their own.  Those in the first column stay
   * there.  Others that are right below each other move as one, so that a
   * drawing stays one, to what was nearest: the op-code above or below, the
   * comment behind the code on the line above, or one that they were level with.
   * That is then still the nearest, so that they stay there the next time.
   *
   * If they go elsewhere, the first ones can still continue the comment behind
   * the code on the line above, if they are not to the left of it.
   */
  private placeOwnComments(run: readonly Line[]): void {
    const operations = run.map((line) =>
      isKind("operation")(line) && setsColumn(line.code)
        ? this.placeOf(line, line.code.operation)
        : undefined
    );
    const comments = run.map((line) =>
      line.code && line.source.comment
        ? this.placeOf(line, line.source.comment)
        : undefined
    );
    const below = [...operations];
    const commentBelow = [...comments];
    for (let i = run.length - 2; i >= 0; i--) {
      below[i] ??= below[i + 1];
      commentBelow[i] ??= commentBelow[i + 1];
    }
    let above: Place | undefined;
    let commentAbove: Place | undefined;
    for (let i = 0, end = 0; i < run.length; i = end) {
      above = operations[i] ?? above;
      commentAbove = comments[i] ?? commentAbove;
      end = i + 1;
      if (!isIndentedComment(run[i])) {
        const { code, source, pieces } = run[i];
        if (!code && source.comment && !pieces.length) {
          this.add(run[i], source.comment, 0);
        }
        continue;
      }
      while (end < run.length && isIndentedComment(run[end])) {
        end++;
      }
      const block = run.slice(i, end).filter(isIndentedComment);
      const columns = block.map(({ source }) =>
        this.columnOf(source, source.comment.start)
      );
      const least = columns.reduce((a, b) => Math.min(a, b));
      const behind = comments[i - 1];
      const nearest = [
        behind,
        ...[below[i] ?? above ?? this.firstStop, above],
        // One further away is only near by chance, unless they are level.
        ...[commentAbove, commentBelow[i]].filter((c) => c?.before === least),
      ]
        .filter((place) => place !== undefined)
        .reduce((a, b) =>
          Math.abs(b.before - least) < Math.abs(a.before - least) ? b : a
        );
      // None if all are that far in, such as in a table.
      const first =
        behind && nearest.now < behind.now
          ? columns.findIndex((column) => column < behind.before)
          : 0;
      const isPartOfOther = block.some(({ pieces }) => pieces.length);
      block.forEach((line, j) => {
        if (line.pieces.length) {
          return;
        } else if (isPartOfOther) {
          this.add(line, line.source.comment, columns[j]);
          return;
        }
        const [from, to] =
          behind && j < first
            ? [behind.before, behind.now]
            : [least, nearest.now];
        this.add(line, line.source.comment, columns[j] - from + to);
      });
    }
  }

  private placeOf(line: Line, { start }: Span): Place {
    const before = this.columnOf(line.source, start);
    const now = line.pieces.find((piece) => piece.start === start)?.column;
    return {
      before: Math.min(before, this.limit),
      now: Math.min(now ?? before, this.limit),
    };
  }

  /**
   * The first tab stop behind all of the lines, and not before "least".  Lines
   * that need one after "most" only count if they are more than the others, and
   * not if it is after the limit.
   */
  private sharedColumn(
    lines: readonly Line[],
    least: number,
    most: number
  ): number {
    const stops = lines.map(({ end }) => this.nextStop(end));
    const usual = stops.filter((stop) => stop <= most);
    return (usual.length * 2 >= stops.length ? usual : stops)
      .filter((stop) => stop <= this.limit)
      .reduce((a, b) => Math.max(a, b), least);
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

  private add(
    line: Line,
    span: Span,
    column: number,
    insertSpaces = this.options.insertSpaces
  ): void {
    const { tabSize } = this.options;
    const stops = (end: number) => Math.floor(end / tabSize);
    const tabs = insertSpaces ? 0 : stops(column) - stops(line.end);
    const spaces = column - (tabs ? stops(column) * tabSize : line.end);
    this.push(line, span, "\t".repeat(tabs) + " ".repeat(spaces));
  }

  private addBehind(line: Line, span: Span, spaces: number): void {
    this.push(line, span, " ".repeat(spaces));
  }

  private push(line: Line, { start, end }: Span, blanks: string): void {
    const column = this.advance(line.end, blanks);
    line.pieces.push({ start, end, blanks, column });
    line.end = this.advance(column, this.text.slice(start, end));
  }

  /** The column of an offset in the text as it was. */
  private columnOf({ start }: SourceLine, offset: number): number {
    return this.advance(0, this.text.slice(start, offset));
  }

  /** The column after a text that starts at another column. */
  private advance(column: number, text: string): number {
    const { tabWidth } = this;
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

/** The parts of a line that has some code, in their order. */
function partsOf({ code, source: { comment } }: Line): LinePart[] {
  const parts: LinePart[] = [];
  const add = (
    part: Part,
    [first, ...rest]: readonly Token[],
    spaces: readonly number[] = []
  ) => {
    if (first) {
      parts.push({ part, first, rest, spaces });
    }
  };
  if (!code || code.kind === "unknown") {
    return parts;
  } else if (code.kind === "equate") {
    add("name", [code.name]);
    add("equals", [code.equals]);
    add("value", code.value, spacesInOperands(code.value));
  } else {
    add("label", code.label, [0]);
    if (code.kind === "operation") {
      const { label, operation, operands } = code;
      add(label.length ? "operation after a label" : "operation", [operation]);
      add("operands", operands, spacesInOperands(operands));
    }
  }
  if (comment) {
    parts.push({ part: "comment", first: comment, rest: [], spaces: [] });
  }
  return parts;
}

type OwnComment = Line & { source: { comment: Span } };

/** Whether there is only a comment, and not in the first column. */
function isIndentedComment(line: Line): line is OwnComment {
  const { comment, start } = line.source;
  return !line.code && comment !== undefined && comment.start > start;
}

/**
 * Whether a comment can go with an op-code.  Behind a label it can be further in
 * than the others, which is only of interest in a table.
 */
function setsColumn({ label, operation }: Of<"operation">["code"]): boolean {
  return !label.length || DATA.has(operation.text);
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
    const value = tokens.slice(2);
    return hasOtherText(value)
      ? { kind: "unknown" }
      : { kind: "equate", name, equals: second, value };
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
    !hasOtherText(operands)
    ? { kind: "operation", label, operation, operands }
    : { kind: "unknown" };
}

/**
 * Whether there is something in the operands that never is: a second statement,
 * or a comment as in C or KPL, whose text must not change.
 */
function hasOtherText(operands: readonly Token[]): boolean {
  return operands.some(({ kind }, i) => {
    const next = operands[i + 1]?.kind;
    return (
      kind === ":" ||
      kind === "=" ||
      (kind === "/" && (next === "/" || next === "*")) ||
      (kind === "--" && operands[i - 1]?.kind !== "[")
    );
  });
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
