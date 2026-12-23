import { closestName } from "../shared/spelling";
import type { Analysis } from "./analysis";
import { MethOrFunction } from "./compiler/ast";
import {
  extractFileIndex,
  keywords,
  initScanner,
  Token,
} from "./compiler/lexer";
import { parseCode, parseHeader } from "./compiler/parser";
import { CompilerStopped } from "./compiler/reporting";
import { resetState } from "./compiler/state";
import { Op } from "./compiler/symbols";
import { nameOf } from "./program";
import { SourceTokens, sourceTokens } from "./sourceTokens";

/** After this many mistakes in one file, the rest of the errors can wait. */
const MAX_MISTAKES = 10;

interface Repair {
  /** The text with one mistake undone. */
  readonly text: string;
  /** The offset in the original file for one in "text". */
  readonly origin: (offset: number) => number;
  /** Where the parser finds the next mistake; undefined if there is none. */
  readonly next: Token | undefined;
}

/**
 * Which syntax errors in a file are mistakes, and not the result of an earlier
 * one, as the offsets of their tokens.
 *
 * The first error always is one.  To find the next, this undoes the first with
 * a small change to the text, whichever lets the parser get furthest, and
 * parses again.  "last" is the last error that is in question.
 */
export function syntaxMistakes(
  analysis: Analysis,
  file: string,
  last: number
): Set<number> {
  const { text } = sourceTokens(analysis, file);
  const short = withoutCleanBodies(analysis, file, text);
  const mistakes = new Set<number>();
  let current = repaired(file, short.text, short.origin);
  let line = -1;
  while (current.next && mistakes.size < MAX_MISTAKES) {
    const at = current.origin(current.next.start);
    // Of two errors on a line, the second can wait until the first is gone.
    const lineOfAt = text.lastIndexOf("\n", at - 1);
    if (lineOfAt !== line) {
      mistakes.add(at);
    }
    line = lineOfAt;
    const better = at < last ? repair(file, current, last) : undefined;
    if (!better) {
      break;
    }
    current = better;
  }
  return mistakes;
}

/** From there on the compiler takes the operator for a name. */
const OPERATOR_IN_STRING = /"[-+*/\\!@#$%^&~`|?<>=]+"/;

/**
 * The text of a file without the bodies of the routines that have no syntax
 * error and are not next to one that does.  Every repair parses all there is,
 * and in a long file that adds up to a second.  The neighbors stay whole because
 * a repair can join two bodies by taking out the "endMethod" between them, and
 * after an empty body more would fit than after the real one.
 */
function withoutCleanBodies(
  { state }: Analysis,
  file: string,
  text: string
): Pick<Repair, "text" | "origin"> {
  const isHere = (token: Token) =>
    state.files[extractFileIndex(token)]?.name === file;
  const errors = state.reports
    .filter(({ kind, token }) => kind === "syntax" && isHere(token))
    .map(({ token }) => token.start);
  const routines = state.parsedNodes.filter(
    (node) =>
      (node.op === Op.FUNCTION || node.op === Op.METHOD) &&
      nameOf(node) && // Not a closure.
      isHere(node.tokn)
  ) as MethOrFunction[];

  const cuts: { readonly at: number; readonly length: number }[] = [];
  let kept = "";
  let end = 0;
  let previous: Op | undefined;
  routines.forEach(({ op, localsTokn, endTokn }, i) => {
    const from = routines[i - 1]?.tokn.start ?? 0;
    const to = routines[i + 2]?.tokn.start ?? text.length;
    // Two of a kind in a row become one, without what is between them.
    const start = op === previous ? end : localsTokn?.start;
    if (
      !endTokn ||
      errors.some((at) => from <= at && at <= to) ||
      OPERATOR_IN_STRING.test(text.slice(start, endTokn.start))
    ) {
      previous = undefined;
      return;
    }
    kept += text.slice(end, start);
    end = endTokn.start;
    cuts.push({ at: kept.length, length: end - start });
    previous = op;
  });
  return {
    text: kept + text.slice(end),
    origin: (offset) =>
      cuts.reduce(
        (sum, { at, length }) => (at <= offset ? sum + length : sum),
        offset
      ),
  };
}

function repaired(
  file: string,
  text: string,
  origin: (offset: number) => number
): Repair {
  return { text, origin, next: firstSyntaxError(file, text) };
}

function firstSyntaxError(file: string, text: string): Token | undefined {
  const state = resetState();
  state.maxErrors = 1;
  try {
    if (initScanner(file, text)) {
      const parse = file.endsWith(".h") ? parseHeader : parseCode;
      parse();
    }
  } catch (e) {
    if (!(e instanceof CompilerStopped) && !(e instanceof RangeError)) {
      throw e;
    }
  }
  return state.reports.find(({ kind }) => kind === "syntax")?.token;
}

/** The best way to undo the next mistake, or undefined if nothing helps. */
function repair(
  file: string,
  current: Repair,
  last: number
): Repair | undefined {
  const { text, origin, next } = current;
  const error = next as Token;
  const reach = (r: Repair) => (r.next ? r.origin(r.next.start) : Infinity);
  let best: Repair | undefined;
  const line = text.indexOf("\n", error.start);
  for (const { start, end, by, likely } of changes(
    new SourceTokens(file, text),
    error
  )) {
    const change = by.length - (end - start);
    const attempt = repaired(
      file,
      text.slice(0, start) + by + text.slice(end),
      (offset) =>
        origin(offset < start ? offset : Math.max(start, offset - change))
    );
    if (
      reach(attempt) > Math.max(origin(error.start), best ? reach(best) : -1)
    ) {
      best = attempt;
      const nextLine = line < 0 ? Infinity : origin(line);
      if (reach(best) > (likely ? nextLine : last)) {
        break;
      }
    }
  }
  return best;
}

interface Change {
  readonly start: number;
  readonly end: number;
  readonly by: string;
  /** Good enough if the parser gets past the line; others compete. */
  readonly likely?: boolean;
}

/** Tokens that the parser stops at, and what was most likely meant. */
const MEANT = new Map([
  ["return", "returns"],
  ["=", "=="],
  [";", ""],
  ["{", ""],
  ["}", ""],
]);

/** Tokens that people leave out in front of another one. */
const INSERT_BEFORE = [
  ...[":", ")", "]", ",", "=", "of", "to", "(", "()", ".", "}", ";"],
  ...["x", "int", ": int", "x:", "x: int", "= 1", "+", "endRecord"],
  ...["returns", "case 1:"],
];

/** The same, at the start of a line. */
const INSERT_AT_LINE_START = [
  ...["if", "while", "for", "switch", "do", "try", "var", "method"],
  ...["function", "fields", "methods", "superclass Object", "endFunction"],
];

/** Ways to undo the mistake that caused an error, the most likely first. */
function* changes(source: SourceTokens, error: Token): Iterable<Change> {
  const at = source.indexOf(error);
  const { tokens, text } = source;
  const replace = (from: number, to: number, by: string): Change => ({
    start: tokens[from]?.start ?? text.length,
    end: tokens[to]?.end ?? text.length,
    by: ` ${by} `,
  });
  const insert = (i: number, by: string): Change => {
    const start = tokens[i]?.start ?? text.length;
    return { start, end: start, by: ` ${by} ` };
  };
  const lines = [...new Set([at, at - 1].map((i) => source.lineStart(i)))];

  const meant = MEANT.get(source.textAt(at));
  if (meant !== undefined) {
    yield { ...replace(at, at, meant), likely: true };
  }
  if (source.textAt(at - 1) === "++") {
    yield { ...replace(at - 1, at - 1, "= 1"), likely: true };
  }
  for (let i = at + 1; i > at - 8; i--) {
    for (const { keyword, last } of closeKeywords(source, i)) {
      yield replace(i, last, keyword);
    }
  }
  if (source.textAt(at) === "==") {
    yield replace(at, at, "=");
  }
  const closer = source.openBlocks(at).pop()?.closer;
  if (closer) {
    yield insert(at, closer);
    yield insert(source.lineStart(at), closer);
    yield replace(at, at, closer);
  }
  for (const i of [at, at - 1, at + 1, at - 2]) {
    if (tokens[i]) {
      yield replace(i, i, "");
    }
  }
  for (const by of INSERT_BEFORE) {
    yield insert(at, by);
    yield insert(at + 1, by);
  }
  for (const line of lines) {
    for (const by of INSERT_AT_LINE_START) {
      yield insert(line, by);
    }
    yield replace(line, source.lineEnd(line), "");
  }
}

/**
 * The keywords that a name may be a misspelling of, as in "endif" and
 * "end if", with the last token that each takes the place of.
 */
function closeKeywords(
  source: SourceTokens,
  i: number
): { keyword: string; last: number }[] {
  const word = source.textAt(i);
  if (source.type(i) !== Op.ID || word.length < 2) {
    return [];
  }
  const close = (written: string, last: number) =>
    keywords
      .filter(
        // Only the space is wrong in "end If".
        (keyword) => keyword === written || isMisspelling(written, keyword)
      )
      .map((keyword) => ({ keyword, last }));
  return [
    ...(/^end$/i.test(word) && !source.startsLine(i + 1)
      ? close(word + source.textAt(i + 1), i + 1)
      : []),
    ...close(word, i),
  ];
}

function isMisspelling(word: string, keyword: string): boolean {
  // Any three letters are close to some keyword, as "foo" is to "for".
  const isOther = word.length <= 3 && word.length === keyword.length;
  const letters = (text: string) =>
    text.toLowerCase().split("").sort().join("");
  return (
    closestName(word, [keyword], word.length > 5 ? 2 : 1) !== undefined &&
    !(isOther && letters(word) !== letters(keyword))
  );
}

/**
 * The keyword that the name at an error was meant to be, and the last token
 * that it takes the place of, if the parser gets past the line with it.  After another error that cannot be tried, and only
 * the words that nothing else looks like count.
 */
export function misspelledKeyword(
  source: SourceTokens,
  i: number,
  isFirst: boolean
): { keyword: string; last: number } | undefined {
  const candidates = closeKeywords(source, i);
  if (!candidates.length) {
    return undefined;
  } else if (!isFirst) {
    return candidates.find(({ keyword }) => /^end./.test(keyword));
  }
  const { file, text, tokens } = source;
  const { start } = tokens[i];
  const lineEnd = text.indexOf("\n", start);
  let best: { keyword: string; last: number; reach: number } | undefined;
  for (const { keyword, last } of candidates) {
    const { end } = tokens[last];
    const next = firstSyntaxError(
      file,
      text.slice(0, start) + keyword + text.slice(end)
    );
    const reach = next ? next.start - (start + keyword.length) + end : Infinity;
    if (reach > Math.max(lineEnd, best?.reach ?? 0)) {
      best = { keyword, last, reach };
    }
  }
  return best;
}
