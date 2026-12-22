import { closestName } from "../shared/spelling";
import {
  illegalCharacter,
  illegalInString,
  LEXICAL,
  quoted,
} from "../shared/wording";
import type { Analysis } from "./analysis";
import type { Expression, Segment } from "./assembler/expressions";
import type { Token } from "./assembler/lexer";
import { FORMS, Operation, OPERATIONS } from "./assembler/operations";
import type { Statement } from "./assembler/parser";
import type { Message, Report, Span } from "./assembler/reporting";
import { Element, inExpression, nextElements } from "./operands";
import {
  OTHER_DIRECTIVES,
  OTHER_INSTRUCTIONS,
  registerHint,
} from "./otherAssemblers";

export interface Wording {
  /** What is wrong, and maybe a line with a hint. */
  readonly message: string;
  /** Where that is, if it is not the span of the report. */
  readonly span?: Span;
}

/** The place in the source that a report is about, and what is around it. */
class Place {
  readonly statement: Statement | undefined;
  /** The place in the tokens of the first one in the span, or after it. */
  readonly i: number;

  constructor(readonly report: Report, readonly analysis: Analysis) {
    this.statement = report.statement;
    this.i = analysis.indexAt(report.found?.start ?? report.start);
  }

  /** On the same line, at a distance from the token of the report. */
  token(distance: number): Token | undefined {
    const { tokens } = this.analysis;
    const [from, to] = [this.i, this.i + distance].sort((a, b) => a - b);
    const isSameLine = tokens
      .slice(Math.max(from, 0), to)
      .every(({ kind }) => kind !== "endOfLine");
    return isSameLine ? tokens[this.i + distance] : undefined;
  }

  get operation(): Operation | undefined {
    return this.statement?.operation;
  }

  /** The text that the report marks. */
  get marked(): string {
    return this.analysis.textOf(this.report);
  }

  /** For the middle of a sentence. */
  get found(): string {
    return this.described(this.token(0)!);
  }

  described(token: Token): string {
    if (token.kind === "endOfLine") {
      return "the end of the line";
    } else if (token.kind === "endOfFile") {
      return "the end of the file";
    }
    const text = quoted(this.analysis.textOf(token));
    return /^'["'].*["']'$/.test(text) ? text.slice(1, -1) : text;
  }

  /** The operands before the token of the report. */
  get written(): readonly Token[] {
    const { analysis, statement, i } = this;
    const first = analysis.indexAt(statement!.start) + 1;
    return analysis.tokens.slice(first, i);
  }

  /** What could have been here instead. */
  get expected(): readonly Element[] {
    const { operation, written } = this;
    return operation
      ? nextElements(operation.shape, written)
      : [inExpression(written.slice(1)) ?? "endOfLine"]; // After the "=".
  }
}

const LINE_BREAK =
  "Expected a line break at the end of the last line, but found the end of " +
  "the file";

function noLineBreak({ report: { end } }: Place): Wording {
  return { message: LINE_BREAK, span: { start: end, end } };
}

/** Whether the file ends in the middle of a line that is fine so far. */
export function isMissingLineBreak(
  report: Report,
  analysis: Analysis
): boolean {
  const { message, found } = report;
  return (
    message === "End-of-file encountered within a comment" ||
    (found?.kind === "endOfFile" &&
      wordingOf(report, analysis).message === LINE_BREAK)
  );
}

const ONE_PER_LINE = "Each instruction needs a line of its own";
const HOW_TO_COMMENT = "A comment starts with '!'";
const HOW_TO_DEFINE = "A constant is defined as in 'SIZE = 100'";

/** "Expected X after Y, but found Z", and a hint if there is one. */
function expected(p: Place, what: string, hint?: string): Wording {
  const before = p.token(-1);
  const after = before ? ` after ${p.described(before)}` : "";
  return withHint(`Expected ${what}${after}, but found ${p.found}`, hint);
}

function withHint(message: string, hint: string | undefined): Wording {
  return { message: hint ? `${message}\n${hint}` : message };
}

function listed(items: readonly string[], word: "and" | "or"): string {
  const last = items[items.length - 1];
  if (items.length < 3) {
    return items.join(` ${word} `);
  }
  return `${items.slice(0, -1).join(", ")}, ${word} ${last}`;
}

// ------------------------------------------------------------ Characters

function wrongCharacter(p: Place): Wording {
  const char = String.fromCodePoint(p.marked.codePointAt(0) ?? 0);
  const message = illegalCharacter(char, p.report.inserted);
  return withHint(message, characterHint(char, p));
}

function characterHint(char: string, p: Place): string | undefined {
  const rest = p.analysis.restOfLine(p.report.start).slice(1);
  switch (char) {
    case ";":
      if (!rest.trim()) {
        return "Lines do not end with ';'";
      }
      return OPERATIONS.has(/^\s*([\w.]*)/.exec(rest)![1])
        ? ONE_PER_LINE
        : HOW_TO_COMMENT;
    case "#":
      if (/^\s*define\b/.test(rest)) {
        return HOW_TO_DEFINE;
      }
      return isAtOperand(p) ? "A value is written without '#'" : HOW_TO_COMMENT;
    case "$":
      return /^\w/.test(rest)
        ? "Registers and numbers are written without '$', as in 'r5' and '5'"
        : undefined;
  }
  return undefined;
}

/** Whether an operand or a part of one has to come next. */
function isAtOperand(p: Place): boolean {
  const { statement } = p;
  if (!statement || p.report.start <= statement.start) {
    return false;
  } else if (statement.kind === "equate") {
    return p.expected.includes("value");
  }
  const { written } = p;
  return (
    statement.kind === "operation" &&
    [undefined, ",", "+", "-", "[", "("].includes(
      written[written.length - 1]?.kind
    ) &&
    p.operation?.shape !== "none"
  );
}

function wrongCharacterInString(p: Place): Wording {
  const { inserted } = p.report;
  if (inserted === "0x09") {
    return { message: "A string cannot have a tab in it; write '\\t' instead" };
  }
  const char = String.fromCodePoint(p.marked.codePointAt(0) ?? 0);
  return { message: illegalInString(char, inserted) };
}

function notOneCharacter(p: Place): Wording {
  const { marked } = p;
  // The assembler takes the first of its bytes for the whole character.
  if (marked.charCodeAt(1) > 0x7f) {
    const char = String.fromCodePoint(marked.codePointAt(1)!);
    return { message: illegalCharacter(char, "") };
  }
  return { message: LEXICAL["Expecting closing quote in character constant"] };
}

/** What starts a comment in other languages, if that is what is here. */
function foreignComment(p: Place): Wording | undefined {
  const [before, found] = [p.token(-1), p.token(0)!];
  // In "5 // Five" the first one can be a division.
  const isSecond = before?.kind === "/" && before.end === found.start;
  const { start } = isSecond ? before : found;
  const comment = /^(\/\/+|\/\*+|--+(?=\s|$))/.exec(
    p.analysis.restOfLine(start)
  );
  return comment
    ? {
        message: `Expected '!' to start a comment, but found '${comment[1]}'`,
        span: { start, end: Math.max(p.report.end, start + comment[1].length) },
      }
    : undefined;
}

// ------------------------------------------------------- Start of a line

/** At a word that is no op-code. */
function unknownWord(p: Place, token: Token): Wording {
  const { analysis } = p;
  const word = analysis.textOf(token);
  const i = analysis.indexAt(token.start);
  const isAfterLabel = analysis.tokens[i - 1]?.kind === ":";
  const next = analysis.tokens[i + 1];
  const isAlone = next.kind === "endOfLine" || next.kind === "endOfFile";
  const isDirective = word.startsWith(".") && next.kind !== ":";
  const after = isAfterLabel
    ? ` after '${analysis.textOf(analysis.tokens[i - 2])}:'`
    : "";
  const what = isDirective
    ? "a directive"
    : isAfterLabel
    ? "an instruction"
    : "an instruction or a label";
  const message = `Expected ${what}${after}, but found ${quoted(word)}`;

  if (isDirective) {
    const names = namesOf(({ kind }) => kind === "directive");
    return withHint(
      message,
      OTHER_DIRECTIVES.get(word.toLowerCase()) ??
        didYouMean(misspelled(word, names))
    );
  } else if (isAfterLabel && next.kind === ":") {
    return withHint(message, "A line can have only one label");
  } else if (/^equ$/i.test(analysis.textOf(next))) {
    return withHint(message, HOW_TO_DEFINE);
  }
  const needsColon = isAfterLabel
    ? undefined
    : `A label needs a ':' after it, as in '${word.slice(0, 40)}:'`;
  if (next.kind === "operation") {
    return withHint(message, needsColon);
  }
  const names = namesOf(
    ({ kind, shape }) => kind !== "directive" && isAlone === (shape === "none")
  );
  const other = isAlone
    ? undefined
    : OTHER_INSTRUCTIONS.get(word.toLowerCase());
  const meant = other ?? misspelled(word, names);
  return withHint(
    message,
    didYouMean(meant) ?? (isAlone ? needsColon : undefined)
  );
}

function namesOf(isWanted: (operation: Operation) => boolean): string[] {
  return [...OPERATIONS.values()].filter(isWanted).map(({ name }) => name);
}

/** Stricter than for names: most short words are close to some op-code. */
function misspelled(word: string, names: string[]): string | undefined {
  const allowed =
    word.length < 3 ? 0 : Math.max(1, Math.floor(word.length / 4));
  return closestName(word, names, allowed);
}

function didYouMean(name: string | undefined): string | undefined {
  return name && `Did you mean '${name}'?`;
}

function noOperation(p: Place): Wording {
  const token = p.token(0)!;
  const next = p.token(1)?.kind;
  if (token.kind === "endOfFile") {
    return noLineBreak(p);
  } else if (token.kind === "name" || token.kind === "reserved") {
    return unknownWord(p, token);
  }
  const comment = foreignComment(p);
  if (comment) {
    return comment;
  }
  const before = p.token(-1);
  let hint: string | undefined;
  if (token.kind === "register" || token.kind === "floatRegister") {
    if (next === ":") {
      hint = `'${p.marked}' is a register, so it cannot be a label`;
    } else if (next === "=") {
      hint = "'mov' and 'set' put a value into a register";
    }
  } else if (token.kind === "=" && before) {
    hint = "The name of a constant has no ':' after it, as in 'SIZE = 100'";
  }
  return expected(
    p,
    before ? "an instruction" : "an instruction or a label",
    hint
  );
}

function wrongPeriod(p: Place): Wording {
  const { statement, report, analysis } = p;
  return statement?.kind === "unknown" && statement.start === report.start
    ? unknownWord(p, statement.token)
    : {
        message: `The name ${quoted(
          analysis.textOf(report)
        )} cannot have a '.' in it`,
      };
}

// -------------------------------------------------------------- Operands

const DESCRIPTIONS: Record<Element, string> = {
  register: "a register",
  floatRegister: "a floating-point register (f0 to f15)",
  value: "a value",
  label: "a label",
  string: 'a string in "..."',
  constant: "a number with a decimal point, such as 1.5,",
  name: "a name",
  endOfLine: "the end of the line",
  ",": "','",
  "[": "'['",
  "]": "']'",
  "+": "'+'",
  "++": "'++'",
  "--": "'--'",
  ")": "')'",
};

/** At what cannot come next in the operands of a statement. */
function wrongOperand(p: Place): Wording {
  const found = p.token(0)!;
  const next = p.expected;
  if (found.kind === "endOfFile" && next.includes("endOfLine")) {
    return noLineBreak(p);
  }
  const comment = p.token(-1)?.kind === "[" ? undefined : foreignComment(p);
  if (comment) {
    return comment;
  }
  const { statement, operation, written } = p;
  const last = next.filter((element) => element === "endOfLine");
  const what = [...next.filter((e) => e !== "endOfLine"), ...last].map(
    (element) =>
      element === "register" && found.kind === "floatRegister"
        ? "a register from r0 to r15"
        : DESCRIPTIONS[element]
  );
  const isName = found.kind === ":" || found.kind === "=";
  if (operation && isName && !written.length) {
    const role = found.kind === ":" ? "label" : "name";
    const { message } = expected(
      p,
      listed(what, "or"),
      `${isOperation(operation)}, so it cannot be a ${role}`
    );
    return { message, span: { start: statement!.start, end: found.end } };
  }
  return expected(p, listed(what, "or"), operandHint(p, found, next));
}

function operandHint(
  p: Place,
  found: Token,
  next: readonly Element[]
): string | undefined {
  const { operation, analysis } = p;
  const text = analysis.textOf(found);
  const before = p.token(-1);
  const after = p.token(1);
  const wantsName = ["value", "label", "name"].some((e) =>
    next.includes(e as Element)
  );
  if (found.operation && wantsName) {
    return `${isOperation(found.operation)}, so it cannot be a name`;
  } else if (
    found.kind === "%" &&
    (after?.kind === "register" || after?.kind === "floatRegister")
  ) {
    return `Registers are written without '%', as in '${analysis.textOf(
      after
    )}'`;
  } else if (
    found.kind === "name" &&
    before?.kind === "integer" &&
    before.end === found.start
  ) {
    return "A number is decimal, such as 26, or hex, such as 0x1a";
  } else if (found.kind === "name" && next.includes("register")) {
    const hint = registerHint(text);
    if (hint) {
      return hint;
    }
  }
  if (found.operation && next.every((element) => element === "endOfLine")) {
    return ONE_PER_LINE;
  } else if (!operation) {
    return undefined;
  } else if (operation.kind === "directive") {
    return directiveHint(operation, found);
  }
  const isInExpression =
    next.length === 1 &&
    (next[0] === ")" || (next[0] === "value" && p.written.length > 0)) &&
    before?.kind !== ",";
  return (
    instructionHint(p, operation, found) ??
    (isInExpression || operation.shape === "none"
      ? undefined
      : formsOf(operation))
  );
}

function isOperation({ name, kind }: Operation): string {
  const what = kind === "directive" ? "a directive" : "an instruction";
  return `'${name}' is ${what}`;
}

function directiveHint(
  { name, shape }: Operation,
  { kind }: Token
): string | undefined {
  if (name === ".align") {
    return "'.align' always goes to a multiple of 4 bytes";
  } else if (kind === "," && shape !== "none") {
    const what = shape === "symbol" ? "name" : "value";
    return `Each '${name}' has one ${what}; the next one needs its own line`;
  }
  return undefined;
}

function instructionHint(
  p: Place,
  { name, shape }: Operation,
  found: Token
): string | undefined {
  const { analysis } = p;
  const before = p.token(-1);
  if (["load", "store", "loadFloat", "storeFloat"].includes(shape)) {
    const [after, second] = [p.token(1), p.token(2)];
    if (
      found.kind === "-" &&
      before?.kind === "register" &&
      p.token(-2)?.kind === "[" &&
      (after?.kind === "integer" || after?.kind === "name")
    ) {
      const [base, offset] = [before, after].map((t) => analysis.textOf(t));
      return `A negative offset is written as in '[${base}+-${offset}]'`;
    } else if (
      (found.kind === "integer" || found.kind === "name") &&
      (after?.kind === "(" || after?.kind === "[") &&
      second?.kind === "register"
    ) {
      const [offset, base] = [found, second].map((t) => analysis.textOf(t));
      return `An address with an offset is written as in '[${base}+${offset}]'`;
    } else if (
      found.kind === "name" &&
      (before?.kind === "[" || p.expected.includes("["))
    ) {
      return `The address has to be in a register; 'set ${analysis.textOf(
        found
      )},r1' puts it into r1`;
    }
  } else if (shape === "move" && found.kind === "[") {
    return "Use 'load' or 'store' to read or write memory";
  } else if (shape === "jump" && name.startsWith("b") && found.kind === ",") {
    return `'${name}' takes only a label; it uses the result of an earlier 'cmp'`;
  }
  return undefined;
}

/** In the words of the messages, not in those of the instruction set. */
function formsOf({ name, shape }: Operation): string {
  const forms = FORMS[shape].map((form) => {
    const operands = form
      .replace(/data(16|32)/, "value")
      .replace("data24", "label");
    return `'${name} ${operands}'`;
  });
  return forms.length === 1
    ? `The form of '${name}' is ${forms[0]}`
    : `The forms of '${name}' are ${listed(forms, "and")}`;
}

function wrongLength(p: Place): Wording {
  const { length } = p.token(0)!.text;
  const hint =
    p.operation?.kind === "directive" && p.written.length === 0
      ? "Use '.ascii' for the characters of a string"
      : undefined;
  return withHint(
    "Expected a value; a string can only be one if it has exactly 4 " +
      `characters, but this has ${length}`,
    hint
  );
}

// -------------------------------------------------------------- Segments

function noSegment(p: Place): Wording {
  const { operation, statement } = p;
  const name = quoted(p.marked);
  if (statement?.segment) {
    return withHint(
      `Expected '.text' or '.data' before ${name}, but this is in '.bss'`,
      "'.bss' can only have '.skip' and '.align'"
    );
  }
  const isAnywhere =
    !operation || operation.name === ".skip" || operation.name === ".align";
  return {
    message:
      `Expected ${
        isAnywhere ? "'.text', '.data', or '.bss'" : "'.text' or '.data'"
      } ` + `on a line before ${name}, but found no segment`,
  };
}

function entryNotFirst({ statement }: Place): Wording {
  return {
    message:
      "Expected '_entry' at the start of the '.text' segment, but found " +
      `${count(statement!.address, "byte")} before it`,
  };
}

function count(n: number, what: string): string {
  return `${n} ${what}${n === 1 ? "" : "s"}`;
}

// ----------------------------------------------------------------- Names

function undefinedName(p: Place): Wording {
  const { inserted: name } = p.report;
  const { symbols } = p.analysis.assembly;
  const { base, imported } = symbols.get(name)!;
  if (base !== undefined || imported) {
    return noValueYet(name);
  }
  const known = [...symbols.values()].filter((s) => s.base || s.imported);
  const meant = closestName(
    name,
    known.map((symbol) => symbol.name)
  );
  return withHint(
    `${quoted(name)} is not defined`,
    registerHint(name) ??
      didYouMean(meant) ??
      `If it is in another file, add '.import ${name.slice(0, 40)}'`
  );
}

/** Only .skip needs its value while the lines are read. */
function noValueYet(name: string): Wording {
  return {
    message: `'.skip' needs a value that is known on this line, but ${quoted(
      name
    )} only gets one later`,
  };
}

function notExportable(p: Place): Wording {
  const { inserted: name } = p.report;
  const { symbols } = p.analysis.assembly;
  if (symbols.get(name)!.imported) {
    return {
      message: `${quoted(name)} is imported, so this file cannot export it`,
    };
  }
  const defined = [...symbols.values()].filter(({ base }) => base);
  const meant = closestName(
    name,
    defined.map((symbol) => symbol.name)
  );
  return withHint(
    `${quoted(name)} is exported, but this file does not define it`,
    didYouMean(meant)
  );
}

// ---------------------------------------------------------------- Values

/** As it is written if it is only a number, or else its value. */
function numberIn({ kind, value, start, end }: Expression, p: Place): string {
  return kind === "number" ? p.analysis.textOf({ start, end }) : `${value}`;
}

/** What a value is that is not only a number. */
function described({ base }: Expression): string {
  if (base === undefined || base === "absolute") {
    return "a number";
  } else if (typeof base === "string") {
    return `an address in '${base}'`;
  }
  return `an address from another file (${quoted(base.name)})`;
}

function needsNumber(p: Place): Wording {
  const { operator, start, end } = p.report;
  const operands =
    operator?.kind === "binary"
      ? [operator.left, operator.right]
      : operator && [operator.operand];
  const wrong = operands?.find((o) => o.start === start && o.end === end);
  const what = wrong ? described(wrong) : "an address";
  return {
    message: `Expected a number for '${operator?.operator}', but found ${what}`,
  };
}

function notSubtractable({ report: { operator } }: Place): Wording {
  const [left, right] =
    operator?.kind === "binary" ? [operator.left, operator.right] : [];
  if (!left || !right) {
    return { message: "These addresses cannot be subtracted" };
  } else if (left.base === "absolute") {
    return {
      message: `Expected a number after '-', but found ${described(right)}`,
    };
  }
  return withHint(
    `Expected a number after '-', or another address in the same segment, ` +
      `but found ${described(right)}`,
    `The left side is ${described(left)}`
  );
}

function notPositive({ report: { operator, start } }: Place): Wording {
  if (operator?.kind !== "binary") {
    return { message: "Expected positive numbers" };
  }
  const { left, right } = operator;
  const side =
    left.start === start && left.value < 0
      ? `a left side of '${operator.operator}' that is not negative`
      : `a right side of '${operator.operator}' that is above 0`;
  const { value } = left.value < 0 ? left : right;
  return { message: `Expected ${side}, but found ${value}` };
}

function wrongShift({ report: { operator } }: Place): Wording {
  const value = operator?.kind === "binary" ? operator.right.value : 0;
  return { message: `Expected a shift by 0 to 31 bits, but found ${value}` };
}

const hex = (value: number, digits: number) =>
  `0x${(value >>> 0).toString(16).padStart(digits, "0")}`;

function halfIgnored(p: Place): Wording {
  const value = p.statement?.expression?.value ?? 0;
  if (p.operation?.name === "setlo") {
    return {
      message: `'setlo' uses only the lower 16 bits of this value, ${hex(
        value & 0xffff,
        4
      )}`,
    };
  }
  return withHint(
    `'sethi' uses only the upper 16 bits of this value, ${hex(
      value >>> 16,
      4
    )}`,
    value >>> 16 === 0
      ? `Did you mean ${hex(value << 16, 8)}?`
      : "Use 'setlo' for the lower 16 bits"
  );
}

function tooLarge(p: Place): Wording {
  const value = numberIn(p.statement!.expression!, p);
  return withHint(
    `Expected a value that fits in 16 bits (-32768 to 32767), but found ${value}`,
    p.operation?.name === "mov"
      ? "Use 'set' for a larger value"
      : "'set' can put a larger value into a register"
  );
}

function notALabel(p: Place): Wording {
  const { operation, expression } = p.statement!;
  return {
    message:
      `Expected a label after '${operation!.name}', but found the number ` +
      numberIn(expression!, p),
  };
}

// ------------------------------------------------------------------- All

const UNCLOSED = "This string has no closing '\"'";
const HEX_DIGITS = "Missing two hex digits after '\\x'";
const ESCAPED = "Missing a character after '\\'";

/** By the words of the assembler, so that the compiler checks for each. */
const WORDINGS: Record<Message, string | ((place: Place) => Wording)> = {
  ...LEXICAL,
  "End-of-file encountered within a comment": noLineBreak,
  "End-of-line (%s) encountered within a string": UNCLOSED,
  "EOF encountered within a string": UNCLOSED,
  "Illegal character %s in string ignored": wrongCharacterInString,
  "Maximum string length exceeded": ({ marked }) => ({
    message: marked.startsWith('"')
      ? "A string can have at most 200 characters"
      : "A name can have at most 200 characters",
  }),
  "Unexpected period within identifier": wrongPeriod,
  "Expecting closing quote in character constant": notOneCharacter,
  "At least one digit is required after decimal":
    "Missing a digit after the decimal point, as in '1.0'",
  "Integer out of range (0..2147483647); use 0x80000000 for -2147483648":
    "This number is too large; the largest is 2147483647",
  "A lone %s is not a valid token": ({ report: { inserted } }) => ({
    message: `Expected ${
      inserted === "<" ? "'<<'" : "'>>' or '>>>'"
    }, but found '${inserted}'`,
  }),
  "Illegal character %s ignored": wrongCharacter,
  "End-of-line (%s) encountered after a \\ escape": ESCAPED,
  "End-of-file encountered after a \\ escape": ESCAPED,
  "End-of-line (%s) encountered after a \\x escape": HEX_DIGITS,
  "End-of-file encountered after a \\x escape": HEX_DIGITS,

  "Invalid op-code or missing colon after label": (p) =>
    unknownWord(p, p.statement!.token),
  "Invalid or missing op-code": noOperation,
  "Not in .text, .data, or .bss segment": noSegment,
  "Not currently in a .text, .data, or .bss segment": noSegment,
  "We are not currently in the .text or .data segment": noSegment,
  "This symbol is already defined": ({ marked }) => ({
    message: `${quoted(marked)} is already defined`,
  }),
  '"_entry" is not in the .text segment': ({ statement }) => ({
    message: `Expected '_entry' in the '.text' segment, but this is in '${
      statement!.segment as Segment
    }'`,
  }),
  '"_entry" not at beginning of .text segment': entryNotFirst,
  "A label is not allowed on %s": ({ report: { inserted } }) =>
    withHint(
      `A label cannot be on the same line as '${inserted}'`,
      "Put it on a line of its own"
    ),
  "%s takes no operands": wrongOperand,
  "Expecting string after .ascii": wrongOperand,
  "Expecting a floating point constant": wrongOperand,
  "Expecting symbol after %s": wrongOperand,
  ".skip expression may not use symbols defined after it": (p) =>
    noValueYet(p.marked),
  "The .skip expression must evaluate to an absolute value": ({
    statement,
  }) => ({
    message: `Expected a number of bytes after '.skip', but found ${described(
      statement!.expression!
    )}`,
  }),
  "Unexpected tokens after expression": wrongOperand,
  "Unexpected tokens after string": wrongOperand,
  "Unexpected tokens after floating constant": wrongOperand,
  "Unexpected tokens after symbol": wrongOperand,
  "Unexpected tokens after operands": wrongOperand,

  "Expecting Register %s": wrongOperand,
  "Expecting comma": wrongOperand,
  "Expecting comma after expression": wrongOperand,
  "Expecting comma after reg %s": wrongOperand,
  "Expecting comma in %s": wrongOperand,
  "Expecting [ after op-code": wrongOperand,
  "Expecting [ after comma": wrongOperand,
  "Expecting [ in %s": wrongOperand,
  "Expecting ]": wrongOperand,
  "Expecting ] in %s": wrongOperand,
  "Expecting ] or + after %s": wrongOperand,
  "Expecting + or ]": wrongOperand,
  "Expecting + after reg Ra": wrongOperand,
  "Expecting ++ in [Ra++],Rc": wrongOperand,
  "Expecting -- in Rc,[--Ra]": wrongOperand,
  "Expecting Ra or Ra+Rc": wrongOperand,
  "Expecting Rc or Rc+data16": wrongOperand,
  "Expecting either Rc or Rc,[--Ra]": wrongOperand,
  "Unexpected material after op-code": wrongOperand,
  "Unexpected material after operands": wrongOperand,
  "Unexpected material after operand Rc": wrongOperand,
  "Unexpected material after [Ra],Rc": wrongOperand,

  "Expecting expression": wrongOperand,
  "Expecting ')' in expression": wrongOperand,
  "When strings are used in places expecting an integer, the string must be exactly 4 chars long":
    wrongLength,
  "Undefined symbol: %s": undefinedName,
  "Both operands to binary + may not be relative":
    "Expected a number on one side of '+', but both sides are addresses",
  "Operands to binary - are relative to different symbols": notSubtractable,
  "The unary - operator requires operand to be an absolute value": needsNumber,
  "The ~ operator requires its operand to be an absolute value": needsNumber,
  "The %s operator requires operands to be absolute values": needsNumber,
  "Operands to %s must be positive": notPositive,
  "Shift amount must be within 0..31": wrongShift,

  "No legal instructions encountered": "This file has no instructions or data",
  "Attempt to import a symbol which is also defined in this file": ({
    marked,
  }) => ({
    message: `${quoted(marked)} is imported, but this file defines it too`,
  }),
  "Attempt to export a symbol which is not defined in this file: %s":
    notExportable,
  "Call, jump, or branch has an absolute value as an operand": notALabel,

  "Instruction not on aligned address": ({ statement }) =>
    withHint(
      "Expected this instruction at a multiple of 4 bytes, but it is " +
        `${count(statement!.address & 3, "byte")} past one`,
      "'.align' on the line before it skips to the next multiple"
    ),
  "In SETLO, the data exceeds 16 bits in length": halfIgnored,
  "In SETHI, the data appears to be in the form 0x1234 instead of 0x12340000 as expected":
    halfIgnored,
  "Immediate value (%s) exceeds 16-bit limit.": tooLarge,
  "Relative branch offset (%s) exceeds 24-bit limit.": () => ({
    message: "This label is too far away; a jump reaches about 8 million bytes",
  }),
};

export function wordingOf(report: Report, analysis: Analysis): Wording {
  const wording = WORDINGS[report.message];
  return typeof wording === "string"
    ? { message: wording }
    : wording(new Place(report, analysis));
}
