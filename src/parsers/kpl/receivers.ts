import { Analysis } from "./analysis";
import { endOfHead } from "./calls";
import { endOfResult } from "./changes";
import { Method, MethOrFunction, SendExpr, Type } from "./compiler/ast";
import { extractFileIndex, extractLineNumber, Token } from "./compiler/lexer";
import { Op } from "./compiler/symbols";
import { expressionType, membersOf, Named, routineAt } from "./program";
import { AFTER_ROUTINES, SourceTokens, sourceTokens } from "./sourceTokens";

// Finds out what an expression in a half-written line is.  All offsets are in
// bytes, as in "sourceTokens".

/** What is known about an expression that something could be sent to. */
export interface Receiver {
  /** The one that it is from, for asking more about its members. */
  readonly analysis: Analysis;
  /** For "super" that of the superclass. */
  readonly type: Type | undefined;
  /** Its fields and all of its methods. */
  readonly members: readonly Named[];
}

/** A message that no class has. */
const PLACEHOLDER = "kplCompletion__";

const ROUTINE_ENDS = [Op.END_METHOD, Op.END_FUNCTION];

/**
 * The receiver that is written from "start" to "end", before a cursor that comes
 * after the first "count" tokens.  The parser makes little of an unfinished line
 * and the program around it may have other errors, so this compiles the file
 * again with a message send in its place.
 */
export function receiverAt(
  analysis: Analysis,
  file: string,
  { start, end }: { readonly start: number; readonly end: number },
  cursor: number,
  count: number
): Receiver | undefined {
  const { text } = sourceTokens(analysis, file);
  const send = `(${text.slice(start, end)}).${PLACEHOLDER} ()`;

  // In place, which keeps the names of an enclosing catch or closure.
  const inPlace = `${text.slice(0, start)}${send} ${text.slice(cursor)}`;
  const receiver = receiverIn(analysis, file, inPlace);
  if (receiver) {
    return receiver;
  }

  // That fails when the rest of the function is half finished, so make the
  // send the only statement in it.
  const alone = textWithBody(analysis, file, count, send);
  return alone === undefined ? undefined : receiverIn(analysis, file, alone);
}

/** The file with something else in the body of the routine at the cursor. */
function textWithBody(
  analysis: Analysis,
  file: string,
  count: number,
  body: string
): string | undefined {
  const routine = enclosingRoutine(analysis, file, count);
  if (!routine) {
    return undefined;
  }
  const { text } = sourceTokens(analysis, file);
  const before = text.slice(0, routine.bodyStart);
  return `${before} ${body} ${routine.end} ${text.slice(routine.after)}`;
}

function analyzeWith(
  { options }: Analysis,
  file: string,
  text: string
): Analysis {
  return new Analysis({
    ...options,
    readFile: (name) => (name === file ? text : options.readFile(name)),
  });
}

/** An analysis of a file, and how many tokens are before the cursor in it. */
interface Before {
  readonly analysis: Analysis;
  readonly count: number;
}

/**
 * The analysis, or one that knows more around the cursor.  An open string hides
 * all that comes after it, and a routine with errors can hide the next ones, so
 * this closes the string and leaves out the code of the other routines.
 */
export function withRoutineAt(
  analysis: Analysis,
  file: string,
  cursor: number,
  count: number
): Before {
  const source = sourceTokens(analysis, file);
  const { text } = source;
  if (source.type(count - 1) === Op.STRING_CONST) {
    const { start, end } = source.tokens[count - 1];
    const lineEnd = text.indexOf("\n", start);
    if (lineEnd >= 0 && lineEnd < end) {
      // In its place, as the cursor and all offsets have to stay the same.
      const length = lineEnd - start;
      const string = length > 1 ? `"${" ".repeat(length - 2)}"` : "0";
      const closed = text.slice(0, start) + string + text.slice(lineEnd);
      const other = analyzeWith(analysis, file, closed);
      const { tokens } = sourceTokens(other, file);
      const next = tokens.findIndex((token) => token.start >= cursor);
      const before = next < 0 ? tokens.length : next;
      return withRoutineAt(other, file, cursor, before);
    }
  }
  const routine = source.routineAt(count - 1);
  const routineStart = source.tokens[routine?.start ?? 0]?.start ?? 0;
  if (!routine || !hasSyntaxErrors(analysis, file, routineStart)) {
    return { analysis, count };
  }
  const other = analyzeWith(
    analysis,
    file,
    withoutBodies(source, routine.start)
  );
  const { start } = source.tokens[count - 1];
  const { tokens } = sourceTokens(other, file);
  const last = tokens.findIndex((token) => token.start === start);
  return { analysis: other, count: last + 1 };
}

/** Whether the parser may not have seen all of a file, up to some place. */
function hasSyntaxErrors(
  { state }: Analysis,
  file: string,
  end = Infinity
): boolean {
  return state.reports.some(
    ({ kind, token }) =>
      kind === "syntax" &&
      token.start < end &&
      state.files[extractFileIndex(token)]?.name === file
  );
}

/**
 * The analysis, or one without the code of all routines if one of them may hide
 * other names of the file from the parser.
 */
export function withAllNames(analysis: Analysis, file: string): Analysis {
  return hasSyntaxErrors(analysis, file)
    ? analyzeWith(analysis, file, withoutBodies(sourceTokens(analysis, file)))
    : analysis;
}

/**
 * The text with spaces for the code of the routines.  Comments stay there.  If
 * it is not to change the routine that starts at "kept", offsets stay the same;
 * else each routine also gets the end that it may lack.
 */
function withoutBodies(source: SourceTokens, kept?: number): string {
  const { text, tokens } = source;
  const starts = tokens
    .map((_, i) => i)
    .filter((i) => source.type(i) === Op.METHOD || source.isNamedFunction(i));
  let result = "";
  let at = 0;
  starts.forEach((start, n) => {
    const head = endOfHead(source, start, tokens.length);
    if (start === kept || head === undefined) {
      return;
    }
    const first = endOfResult(source, head);
    let limit = first;
    while (
      limit < (starts[n + 1] ?? tokens.length) &&
      !AFTER_ROUTINES.has(source.type(limit))
    ) {
      limit++;
    }
    // The last one, since those of closures come before it.
    let end = limit - 1;
    while (end >= first && !ROUTINE_ENDS.includes(source.type(end))) {
      end--;
    }
    const hasEnd = end >= first;
    for (const token of tokens.slice(first, hasEnd ? end : limit)) {
      result += text.slice(at, token.start);
      result += " ".repeat(token.end - token.start);
      at = token.end;
    }
    if (!hasEnd && kept === undefined) {
      const last = tokens[limit - 1].end;
      const closer = source.type(start) === Op.METHOD ? "Method" : "Function";
      result += `${text.slice(at, last)} end${closer} `;
      at = last;
    }
  });
  return result + text.slice(at);
}

/** The receiver of the placeholder; undefined if its type is not known. */
function receiverIn(
  original: Analysis,
  file: string,
  text: string
): Receiver | undefined {
  const analysis = analyzeWith(original, file, text);
  const { state } = analysis;
  const send = state.parsedNodes.find(
    (node) =>
      node.op === Op.SEND_EXPR && (node as SendExpr).selector === PLACEHOLDER
  ) as SendExpr | undefined;
  // By token, since checking wraps the receiver in a dereference.
  if (send?.receiver?.tokn.type === Op.SUPER) {
    const fileIndex = state.files.findIndex(({ name }) => name === file);
    return superAt(analysis, fileIndex, send.tokn.start);
  }
  const type = send && expressionType(send.receiver);
  return type && { analysis, type, members: membersOf(type, "all") };
}

/** What "super" can be sent: only a method that the class overrides. */
function superAt(
  analysis: Analysis,
  file: number,
  offset: number
): Receiver | undefined {
  const routine = routineAt(analysis.state, file, offset);
  const cl = routine?.op === Op.METHOD ? (routine as Method).myClass : null;
  return cl
    ? {
        analysis,
        type: cl.superclass ?? undefined,
        members: membersOf(cl.superclass, "all").filter(({ node, name }) =>
          cl.localMethodMapping?.find(
            (node as { selector?: string }).selector ?? name
          )
        ),
      }
    : undefined;
}

/** The index of the first token of an operand such as "a.b (x) [i]". */
export function startOfOperand(tokens: readonly Token[], last: number): number {
  let i = last;
  for (;;) {
    while (tokens[i]?.type === Op.R_PAREN || tokens[i]?.type === Op.R_BRACK) {
      const open = matchingOpen(tokens, i);
      // "f (x)" is a call only if it is all on one line.
      const isCall =
        tokens[open - 1]?.type === Op.ID &&
        extractLineNumber(tokens[open - 1]) === extractLineNumber(tokens[open]);
      if (tokens[open]?.type === Op.L_PAREN && !isCall) {
        return open;
      }
      i = open - 1;
    }
    if (![Op.ID, Op.SELF, Op.SUPER].includes(tokens[i]?.type)) {
      return i + 1;
    }
    if (tokens[i - 1]?.type !== Op.PERIOD) {
      return i;
    }
    i -= 2;
  }
}

function matchingOpen(tokens: readonly Token[], close: number): number {
  let depth = 0;
  for (let i = close; i >= 0; i--) {
    const { type } = tokens[i];
    if (type === Op.R_PAREN || type === Op.R_BRACK) {
      depth++;
    } else if (type === Op.L_PAREN || type === Op.L_BRACK) {
      depth--;
      if (depth === 0) {
        return i;
      }
    }
  }
  return 0;
}

interface Limits {
  readonly bodyStart: number;
  /** The keyword that ends it. */
  readonly end: string;
  /** Where the text after the routine starts. */
  readonly after: number;
}

/**
 * The function or method around the cursor.  Its limits come from the tokens
 * because the parser may have lost track of them.
 */
function enclosingRoutine(
  analysis: Analysis,
  file: string,
  count: number
): Limits | undefined {
  const source = sourceTokens(analysis, file);
  const routine = source.routineAt(count - 1);
  if (!routine) {
    return undefined;
  }
  const parsed = parsedRoutine(analysis, source, routine.start);
  if (!parsed?.bodyTokn) {
    return undefined;
  }
  const last = source.tokens[routine.end];
  const isEnd = ROUTINE_ENDS.includes(last?.type);
  return {
    bodyStart: parsed.bodyTokn.start,
    end: source.type(routine.start) === Op.METHOD ? "endMethod" : "endFunction",
    after: (isEnd ? last.end : last?.start) ?? source.text.length,
  };
}

/** The node of the function or method that starts at a token. */
function parsedRoutine(
  { state }: Analysis,
  source: SourceTokens,
  start: number
): MethOrFunction | undefined {
  // The name, which can come after "infix" or "prefix".
  const names = [start + 1, start + 2].map((i) => source.tokens[i]?.start);
  return state.parsedNodes.find(
    ({ op, tokn }) =>
      (op === Op.FUNCTION || op === Op.METHOD) &&
      names.includes(tokn.start) &&
      state.files[extractFileIndex(tokn)]?.name === source.file
  ) as MethOrFunction | undefined;
}
