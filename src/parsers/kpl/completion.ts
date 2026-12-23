import type { Analysis } from "./analysis";
import { endsExpression, levelsAt } from "./calls";
import { AstNode, ClassDef, Interface, MethodProto } from "./compiler/ast";
import {
  extractFileIndex,
  extractLineNumber,
  Token,
  tokenize,
} from "./compiler/lexer";
import { CompilerState, g } from "./compiler/state";
import { Op } from "./compiler/symbols";
import { MissingRoutine, missingRoutines } from "./missing";
import {
  errorNames,
  fieldsOf,
  isTypeName,
  localNames,
  Named,
  packageNames,
  typeParmsOf,
} from "./program";
import {
  receiverAt,
  startOfOperand,
  withAllNames,
  withRoutineAt,
} from "./receivers";
import { selectorOf, takesFunction } from "./signature";
import { SourceTokens, sourceTokens } from "./sourceTokens";
import { WordsHere, wordsBefore } from "./wordsHere";

export interface Completion {
  /** What belongs here; the editor adds keywords to "any" and "type". */
  readonly context:
    | "member"
    | "type"
    | "error"
    | "package"
    | "external"
    | "any"
    | "none";
  readonly names: readonly Named[];
  /** The keyword methods of what is before the cursor. */
  readonly messages: readonly Message[];
  /** What is declared but not there yet, if this is where it goes. */
  readonly missing: readonly MissingRoutine[];
  /** Whether a function is wanted here itself, and not what it returns. */
  readonly takesFunction: boolean;
  /** How many of the names, the first ones, are those of a function. */
  readonly localCount?: number;
  /** Which keywords belong here; only for "any". */
  readonly words?: WordsHere;
}

/** A method such as "at:put:", or what is still to be written of it. */
export interface Message {
  readonly node: MethodProto;
  readonly parts: readonly { word: string; parameter: string }[];
}

const NONE: Completion = {
  ...{ context: "none", names: [], messages: [], missing: [] },
  takesFunction: false,
};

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
  given: Analysis,
  file: string,
  offset: number
): Completion {
  const source = given.source(file);
  if (!source) {
    return NONE;
  }
  // From here on every offset is in bytes, as in the compiler's tokens, and the
  // text has one character per byte.
  const { text } = sourceTokens(given, file);
  const cursor = source.byteOffsetOf(offset);
  const before = tokenize(file, text.slice(0, cursor));
  if (g.reports.some((r) => /End-of-file encountered/.test(r.message))) {
    return NONE; // Inside a comment or a string.
  }
  const partial = before[before.length - 1];
  if (partial?.end === cursor && /^\w/.test(text.slice(partial.start))) {
    before.pop();
  }

  const { analysis, count } = withRoutineAt(given, file, cursor, before.length);
  const { state } = analysis;
  const last = before[before.length - 1];
  if (last?.type === Op.PERIOD) {
    const first = startOfOperand(before, before.length - 2);
    const receiver = { start: before[first].start, end: last.start };
    const found =
      before[first] !== last
        ? receiverAt(analysis, file, receiver, cursor, count)
        : undefined;
    const members = found?.members ?? [];
    return {
      ...NONE,
      context: "member",
      names: members.filter(isAfterPeriod),
      messages: messagesIn(members, 0, ""),
    };
  }
  const missing = missingRoutines(given, file, cursor, before.length);
  if (last && BEFORE_NEW_NAME.has(last.type)) {
    return { ...NONE, missing };
  } else if (isInUses(before)) {
    return { ...NONE, context: "package" };
  } else if (last?.type === Op.EXTERNAL) {
    return { ...NONE, context: "external" };
  } else if (last?.type === Op.THROW || last?.type === Op.CATCH) {
    return { ...NONE, context: "error", names: errorNames(state) };
  }

  const names = packageNames(withAllNames(given, file).state);
  const locals = localNames(state, fileIndexOf(state, file), cursor);
  if (isBeforeType(before, sourceTokens(analysis, file), count)) {
    const parameters = [
      ...locals.filter(({ node }) => node.op === Op.TYPE_PARM),
      ...declaredTypeParms(state, file, before),
    ];
    return {
      ...NONE,
      context: "type",
      names: [...parameters, ...names.filter(isTypeName)],
    };
  }
  return {
    context: "any",
    names: [...locals, ...names],
    messages: messagesAt(analysis, file, cursor, count),
    missing,
    takesFunction: takesFunction(analysis, file, cursor, count),
    localCount: locals.length,
    words: wordsBefore(sourceTokens(given, file), before.length),
  };
}

/** The keyword methods that can go on from an expression before the cursor. */
function messagesAt(
  analysis: Analysis,
  file: string,
  cursor: number,
  count: number
): Message[] {
  const source = sourceTokens(analysis, file);
  const last = source.tokens[count - 1];
  const isPossible =
    endsExpression(last?.type) &&
    !source.text.slice(last.end, cursor).includes("\n") &&
    analysis.state.parsedNodes.some(isKeywordMethod);
  const level = isPossible ? levelsAt(source, count)?.pop() : undefined;
  if (!level || level.inVariables || level.start >= count) {
    return [];
  }
  const { start, words } = level;
  const receiver = {
    start: source.tokens[start].start,
    end: source.tokens[(words[0] ?? count) - 1].end,
  };
  const found = receiverAt(analysis, file, receiver, cursor, count);
  const written = selectorOf(source, words);
  return messagesIn(found?.members ?? [], words.length, written);
}

/** With what comes after the words that are there already. */
function messagesIn(
  members: readonly Named[],
  skipped: number,
  written: string
): Message[] {
  return members
    .map(({ node }) => node)
    .filter(isKeywordMethod)
    .filter(
      ({ selector }) => selector.startsWith(written) && selector !== written
    )
    .map((node) => {
      const parameters = fieldsOf(node.parmList);
      const words = node.selector.split(":").slice(0, -1);
      const parts = words.map((word, i) => ({
        word,
        parameter: parameters[i]?.name ?? "",
      }));
      return { node, parts: parts.slice(skipped) };
    });
}

function isKeywordMethod(node: AstNode): node is MethodProto {
  return (
    node.op === Op.METHOD_PROTO && (node as MethodProto).kind === Op.KEYWORD
  );
}

/** Not an operator either. */
function isAfterPeriod({ node }: Named): boolean {
  return (
    node.op !== Op.METHOD_PROTO || (node as MethodProto).kind === Op.NORMAL
  );
}

function fileIndexOf(state: CompilerState, file: string): number {
  return state.files.findIndex(({ name }) => name === file);
}

/** The type parameters of the class or interface that is being declared. */
function declaredTypeParms(
  state: CompilerState,
  file: string,
  before: readonly Token[]
): Named[] {
  const limits = [Op.CLASS, Op.INTERFACE, Op.END_CLASS, Op.END_INTERFACE];
  let i = before.length - 1;
  while (i >= 0 && !limits.includes(before[i].type)) {
    i--;
  }
  // No declaration has its name after an "endClass".
  const declaration = state.parsedNodes.find(
    ({ op, tokn }) =>
      (op === Op.CLASS_DEF || op === Op.INTERFACE) &&
      extractFileIndex(tokn) === fileIndexOf(state, file) &&
      tokn.start === before[i + 1]?.start
  ) as ClassDef | Interface | undefined;
  return declaration ? typeParmsOf(declaration.typeParms) : [];
}

function isInUses(before: readonly Token[]): boolean {
  let i = before.length - 1;
  while (before[i]?.type === Op.COMMA && before[i - 1]?.type === Op.ID) {
    i -= 2;
  }
  return before[i]?.type === Op.USES;
}

function isBeforeType(
  before: readonly Token[],
  source: SourceTokens,
  count: number
): boolean {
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
    return (
      previous?.type === Op.ID && isDeclaredBefore(before, source, count)
    );
  }
  return BEFORE_TYPE.has(last.type);
}

/**
 * Tells "x:" in a declaration from "case x:" and from the message "p at:",
 * which has something before it on the same line or is among statements.
 */
function isDeclaredBefore(
  before: readonly Token[],
  source: SourceTokens,
  count: number
): boolean {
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
    (extractLineNumber(previous) !== extractLineNumber(before[i]) &&
      (levelsAt(source, count)?.pop()?.inVariables ?? true))
  );
}
