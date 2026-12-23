import type { Edit, Fix } from "../shared/fixes";
import { areAlike } from "../shared/spelling";
import { Expression, SendExpr } from "./compiler/ast";
import { initScanner } from "./compiler/lexer";
import { parseExpr, parseExpr0 } from "./compiler/parser";
import { CompilerStopped } from "./compiler/reporting";
import { resetState } from "./compiler/state";
import { Op } from "./compiler/symbols";
import { Block, SourceTokens } from "./sourceTokens";

// The changes that the messages suggest.  All offsets are in the compiler's
// bytes, and places are those of tokens.

export interface FileEdit extends Edit {
  readonly file: string;
}

export interface KplFix extends Fix<FileEdit> {
  /** The edits only take the "\r" out of each line end. */
  readonly isForLineEnds?: boolean;
}

export function changeText(
  { file }: SourceTokens,
  start: number,
  end: number,
  text: string,
  title: string
): KplFix {
  return { title, edits: [{ file, start, end, text }] };
}

/** For the tokens from one to another. */
export function change(
  source: SourceTokens,
  from: number,
  to: number,
  text: string,
  title = `Change to '${text}'`
): KplFix {
  const { start } = source.tokens[from];
  return changeText(source, start, source.tokens[to].end, text, title);
}

export function addBefore(
  source: SourceTokens,
  i: number,
  text: string,
  title = `Add '${text.trim()}'`
): KplFix {
  const at = source.tokens[i]?.start ?? source.text.length;
  return changeText(source, at, at, text, title);
}

export function addAfter(
  source: SourceTokens,
  i: number,
  text: string,
  title = `Add '${text.trim()}'`
): KplFix {
  const { end } = source.tokens[i];
  return changeText(source, end, end, text, title);
}

/** With the space next to them, and with the line if nothing else is on it. */
export function remove(
  source: SourceTokens,
  from: number,
  to: number,
  title = `Remove '${source.textAt(from)}'`
): KplFix {
  const { text, tokens } = source;
  let { start } = tokens[from];
  let { end } = tokens[to];
  if (source.startsLine(from) && source.startsLine(to + 1)) {
    const rest = /^[^\n]*/.exec(text.slice(end))![0];
    if (!rest.trim()) {
      start = lineStartOf(source, from);
      end = Math.min(end + rest.length + 1, text.length);
    }
  } else if (source.startsLine(from)) {
    end = tokens[to + 1].start;
  } else if (source.startsLine(to + 1) || /[\s,;)\]}]/.test(text[end])) {
    start = tokens[from - 1].end;
  }
  return changeText(source, start, end, "", title);
}

/** Below the line that a token ends on. */
export function addBelow(
  source: SourceTokens,
  i: number,
  text: string,
  title: string
): KplFix {
  const lineEnd = source.text.indexOf("\n", source.tokens[i].end);
  const at = lineEnd < 0 ? source.text.length : lineEnd;
  return changeText(source, at, at, `\n${text}`, title);
}

function lineStartOf({ text, tokens }: SourceTokens, i: number): number {
  return text.lastIndexOf("\n", tokens[i].start - 1) + 1;
}

/** The white space at the start of the line of a token. */
export function indentOf(source: SourceTokens, i: number): string {
  return /^[ \t]*/.exec(source.text.slice(lineStartOf(source, i)))![0];
}

/** The place of the next token of a kind; the end of the file if none is. */
export function next(source: SourceTokens, i: number, type: Op): number {
  while (i < source.tokens.length && source.type(i) !== type) {
    i++;
  }
  return i;
}

// ------------------------------------------------- What tokens belong together

const BASIC_TYPES = new Set([
  ...[Op.INT, Op.CHAR, Op.BOOL, Op.DOUBLE, Op.VOID, Op.ANY_TYPE],
]);

const CLOSERS: Record<string, string | undefined> = {
  "(": ")",
  "[": "]",
  "{": "}",
};

/** The place of the parenthesis or bracket that closes the one at a place. */
function closerOf(source: SourceTokens, i: number): number | undefined {
  let depth = 0;
  for (; i < source.tokens.length; i++) {
    const text = source.textAt(i);
    if (CLOSERS[text]) {
      depth++;
    } else if (/^[)\]}]$/.test(text) && --depth === 0) {
      return i;
    }
  }
  return undefined;
}

/** The last token of a type that starts at a place, if it is complete. */
export function typeEnd(source: SourceTokens, i: number): number | undefined {
  const type = source.type(i);
  if (BASIC_TYPES.has(type)) {
    return i;
  } else if (type === Op.ID) {
    return source.textAt(i + 1) === "[" ? closerOf(source, i + 1) : i;
  } else if (type === Op.PTR) {
    return source.type(i + 1) === Op.TO ? typeEnd(source, i + 2) : undefined;
  } else if (type === Op.ARRAY) {
    const size = source.textAt(i + 1) === "[" ? closerOf(source, i + 1) : i;
    return size !== undefined && source.type(size + 1) === Op.OF
      ? typeEnd(source, size + 2)
      : undefined;
  } else if (type === Op.RECORD) {
    const end = next(source, i, Op.END_RECORD);
    return end < source.tokens.length ? end : undefined;
  } else if (type === Op.FUNCTION && source.textAt(i + 1) === "(") {
    return withResult(source, closerOf(source, i + 1));
  }
  return undefined;
}

function withResult(
  source: SourceTokens,
  end: number | undefined
): number | undefined {
  return end !== undefined && source.type(end + 1) === Op.RETURNS
    ? typeEnd(source, end + 2)
    : end;
}

/**
 * The place after a "returns" and its type, or else the same place.  A type
 * that is not finished ends with its line.
 */
export function endOfResult(source: SourceTokens, i: number): number {
  return source.type(i) === Op.RETURNS
    ? (typeEnd(source, i + 1) ?? source.lineEnd(i)) + 1
    : i;
}

/**
 * The first and last token of the heading of a routine or a prototype, given
 * its name, without the words "function" and "method".
 */
export function headingAt(
  source: SourceTokens,
  name: number
): { start: number; end: number } | undefined {
  const isOperator = [Op.INFIX, Op.PREFIX].includes(source.type(name - 1));
  let end: number | undefined;
  if (source.textAt(name + 1) === ":") {
    for (let i = name; source.textAt(i + 1) === ":"; i = end + 1) {
      end = closerOf(source, i + 2);
      if (end === undefined) {
        return undefined;
      }
    }
  } else {
    end =
      source.textAt(name + 1) === "(" ? closerOf(source, name + 1) : undefined;
  }
  end = withResult(source, end);
  return end === undefined
    ? undefined
    : { start: isOperator ? name - 1 : name, end };
}

/**
 * The expression that starts at a place, and its last token, as the compiler
 * reads it: over line breaks, but not into a statement behind it on the line.
 * Undefined if there is an error in it.
 */
function expressionAt(
  source: SourceTokens,
  from: number,
  parse = parseExpr
): { expression: Expression; end: number } | undefined {
  const { file, text, tokens } = source;
  if (from >= tokens.length) {
    return undefined;
  }
  const { start } = tokens[from];
  const state = resetState();
  try {
    initScanner(file, text.slice(start));
    const expression = parse("");
    return state.reports.some(({ kind }) => kind === "syntax")
      ? undefined
      : { expression, end: source.firstFrom(start + state.token.start) - 1 };
  } catch (e) {
    if (!(e instanceof CompilerStopped) && !(e instanceof RangeError)) {
      throw e;
    }
    return undefined;
  }
}

// -------------------------------------------------------------------- Ends

/** What a block consists of, which is level with its start and end. */
const PARTS = new Set([
  ...[Op.ELSE, Op.ELSE_IF, Op.CASE, Op.DEFAULT, Op.CATCH, Op.SUPER_CLASS],
  ...[Op.IMPLEMENTS, Op.FIELDS, Op.METHODS, Op.EXTENDS, Op.MESSAGES, Op.VAR],
]);

/**
 * Adds what ends a block before the token at which it is missed.  If the
 * indentation says that the block ends earlier, that is the other place.
 */
export function endFixes(
  source: SourceTokens,
  i: number,
  { at, closer }: Block
): KplFix[] {
  if (closer === "until") {
    return []; // It needs a condition.
  } else if (!source.startsLine(i)) {
    return [addBefore(source, i, `${closer} `)];
  }
  const indent = indentOf(source, at);
  const isLeft = (n: number) => indentOf(source, n).length <= indent.length;
  const lines = Array.from({ length: i - at - 1 }, (_, n) => at + 1 + n).filter(
    (n) => source.startsLine(n) && !PARTS.has(source.type(n))
  );
  const end =
    lines.length && !isLeft(lines[0]) ? lines.find(isLeft) : undefined;
  const add = (before: number, title: string) =>
    addBelow(source, before - 1, indent + closer, title);
  if (end === undefined) {
    return [add(i, `Add '${closer}'`)];
  }
  return [end, i].map((n) => {
    const { tokens, text } = source;
    const line = text.slice(0, tokens[n - 1].end).split("\n").length;
    return add(n, `Add '${closer}' below line ${line}`);
  });
}

/** At a "{" around the statements of a block, as in C. */
export function braceFixes(source: SourceTokens, i: number): KplFix[] {
  const closer = source.innermostBlock(i)?.closer;
  const edits: FileEdit[] = [];
  let open = i;
  for (;;) {
    const close = closerOf(source, open);
    if (!closer || closer === "until" || close === undefined) {
      return [];
    }
    edits.push(...remove(source, open, open).edits);
    const type = source.type(close + 1);
    if (type !== Op.ELSE && type !== Op.ELSE_IF) {
      edits.push(...change(source, close, close, closer).edits);
      return [
        { title: `Change '{' and '}' to '${closer}'`, edits, isForHabit: true },
      ];
    }
    edits.push(...remove(source, close, close).edits);
    let at = close + 2;
    if (source.type(at) === Op.IF) {
      edits.push(...change(source, close + 1, at, "elseIf").edits);
      at++;
    }
    open = source.textAt(at) === "(" ? (closerOf(source, at) ?? at) + 1 : at;
    if (source.textAt(open) !== "{") {
      return [];
    }
  }
}

// ------------------------------------------------------------- Declarations

export interface Declaration {
  readonly names: string;
  readonly type: string;
  /** Its tokens, without the value. */
  readonly from: number;
  readonly to: number;
}

/** "x, y: int" at a place. */
export function declarationAt(
  source: SourceTokens,
  from: number
): Declaration | undefined {
  const colon = next(source, from, Op.COLON);
  const to = typeEnd(source, colon + 1);
  return to === undefined || source.type(from) !== Op.ID
    ? undefined
    : {
        names: source.written(from, colon - 1),
        type: source.written(colon + 1, to),
        ...{ from, to },
      };
}

/**
 * Declares a variable where a function does that, which is only at its start.
 * Its first value stays where it is, since it may need what is before it.
 */
export function declareFixes(
  source: SourceTokens,
  { names, type, from, to }: Declaration
): KplFix[] {
  const routine = source.routineAt(from);
  const heading = routine && headingAt(source, routine.start + 1);
  const hasValue = source.textAt(to + 1) === "=";
  const text = `${names}: ${type}`;
  if (!heading || (hasValue && names.includes(","))) {
    return [];
  }
  const first = heading.end + 1;
  if (first === from) {
    return [change(source, from, to, `var ${text}`)];
  } else if (!source.startsLine(from)) {
    return [];
  }
  const title = `Move '${text}' to the start of the ${source.textAt(
    routine.start
  )}`;
  const old = hasValue
    ? change(source, from, to, names)
    : remove(source, from, to);
  if (source.type(first) !== Op.VAR) {
    const indent = source.startsLine(first)
      ? indentOf(source, first)
      : `${indentOf(source, routine.start)}  `;
    const added = addBelow(source, heading.end, `${indent}var ${text}`, title);
    return [{ title, edits: [...added.edits, ...old.edits] }];
  }
  const { start } = source.tokens[first + 1];
  const column = start - lineStartOf(source, first + 1);
  const added = addBefore(source, first + 1, `${text}\n${" ".repeat(column)}`);
  return [{ title, edits: [...added.edits, ...old.edits] }];
}

/** The last token of a declaration with its value, given that of its type. */
function valueEnd(source: SourceTokens, to: number): number | undefined {
  return source.textAt(to + 1) === "="
    ? expressionAt(source, to + 2, parseExpr0)?.end
    : to;
}

/** At a "var" after the first one. */
export function secondVar(source: SourceTokens, i: number): KplFix[] {
  const routine = source.routineAt(i);
  const heading = routine && headingAt(source, routine.start + 1);
  let at = heading ? heading.end + 2 : i;
  while (at < i) {
    const { to } = declarationAt(source, at) ?? { to: i };
    at = (valueEnd(source, to) ?? i) + 1;
  }
  if (at === i) {
    // The names stay in their column.
    return [change(source, i, i, "   ", "Remove 'var'")];
  }
  const declaration = declarationAt(source, i + 1);
  return declaration ? declareFixes(source, { ...declaration, from: i }) : [];
}

/** Takes the declaration of one name away. */
export function removeVariable(source: SourceTokens, i: number): KplFix[] {
  const title = `Remove '${source.textAt(i)}'`;
  const { tokens } = source;
  const isInList = (n: number) => source.textAt(n) === ",";
  if (isInList(i + 1)) {
    const { start } = tokens[i];
    return [changeText(source, start, tokens[i + 2].start, "", title)];
  } else if (isInList(i - 1)) {
    return [remove(source, i - 1, i, title)];
  }
  const to = declarationAt(source, i)?.to;
  const end = to === undefined ? to : valueEnd(source, to);
  if (
    to === undefined ||
    end === undefined ||
    // A call may do more than give a value.
    source.tokens.slice(to, end + 1).some(({ type }) => type === Op.L_PAREN)
  ) {
    return [];
  }
  const isFirst = source.type(i - 1) === Op.VAR;
  const hasMore =
    source.type(end + 1) === Op.ID &&
    [":", ","].includes(source.textAt(end + 2));
  return isFirst && hasMore
    ? [changeText(source, tokens[i].start, tokens[end + 1].start, "", title)]
    : [remove(source, isFirst ? i - 1 : i, end, title)];
}

// ------------------------------------------------------------- Expressions

/** The first token of the variable that ends before a place. */
function variableBefore(source: SourceTokens, i: number): number | undefined {
  let at = i - 1;
  for (;;) {
    if (source.textAt(at) === "]") {
      let depth = 0;
      do {
        const text = source.textAt(at);
        depth += text === "]" ? 1 : text === "[" ? -1 : 0;
        if (at < 0 || text === "(") {
          return undefined; // It would be called twice.
        }
        at--;
      } while (depth);
    }
    if (source.type(at) !== Op.ID) {
      return undefined;
    } else if (source.textAt(at - 1) !== ".") {
      return at;
    }
    at -= 2;
  }
}

/** At a "++" behind a variable. */
export function incrementFixes(source: SourceTokens, i: number): KplFix[] {
  const from = variableBefore(source, i);
  if (from === undefined) {
    return [];
  }
  const variable = source.written(from, i - 1);
  const title = `Change to '${variable} = ${variable} + 1'`;
  return [toAssignment(source, i, `${variable} + 1`, title)];
}

/** Changes only the operator, so that what is around it stays as it is. */
function toAssignment(
  source: SourceTokens,
  i: number,
  value: string,
  title: string
): KplFix {
  const space = source.spaceBefore(i) ? "" : " ";
  return change(source, i, i, `${space}= ${value}`, title);
}

/** At an operator such as "+=". */
function compoundFixes(source: SourceTokens, i: number): KplFix[] {
  const from = variableBefore(source, i);
  const found = expressionAt(source, i + 1);
  if (from === undefined || !found) {
    return [];
  }
  const { expression, end } = found;
  const variable = source.written(from, i - 1);
  const [operator] = source.textAt(i);
  const value = source.written(i + 1, end).replace(/\s+/g, " ");
  const isWhole =
    bindsTighter(expression, operator) ||
    (source.textAt(i + 1) === "(" && closerOf(source, i + 1) === end);
  const title = `Change to '${variable} = ${variable} ${operator} ${
    isWhole ? value : `(${value})`
  }'`;
  const space = source.spaceBefore(i + 1) ? "" : " ";
  const start = `${variable} ${operator}${space}`;
  const { edits } = toAssignment(source, i, start, title);
  const parentheses = [
    ...addBefore(source, i + 1, "(").edits,
    ...addAfter(source, end, ")").edits,
  ];
  return [{ title, edits: isWhole ? edits : [...edits, ...parentheses] }];
}

/** Whether an expression can follow an operator without parentheses. */
function bindsTighter(expression: Expression, operator: string): boolean {
  if (expression.op !== Op.SEND_EXPR) {
    return true;
  }
  const { kind, selector } = expression as SendExpr;
  return kind === Op.INFIX
    ? /^[-+]$/.test(operator) && /^[*/%]$/.test(selector)
    : kind !== Op.KEYWORD;
}

const HERE = new Map([
  ["and", "&&"],
  ["or", "||"],
  ["elif", "elseIf"],
  ["elsif", "elseIf"],
]);

/** All in the file: the parser takes most for operators, and says nothing. */
function commentFix(source: SourceTokens): KplFix {
  const { file, tokens } = source;
  const edits: FileEdit[] = [];
  let line = -1;
  tokens.forEach(({ start, end }, i) => {
    if (source.textAt(i) === "//" && source.lineStart(i) !== line) {
      line = source.lineStart(i);
      edits.push({ file, start, end, text: "--" });
    }
  });
  const places = edits.length > 1 ? ` in ${edits.length} places` : "";
  return { title: `Change to '--'${places}`, edits };
}

/** At something that other languages have, but not KPL. */
export function notKplFixes(source: SourceTokens, i: number): KplFix[] {
  const text = source.textAt(i);
  const here = HERE.get(text);
  if (text === "//") {
    return [commentFix(source)];
  } else if (here) {
    return [change(source, i, i, here)];
  } else if (text === "then") {
    return [remove(source, i, i)];
  } else if (text === "++") {
    return incrementFixes(source, i);
  }
  return /^[-+*/]=$/.test(text) ? compoundFixes(source, i) : [];
}

const KEYWORDS_BEFORE = new Set([Op.IF, Op.ELSE_IF, Op.WHILE, Op.UNTIL]);

/** Between the parts of a type or of a "for" loop. */
const LINKS = new Set([Op.TO, Op.OF, Op.BY, Op.UNTIL]);

/** How many more "(" than ")" there are from one token to another. */
function depthOf(source: SourceTokens, from: number, to: number): number {
  let depth = 0;
  for (let i = from; i <= to; i++) {
    const text = source.textAt(i);
    depth += text === "(" ? 1 : text === ")" ? -1 : 0;
  }
  return depth;
}

/** Adds the ")" or "]" that is missing before a token. */
function closeFixes(source: SourceTokens, i: number, text: string): KplFix[] {
  let depth = 0;
  let hasOperator = false;
  let open = i - 1;
  for (; open >= 0; open--) {
    const other = source.textAt(open);
    if (/^[)\]}]$/.test(other)) {
      depth++;
    } else if (/^[([{]$/.test(other) && --depth < 0) {
      break;
    }
    hasOperator ||= source.type(open) === Op.OPERATOR;
  }
  if (
    CLOSERS[source.textAt(open)] !== text ||
    (!source.startsLine(i) && depthOf(source, i, source.lineEnd(i)) < 0)
  ) {
    return []; // Or what is missing is not this one, but what it would close.
  }
  const add = (at: number): KplFix => ({
    ...addAfter(source, at, text),
    // It may be around less.
    isGuess: hasOperator && !KEYWORDS_BEFORE.has(source.type(open - 1)),
  });
  const lineEnd = Math.min(source.lineEnd(open), i - 1);
  if (lineEnd === i - 1) {
    return [add(lineEnd)];
  }
  const line = source.text
    .slice(0, source.tokens[open].start)
    .split("\n").length;
  return [
    { ...add(lineEnd), title: `Add '${text}' at the end of line ${line}` },
    ...(source.type(open - 1) === Op.FOR
      ? []
      : [{ ...add(i - 1), isFallback: true }]),
  ];
}

/** Around what is behind a name, or an empty pair if nothing is. */
export function parenthesesFixes(source: SourceTokens, name: number): KplFix[] {
  const end = source.lineEnd(name);
  if (end === name || [Op.RETURNS, Op.COLON].includes(source.type(name + 1))) {
    return [addAfter(source, name, " ()")];
  }
  const depth = depthOf(source, name + 1, end);
  const open = addBefore(source, name + 1, "(");
  return depth < 0
    ? [open]
    : [
        {
          title: "Add '(' and ')'",
          edits: [...open.edits, ...addAfter(source, end, ")").edits],
        },
      ];
}

/** With a word or a sign that is missing before a token, or in its place. */
export function expectedFixes(
  source: SourceTokens,
  i: number,
  texts: readonly string[]
): KplFix[] {
  const found = source.textAt(i);
  const fixes = texts.flatMap((text) => {
    if (areAlike(found, text)) {
      return [change(source, i, i, text)];
    } else if (i === 0) {
      return [];
    }
    const isSpaced = /^([a-z]+|=|\()$/i.test(text);
    const isAtOnce = source.tokens[i - 1].end === source.tokens[i]?.start;
    const spaced = `${isSpaced ? " " : ""}${text}${isAtOnce ? " " : ""}`;
    if (/^[)\]]$/.test(text)) {
      return closeFixes(source, i, text);
    }
    // One is easily written for another, as in "ptr of int".
    return /^\w+$/.test(text) && LINKS.has(source.type(i))
      ? [change(source, i, i, text)]
      : [
          {
            ...addAfter(source, i - 1, spaced),
            // The next line may be the start of something else.
            ...(text === "," && source.startsLine(i)
              ? { isGuess: true, isFallback: true }
              : {}),
          },
        ];
  });
  return fixes.sort((a, b) => Number(!!a.isFallback) - Number(!!b.isFallback));
}
