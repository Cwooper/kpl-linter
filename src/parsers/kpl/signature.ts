import { Signature, signature, SignatureHelp } from "../shared/signature";
import { Analysis, declarationOf } from "./analysis";
import { BUILT_IN_FUNCTIONS, builtInSignature } from "./builtIns";
import { endsExpression, Level, levelsAt } from "./calls";
import {
  ArrayType,
  AstNode,
  Constructor,
  ErrorDecl,
  FunctionProto,
  FunctionType,
  MethodProto,
  NamedType,
  SendExpr,
  Type,
  VarDecl,
} from "./compiler/ast";
import { extractFileIndex } from "./compiler/lexer";
import { Op } from "./compiler/symbols";
import { commentAt } from "./features";
import {
  errorNames,
  expressionType,
  fieldsOf,
  functionTypeOf,
  localNames,
  membersOf,
  memberType,
  nameOf,
  packageNames,
  routineAt,
  signatureOf,
  typeIn,
  typeName,
  withArguments,
} from "./program";
import {
  Receiver,
  receiverAt,
  startOfOperand,
  withAllNames,
  withRoutineAt,
} from "./receivers";
import { SourceTokens, sourceTokens } from "./sourceTokens";

/** Something with arguments, and which of them is at the cursor. */
interface Call {
  readonly signature: Signature;
  /** The type of each parameter, as far as it is known. */
  readonly types: readonly (Type | null | undefined)[];
}

interface Calls {
  readonly calls: readonly Call[];
  readonly best: number;
}

/** A place in one of the files, in bytes. */
interface Place {
  readonly analysis: Analysis;
  readonly file: string;
  readonly source: SourceTokens;
  readonly cursor: number;
  /** How many tokens start before the cursor, or before the word at it. */
  readonly count: number;
}

export interface KplSignatureHelp extends SignatureHelp {
  /** It is about a statement, and of no use to someone who knows those. */
  readonly isStatement: boolean;
}

/** The call whose arguments are at an offset. */
export function signatureAt(
  analysis: Analysis,
  file: string,
  offset: number
): KplSignatureHelp | undefined {
  const cursor = analysis.source(file)?.byteOffsetOf(offset);
  if (cursor === undefined) {
    return undefined;
  }
  const tokens = sourceTokens(analysis, file).tokens;
  const next = tokens.findIndex(({ start }) => start >= cursor);
  const before = next < 0 ? tokens.length : next;
  const place = placeAt(analysis, file, cursor, before);
  if (isInComment(place)) {
    return undefined;
  }
  const { source, count } = place;
  // A statement that is complete ends with the line.
  const last = source.tokens[count - 1];
  const isOver =
    endsExpression(last?.type) &&
    source.text.slice(last.end, cursor).includes("\n");

  const levels = levelsAt(source, count) ?? [];
  for (const level of levels.reverse()) {
    const isStatement = level.kind === "steps" || level.kind === "body";
    if (level.words.length && !(isStatement && isOver)) {
      return helpFor(messagesAt(place, level));
    } else if (level.kind === "call") {
      return helpFor(callAt(place, level));
    } else if (level.kind === "values") {
      return helpFor(constructorAt(place, level));
    } else if (isStatement) {
      const loop = isOver ? undefined : loopAt(level);
      return loop && { signatures: [loop], best: 0, isStatement: true };
    }
  }
  return undefined;
}

/** With an analysis that knows the function or method at the cursor. */
function placeAt(
  given: Analysis,
  file: string,
  cursor: number,
  tokens: number
): Place {
  const { analysis, count } = withRoutineAt(given, file, cursor, tokens);
  const source = sourceTokens(analysis, file);
  return { analysis, file, source, cursor, count };
}

function helpFor(found: Calls | undefined): KplSignatureHelp | undefined {
  return found?.calls.length
    ? {
        signatures: found.calls.map((call) => call.signature),
        best: found.best,
        isStatement: false,
      }
    : undefined;
}

function isInComment({ source, cursor, count }: Place): boolean {
  return source.commentsBefore(count).some(({ start, end }) => {
    const isLine = source.text.startsWith("--", start);
    return (
      start < cursor &&
      (isLine
        ? !source.text.slice(start, cursor).includes("\n")
        : cursor < end || !source.text.startsWith("*/", end - 2))
    );
  });
}

function loopAt({ kind, commas, loopPart }: Level): Signature | undefined {
  if (kind === "steps") {
    const parts = ["start", "condition", "step"];
    return signature(
      "for (start; condition; step)",
      parts.map((label) => ({ label })),
      commas,
      "Goes on while the condition is true; the step comes after each round. The start and the step are statements."
    );
  }
  const parts = ["variable", "first", "last", "step"];
  return loopPart === undefined
    ? undefined
    : signature(
        "for variable = first to last by step",
        parts.map((label) => ({ label })),
        loopPart,
        "Also runs for the last value. Without 'by', the step is 1."
      );
}

/**
 * Whether the value that starts at the cursor has to be a function itself, and
 * not the result of a call.  "count" leaves out the word at the cursor.
 */
export function takesFunction(
  analysis: Analysis,
  file: string,
  cursor: number,
  count: number
): boolean {
  const source = sourceTokens(analysis, file);
  const place = { analysis, file, source, cursor, count };
  const levels = levelsAt(source, count) ?? [];
  const level = levels[levels.length - 1];
  return level?.start === count && !!functionTypeOf(typeWanted(place, level));
}

function typeWanted(place: Place, level: Level): Type | null | undefined {
  const { source, count } = place;
  const isValues = level.kind === "values";
  if (level.assigned && !isValues) {
    const { start, end } = level.assigned;
    if (level.inVariables) {
      return variableAt(place, start - 2)?.type; // Of the "x" in "x: T = ".
    } else if (end === start + 1) {
      return variableAt(place, start)?.type;
    }
    return receiverBetween(place, start, end)?.type;
  } else if (source.type(count - 1) === Op.RETURN) {
    return enclosing(place)?.retType;
  }
  const found = level.words.length
    ? messagesAt(place, level)
    : level.kind === "call"
    ? callAt(place, level)
    : isValues
    ? constructorAt(place, level)
    : undefined;
  const call = found?.calls[found.best];
  return call?.types[call.signature.active ?? -1];
}

function enclosing({ analysis, file, cursor }: Place) {
  return routineAt(analysis.state, fileIndex(analysis, file), cursor);
}

function fileIndex({ state }: Analysis, file: string): number {
  return state.files.findIndex(({ name }) => name === file);
}

/** The variable or function with the name at a token. */
function namedAt(place: Place, i: number): AstNode | undefined {
  const { analysis, file, source, cursor } = place;
  const { state } = analysis;
  const name = source.textAt(i);
  return [
    ...localNames(state, fileIndex(analysis, file), cursor),
    ...packageNames(state),
  ].find((named) => named.name === name)?.node;
}

function variableAt(place: Place, i: number): VarDecl | undefined {
  return namedAt(place, i) as VarDecl | undefined;
}

/** The node that the parser made at a token. */
function nodeAt(
  { analysis, file, source }: Place,
  op: Op,
  i: number
): AstNode | undefined {
  const start = source.tokens[i]?.start;
  const index = fileIndex(analysis, file);
  return analysis.state.parsedNodes.find(
    (node) =>
      node.op === op &&
      node.tokn.start === start &&
      extractFileIndex(node.tokn) === index
  );
}

// ----------------------------------------------------------- Kinds of calls

function callAt(place: Place, level: Level): Calls | undefined {
  const { analysis, source } = place;
  const at = level.open - 1;
  const name = source.textAt(at);
  const before = source.type(at - 1);
  if (before === Op.PERIOD) {
    const receiver = receiverOf(place, at, () =>
      receiverBetween(place, startOfOperand(source.tokens, at - 2), at - 1)
    );
    return only(
      membersOfKind(receiver, Op.NORMAL)
        .filter((proto) => nameOf(proto) === name)
        .map((proto) => describe(proto, analysis, level.commas, receiver))
    );
  } else if (before === Op.THROW || before === Op.CATCH) {
    const error = errorNames(analysis.state).find((e) => e.name === name);
    return only(error ? [describe(error.node, analysis, level.commas)] : []);
  }

  const label = builtInSignature(name);
  if (label) {
    const { parameter, text } = BUILT_IN_FUNCTIONS.get(name)!;
    const parts = parameter ? [{ label: parameter }] : [];
    return only([
      { signature: signature(label, parts, level.commas, text), types: [] },
    ]);
  }
  const call = nodeAt(place, Op.CALL_EXPR, at);
  let node =
    (call && declarationOf(call, analysis.state)) ?? namedAt(place, at);
  let from = analysis;
  if (!node) {
    from = withAllNames(analysis, place.file);
    node = packageNames(from.state).find((named) => named.name === name)?.node;
  }
  if (node?.op === Op.FUNCTION_PROTO) {
    return only([describe(node, from, level.commas)]);
  }
  const type = functionTypeOf((node as VarDecl | undefined)?.type);
  return node && type && only([describePointer(node, type, from, level)]);
}

const only = (calls: readonly Call[]): Calls => ({ calls, best: 0 });

/** All the keyword methods that go on from what is there. */
function messagesAt(place: Place, level: Level): Calls {
  const { source, count } = place;
  const [first] = level.words;
  const receiver = receiverOf(place, first, () =>
    receiverBetween(place, level.start, first)
  );
  const written = selectorOf(source, level.words);
  const methods = membersOfKind(receiver, Op.KEYWORD).filter((proto) =>
    proto.selector.startsWith(written)
  );
  // The parser takes the next word for the argument that is not there yet.
  const next =
    source.type(count) === Op.ID && source.type(count + 1) === Op.COLON
      ? `${written}${source.textAt(count)}:`
      : undefined;
  const send = nodeAt(place, Op.SEND_EXPR, first) as SendExpr | undefined;
  const best = methods.findIndex(({ selector }) =>
    next ? selector.startsWith(next) : selector === send?.selector
  );
  return {
    calls: methods.map((proto) =>
      describe(proto, place.analysis, level.words.length - 1, receiver)
    ),
    best: Math.max(best, 0),
  };
}

/** Such as "at:put:". */
export function selectorOf(
  source: SourceTokens,
  words: readonly number[]
): string {
  return words.map((i) => `${source.textAt(i)}:`).join("");
}

function membersOfKind(receiver: Receiver | undefined, kind: Op) {
  return (receiver?.members ?? [])
    .map(({ node }) => node as MethodProto)
    .filter((node) => node.op === Op.METHOD_PROTO && node.kind === kind);
}

/** What the message at a token is sent to, from the parser if it knows it. */
function receiverOf(
  place: Place,
  at: number,
  otherwise: () => Receiver | undefined
): Receiver | undefined {
  const send = nodeAt(place, Op.SEND_EXPR, at) as SendExpr | undefined;
  const type = send?.receiver ? expressionType(send.receiver) : undefined;
  const members = type ? membersOf(type, "all") : [];
  return members.length
    ? { analysis: place.analysis, type, members }
    : otherwise();
}

function receiverBetween(
  { analysis, file, source, cursor, count }: Place,
  first: number,
  end: number
): Receiver | undefined {
  const [start, last] = [source.tokens[first], source.tokens[end - 1]];
  return start && last && first < end
    ? receiverAt(
        analysis,
        file,
        { start: start.start, end: last.end },
        cursor,
        count
      )
    : undefined;
}

/** The fields of a class or record, or the values of an array. */
function constructorAt(place: Place, level: Level): Calls | undefined {
  const { analysis, source } = place;
  let at = level.open - 1;
  while (at > 0 && ![Op.NEW, Op.ALLOC].includes(source.type(at))) {
    if (source.startsLine(at) && !source.startsLine(level.open)) {
      return undefined;
    }
    at--;
  }
  const node = nodeAt(place, Op.CONSTRUCTOR, at) as Constructor | undefined;
  const type = node?.type;
  const base = memberType(type);
  if (!type || !base) {
    return undefined;
  } else if (base.op === Op.ARRAY_TYPE) {
    const { baseType } = base as ArrayType;
    const value = `value: ${typeName(baseType)}`;
    return only([
      {
        signature: signature(
          `array of ${typeName(baseType)} { count of ${value}, ... }`,
          [{ label: "count" }, { label: value }],
          level.hasCount ? 1 : 0,
          "'10 of 0' is ten values that are 0. For a single value, leave out 'count of'.",
          `array of ${typeName(baseType)}`.length
        ),
        types: [undefined, baseType],
      },
    ]);
  }
  const fields = membersOf(type)
    .filter(({ node: n }) => n.op !== Op.METHOD_PROTO)
    .map(({ name, node: n }) => ({
      name,
      type: typeIn((n as VarDecl).type, type),
    }));
  const parts = fields.map((f) => ({
    label: `${f.name}: ${typeName(f.type)}`,
  }));
  const current = level.assigned ? level.fields.slice(-1)[0] : undefined;
  const active = fields.findIndex(({ name }) =>
    current === undefined ? !level.fields.includes(name) : name === current
  );
  const def = (base as NamedType).myDef;
  return only([
    {
      signature: signature(
        `${typeName(type)} { ${parts.map(({ label }) => label).join(", ")} }`,
        parts,
        active < 0 ? undefined : active,
        def ? commentAt(def, analysis) : "",
        typeName(type).length
      ),
      types: fields.map((f) => f.type),
    },
  ]);
}

type Declared = FunctionProto | MethodProto | ErrorDecl;

/** The signature of a function, a method, or an error. */
function describe(
  node: AstNode,
  analysis: Analysis,
  active: number,
  receiver?: Receiver
): Call {
  const shown = withArguments(node as Declared, receiver?.type);
  const parms = fieldsOf(shown.parmList);
  const label = signatureOf(shown).replace(
    /^(external )?function |^method /,
    ""
  );
  return {
    signature: signature(
      label,
      parms.map((parm) => ({ label: signatureOf(parm.node) })),
      active,
      commentAt(node, receiver?.analysis ?? analysis),
      label.indexOf("(")
    ),
    types: parms.map((parm) => (parm.node as VarDecl).type),
  };
}

/** The signature of a variable that points to a function. */
function describePointer(
  node: AstNode,
  type: FunctionType,
  analysis: Analysis,
  { commas }: Level
): Call {
  const types: Type[] = [];
  for (let arg = type.parmTypes; arg; arg = arg.next) {
    types.push(arg.type);
  }
  const written = typeName(type).replace(/ returns void$/, "");
  const label = `${nameOf(node)}: ptr to ${written}`;
  return {
    signature: signature(
      label,
      types.map((t) => ({ label: typeName(t) })),
      commas,
      commentAt(node, analysis),
      label.indexOf("(")
    ),
    types,
  };
}
