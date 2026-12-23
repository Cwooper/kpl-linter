import type { Fix } from "../shared/fixes";
import { areAlike, closestNames, isSurelyMeant } from "../shared/spelling";
import {
  characterFixes,
  illegalCharacter,
  illegalInString,
  LEXICAL,
  quoted,
} from "../shared/wording";
import type { Analysis } from "./analysis";
import { assemble } from "./assembler/assembler";
import {
  AsmSymbol,
  Base,
  baseOf,
  Expression,
  partsOf,
  Segment,
} from "./assembler/expressions";
import type { Token } from "./assembler/lexer";
import { FORMS, Operation, OPERATIONS } from "./assembler/operations";
import type { Statement } from "./assembler/parser";
import type { Message, Report, Span } from "./assembler/reporting";
import {
  change,
  insert,
  lineEnd,
  lineStart,
  nextLine,
  removeFrom,
  restOfTokens,
  withDirective,
} from "./changes";
import { Element, inExpression, nextElements, NO_LABEL } from "./operands";
import {
  NOT_HERE,
  OTHER_DIRECTIVES,
  OTHER_INSTRUCTIONS,
  RegisterMeant,
  registerMeant,
} from "./otherAssemblers";

export interface Wording {
  /** What is wrong, and maybe a line with a hint. */
  readonly message: string;
  /** Where that is, if it is not the span of the report. */
  readonly span?: Span;
  /** What does as the message says, if it can be done. */
  readonly fixes?: readonly Fix[];
}

/** What may help, and the changes that do that. */
interface Hint {
  readonly text: string;
  readonly fixes: readonly Fix[];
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
  return {
    message: LINE_BREAK,
    span: { start: end, end },
    fixes: [insert(end, "\n", "Add a line break at the end")],
  };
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
function expected(p: Place, what: string, hint?: string | Hint): Wording {
  const before = p.token(-1);
  const after = before ? ` after ${p.described(before)}` : "";
  return withHint(`Expected ${what}${after}, but found ${p.found}`, hint);
}

function withHint(message: string, hint: string | Hint | undefined): Wording {
  const { text, fixes } =
    typeof hint === "object" ? hint : { text: hint, fixes: undefined };
  return { message: text ? `${message}\n${text}` : message, fixes };
}

const hinted = (text: string, ...fixes: Fix[]): Hint => ({ text, fixes });

/**
 * What the assembler makes of a line: whether it has all that it needs, and the
 * first token that is wrong.
 */
function tryLine(line: string): { complete: boolean; wrong?: Token } {
  // Registers in uppercase have an error of their own.
  const written = line
    .slice(0, 500)
    .replace(/\b[RF]\d+\b/g, (register) => register.toLowerCase());
  const { statements, reports } = assemble(`\t.text\n${written}\n`, {
    keepGoing: true,
  });
  return {
    complete: statements.every(({ complete }) => complete),
    wrong: reports.find(({ found }) => found)?.found,
  };
}

function isCorrect(line: string): boolean {
  const { complete, wrong } = tryLine(line);
  return complete && !wrong;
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
  if (/[\u2013\u2014]/.test(char) && !canBeMinus(p)) {
    return withHint(
      `The character '${char}' is not allowed here`,
      hinted(HOW_TO_COMMENT, change(p.report, "!"))
    );
  }
  const message = illegalCharacter(char, p.report.inserted);
  const { source } = p.analysis;
  const fixes = characterFixes(source, source.offsetOf(p.report.start));
  const hint = characterHint(char, p);
  return hint ? withHint(message, hint) : { message, fixes };
}

function characterHint(char: string, p: Place): Hint | undefined {
  const { analysis, report } = p;
  const rest = analysis.restOfLine(report.start).slice(1);
  const comment = hinted(HOW_TO_COMMENT, change(report, "!"));
  /** This one, and the same ones before other operands. */
  const withoutAll = (text: string) => {
    const line = analysis.restOfLine(report.start);
    const edits = [...line.split("!")[0].matchAll(/[#$](?=[\w-])/g)].map(
      ({ index }) => {
        const start = report.start + Buffer.byteLength(line.slice(0, index));
        return { start, end: start + 1, text: "" };
      }
    );
    return hinted(text, { title: `Remove '${char}'`, edits });
  };
  switch (char) {
    case ";":
      if (/^\s*(!|$)/.test(rest)) {
        const remove = change(report, "", "Remove ';'");
        const fix = { ...remove, isForHabit: true };
        return hinted("Lines do not end with ';'", fix);
      } else if (!isCorrect(rest.split(";")[0])) {
        return comment;
      }
      return hinted(
        ONE_PER_LINE,
        change(
          {
            start: analysis.tokens[p.i - 1]?.end ?? report.start,
            end: analysis.tokens[p.i].start,
          },
          /^\s*\w+\s*[:=]/.test(rest) ? "\n" : "\n\t",
          "Put the next one on a line of its own"
        )
      );
    case "#": {
      const define = /^\s*define\s+(\w+)\s+([^!]*[^!\s])/.exec(rest);
      if (define) {
        const end = report.start + 1 + Buffer.byteLength(define[0]);
        const span = { start: report.start, end };
        return hinted(
          HOW_TO_DEFINE,
          change(span, `${define[1]} = ${define[2]}`)
        );
      } else if (/^\s*define\b/.test(rest)) {
        return hinted(HOW_TO_DEFINE);
      }
      return isAtOperand(p)
        ? withoutAll("A value is written without '#'")
        : comment;
    }
    case "$":
      return /^\w/.test(rest)
        ? withoutAll(
            "Registers and numbers are written without '$', as in 'r5' and '5'"
          )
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

/** A dash is as often the start of a comment. */
function canBeMinus(p: Place): boolean {
  const { statement, analysis, report } = p;
  if (!statement || statement.kind === "unknown") {
    return false;
  }
  const before = p.token(-1)?.kind ?? "";
  const after = p.token(0)?.kind ?? "";
  const line = analysis.restOfLine(statement.start);
  const isProse = /^.(\s[^!]*\b|\w+\s+)[a-z]{2}/i.test(
    analysis.restOfLine(report.start)
  );
  return (
    isAtOperand(p) ||
    (before === "register" && p.token(-2)?.kind === "[") ||
    isCorrect(line.replace(/[\u2013\u2014]/g, "-")) ||
    (["integer", "name", ")"].includes(before) &&
      ["integer", "name", "("].includes(after) &&
      !(isProse && p.expected.includes("endOfLine")))
  );
}

function wrongCharacterInString(p: Place): Wording {
  const { inserted, start } = p.report;
  const { source, tokens } = p.analysis;
  const string = tokens.find((t) => t.start <= start && start < t.end);
  const fixes = characterFixes(source, source.offsetOf(start), string);
  if (inserted === "0x09") {
    const message = "A string cannot have a tab in it; write '\\t' instead";
    return { message, fixes };
  }
  const char = String.fromCodePoint(p.marked.codePointAt(0) ?? 0);
  return { message: illegalInString(char, inserted), fixes };
}

function notOneCharacter(p: Place): Wording {
  const { marked } = p;
  // The assembler takes the first of its bytes for the whole character.
  if (marked.charCodeAt(1) > 0x7f) {
    const char = String.fromCodePoint(marked.codePointAt(1)!);
    return { message: illegalCharacter(char, "") };
  }
  if (p.operation?.shape !== "string") {
    return { message: "Single quotes hold one character, as in 'a'" };
  }
  const { start } = p.report;
  const [quote] = /^'[^'"]*'/.exec(p.analysis.restOfLine(start)) ?? [];
  const text = quote && `"${quote.slice(1, -1)}"`;
  const span = { start, end: start + Buffer.byteLength(quote ?? "") };
  return {
    message: LEXICAL["Expecting closing quote in character constant"],
    fixes: text ? [change(span, text)] : [],
  };
}

/** What starts a comment in other languages, if that is what is here. */
function foreignComment(p: Place): Wording | undefined {
  const [before, found] = [p.token(-1), p.token(0)!];
  // In "5 // Five" the first one can be a division.
  const isSecond = before?.kind === "/" && before.end === found.start;
  const { start } = isSecond ? before : found;
  const rest = p.analysis.restOfLine(start);
  const comment = /^(\/\/+|\/\*+|--+(?=\s|$))/.exec(rest);
  if (!comment) {
    return undefined;
  }
  const { length } = comment[1];
  const isBefore = /^\/\*.*?\*\/\s*[^\s!]/.test(rest);
  const edits = [{ start, end: start + length, text: "!" }];
  const close = /\s*\*+\/\s*$/.exec(rest);
  if (close && comment[1].startsWith("/*")) {
    const at = start + Buffer.byteLength(rest.slice(0, close.index));
    edits.push({ start: at, end: at + close[0].length, text: "" });
  }
  return {
    ...withHint(
      `Expected '!' to start a comment, but found '${comment[1]}'`,
      isBefore ? "A comment goes on to the end of the line" : undefined
    ),
    span: { start, end: Math.max(p.report.end, start + length) },
    // Before code, it would become a part of the comment.
    fixes: isBefore ? [] : [{ title: "Change to '!'", edits }],
  };
}

// ------------------------------------------------------- Start of a line

/** At a word that is no op-code. */
function unknownWord(p: Place, token: Token): Wording {
  const { analysis } = p;
  const word = analysis.textOf(token);
  const i = analysis.indexAt(token.start);
  const isAfterLabel = analysis.tokens[i - 1]?.kind === ":";
  const next = analysis.tokens[i + 1];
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
    const names = [...OPERATIONS.keys()].filter((name) => name.startsWith("."));
    return withHint(
      message,
      otherDirective(word.toLowerCase(), i, analysis) ??
        didYouMean(token, misspelled(word, names))
    );
  } else if (isAfterLabel && next.kind === ":") {
    return withHint(
      message,
      hinted(
        "A line can have only one label",
        change(
          { start: analysis.tokens[i - 1].end, end: token.start },
          "\n",
          `Put '${word}:' on a line of its own`
        )
      )
    );
  } else if (/^equ$/i.test(analysis.textOf(next))) {
    return withHint(message, hinted(HOW_TO_DEFINE, change(next, "=")));
  }
  const isAlone = next.kind === "endOfLine" || next.kind === "endOfFile";
  const label = isAfterLabel ? undefined : missingColon(token, next, analysis);
  const other = otherDirective(`.${word.toLowerCase()}`, i, analysis);
  if (next.operation) {
    return withHint(message, label ?? other);
  }
  return withHint(
    message,
    operationMeant(p, token, analysis.restOfLine(token.end), isAlone) ??
      (!isAlone ? other : NOT_HERE.has(word.toLowerCase()) ? undefined : label)
  );
}

/** At a directive of another assembler, by its name in lowercase. */
function otherDirective(
  word: string,
  i: number,
  analysis: Analysis
): Hint | undefined {
  const other = OTHER_DIRECTIVES.get(word);
  if (!other) {
    return undefined;
  }
  const { hint, name } = other;
  const token = analysis.tokens[i];
  const operands = restOfTokens(analysis, i + 1);
  const [first, second, third] = operands;
  if (name === ".align") {
    const removed = removeFrom(analysis, i + 1, "");
    const edits = [...change(token, name).edits, ...removed.edits];
    return hinted(hint, { title: "Change to '.align'", edits });
  } else if (name) {
    const addsZero = word !== ".ascii" && name === ".ascii";
    const title = addsZero
      ? "Change to '.ascii' with a '\\0' at the end"
      : `Change to '${name}'`;
    return hinted(hint, withDirective(analysis, i, name, title, addsZero));
  } else if (
    /^\.(equv?|set|eqv)$/.test(word) &&
    second?.kind === "," &&
    third
  ) {
    const { end } = operands[operands.length - 1];
    const value = analysis.textOf({ start: third.start, end });
    const span = { start: lineStart(analysis, i), end };
    const text = `${analysis.textOf(first)} = ${value}`;
    return hinted(hint, change(span, text));
  } else if (word === ".section" && first?.operation) {
    const { start } = first;
    return hinted(
      hint,
      change({ start: token.start, end: start }, "", "Remove '.section'")
    );
  }
  return hinted(hint);
}

function missingColon(
  token: Token,
  next: Token,
  { assembly, source }: Analysis
): Hint | undefined {
  const word = token.text;
  const { base, imported } = assembly.symbols.get(word) ?? {};
  const isDefined = base !== undefined || imported;
  // Labels start in the first column.  Elsewhere, it may be an instruction that
  // is misspelled beyond recognition.
  const isGuess = source.positionAt(source.offsetOf(token.start)).character > 0;
  if (isDefined || (next.operation && NO_LABEL.has(next.operation.name))) {
    return undefined;
  }
  const name = word.slice(0, 40);
  return name.includes(".")
    ? hinted(
        `A label needs a ':' after it and no '.' in it, as in '${name.replace(
          /\./g,
          "_"
        )}:'`,
        change(token, `${word.replace(/\./g, "_")}:`)
      )
    : hinted(`A label needs a ':' after it, as in '${name}:'`, {
        ...insert(token.end, ":", "Add ':'"),
        isGuess,
      });
}

/** What someone meant who wrote another word, given what is after it. */
function operationMeant(
  p: Place,
  token: Token,
  rest: string,
  isAlone: boolean
): Hint | undefined {
  const word = p.analysis.textOf(token);
  const lowercase = word.toLowerCase();
  if (lowercase === "rte" && isAlone) {
    return hinted(
      "Did you mean 'ret', to return from a call, or 'reti', from an interrupt?",
      change(token, "ret"),
      change(token, "reti")
    );
  }
  const [operands] = rest.split(";");
  const swapped = operands.split("!")[0].split(",").reverse().join(",");
  const isPossible = ({ shape }: Operation) => isAlone === (shape === "none");
  const isExact = ({ name }: Operation) => isCorrect(`${name} ${operands}`);
  /** Whether the operands are right, but maybe too few or too many. */
  const isClose = ({ name }: Operation) => {
    const { complete, wrong } = tryLine(`${name} ${operands}`);
    return complete || !wrong || wrong.kind === "endOfLine";
  };
  const same = OPERATIONS.get(lowercase);
  if (same && isPossible(same)) {
    return didYouMean(token, [same.name]);
  }
  const directive = OPERATIONS.get(`.${lowercase}`);
  if (directive && isPossible(directive) && isClose(directive)) {
    return didYouMean(token, [directive.name]);
  }

  const found = OPERATIONS.get(OTHER_INSTRUCTIONS.get(lowercase) ?? "");
  const other = found && isPossible(found) ? found : undefined;
  if (other && isExact(other)) {
    const hint = didYouMean(token, [other.name])!;
    if (!["arithmetic", "move"].includes(other.shape)) {
      return hint;
    }
    // Only a value cannot be the result in another assembler.
    const isInOrder =
      other.shape === "move" && !isCorrect(`${other.name} ${swapped}`);
    return hinted(
      `${hint.text} The result goes into the last operand`,
      ...(isInOrder ? hint.fixes : [])
    );
  }
  const candidates = [...OPERATIONS.values()].filter(
    (operation) =>
      operation.kind !== "directive" &&
      isPossible(operation) &&
      misspelled(word, [operation.name]).length > 0 &&
      !NOT_HERE.has(lowercase)
  );
  const closest = (isWanted: (operation: Operation) => boolean) => {
    const names = candidates.filter(isWanted).map(({ name }) => name);
    return misspelled(word, names).map((name) => OPERATIONS.get(name)!);
  };
  const exact = closest(isExact);
  if (exact.length && !(other && isClose(other))) {
    return didYouMean(
      token,
      exact.map(({ name }) => name)
    );
  }
  const [meant] = found
    ? [other]
    : [
        ...closest(({ name }) => isCorrect(`${name} ${swapped}`)),
        ...closest(isClose),
        ...closest(() => !OTHER_DIRECTIVES.has(`.${lowercase}`)),
      ];
  if (!meant) {
    return undefined;
  }
  const { text, fixes } = didYouMean(token, [meant.name])!;
  const how = meant.shape === "jump" ? howToJump(meant) : formsOf(meant);
  const inOrder = rewritten(meant, operands.split("!")[0], !!found);
  const after = restOfTokens(p.analysis, p.analysis.indexAt(token.end));
  const span = { start: token.start, end: after[after.length - 1]?.end };
  return hinted(
    `${text} ${how}`,
    ...(inOrder && span.end ? [change(span, inOrder)] : fixes)
  );
}

/**
 * An instruction with operands as others write them, if it is clear which one
 * is which: a value cannot be where the result goes.
 */
function rewritten(
  { name, shape }: Operation,
  operands: string,
  isOther = false
): string | undefined {
  const [first, second, target, ...more] = operands
    .split(",")
    .map((operand) => operand.trim());
  if (!second || more.length || isCorrect(`${name} ${operands}`)) {
    return undefined;
  } else if (target && shape === "arithmetic") {
    const line = `${name}\t${second},${target},${first}`;
    return isOther && isCorrect(line) ? line : undefined;
  } else if (target) {
    const compare = `cmp\t${first},${second}`;
    return AFTER_COMPARE.has(name) &&
      isCorrect(compare) &&
      isCorrect(`${name} ${target}`)
      ? `${compare}\n\t${name}\t${target}`
      : undefined;
  }
  const [, offset = "", base] =
    /^([-\w]*)\s*\(\s*(\w+)\s*\)$/.exec(second) ?? [];
  const address = base && `[${base}${/^0?$/.test(offset) ? "" : `+${offset}`}]`;
  const line = /^(load|store)/.test(shape)
    ? /^load/.test(shape)
      ? `${name}\t${address ?? second},${first}`
      : `${name}\t${first},${address ?? second}`
    : /^(set|setHalf|move)$/.test(shape)
    ? `${name}\t${second},${first}`
    : undefined;
  return line && isCorrect(line) ? line : undefined;
}

/** Stricter than for names: most short words are close to some op-code. */
function misspelled(word: string, names: string[]): string[] {
  const allowed =
    word.length < 3 ? 0 : Math.max(1, Math.floor(word.length / 4));
  return closestNames(word, names, allowed);
}

/** Names the first, but any of them can take the place of what is written. */
function didYouMean(at: Token, names: readonly string[]): Hint | undefined {
  return names.length
    ? hinted(
        `Did you mean '${names[0]}'?`,
        ...names.map((name) => change(at, name))
      )
    : undefined;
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
  let hint: string | Hint | undefined;
  if (token.kind === "register" || token.kind === "floatRegister") {
    if (next === ":") {
      hint = `'${p.marked}' is a register, so it cannot be a label`;
    } else if (next === "=") {
      hint =
        token.kind === "register"
          ? hinted(
              "'mov' and 'set' put a value into a register",
              ...assignment(p, token)
            )
          : "'fload' puts a number from memory into this register";
    }
  } else if (token.kind === "=" && before) {
    hint = hinted(
      "The name of a constant has no ':' after it, as in 'SIZE = 100'",
      change(before, "", "Remove ':'")
    );
  }
  return expected(
    p,
    before ? "an instruction" : "an instruction or a label",
    hint
  );
}

/** For "r1 = 5". */
function assignment({ analysis, i }: Place, register: Token): Fix[] {
  const value = restOfTokens(analysis, i + 2);
  if (!value.length) {
    return [];
  }
  const { end } = value[value.length - 1];
  const name = value[0].kind === "register" ? "mov" : "set";
  const from = analysis.textOf({ start: value[0].start, end });
  const line = `${name}\t${from},${register.text}`;
  const { start } = register;
  const isFirst = start === lineStart(analysis, i);
  return isCorrect(line)
    ? [change({ start, end }, `${isFirst ? "\t" : ""}${line}`)]
    : [];
}

function wrongPeriod(p: Place): Wording {
  const { statement, report } = p;
  if (statement?.kind === "unknown" && statement.start === report.start) {
    return unknownWord(p, statement.token);
  } else if (/^\.\d+(e\d*)?$/i.test(p.marked) && p.token(-1)?.kind !== "real") {
    return floatingPoint(
      p,
      "Missing a digit before the decimal point, as in '0.5'",
      `0${p.marked}`
    );
  }
  const name = p.marked.replace(/\./g, "_");
  const { tokens, assembly } = p.analysis;
  const edits = tokens
    .filter(({ kind, text }) => kind === "name" && text === p.marked)
    .map(({ start, end }) => ({ start, end, text: name }));
  return {
    message: `The name ${quoted(p.marked)} cannot have a '.' in it`,
    // In "r1.r2" it was meant to be a comma.
    fixes:
      assembly.symbols.has(name) || /^[rf]\d+\./.test(p.marked)
        ? []
        : [{ title: `Change to '${name}'`, edits }],
  };
}

// -------------------------------------------------------------- Operands

const DESCRIPTIONS: Record<Element, string> = {
  register: "a register",
  floatRegister: "a floating-point register (f0 to f15)",
  value: "a value",
  label: "a label",
  string: 'a string in "..."',
  constant: "a floating-point number, such as 1.5,",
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
  const wording = expected(p, listed(what, "or"), operandHint(p, found, next));
  return wording.fixes?.length
    ? wording
    : { ...wording, fixes: punctuationFixes(p, found, next) };
}

/** With the comma or the bracket that is missing, or that another one is for. */
function punctuationFixes(
  { analysis, i, written }: Place,
  found: Token,
  next: readonly Element[]
): Fix[] {
  const { tokens } = analysis;
  const before = tokens[i - 1];
  const isLast = /^endOf/.test(found.kind);
  return next.flatMap((element) => {
    if (!/^\W+$/.test(element) || !before) {
      return [];
    } else if (areAlike(analysis.textOf(found), element)) {
      return [change(found, element)];
    }
    const [start, end] =
      element === "[" || element === "+"
        ? [found.start, found.start]
        : [before.end, element === "," && !isLast ? found.start : before.end];
    // What the parentheses are around is not certain.
    const open = written.map(({ kind }) => kind).lastIndexOf("(");
    const isGuess = element === ")" && written.length - open > 2;
    const add = change({ start, end }, element, `Add '${element}'`);
    return [{ ...add, isGuess }];
  });
}

function operandHint(
  p: Place,
  found: Token,
  next: readonly Element[]
): string | Hint | undefined {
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
    return hinted(
      `Registers are written without '%', as in '${analysis.textOf(after)}'`,
      change(found, "", "Remove '%'")
    );
  } else if (
    found.kind === "name" &&
    before?.kind === "integer" &&
    before.end === found.start
  ) {
    const span = { start: before.start, end: found.end };
    const [, digits] = /^([\da-f]{1,8})h$/i.exec(analysis.textOf(span)) ?? [];
    return operation?.shape === "jump"
      ? "A label cannot start with a digit"
      : hinted(
          "A number is decimal, such as 26, or hex, such as 0x1a",
          ...(digits ? [change(span, `0x${digits}`)] : [])
        );
  }
  const register = found.kind === "name" ? registerMeant(text) : undefined;
  if (register && next.includes(register.kind)) {
    return registerHint(register, found);
  } else if (found.operation && next.every((e) => e === "endOfLine")) {
    const span = { start: before!.end, end: found.start };
    const title = `Put '${text}' on a line of its own`;
    return isCorrect(analysis.restOfLine(found.start))
      ? hinted(ONE_PER_LINE, change(span, "\n\t", title))
      : undefined;
  } else if (!operation) {
    return undefined;
  } else if (operation.kind === "directive") {
    return directiveHint(p, operation, found);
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

function registerHint({ hint, name }: RegisterMeant, at: Span): Hint {
  return hinted(hint, ...(name ? [change(at, name)] : []));
}

function directiveHint(
  { analysis, i, statement }: Place,
  { name, shape }: Operation,
  { kind, end }: Token
): string | Hint | undefined {
  if (name === ".align") {
    return hinted(
      "'.align' always goes to a multiple of 4 bytes",
      removeFrom(analysis, i, "Remove what is after '.align'")
    );
  } else if (kind !== "," || shape === "none") {
    return undefined;
  } else if (name === ".skip") {
    return "'.skip' has only the number of bytes";
  }
  const canGoOn = (directive: string) => {
    const { complete, wrong } = tryLine(
      `${directive} ${analysis.restOfLine(end)}`
    );
    return complete && (!wrong || wrong.kind === ",");
  };
  const each = withDirective(
    analysis,
    analysis.indexAt(statement!.start),
    name,
    "Put each on a line of its own"
  );
  if (canGoOn(name)) {
    const what = shape === "symbol" ? "name" : "value";
    return hinted(
      `Each '${name}' has one ${what}; the next one needs its own line`,
      each
    );
  } else if (shape === "string" && canGoOn(".byte")) {
    return hinted("Use '.byte' on the next line for a number", each);
  } else if (/^\.(byte|word)$/.test(name) && canGoOn(".ascii")) {
    return hinted("Use '.ascii' on the next line for a string", each);
  }
  return undefined;
}

function instructionHint(
  p: Place,
  operation: Operation,
  found: Token
): string | Hint | undefined {
  const { analysis } = p;
  const { shape } = operation;
  const start = analysis.indexAt(p.statement!.start);
  const op = analysis.tokens[start];
  const before = p.token(-1);
  const isInMemory = /^(load|store)(Float)?$/.test(shape);
  if (isInMemory || shape === "readUser" || shape === "writeUser") {
    const [after, second] = [p.token(1), p.token(2)];
    const text = analysis.textOf(found);
    const base = analysis.assembly.symbols.get(text)?.base;
    const isAddress = base !== undefined && base !== "absolute";
    if (
      found.kind === "-" &&
      before?.kind === "register" &&
      p.token(-2)?.kind === "[" &&
      (after?.kind === "integer" || after?.kind === "name")
    ) {
      const [base, offset] = [before, after].map((t) => analysis.textOf(t));
      return hinted(
        `A negative offset is written as in '[${base}+-${offset}]'`,
        change(found, "+-")
      );
    } else if (
      (found.kind === "integer" || (found.kind === "name" && !isAddress)) &&
      (after?.kind === "(" || after?.kind === "[") &&
      second?.kind === "register"
    ) {
      const [offset, base] = [found, second].map((t) => analysis.textOf(t));
      const close = p.token(3);
      const address = `[${base}${offset === "0" ? "" : `+${offset}`}]`;
      return hinted(
        `An address with an offset is written as in '[${base}+${offset}]'`,
        ...(close?.kind === ")" || close?.kind === "]"
          ? [change({ start: found.start, end: close.end }, address)]
          : [])
      );
    } else if (
      isInMemory &&
      found.kind === "name" &&
      !registerMeant(text) &&
      (before?.kind === "[" || p.expected.includes("["))
    ) {
      const register = unusedRegister(p);
      return (
        "The address has to be in a register; " +
        `if ${register} is free, 'set ${text},${register}' puts it there`
      );
    }
  } else if (shape === "move" && found.kind === "[") {
    // In some assemblers, the operands go the other way around.
    const use = (name: string) => ({ ...change(op, name), isGuess: true });
    return p.written.length === 0
      ? hinted("Use 'load' to read memory", use("load"))
      : hinted("Use 'store' to write memory", use("store"));
  } else if (
    shape === "set" &&
    found.kind === "register" &&
    p.token(2)?.kind === "register"
  ) {
    return hinted(COPY_REGISTER, change(op, "mov"));
  } else if (shape === "jump" && found.kind === ",") {
    const operands = restOfTokens(analysis, start + 1);
    const { end } = operands[operands.length - 1];
    const written = { start: operands[0].start, end };
    const line = rewritten(operation, analysis.textOf(written));
    return hinted(
      howToJump(operation),
      ...(line ? [change({ start: op.start, end }, line)] : [])
    );
  }
  return undefined;
}

const COPY_REGISTER = "Use 'mov' to copy a register";

const AFTER_COMPARE = new Set(["be", "bne", "bl", "ble", "bg", "bge"]);

function howToJump({ name }: Operation): string {
  const compares = AFTER_COMPARE.has(name)
    ? ", and uses the result of an earlier 'cmp'"
    : "";
  return `'${name}' has one operand, where to jump${compares}`;
}

/** One that the line does not name. */
function unusedRegister({ analysis, statement }: Place): string {
  const { tokens } = analysis;
  const { start, end } = statement!;
  const used = tokens
    .slice(analysis.indexAt(start), analysis.indexAt(end))
    .map((token) => analysis.textOf(token));
  return ["r1", "r2", "r3"].find((name) => !used.includes(name)) ?? "r4";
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
  const { analysis, operation, statement } = p;
  const name = operation?.name ?? "";
  const hint =
    /^\.(byte|word)$/.test(name) && !p.written.length
      ? hinted(
          "Use '.ascii' for the characters of a string",
          withDirective(
            analysis,
            analysis.indexAt(statement!.start),
            name,
            "Change to '.ascii'"
          )
        )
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
  const start = lineStart(p.analysis, p.analysis.indexAt(p.report.start));
  const names = isAnywhere
    ? [".text", ".data", ".bss"]
    : operation.kind === "directive"
    ? [".data", ".text"]
    : [".text"];
  return {
    fixes: names.map((n) => insert(start, `\t${n}\n`, `Add '${n}' before it`)),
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

function labelBefore({ analysis, report }: Place): Wording {
  const label = analysis.indexAt(report.start);
  const { tokens } = analysis;
  const [name, operation] = [tokens[label], tokens[label + 2]];
  const end = tokens[lineEnd(analysis, label)];
  const text = `${analysis.textOf(name)}:`;
  return withHint(
    `A label cannot be on the same line as '${report.inserted}'`,
    hinted("Put it on a line of its own after this one", {
      title: `Put '${text}' on the next line`,
      edits: [
        { start: name.start, end: operation.start, text: "\t" },
        { start: end.start, end: end.start, text: `\n${text}` },
      ],
    })
  );
}

function notAligned(p: Place): Wording {
  const { analysis, statement } = p;
  const { statements } = analysis.assembly;
  let i = statements.indexOf(statement!);
  while (statements[i - 1]?.kind === "label") {
    i--;
  }
  const at = lineStart(analysis, analysis.indexAt(statements[i].start));
  return withHint(
    "Expected this instruction at a multiple of 4 bytes, but it is " +
      `${count(statement!.address & 3, "byte")} past one`,
    hinted(
      "Put '.align' after the data before it, above any label",
      insert(at, "\t.align\n", "Add '.align'")
    )
  );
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
    return noValueYet(p, name);
  }
  return withHint(`${quoted(name)} is not defined`, nameMeant(p, name));
}

function nameMeant(p: Place, name: string): string | Hint | undefined {
  const { analysis, operation, statement, written } = p;
  const register = registerMeant(name);
  if (register) {
    const { kind, hint } = register;
    const change = registerHint(register, p.report);
    const canBeHere =
      operation && nextElements(operation.shape, written).includes(kind);
    const hasNumber = /\d/.test(name);
    const after = operation
      ? nextElements(operation.shape, [...written, { ...p.token(0)!, kind }])
      : [];
    const next = p.token(1)!.kind;
    if (
      (canBeHere || !hasNumber) &&
      after.includes(next === "endOfFile" ? "endOfLine" : (next as Element))
    ) {
      return change;
    } else if (canBeHere && p.token(-1)?.kind === "+") {
      return `${formsOf(operation)}. ${hint}`;
    } else if (
      operation?.shape === "set" &&
      kind === "register" &&
      !written.length
    ) {
      return `${COPY_REGISTER}. ${hint}`;
    } else if (hasNumber) {
      return "A register cannot be here";
    }
  }
  const { symbols } = analysis.assembly;
  // If it were imported, it would be relative to itself.
  const itself = symbols.get(name)!;
  const possible = possibleBases(p, itself);
  const isKnown = ({ base, imported, definition }: AsmSymbol) =>
    (base !== undefined || imported) &&
    possible.has(base ?? itself) &&
    // It needs the value at once.
    (operation?.name !== ".skip" || definition!.start < statement!.start);
  const known = [...symbols.values()].filter(isKnown);
  const meant = closestNames(
    name,
    known.map((symbol) => symbol.name)
  );
  const change = changedName(itself, meant);
  if (!possible.has(itself)) {
    return change;
  }
  const fix = importOf(name, analysis);
  return change
    ? { ...change, fixes: [...change.fixes, { ...fix, isFallback: true }] }
    : hinted(
        `If it is in another file, add '.import ${name.slice(0, 40)}'`,
        fix
      );
}

/** In every place, since the name is wrong in each. */
function changedName(
  symbol: AsmSymbol,
  names: readonly string[]
): Hint | undefined {
  const [first] = names;
  const wrong = symbol.references.filter(({ role }) => role !== "unknown");
  const places = wrong.length > 1 ? ` in ${wrong.length} places` : "";
  return first === undefined
    ? undefined
    : hinted(
        `Did you mean '${first}'?`,
        ...names.map((name) => ({
          title: `Change to '${name}'${places}`,
          group: `Change to '${name}'`,
          edits: wrong.map(({ start, end }) => ({ start, end, text: name })),
          isGuess: !isSurelyMeant(symbol.name, name),
        }))
      );
}

function importOf(name: string, analysis: Analysis): Fix {
  const at = importPlaces.get(analysis) ?? placeForImports(analysis);
  importPlaces.set(analysis, at);
  const title = `Add '.import ${name}'`;
  const fix = insert(at, `\t.import\t${name}\n`, title);
  return { ...fix, isGuess: true, imports: name };
}

const importPlaces = new WeakMap<Analysis, number>();

/** Below the last of them, or else above the first statement. */
function placeForImports(analysis: Analysis): number {
  const { statements } = analysis.assembly;
  const others = statements.filter(({ operation }) =>
    /^\.(im|ex)port$/.test(operation?.name ?? "")
  );
  const last = others[others.length - 1];
  return last
    ? nextLine(analysis, analysis.indexAt(last.start))
    : lineStart(analysis, analysis.indexAt(statements[0].start));
}

/** What the name that a report is about can be relative to, where it is. */
function possibleBases(
  { statement, operation, report }: Place,
  imported: AsmSymbol
): ReadonlySet<Base> {
  const { expression, limit } = statement!;
  const isAround = ({ start, end }: Expression) =>
    start <= report.start && report.end <= end;
  const outwards = partsOf(expression).filter(isAround).reverse();
  const isPossible = (own: Base) => {
    let base: Base | undefined = own;
    for (const part of outwards) {
      if (base === undefined) {
        return false;
      } else if (part.kind === "unary") {
        base = part.operator === "+" ? base : baseOf("*", base, "absolute");
      } else if (part.kind === "binary") {
        const { operator, left, right } = part;
        base = isAround(left)
          ? baseOf(operator, base, right.base ?? "absolute")
          : baseOf(operator, left.base ?? "absolute", base);
      }
    }
    return operation?.name === ".skip"
      ? base === "absolute"
      : base !== undefined && !(limit === 24 && base === "absolute");
  };
  const all: Base[] = ["absolute", ".text", ".data", ".bss", imported];
  return new Set(all.filter(isPossible));
}

/** Only .skip needs its value while the lines are read. */
function noValueYet(p: Place, name: string): Wording {
  const { expression } = p.statement!;
  const { isCut, assembly } = p.analysis;
  const { base, imported } = assembly.symbols.get(name) ?? {};
  // It can be defined in the part that is not checked, or nowhere.
  const isUnknown = isCut && !base && !imported;
  if (
    expression?.kind === "symbol" &&
    !isUnknown &&
    (imported || base !== "absolute")
  ) {
    return {
      message: `Expected a number of bytes after '.skip', but ${quoted(
        name
      )} is an address`,
    };
  }
  return {
    message: `'.skip' needs a value that is known on this line, but ${quoted(
      name
    )} ${isUnknown ? "has none here" : "only gets one later"}`,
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
  const meant = closestNames(
    name,
    defined.map((symbol) => symbol.name)
  );
  const exported = symbols.get(name)!;
  const [label] = meant.map((other) => symbols.get(other)!);
  const hint = changedName(exported, meant);
  const fixes = [...(hint?.fixes ?? [])];
  if (meant.length === 1 && !label.exported) {
    const [fix] = changedName(label, [name])!.fixes;
    const title = fix.title.replace("to", `'${label.name}' to`);
    // Either can be misspelled, but rather the one that is there less often.
    const isRather = label.references.length < exported.references.length;
    fixes.splice(isRather ? 0 : 1, 0, { ...fix, title });
  }
  return withHint(
    `${quoted(name)} is exported, but this file does not define it`,
    hint && { ...hint, fixes: fixes.map((f) => ({ ...f, isGuess: true })) }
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
  const { expression, token } = p.statement!;
  const value = expression?.value ?? 0;
  // The other half may be set on the next line.
  const both = hinted("Use 'set' for all 32 bits", {
    ...change(token, "set"),
    isGuess: true,
  });
  const shifted = hex(value << 16, 8);
  if (p.operation?.name === "setlo") {
    return withHint(
      `'setlo' uses only the lower 16 bits of this value, ${hex(
        value & 0xffff,
        4
      )}`,
      both
    );
  }
  return withHint(
    `'sethi' uses only the upper 16 bits of this value, ${hex(
      value >>> 16,
      4
    )}`,
    value >>> 16 === 0
      ? hinted(`Did you mean ${shifted}?`, change(expression!, shifted))
      : both
  );
}

function tooLarge(p: Place): Wording {
  const value = numberIn(p.statement!.expression!, p);
  return withHint(
    `Expected a value that fits in 16 bits (-32768 to 32767), but found ${value}`,
    p.operation?.name === "mov"
      ? hinted(
          "Use 'set' for a larger value",
          change(p.statement!.token, "set")
        )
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

function tooLargeNumber(p: Place): Wording {
  const [second, before] = [p.token(-2), p.token(-1)];
  const isAfterValue =
    second && ["integer", "name", "string", ")"].includes(second.kind);
  return withHint(
    "This number is too large; the largest is 2147483647",
    p.marked === "2147483648" && before?.kind === "-" && !isAfterValue
      ? hinted(
          "Write -2147483648 as 0x80000000",
          change({ start: before.start, end: p.report.end }, "0x80000000")
        )
      : undefined
  );
}

/** Only one directive takes these, so elsewhere no digit helps. */
function floatingPoint(p: Place, message: string, meant?: string): Wording {
  return p.operation?.shape === "floatConstant"
    ? { message, fixes: meant ? [change(p.report, meant)] : [] }
    : { message: "Only '.double' can have a floating-point number" };
}

function unclosed({ analysis, report }: Place): Wording {
  const { start } = report;
  const text = analysis.restOfLine(start).trimEnd();
  const end = start + Buffer.byteLength(text);
  return {
    message: "This string has no closing '\"'",
    // A "!" may start a comment.
    fixes: /\s!|[^\\](\\\\)*\\$/.test(text)
      ? []
      : [insert(end, '"', "Add '\"' at the end")],
  };
}

const HEX_DIGITS = "Missing two hex digits after '\\x'";
const ESCAPED = "Missing a character after '\\'";

/** By the words of the assembler, so that the compiler checks for each. */
const WORDINGS: Record<Message, string | ((place: Place) => Wording)> = {
  ...LEXICAL,
  "End-of-file encountered within a comment": noLineBreak,
  "End-of-line (%s) encountered within a string": unclosed,
  "EOF encountered within a string": unclosed,
  "Illegal character %s in string ignored": wrongCharacterInString,
  "Maximum string length exceeded": ({ marked }) => ({
    message: marked.startsWith('"')
      ? "A string can have at most 200 characters"
      : "A name can have at most 200 characters",
  }),
  "Unexpected period within identifier": wrongPeriod,
  "Expecting closing quote in character constant": notOneCharacter,
  "At least one digit is required after decimal": (p) =>
    floatingPoint(
      p,
      "Missing a digit after the decimal point, as in '1.0'",
      p.marked.replace(".", ".0")
    ),
  "Expecting exponent numerals": (p) =>
    floatingPoint(p, LEXICAL["Expecting exponent numerals"]),
  "Integer out of range (0..2147483647); use 0x80000000 for -2147483648":
    tooLargeNumber,
  "A lone %s is not a valid token": ({ report }) => {
    const { inserted } = report;
    const operators = inserted === "<" ? ["<<"] : [">>", ">>>"];
    const names = operators.map((operator) => `'${operator}'`);
    return {
      message: `Expected ${listed(names, "or")}, but found '${inserted}'`,
      fixes: operators.map((operator) => change(report, operator)),
    };
  },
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
  "A label is not allowed on %s": labelBefore,
  "%s takes no operands": wrongOperand,
  "Expecting string after .ascii": wrongOperand,
  "Expecting a floating point constant": wrongOperand,
  "Expecting symbol after %s": wrongOperand,
  ".skip expression may not use symbols defined after it": (p) =>
    noValueYet(p, p.marked),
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

  "Instruction not on aligned address": notAligned,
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
