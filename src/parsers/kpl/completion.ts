import { Analysis, AnalysisOptions } from "./analysis";
import { AstNode, MethOrFunction, SendExpr, Type } from "./compiler/ast";
import {
  extractFileIndex,
  extractLineNumber,
  Token,
  tokenize,
} from "./compiler/lexer";
import { g } from "./compiler/state";
import { Op } from "./compiler/symbols";
import {
  errorNames,
  expressionType,
  isTypeName,
  localNames,
  membersOf,
  Named,
  packageNames,
  routineAt,
} from "./program";
import { SourceText } from "./sourceText";

export interface Completion {
  /** What belongs here; the editor adds keywords to "any" and "type". */
  readonly context: "member" | "type" | "error" | "package" | "any" | "none";
  readonly names: readonly Named[];
}

const NONE: Completion = { context: "none", names: [] };

/** Tokens that are followed by a type. */
const BEFORE_TYPE = new Set<Op>([
  Op.RETURNS,
  Op.AS_PTR_TO,
  Op.IS_INSTANCE_OF,
  Op.IS_KIND_OF,
  Op.NEW,
  Op.ALLOC,
  Op.SIZE_OF,
  Op.SUPER_CLASS,
  Op.IMPLEMENTS,
  Op.EXTENDS,
  Op.BEHAVIOR,
]);

/** Tokens that are followed by a name the user makes up. */
const BEFORE_NEW_NAME = new Set<Op>([
  Op.FUNCTION,
  Op.METHOD,
  Op.CLASS,
  Op.INTERFACE,
  Op.CODE,
  Op.HEADER,
  Op.CONST,
  Op.ERRORS,
  Op.TYPE,
  Op.ENUM,
  Op.VAR,
  Op.FIELDS,
]);

/** What can be typed at an offset in a file of the analyzed package. */
export function completionsAt(
  analysis: Analysis,
  file: string,
  offset: number
): Completion {
  const source = analysis.source(file);
  if (!source) {
    return NONE;
  }
  // Offsets from here on are in the text that the compiler sees.
  const text = source.forCompiler;
  const cursor = new SourceText(source.text.slice(0, offset)).forCompiler
    .length;
  const before = tokenize(file, text.slice(0, cursor));
  if (g.reports.some((r) => /End-of-file encountered/.test(r.message))) {
    return NONE; // Inside a comment or a string.
  }
  const partial = before[before.length - 1];
  if (partial?.end === cursor && /^\w/.test(text.slice(partial.start))) {
    before.pop();
  }

  const last = before[before.length - 1];
  if (last?.type === Op.PERIOD) {
    const type = typeBeforePeriod(analysis, file, text, cursor, before);
    return { context: "member", names: membersOf(type) };
  } else if (last && BEFORE_NEW_NAME.has(last.type)) {
    return NONE;
  } else if (isInUses(before)) {
    return { context: "package", names: [] };
  } else if (last?.type === Op.THROW || last?.type === Op.CATCH) {
    return { context: "error", names: errorNames(analysis.state) };
  }

  const names = packageNames(analysis.state);
  const routine = routineAt(
    analysis.state,
    analysis.state.files.findIndex((f) => f.name === file),
    cursor
  );
  const locals = routine ? localNames(routine) : [];
  if (isBeforeType(before)) {
    const isParameter = ({ node }: Named) => node.op === Op.TYPE_PARM;
    return {
      context: "type",
      names: [...locals.filter(isParameter), ...names.filter(isTypeName)],
    };
  }
  return { context: "any", names: [...locals, ...names] };
}

function isInUses(before: readonly Token[]): boolean {
  let i = before.length - 1;
  while (before[i]?.type === Op.COMMA && before[i - 1]?.type === Op.ID) {
    i -= 2;
  }
  return before[i]?.type === Op.USES;
}

function isBeforeType(before: readonly Token[]): boolean {
  const [last, previous] = [
    before[before.length - 1],
    before[before.length - 2],
  ];
  if (!last) {
    return false;
  } else if (last.type === Op.TO) {
    return previous?.type === Op.PTR;
  } else if (last.type === Op.OF) {
    return [Op.R_BRACK, Op.ARRAY].includes(previous?.type);
  } else if (last.type === Op.COLON) {
    return previous?.type === Op.ID && isDeclaredBefore(before);
  }
  return BEFORE_TYPE.has(last.type);
}

/**
 * Tells "x:" in a declaration from "case x:" and from the message "p at:",
 * which has something before it on the same line.
 */
function isDeclaredBefore(before: readonly Token[]): boolean {
  let i = before.length - 2;
  while (before[i - 1]?.type === Op.COMMA && before[i - 2]?.type === Op.ID) {
    i -= 2;
  }
  const previous = before[i - 1];
  if (!previous) {
    return false;
  } else if (
    [Op.VAR, Op.FIELDS, Op.L_PAREN, Op.RECORD].includes(previous.type)
  ) {
    return true;
  }
  return (
    previous.type === Op.COMMA ||
    extractLineNumber(previous) !== extractLineNumber(before[i])
  );
}

/** A message that no class has. */
const PLACEHOLDER = "kplCompletion__";

/**
 * The type of the expression that ends at the cursor.  "p." is a syntax error
 * and the program around it may have others, so this compiles the file again
 * with a message send in its place.
 */
function typeBeforePeriod(
  analysis: Analysis,
  file: string,
  text: string,
  cursor: number,
  before: readonly Token[]
): Type | undefined {
  const from = startOfOperand(before, before.length - 2);
  const start = before[from]?.start;
  if (start === undefined) {
    return undefined;
  }
  const period = before[before.length - 1];
  const send = `${text.slice(start, period.start)}.${PLACEHOLDER} ()`;

  // In place, which keeps the names of an enclosing catch or closure.
  const inPlace = text.slice(0, start) + send + " " + text.slice(cursor);
  const type = typeOfReceiver(analysis.options, file, inPlace);
  if (type) {
    return type;
  }

  // That fails when the rest of the function is half finished, so make the
  // send the only statement in it.
  const routine = enclosingRoutine(analysis, file, text, before);
  return (
    routine &&
    typeOfReceiver(
      analysis.options,
      file,
      `${text.slice(0, routine.bodyStart)} ${send} ${routine.end} ${text.slice(
        routine.after
      )}`
    )
  );
}

function typeOfReceiver(
  options: AnalysisOptions,
  file: string,
  text: string
): Type | undefined {
  const { state } = new Analysis({
    ...options,
    readFile: (name) => (name === file ? text : options.readFile(name)),
  });
  const send = state.parsedNodes.find(
    (node) =>
      node.op === Op.SEND_EXPR && (node as SendExpr).selector === PLACEHOLDER
  ) as SendExpr | undefined;
  return send && expressionType(send.receiver);
}

/** The index of the first token of an operand such as "a.b (x) [i]". */
function startOfOperand(tokens: readonly Token[], last: number): number {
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

interface Routine {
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
  text: string,
  before: readonly Token[]
): Routine | undefined {
  const isStart = (tokens: readonly Token[], i: number) =>
    tokens[i].type === Op.METHOD ||
    (tokens[i].type === Op.FUNCTION && tokens[i + 1]?.type === Op.ID);

  let i = before.length - 1;
  while (i >= 0 && !isStart(before, i)) {
    i--;
  }
  if (i < 0) {
    return undefined;
  }
  const isMethod = before[i].type === Op.METHOD;
  const parsed = analysis.state.parsedNodes.find(
    (node: AstNode) =>
      (node.op === Op.FUNCTION || node.op === Op.METHOD) &&
      analysis.state.files[extractFileIndex(node.tokn)]?.name === file &&
      node.tokn.start > before[i].start
  ) as MethOrFunction | undefined;
  if (!parsed?.bodyTokn) {
    return undefined;
  }

  const all = tokenize(file, text);
  const closer = isMethod ? Op.END_METHOD : Op.END_FUNCTION;
  let after = text.length;
  for (let j = before.length; j < all.length; j++) {
    if (all[j].type === closer && !closesClosure(all, i, j)) {
      after = all[j].end;
      break;
    } else if (
      isStart(all, j) ||
      [Op.END_BEHAVIOR, Op.END_CODE, Op.BEHAVIOR].includes(all[j].type)
    ) {
      after = all[j].start;
      break;
    }
  }
  return {
    bodyStart: parsed.bodyTokn.start,
    end: isMethod ? "endMethod" : "endFunction",
    after,
  };
}

/** Whether the "endFunction" at "end" is for a closure in the routine. */
function closesClosure(
  tokens: readonly Token[],
  start: number,
  end: number
): boolean {
  let open = 0;
  for (let i = start + 1; i < end; i++) {
    if (tokens[i].type === Op.FUNCTION && tokens[i + 1]?.type === Op.L_PAREN) {
      // Also a type, "ptr to function (int)", which has no end.
      open += tokens[i - 1]?.type === Op.TO ? 0 : 1;
    } else if (tokens[i].type === Op.END_FUNCTION) {
      open--;
    }
  }
  return tokens[end].type === Op.END_FUNCTION && open > 0;
}
