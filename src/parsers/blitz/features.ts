import { Analysis, firstIndex } from "./analysis";
import type { AsmSymbol, Segment } from "./assembler/expressions";
import type { Token, TokenKind } from "./assembler/lexer";
import {
  FLOAT_REGISTERS,
  FORMS,
  Operation,
  OPERATIONS,
  REGISTERS,
  Shape,
} from "./assembler/operations";
import type { Statement } from "./assembler/parser";
import type { Span } from "./assembler/reporting";
import { inExpression, nextElements, NO_LABEL } from "./operands";

// What the editor asks about a place in a file.  Nothing here depends on VS
// Code, and all offsets are those of the editor.

const WORDS = new Set<TokenKind>([
  ...(["name", "operation", "register", "floatRegister", "integer"] as const),
]);

/** The word at an offset, or the one that ends there. */
function wordAt(analysis: Analysis, offset: number): Token | undefined {
  const { tokens, source } = analysis;
  const at = source.byteOffsetOf(offset);
  const i = firstIndex(tokens, ({ end }) => end >= at);
  return [tokens[i + 1], tokens[i]].find(
    (token) => token && WORDS.has(token.kind) && token.start <= at
  );
}

function toEditor({ source }: Analysis, { start, end }: Span): Span {
  return { start: source.offsetOf(start), end: source.offsetOf(end) };
}

const hex = (value: number) => `0x${(value >>> 0).toString(16)}`;

// ----------------------------------------------------------------- Hover

export interface HoverInfo {
  readonly span: Span;
  /** Assembly, to be shown as code. */
  readonly code: string;
  /** Such as "label in .text, line 5". */
  readonly kind: string;
  /** What it does, or the comment at its definition; can be empty. */
  readonly text: string;
}

/** Operands that are an expression of 16 bits, with a sign. */
const HAS_LIMIT = new Set<Shape>([
  ...(["arithmetic", "load", "store", "readUser", "writeUser"] as const),
  ...(["syscall", "move", "compare", "testBits", "changeBits"] as const),
  ...(["loadFloat", "storeFloat"] as const),
]);

export function hoverAt(
  analysis: Analysis,
  offset: number
): HoverInfo | undefined {
  const word = wordAt(analysis, offset);
  if (!word) {
    return undefined;
  }
  const span = toEditor(analysis, word);
  const written = analysis.textOf(word);
  const { symbols } = analysis.assembly;
  if (word.operation) {
    return { span, ...describeOperation(word.operation) };
  } else if (word.kind === "integer") {
    const code = `${word.value} = ${hex(word.value)}`;
    return { span, code, kind: "number", text: "" };
  } else if (word.kind === "name") {
    const symbol = symbols.get(word.text);
    if (!symbol || isUndefined(symbol, analysis)) {
      return undefined;
    }
    return { span, ...describeSymbol(symbol, analysis) };
  }
  return { span, code: written, ...describeRegister(written) };
}

function describeOperation({ name, kind, shape, description }: Operation) {
  const limit = HAS_LIMIT.has(shape)
    ? "\n\ndata16 is a value from -32768 to 32767."
    : "";
  return {
    code: FORMS[shape].map((form) => `${name} ${form}`.trimEnd()).join("\n"),
    kind: kind === "directive" ? "directive" : "instruction",
    text: description + limit,
  };
}

const SPECIAL_REGISTERS = new Map([
  ["r0", "Always 0; a value that is put into it is lost."],
  ["r14", "The frame pointer, in the code of the KPL compiler."],
  ["r15", "The stack pointer, which push, pop, call, and ret use."],
]);

function describeRegister(name: string) {
  return {
    kind: name.startsWith("f")
      ? "floating-point register, 64 bits"
      : "register, 32 bits",
    text: SPECIAL_REGISTERS.get(name) ?? "",
  };
}

/** The error about it says so already, next to the hover. */
function isUndefined(symbol: AsmSymbol, { isCut }: Analysis): boolean {
  const { base, imported } = symbol;
  return !base && !imported && !isCut && !definitionOf(symbol);
}

function describeSymbol(symbol: AsmSymbol, analysis: Analysis) {
  const { name, base, offset, definition, imported } = symbol;
  const statement = definition ?? definitionOf(symbol)?.statement;
  const isEquate = statement?.kind === "equate";
  const what = [
    base === "absolute"
      ? `constant, ${offset} = ${hex(offset)}`
      : typeof base === "string"
      ? `${isEquate ? "address" : "label"} in ${base}`
      : base || imported
      ? "from another file"
      : analysis.isCut
      ? "value not known"
      : statement
      ? "no value"
      : "not defined",
    symbol.exported && statement ? "exported" : "",
    statement ? `line ${lineOf(statement, analysis) + 1}` : "",
  ];
  return {
    code: isEquate
      ? analysis.textOf(statement).replace(/\s+/g, " ")
      : statement?.kind === "label"
      ? `${name}:`
      : name,
    kind: what.filter(Boolean).join(", "),
    text: statement ? commentOf(statement, analysis) : "",
  };
}

function lineOf({ start }: Span, { source }: Analysis): number {
  return source.positionAt(source.offsetOf(start)).line;
}

/** The comment on the line of a definition, or else the lines above it. */
function commentOf(statement: Statement, analysis: Analysis): string {
  const { comments } = analysis.assembly;
  const { source } = analysis;
  if (!comments.length) {
    return "";
  }
  const line = lineOf(statement, analysis);
  const after = firstIndex(comments, ({ start }) => start >= statement.end);
  const isOnLine = (i: number, wanted: number) =>
    comments[i] !== undefined && lineOf(comments[i], analysis) === wanted;
  const isAlone = (i: number) => {
    const { start } = toEditor(analysis, comments[i]);
    const { character } = source.positionAt(start);
    return /^\s*$/.test(source.text.slice(start - character, start));
  };
  if (comments[after].start >= statement.end && isOnLine(after, line)) {
    return withoutMarks([analysis.textOf(comments[after])]);
  }
  const end = firstIndex(comments, ({ start }) => start >= statement.start);
  let first = comments[end].start >= statement.start ? end : end + 1;
  const last = first;
  for (let above = line - 1; isOnLine(first - 1, above); above--) {
    if (!isAlone(first - 1)) {
      break;
    }
    first--;
  }
  return withoutMarks(
    comments.slice(first, last).map((span) => analysis.textOf(span))
  );
}

/** Also without the lines that people draw around a heading. */
function withoutMarks(lines: string[]): string {
  return lines
    .map((line) =>
      withoutLineAtEnd(
        line.replace(/^!+[ \t]?/, "").replace(/^\s*[=*-]{3,}\s*/, "")
      )
    )
    .join("\n")
    .trim();
}

/** Not a regular expression, which would try every space of a long run. */
function withoutLineAtEnd(line: string): string {
  const text = line.trimEnd();
  let end = text.length;
  while (end > 0 && "=*-".includes(text[end - 1])) {
    end--;
  }
  return text.length - end < 3 ? text : text.slice(0, end).trimEnd();
}

// ------------------------------------------------------------ Definition

function definitionOf({ definition, references }: AsmSymbol) {
  return (
    definition?.reference ??
    references.find(({ role }) => role === "label" || role === "equate") ??
    references.find(({ role }) => role === "import")
  );
}

/** Of a name from another file it is the ".import". */
export function definitionAt(
  analysis: Analysis,
  offset: number
): Span | undefined {
  const word = wordAt(analysis, offset);
  const symbol =
    word?.kind === "name"
      ? analysis.assembly.symbols.get(word.text)
      : undefined;
  const definition = symbol && definitionOf(symbol);
  return definition && toEditor(analysis, definition);
}

// --------------------------------------------------------------- Outline

export interface OutlineItem {
  readonly name: string;
  readonly detail: string;
  readonly kind: "code" | "data" | "constant";
  readonly span: Span;
  readonly nameSpan: Span;
}

const SEGMENTS = new Set([".text", ".data", ".bss"]);

export function outlineOf(analysis: Analysis): OutlineItem[] {
  const { statements } = analysis.assembly;
  const items: OutlineItem[] = [];
  // Of what is up to the next label or segment.
  let end = 0;
  let kind: OutlineItem["kind"] | undefined;
  for (let i = statements.length - 1; i >= 0; i--) {
    const { token, operation, segment, ...statement } = statements[i];
    const isSegment = SEGMENTS.has(operation?.name ?? "");
    if (statement.kind === "equate" || statement.kind === "label") {
      const isLabel = statement.kind === "label";
      const { start } = statement;
      items.push({
        name: token.text,
        detail: isLabel ? segment ?? "" : equal(statement, analysis),
        kind: !isLabel
          ? "constant"
          : kind ?? (segment === ".text" ? "code" : "data"),
        span: toEditor(analysis, {
          start,
          end: isLabel ? Math.max(end, statement.end) : statement.end,
        }),
        nameSpan: toEditor(analysis, token),
      });
    } else if (operation && !isSegment) {
      kind = operation.kind === "directive" ? "data" : "code";
    }
    if (isSegment) {
      kind = undefined;
      end = 0;
    } else if (statement.kind === "label") {
      end = 0;
    } else {
      end = Math.max(end, statement.end);
    }
  }
  return items.reverse();
}

function equal(
  { expression }: Pick<Statement, "expression">,
  analysis: Analysis
): string {
  return expression ? `= ${analysis.textOf(expression)}` : "";
}

// ------------------------------------------------------------ Completion

export interface Completion {
  readonly name: string;
  readonly kind: Operation["kind"] | "register" | "label" | "constant";
  /** One line. */
  readonly detail: string;
  readonly text: string;
}

/** What can be at an offset, or go on from there. */
export function completionsAt(
  analysis: Analysis,
  offset: number
): Completion[] {
  const { source, tokens, assembly } = analysis;
  const at = source.byteOffsetOf(offset);
  // The first token that is not all before the cursor.
  const i = firstIndex(tokens, ({ end }) => end >= at);
  const touched = tokens[i].start < at ? tokens[i] : undefined;
  const isWord = touched && WORDS.has(touched.kind);
  const word = isWord && touched.kind !== "integer" ? touched : undefined;
  const comment = assembly.comments.length
    ? assembly.comments[firstIndex(assembly.comments, ({ end }) => end >= at)]
    : undefined;
  const isInComment = comment && comment.start < at && at <= comment.end;
  const isInLiteral =
    touched && !word && ["integer", "real", "string"].includes(touched.kind);
  if (isInComment || isInLiteral) {
    return [];
  }
  // A token that ends at the cursor, such as a comma, is before it.
  const next = touched && !word ? i + 1 : i;
  let first = next;
  while (first > 0 && tokens[first - 1].kind !== "endOfLine") {
    first--;
  }
  const before = tokens.slice(first, next);
  const segment = segmentAt(analysis, before[0]?.start ?? at);
  return itemsAfter(before, analysis, word, segment);
}

const IN_BSS = new Set([
  ...[...SEGMENTS, ".skip", ".align", ".import", ".export"],
]);

/** The segment that a new statement would be in. */
function segmentAt(
  { assembly: { statements } }: Analysis,
  start: number
): Segment | undefined {
  const i = firstIndex(statements, (statement) => statement.start >= start);
  return statements[i]?.start < start
    ? statements[i].segment
    : statements[i - 1]?.segment;
}

/** What can come after the tokens at the start of a line. */
function itemsAfter(
  before: readonly Token[],
  analysis: Analysis,
  word: Token | undefined,
  segment: Segment | undefined
): Completion[] {
  const hasLabel = before[0]?.kind === "name" && before[1]?.kind === ":";
  const [operation, ...written] = hasLabel ? before.slice(2) : before;
  if (!operation) {
    return [...OPERATIONS.values()]
      .filter(({ name }) => !hasLabel || !NO_LABEL.has(name))
      .filter(({ name }) => segment !== ".bss" || IN_BSS.has(name))
      .map(operationItem);
  }
  // The word at the cursor is not a name to offer, unless it is elsewhere too.
  const isElsewhere = ({ references }: AsmSymbol) =>
    references.some(({ start }) => start !== word?.start);
  const symbols = [...analysis.assembly.symbols.values()].filter(isElsewhere);
  const isDefined = (symbol: AsmSymbol) =>
    definitionOf(symbol) !== undefined &&
    definitionOf(symbol)?.start !== word?.start;
  const names = (isWanted: (symbol: AsmSymbol) => boolean) =>
    symbols.filter(isWanted).map((symbol) => symbolItem(symbol, analysis));

  if (operation.kind === "name" && written[0]?.kind === "=") {
    return inExpression(written.slice(1)) === "value"
      ? names((s) => isDefined(s) && s.name !== operation.text)
      : [];
  } else if (!operation.operation) {
    return [];
  }
  const { name, shape } = operation.operation;
  return nextElements(shape, written).flatMap((element) => {
    switch (element) {
      case "register":
        return REGISTERS.map(registerItem);
      case "floatRegister":
        return FLOAT_REGISTERS.map(registerItem);
      case "value":
        return names(isDefined);
      case "label":
        return names((s) => isDefined(s) && s.base !== "absolute");
      case "name":
        return names((s) =>
          name === ".import"
            ? !definitionOf(s)
            : isDefined(s) && !s.imported && !s.exported
        );
      default:
        return [];
    }
  });
}

function operationItem(operation: Operation): Completion {
  const { name, kind, shape, description } = operation;
  return { name, kind, detail: FORMS[shape].join("  or  "), text: description };
}

function registerItem(name: string): Completion {
  const { kind, text } = describeRegister(name);
  return { name, kind: "register", detail: kind, text };
}

function symbolItem(symbol: AsmSymbol, analysis: Analysis): Completion {
  const { name, base } = symbol;
  const { kind, text } = describeSymbol(symbol, analysis);
  return {
    name,
    kind: base === "absolute" ? "constant" : "label",
    detail: kind,
    text,
  };
}
