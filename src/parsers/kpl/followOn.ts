import { closestName } from "../shared/spelling";
import type { Analysis, Span } from "./analysis";
import {
  Argument,
  ArrayType,
  AsPtrToExpr,
  AstNode,
  Behavior,
  Case,
  ClassDef,
  Expression,
  Method,
  MethodProto,
  NamedType,
  PtrType,
  RecordType,
  SendExpr,
  Type,
  TypeDef,
  VarDecl,
} from "./compiler/ast";
import type { Token } from "./compiler/lexer";
import type { Report } from "./compiler/reporting";
import type { CompilerState } from "./compiler/state";
import { Op } from "./compiler/symbols";
import {
  classOf,
  expressionType,
  nameOf,
  nodeAt,
  routineOf,
  typeName,
} from "./program";
import { sourceTokens } from "./sourceTokens";
import { syntaxMistakes } from "./syntaxMistakes";

/** An error, and what the compiler prints below it. */
export interface Problem {
  readonly report: Report;
  readonly details: Report[];
  readonly span: Span;
  /** Where else the same name is wrong in the same way. */
  readonly repeats: Span[];
}

const UNDEFINED = /^This variable name is undefined|^There is no function with/;
const UNUSED = /^This variable was never used/;
const NOT_UNDERSTOOD = /^This message is not understood/;
export const NO_METHOD = /^There is no method for this method prototype/;
const NO_PROTOTYPE = /^There is no method prototype for this method/;
const NO_CLASS = /^There is no corresponding class with this name/;
export const NO_FUNCTION_BODY =
  /^The code file is missing a definition for this/;
const NO_MAIN = /^There is no prototype for the 'main' function/;
const WRONG_OPERATOR =
  /^(This built-in operator expects|Adding ptrs|Subtracting an? )/;
const WRONG_ARGUMENT = /^The type of this argument is not assignable/;
const ARGUMENT_COUNT =
  /^You (are missing one or more|have supplied too many) arg/;
const WRONG_PARAMETER = /^The type of this parameter (does not|fails to) match/;
const NO_FILE = /^File could not be opened/;
const RENAMED_PARAMETER = /^The name of this parameter does not match/;
const SAME_CASE = /^This CASE clause has the same value as some other CASE/;
const CHAR_WITHOUT_QUOTE = /^Expecting closing quote in character constant/;
const REST_OF_CHAR = /^End-of-(line|file) encountered within a char/;
const WRONG_IN_STRING =
  /^(Illegal character \S+ in string ignored|Maximum string length exceeded)$/;
const UNKNOWN_FIELD_SIZE =
  /^I am unable to determine the size of this variable \(since/;

/** Errors about a name that say the same thing wherever it is used. */
const ABOUT_A_NAME = [
  UNDEFINED,
  /^This type name is undefined/,
  /^In field access '\w+\.field'/,
  NOT_UNDERSTOOD,
];

/**
 * Errors that there is always another, better one for.  Of a type that
 * contains itself, that is the one at the field, see "isInItself".
 */
const CONSEQUENCES = [
  /^I am unable to determine the size of this (class|record)$/,
  /^Unable to determine the size of this parameter/,
  UNKNOWN_FIELD_SIZE,
  /^I am unable to determine the size of this variable since the number of array elements cannot/,
  /^I cannot determine the size of the expected type/,
  // The parser only accepts the value if there is a return type; the type
  // must have an error.
  /^This method\/function does not return a value, yet one is provided/,
];

/** What the compiler says next at a token that it has reported already. */
const SAID_NEXT = [
  CHAR_WITHOUT_QUOTE,
  UNDEFINED,
  UNUSED,
  NOT_UNDERSTOOD,
  NO_FUNCTION_BODY,
  /^This type name is undefined/,
  /^In array access 'a\[i\]', the expression 'a'/,
  /^In 'Expr sizeOf'/,
  /^In 'EXPR is(InstanceOf|KindOf) TYPE', the TYPE is not/,
  /^I cannot determine the size of the type of this expr/,
  /^The value following CASE must be/,
  /^The array size expression must be an integer value/,
  /^The index of this FOR statement/,
  /^The expression in this FREE statement/,
  /^The lefthand side of this assignment/,
  /^The name you have chosen for this field/,
  /^This is an array constructor for an array with a known size/,
  /^This class or interface is parameterized but/,
  /^You have supplied too many type arguments/,
];

/**
 * The errors without those that are the result of an earlier one: the compiler
 * goes on after an error, and then often trips over the same mistake again.
 */
export function withoutFollowOns(
  problems: readonly Problem[],
  analysis: Analysis
): Problem[] {
  const { state } = analysis;
  const own = withoutFollowingSyntax(problems, analysis);
  const wrongTypes = wronglyDeclaredTypes(own, state);
  const wrongCalls = argumentsOfWrongCalls(own, state);
  const isAbout = (patterns: readonly RegExp[], { report, details }: Problem) =>
    [report, ...details].some(({ message }) =>
      patterns.some((pattern) => pattern.test(message))
    );

  const seenAt = new Map<string, { said: Set<string>; badOperator: boolean }>();
  const names = new Map<string, Problem>();
  const isCharacterNoise = characterNoise(analysis);
  const isStringNoise = stringNoise(own, analysis);
  const first = own.filter((problem, i) => {
    const { report, details, span } = problem;
    const { message, token } = report;
    const place = `${span.file}:${span.start}`;
    const here = seenAt.get(place);
    const { said, badOperator } = here ?? { said: new Set<string>() };
    const words = [report, ...details].map(({ text }) => text).join("\n");
    const isRepeated = said.has(words);
    said.add(words);
    seenAt.set(place, {
      said,
      badOperator: badOperator || WRONG_OPERATOR.test(message),
    });
    if (
      isRepeated ||
      isCharacterNoise(problem) ||
      isStringNoise(problem) ||
      (here && isAbout(SAID_NEXT, problem)) ||
      (i > 0 && isAboutAnUnknownType(problem, state)) ||
      isAboutAnUnknownCase(problem, state) ||
      // The compiler makes up a result for a wrong operator.
      (badOperator && details.some(({ kind }) => kind === "type")) ||
      (WRONG_ARGUMENT.test(message) && wrongCalls.has(token)) ||
      (!WRONG_PARAMETER.test(message) &&
        details.some((detail) => wrongTypes.has(detail.token)))
    ) {
      return false;
    }
    if (token?.type === Op.ID && isAbout(ABOUT_A_NAME, problem)) {
      const key = [
        message,
        token.value,
        details.map(({ type }) => typeName(type)),
        routineOf(token, state)?.tokn.tokenPos ?? span.file,
      ].join("\n");
      const same = names.get(key);
      same?.repeats.push(span);
      names.set(key, same ?? problem);
      return !same;
    }
    return true;
  });

  const inItself = fieldsInThemselves(first, state);
  const causes = first.filter(
    (p) => inItself.has(p) || !isAbout(CONSEQUENCES, p)
  );
  const rest = causes.length ? causes : first;
  // The others can be many: the compiler never gives up on lexical errors.
  const errors = rest.filter(({ report }) => report.kind === "error");
  const explained = new Set(
    errors.filter(
      (problem, i) =>
        errors.some((other, j) => explains(other, problem, j < i, state)) ||
        hasErrorInArraySize(problem, errors, analysis) ||
        isInForeignComment(problem, errors, analysis)
    )
  );
  return rest.filter((problem) => !explained.has(problem));
}

/**
 * In 'ab', the second quote starts another character.  The same happens where
 * the character is not ASCII, since the compiler takes the first of its bytes;
 * the next byte has an error that says so.
 */
function characterNoise(analysis: Analysis): (problem: Problem) => boolean {
  let opening: Span | undefined;
  return ({ report, span }) => {
    const isChar = CHAR_WITHOUT_QUOTE.test(report.message);
    if (!isChar && !REST_OF_CHAR.test(report.message)) {
      return false;
    } else if (
      opening?.file === span.file &&
      !hasLineBreakBetween(opening, span, analysis)
    ) {
      return true;
    }
    opening = span;
    const text = analysis.source(span.file)?.text ?? "";
    return isChar && text.charCodeAt(span.start + 1) > 0x7f;
  };
}

/** At something that a string cannot have, after its first line. */
function isInLaterLine({ report, span }: Problem, analysis: Analysis): boolean {
  return (
    WRONG_IN_STRING.test(report.message) &&
    !!analysis
      .source(span.file)
      ?.text.slice(span.start, span.end)
      .includes("\n")
  );
}

/**
 * What is wrong with a string after its first line, such as a tab, is most
 * likely not in the string at all, but follows from a missing quote.  That
 * gives other errors.
 */
function stringNoise(
  problems: readonly Problem[],
  analysis: Analysis
): (problem: Problem) => boolean {
  const last = new Map<string, number>();
  for (const { report, span } of problems) {
    const isOther = ["syntax", "lexical"].includes(report.kind);
    if (isOther && !WRONG_IN_STRING.test(report.message)) {
      last.set(span.file, Math.max(last.get(span.file) ?? 0, span.start));
    }
  }
  return (problem) =>
    problem.span.start <= (last.get(problem.span.file) ?? -1) &&
    isInLaterLine(problem, analysis);
}

/**
 * The errors at the fields through which a class or record contains itself.
 * Of a circle through more than one type, only the first field counts.
 */
function fieldsInThemselves(
  problems: readonly Problem[],
  state: CompilerState
): Set<Problem> {
  const found = new Set<Problem>();
  const known = new Set<Token>();
  for (const problem of problems) {
    const { message, token } = problem.report;
    if (UNKNOWN_FIELD_SIZE.test(message) && !known.has(token)) {
      const circle = circleOf(token, state);
      if (circle.length) {
        found.add(problem);
      }
      circle.forEach((field) => known.add(field));
    }
  }
  return found;
}

/** Whether a token is the name of a field with the type that it is in. */
export function isInItself(token: Token, state: CompilerState): boolean {
  return circleOf(token, state).length > 0;
}

/** The fields from one back to the type that it is in, itself included. */
function circleOf(field: Token, state: CompilerState): Token[] {
  for (const owner of state.parsedNodes) {
    if (owner.op === Op.CLASS_DEF || owner.op === Op.RECORD_TYPE) {
      // A subclass has the field too, and may be the one in the circle.
      const decl = [...fieldsIn(owner)].find(({ tokn }) => tokn === field);
      const path = decl && pathTo(owner, decl.type, new Set());
      if (path) {
        return [field, ...path];
      }
    }
  }
  return [];
}

function* fieldsIn(owner: AstNode): Iterable<VarDecl> {
  const { fields } = owner as ClassDef | RecordType;
  for (let field: VarDecl = fields; field; field = field.next) {
    yield field;
  }
}

/** The fields in the way from a type to one that is a part of it. */
function pathTo(
  target: AstNode,
  type: AstNode | null,
  seen: Set<AstNode>
): Token[] | undefined {
  if (type === target) {
    return [];
  } else if (!type || seen.has(type)) {
    return undefined;
  }
  seen.add(type);
  switch (type.op) {
    case Op.NAMED_TYPE:
      return pathTo(target, (type as NamedType).myDef, seen);
    case Op.TYPE_DEF:
      return pathTo(target, (type as TypeDef).type, seen);
    case Op.ARRAY_TYPE:
      return pathTo(target, (type as ArrayType).baseType, seen);
    case Op.CLASS_DEF:
    case Op.RECORD_TYPE:
      for (const { tokn, type: inner } of fieldsIn(type)) {
        const path = pathTo(target, inner, seen);
        if (path) {
          return [tokn, ...path];
        }
      }
  }
  return undefined;
}

/** A "case" without a value counts as 0, and then looks like another. */
function isAboutAnUnknownCase(
  { report, details }: Problem,
  state: CompilerState
): boolean {
  return (
    SAME_CASE.test(report.message) &&
    [report, ...details].some(({ token }) => {
      const node = nodeAt(token, Op.CASE, state) as Case | undefined;
      return !!node && node.expr?.op !== Op.INT_CONST;
    })
  );
}

/**
 * The compiler goes on with no type, or with its own "void", for an expression
 * that it has already reported an error in.
 */
function isAboutAnUnknownType(
  { report, details }: Problem,
  state: CompilerState
): boolean {
  const isUnknown = (type: unknown) =>
    !type ||
    type === state.basicVoidType ||
    ((type as AstNode).op === Op.NAMED_TYPE && !(type as NamedType).myDef);
  if (/^You do not need 'asPtrTo' here/.test(report.message)) {
    const node = nodeAt(report.token, Op.AS_PTR_TO_EXPR, state) as
      | AsPtrToExpr
      | undefined;
    return (
      isUnknown(node && expressionType(node.expr)) ||
      isUnknown(innermostType(node?.type))
    );
  } else if (/^The lefthand side of this assignment/.test(report.message)) {
    const node = nodeAt(report.token, Op.SEND_EXPR, state);
    return !!node && isUnknown(expressionType(node as Expression));
  } else if (/^This built-in operator expects/.test(report.message)) {
    const node = nodeAt(report.token, Op.SEND_EXPR, state) as SendExpr;
    return !!node && isUnknown(expressionType(node.argList.expr));
  }
  return details.some(({ kind, type }) => kind === "type" && isUnknown(type));
}

/** Such as the "T" of "ptr to array of T". */
function innermostType(type: Type | null | undefined): unknown {
  while (type?.op === Op.PTR_TYPE || type?.op === Op.ARRAY_TYPE) {
    type = (type as PtrType | ArrayType).baseType;
  }
  return type;
}

/** The types of parameters that have an error themselves, by their tokens. */
function wronglyDeclaredTypes(
  problems: readonly Problem[],
  state: CompilerState
): Set<Token> {
  const types = new Set<Token>();
  for (const { report } of problems) {
    if (WRONG_PARAMETER.test(report.message)) {
      const parameter = nodeAt(report.token, Op.PARAMETER, state);
      const type = (parameter as VarDecl | undefined)?.type;
      if (type) {
        types.add(type.tokn);
      }
    }
  }
  return types;
}

/**
 * The arguments of calls that have too many or too few of them.  With one
 * missing, the others are compared to the wrong parameters.
 */
function argumentsOfWrongCalls(
  problems: readonly Problem[],
  state: CompilerState
): Set<Token> {
  const tokens = new Set<Token>();
  for (const { report } of problems) {
    if (ARGUMENT_COUNT.test(report.message)) {
      const call = state.parsedNodes.find(
        (node) => node.tokn === report.token && "argList" in node
      ) as (AstNode & { argList: Argument }) | undefined;
      for (let arg = call?.argList; arg; arg = arg.next) {
        tokens.add(arg.expr.tokn);
      }
    }
  }
  return tokens;
}

/** Whether two errors are about one mistake, and "other" says it better. */
function explains(
  { report: other, details }: Problem,
  { report }: Problem,
  isEarlier: boolean,
  state: CompilerState
): boolean {
  const { message, token } = report;
  const name = String(token?.value);
  if (UNUSED.test(message)) {
    // The declaration or the use is misspelled.
    return (
      UNDEFINED.test(other.message) &&
      isClose(String(other.token?.value), name) &&
      routineOf(other.token, state) === routineOf(token, state)
    );
  } else if (UNDEFINED.test(message)) {
    return (
      RENAMED_PARAMETER.test(other.message) &&
      details.some((detail) => detail.token.value === name) &&
      routineOf(other.token, state) === routineOf(token, state)
    );
  } else if (NO_MAIN.test(message)) {
    return (
      NO_FUNCTION_BODY.test(other.message) &&
      isClose(String(other.token?.value), "main")
    );
  } else if (NO_METHOD.test(message)) {
    const proto = nodeAt(token, Op.METHOD_PROTO, state) as MethodProto;
    const cl = proto && classOf(proto, state);
    if (NO_PROTOTYPE.test(other.message)) {
      const method = nodeAt(other.token, Op.METHOD, state) as Method;
      return !!method && protoNamedLike(method) === proto;
    } else if (NO_CLASS.test(other.message)) {
      const behavior = nodeAt(other.token, Op.BEHAVIOR, state) as Behavior;
      return !!cl && !!behavior && isClose(behavior.id, cl.id);
    }
    // A class that has no behavior yet is one thing to do, not one each.
    const otherProto = nodeAt(other.token, Op.METHOD_PROTO, state);
    return (
      isEarlier &&
      NO_METHOD.test(other.message) &&
      !!cl &&
      !cl.methods &&
      classOf(otherProto as MethodProto, state) === cl
    );
  } else if (NOT_UNDERSTOOD.test(message) && NO_PROTOTYPE.test(other.message)) {
    const method = nodeAt(other.token, Op.METHOD, state) as Method;
    const send = nodeAt(token, Op.SEND_EXPR, state);
    return !!method && !!send && nameOf(method) === nameOf(send);
  }
  return false;
}

/** The prototype without a method that a misspelled method was meant for. */
export function protoNamedLike(method: Method): MethodProto | undefined {
  const protos: MethodProto[] = [];
  for (let p = method.myClass?.methodProtos; p; p = p.next as MethodProto) {
    if (!p.myMethod) {
      protos.push(p);
    }
  }
  const name = closestName(nameOf(method), protos.map(nameOf));
  return protos.find((proto) => nameOf(proto) === name);
}

function isClose(a: string, b: string): boolean {
  return closestName(a, [b]) !== undefined;
}

/** Whether it is a word in "x = 1 // One", which has an error at the "//". */
function isInForeignComment(
  { report, span }: Problem,
  problems: readonly Problem[],
  analysis: Analysis
): boolean {
  const source = sourceTokens(analysis, span.file);
  const i = source.indexOf(report.token);
  const line = source.lineStart(i);
  return (
    UNDEFINED.test(report.message) &&
    source.tokens
      .slice(line, i)
      .some((_, n) => source.textAt(line + n) === "//") &&
    problems.some(
      (other) =>
        NOT_UNDERSTOOD.test(other.report.message) &&
        other.report.token.value === "//" &&
        other.span.file === span.file
    )
  );
}

/** Whether the size cannot be evaluated because of another error in it. */
function hasErrorInArraySize(
  { report, span }: Problem,
  problems: readonly Problem[],
  analysis: Analysis
): boolean {
  if (!/^The array size expression must be an integer/.test(report.message)) {
    return false;
  }
  const source = sourceTokens(analysis, span.file);
  const from = source.indexOf(report.token);
  const to = source.tokens.findIndex((t, i) => i > from && t.type === Op.OF);
  return problems.some(
    (other) =>
      UNDEFINED.test(other.report.message) &&
      other.span.file === span.file &&
      other.report.token.start > report.token.start &&
      other.report.token.start < (source.tokens[to]?.start ?? 0)
  );
}

/**
 * After an error, the parser can miss the end of a method and then stop at the
 * next one, which is where it should be.
 */
function isMethodInPlace({ report, span }: Problem, analysis: Analysis) {
  const source = sourceTokens(analysis, span.file);
  const open = source.openBlocks(source.indexOf(report.token)).pop();
  return report.token.type === Op.METHOD && open?.token.type === Op.BEHAVIOR;
}

function withoutFollowingSyntax(
  problems: readonly Problem[],
  analysis: Analysis
): Problem[] {
  const files = new Map<string, Problem[]>();
  for (const problem of problems) {
    const { report, span } = problem;
    if (report.kind === "syntax") {
      files.set(span.file, [...(files.get(span.file) ?? []), problem]);
    }
  }
  if (!files.size) {
    return [...problems];
  }

  const followOns = new Set<Problem>();
  for (const problem of problems) {
    const { report, span } = problem;
    const firstInFile = files.get(span.file)?.[0].span.start ?? Infinity;
    if (
      // After an error in "uses", other words are taken for package names.
      (NO_FILE.test(report.message) && firstInFile <= span.start) ||
      /^Circularity in package-use/.test(report.message) ||
      report.kind === "tooMany"
    ) {
      followOns.add(problem);
    }
  }
  for (const [file, inFile] of files) {
    const last = Math.max(...inFile.map(({ report }) => report.token.start));
    const mistakes =
      inFile.length > 1 ? syntaxMistakes(analysis, file, last) : undefined;
    inFile.forEach((problem, i) => {
      const { report, span } = problem;
      // The compiler can report two errors at one token.
      const isMistake = mistakes?.delete(report.token.start) || i === 0;
      const isAfterLexical = problems.some(
        (other) =>
          other.report.kind === "lexical" &&
          !NO_FILE.test(other.report.message) &&
          other.span.file === file &&
          other.span.start <= span.start &&
          !hasLineBreakBetween(other.span, span, analysis) &&
          !isInLaterLine(other, analysis)
      );
      if (
        !isMistake ||
        isAfterLexical ||
        (i > 0 && isMethodInPlace(problem, analysis))
      ) {
        followOns.add(problem);
      }
    });
  }
  return problems.filter((problem) => !followOns.has(problem));
}

function hasLineBreakBetween(a: Span, b: Span, analysis: Analysis): boolean {
  const text = analysis.source(a.file)?.text ?? "";
  return text.slice(a.end, b.start).includes("\n");
}
