import { signature, SignatureHelp } from "../shared/signature";
import type { NameClass } from "../shared/nameClass";
import {
  bothWays,
  describeBits,
  describeNumber,
  isAboutBits,
  isOutOfRange,
} from "../shared/numbers";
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
import { formsAfter, inExpression, nextElements, NO_LABEL } from "./operands";

// What the editor asks about a place in a file.  Nothing here depends on VS
// Code, and all offsets are those of the editor.

const WORDS = new Set<TokenKind>([
  ...(["name", "operation", "register", "floatRegister", "integer"] as const),
]);

const LITERALS = new Set<TokenKind>(["integer", "real", "string"]);

/** The word at an offset, or the one that ends there. */
export function wordAt(analysis: Analysis, offset: number): Token | undefined {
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

const OPERAND_TEXTS: Readonly<Record<string, string>> = {
  data16: "a value from -32768 to 32767",
  data24: "a label in the code",
  data32: "a value of 32 bits, or a label",
  expression: "a number, a constant, or a calculation such as SIZE*4",
  string: "text in double quotes",
  constant: "a number such as 1.2 or -3.4e-21",
  symbol: "a name",
};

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
    return describeInteger(word, analysis);
  } else if (word.kind === "name") {
    const symbol = symbols.get(word.text);
    if (!symbol || isUndefined(symbol, analysis)) {
      return undefined;
    }
    return { span, ...describeSymbol(symbol, analysis) };
  }
  return { span, code: written, ...describeRegister(written) };
}

/** With the minus sign in front of it, if it has one. */
function describeInteger(
  word: Token,
  analysis: Analysis
): HoverInfo | undefined {
  const written = analysis.textOf(word);
  if (isOutOfRange(written, word.value)) {
    return undefined;
  }
  const { tokens } = analysis;
  const i = analysis.indexAt(word.start);
  const isNegative =
    tokens[i - 1]?.kind === "-" &&
    !ENDS_VALUE.has(tokens[i - 2]?.kind) &&
    !written.startsWith("'");
  const { start } = isNegative ? tokens[i - 1] : word;
  return {
    span: toEditor(analysis, { start, end: word.end }),
    ...(isNegative
      ? describeNumber(`-${written}`, -word.value | 0)
      : describeNumber(written, word.value)),
  };
}

/** After one of these, a "-" is not a sign. */
const ENDS_VALUE = new Set<TokenKind | undefined>([
  ...(["integer", "name", "string", ")", "register"] as const),
]);

function describeOperation({ name, kind, shape, description }: Operation) {
  const limit = HAS_LIMIT.has(shape)
    ? `\n\ndata16 is ${OPERAND_TEXTS.data16}.`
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
  const code = isEquate
    ? analysis.textOf(statement).replace(/\s+/g, " ")
    : statement?.kind === "label"
    ? `${name}:`
    : name;
  const isBits = isEquate && base === "absolute" && isAboutBits(code);
  const comment = statement ? commentOf(statement, analysis) : "";
  const what = [
    base === "absolute"
      ? `constant, ${bothWays(offset, isBits)}`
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
    code,
    kind: what.filter(Boolean).join(", "),
    text: [isBits ? describeBits(offset) : "", comment]
      .filter(Boolean)
      .join("\n"),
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
  const text = withoutMarks(
    comments.slice(first, last).map((span) => analysis.textOf(span))
  );
  return isHeading(text, statement, analysis) ? "" : text;
}

/** Whether a comment is about all the lines of a list, and not the first one. */
function isHeading(
  text: string,
  statement: Statement,
  analysis: Analysis
): boolean {
  const { statements } = analysis.assembly;
  const i = firstIndex(statements, ({ start }) => start > statement.start);
  const next = statements[i];
  const isList =
    next.kind === statement.kind &&
    next.operation === statement.operation &&
    lineOf(next, analysis) === lineOf(statement, analysis) + 1;
  const isLinkage = /^\.(im|ex)port$/.test(statement.operation?.name ?? "");
  return text.endsWith(":") ? isList || isLinkage : isList && isLinkage;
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

/** The name at an offset, if the linker sees it in other files as well. */
export function linkedNameAt(
  analysis: Analysis,
  offset: number
): { name: string; isImported: boolean; isLabel: boolean } | undefined {
  const word = wordAt(analysis, offset);
  const symbol =
    word?.kind === "name"
      ? analysis.assembly.symbols.get(word.text)
      : undefined;
  if (!symbol?.imported && !symbol?.exported) {
    return undefined;
  }
  const { name, imported, definition } = symbol;
  const isLabel = definition?.token.start === word?.start;
  return { name, isImported: imported, isLabel };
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

// ---------------------------------------------------------- Highlighting

const LABEL: NameClass = { type: "function", modifiers: [] };
const CONSTANT: NameClass = { type: "variable", modifiers: ["readonly"] };

/** Every use of a name whose value is known, in bytes, in order. */
export function classifyNames({
  assembly: { symbols },
}: Analysis): (Span & NameClass)[] {
  return [...symbols.values()]
    .flatMap(({ base, imported, references }) => {
      const found =
        base === "absolute" ? CONSTANT : base || imported ? LABEL : undefined;
      return found
        ? references.map(({ start, end }) => ({ ...found, start, end }))
        : [];
    })
    .sort((a, b) => a.start - b.start);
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
  offset: number,
  /** What the other files export that are linked with this one. */
  exported: () => readonly Completion[] = () => []
): Completion[] {
  const { source, tokens } = analysis;
  const at = source.byteOffsetOf(offset);
  // The first token that is not all before the cursor.
  const i = firstIndex(tokens, ({ end }) => end >= at);
  const touched = tokens[i].start < at ? tokens[i] : undefined;
  const isWord = touched && WORDS.has(touched.kind);
  const word = isWord && touched.kind !== "integer" ? touched : undefined;
  const isInLiteral = touched && !word && LITERALS.has(touched.kind);
  if (isInComment(analysis, at) || isInLiteral) {
    return [];
  }
  // A token that ends at the cursor, such as a comma, is before it.
  const next = touched && !word ? i + 1 : i;
  const before = tokens.slice(startOfLine(tokens, next), next);
  const segment = segmentAt(analysis, before[0]?.start ?? at);
  return itemsAfter(before, analysis, word, segment, exported);
}

function isInComment({ assembly }: Analysis, at: number): boolean {
  const { comments } = assembly;
  const comment = comments[firstIndex(comments, ({ end }) => end >= at)];
  return comment !== undefined && comment.start < at && at <= comment.end;
}

/** The place of the first token on the line of another. */
function startOfLine(tokens: readonly Token[], i: number): number {
  while (i > 0 && tokens[i - 1].kind !== "endOfLine") {
    i--;
  }
  return i;
}

/** The op-code on a line, and its operands. */
function withoutLabel(line: readonly Token[]): readonly Token[] {
  const hasLabel = line[0]?.kind === "name" && line[1]?.kind === ":";
  return hasLabel ? line.slice(2) : line;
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
  segment: Segment | undefined,
  exported: () => readonly Completion[]
): Completion[] {
  const [operation, ...written] = withoutLabel(before);
  const hasLabel = before.length > 0 && operation !== before[0];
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
      case "name": {
        if (name !== ".import") {
          return names((s) => isDefined(s) && !s.imported && !s.exported);
        }
        const known = new Set(symbols.filter(isDefined).map((s) => s.name));
        const others = exported().filter((item) => !known.has(item.name));
        // Those that are used here come first, with what is known of them.
        const items = [...names((s) => !isDefined(s)), ...others];
        return [...new Map(items.map((item) => [item.name, item])).values()];
      }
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

// --------------------------------------------------------- Parameter hints

/** The operands of the instruction or directive that is being written. */
export function signatureAt(
  analysis: Analysis,
  offset: number
): SignatureHelp | undefined {
  const { source, tokens } = analysis;
  const at = source.byteOffsetOf(offset);
  // Of the line break if nothing else on the line starts at the cursor.
  const next = firstIndex(tokens, ({ start }) => start >= at);
  const first = startOfLine(tokens, next);
  let end = next;
  while (!["endOfLine", "endOfFile"].includes(tokens[end].kind)) {
    end++;
  }
  const [opCode] = withoutLabel(tokens.slice(first, end));
  const operation = opCode?.operation;
  if (
    !operation ||
    operation.shape === "none" ||
    opCode.end >= at ||
    isInComment(analysis, at)
  ) {
    return undefined;
  }

  const { name, shape, description } = operation;
  const from = tokens.indexOf(opCode, first) + 1;
  const written = tokens.slice(from, next);
  const last = written[written.length - 1];
  const isTyped =
    last?.end >= at && (WORDS.has(last.kind) || LITERALS.has(last.kind));
  if (!isTyped && nextElements(shape, written).join() === "endOfLine") {
    return undefined;
  }
  // What the word at the cursor will be is not certain yet, least of all "r".
  const complete = isTyped ? written.slice(0, -1) : written;
  const isRegister = isTyped && /^[rf]$/.test(last.text);
  const known = isRegister ? [] : [tokens.slice(from, end), written];
  const formsFor = (all: (readonly Token[])[]) =>
    all.map((some) => formsAfter(shape, some)).find(({ length }) => length > 0);
  const forms = formsFor([complete, []])!;
  const [best] = formsFor(known) ?? forms;
  const operand = written.filter(({ kind }) => kind === ",").length;
  return {
    signatures: forms.map((form) =>
      signature(
        `${name} ${form}`,
        form
          .split(",")
          .map((label) => ({ label, text: describeOperand(label) })),
        operand,
        description,
        name.length
      )
    ),
    best: Math.max(forms.indexOf(best), 0),
  };
}

/** Such as "data16 is a value from ..."; registers are clear without. */
function describeOperand(operand: string): string {
  const [part] = /[a-z]\w{2,}/.exec(operand) ?? [];
  return part ? `${part} is ${OPERAND_TEXTS[part]}.` : "";
}
