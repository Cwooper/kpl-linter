import { closestNames, isSurelyMeant } from "../shared/spelling";
import type { Analysis } from "./analysis";
import {
  addAfter,
  change,
  KplFix,
  notKplFixes,
  remove,
  removeVariable,
  typeEnd,
} from "./changes";
import {
  AstNode,
  Constructor,
  Expression,
  FieldAccess,
  Method,
  MethodProto,
  NamedType,
  PtrType,
  SendExpr,
  Type,
} from "./compiler/ast";
import { extractFileIndex, Token } from "./compiler/lexer";
import { Mapping } from "./compiler/mapping";
import type { Report } from "./compiler/reporting";
import type { CompilerState } from "./compiler/state";
import { NULL, Op } from "./compiler/symbols";
import {
  addFunction,
  addMethod,
  listMain,
  listMethod,
  matchHeadings,
  matchParameters,
  renameAt,
} from "./declarationFixes";
import { isInItself, Problem, protoNamedLike } from "./followOn";
import {
  classOf,
  errorNames,
  expressionType,
  membersOf,
  Named,
  nameOf,
  namesOf,
  nodeAt,
  routineOf,
  typeName,
  typeNames,
  variableNames,
} from "./program";
import { SourceTokens, sourceTokens } from "./sourceTokens";
import { notKpl, Wording } from "./syntaxWording";

/** What the compiler calls the two types that do not match. */
const EXPECTED =
  /^(The expected (type|class) is|The type of the left-hand side is|The parameter type in the function prototype is|The return type in the function prototype is|The type of this parameter in the error declaration is|The interface requires |It should be equal to )/;
const ACTUAL =
  /^(The type of (the expression|the right-hand side|the right operand|the method parameter|the receiver|this method's parameter|this parameter in the catch clause|this expression|'expr') is|This expression cannot point to|The class of ObjectExpr is|The (parameter|return) type in the function is|The return type of this method is|This method's return type is|The parameter type in the sub|The type returned in the sub)/;

/** An error about types and names, and what is known about it. */
class Mistake {
  readonly token: Token;
  readonly state: CompilerState;
  readonly expected: string;
  /** "'bool'", or what is easier to understand than its type. */
  readonly actual: string;
  /** The compiler stops after 100 errors, and may not have got to the types. */
  readonly hasTypes: boolean;

  constructor(readonly problem: Problem, readonly analysis: Analysis) {
    this.token = problem.report.token;
    this.state = analysis.state;
    const { expected, actual } = typesOf(problem.details);
    this.expected = expected ? quoted(expected) : "";
    this.actual = actual ? this.describe(actual) : "";
    this.hasTypes = !!expected && !!actual;
  }

  /** The name at the token; methods can have more than one word. */
  get name(): string {
    const { state, token } = this;
    for (const op of [Op.SEND_EXPR, Op.METHOD, Op.METHOD_PROTO]) {
      const node = nodeAt(token, op, state);
      if (node) {
        return nameOf(node);
      }
    }
    return String(token.value).replace("_prefix_", "");
  }

  get kind(): "method" | "function" {
    const routine = routineOf(this.token, this.state);
    return routine?.op === Op.METHOD ? "method" : "function";
  }

  /** A type for "but this is ...". */
  describe(type: Type): string {
    if (type.op === Op.TYPE_OF_NULL_TYPE) {
      return "null";
    }
    return quoted(type);
  }

  /** What a detail such as "Here is the other name" points at. */
  detail(pattern: RegExp): Token | undefined {
    return this.problem.details.find(({ message }) => pattern.test(message))
      ?.token;
  }

  /** With a change to the tokens around the one of the error. */
  fixed(
    message: string,
    fix: (source: SourceTokens, i: number) => KplFix[]
  ): Wording {
    const file = fileOf(this.token, this.state);
    const source = sourceTokens(this.analysis, file);
    return { message, fixes: fix(source, source.indexOf(this.token)) };
  }

  expression(): Expression | undefined {
    return this.state.parsedNodes.find(
      (node) => node.tokn === this.token && "checkedType" in node
    ) as Expression | undefined;
  }

  /** ", but this is 'int'", or nothing if it is not known. */
  butThisIs(expr = this.expression()): string {
    const type = expr && expressionType(expr);
    return type ? `, but this is ${this.describe(type)}` : "";
  }
}

function quoted(type: Type): string {
  return `'${typeName(type)}'`;
}

function typesOf(details: readonly Report[]): {
  expected?: Type;
  actual?: Type;
} {
  const find = (pattern: RegExp) =>
    details.find(
      ({ kind, message }) => kind === "type" && pattern.test(message)
    )?.type;
  const types = { expected: find(EXPECTED), actual: find(ACTUAL) };
  return areSwapped(details)
    ? { expected: types.actual, actual: types.expected }
    : types;
}

/** Where the compiler copies an array, it has the types the wrong way around. */
function areSwapped(details: readonly Report[]): boolean {
  return details.some(({ message }) =>
    /^When copying an array, the types of the array elements/.test(message)
  );
}

/** "X must be 'bool', but this is 'int'", for the types that do not match. */
const mustBe =
  (what: string, verb = "must be") =>
  (m: Mistake): string =>
    m.hasTypes
      ? `${what} ${verb} ${m.expected}, but this ${
          returnsNothing(m) ? "returns nothing" : `is ${m.actual}`
        }`
      : `${what} has the wrong type`;

/** "X is 'int', but this is 'bool'" */
const is = (what: string) => mustBe(what, "is");

/** A call of a function without a result has the type "void". */
function returnsNothing({ problem, token }: Mistake): boolean {
  return (
    token.type === Op.ID && typesOf(problem.details).actual?.op === Op.VOID_TYPE
  );
}

const onlyUnsafe = (what: string) =>
  `${what} is only allowed with the '-unsafe' option`;

const oneArgument = (name: string) => `'${name}' takes one argument`;

/** The other definition can be in a package that this one uses. */
const alreadyDefined = (m: Mistake) => {
  const other = m.detail(/^Here is the other/);
  const owner = other && packageOf(other, m.state);
  if (!other || owner === packageOf(m.token, m.state)) {
    return `'${m.name}' is already defined in this package`;
  }
  // "uses X renaming a to b" can make the names the same.
  return other.value === m.token.value
    ? `'${m.name}' is already defined in the package '${owner}'`
    : `'${m.name}' gets the same name as '${other.value}' in the package '${owner}'`;
};
const nameTaken = (m: Mistake) =>
  `The name '${m.name}' is already used here; choose another name`;
const isBuiltIn = (m: Mistake) =>
  `'${m.name}' is built into KPL; choose another name`;
const typeArguments = (what: string) =>
  `This has a different number of types in '[...]' than ${what}`;

function noMember(m: Mistake): string | Wording {
  let owner = ownerOf(nodeAt(m.token, Op.FIELD_ACCESS, m.state), m.state);
  const isMethod = membersOf(owner).some(
    ({ name, node }) => name === m.name && node.op === Op.METHOD_PROTO
  );
  if (isMethod) {
    return m.fixed(
      `'${m.name}' is a method; to call it, write '${m.name} (...)'`,
      (source, i) => [addAfter(source, i, " ()")]
    );
  }
  while (owner?.op === Op.PTR_TYPE) {
    owner = (owner as PtrType).baseType;
  }
  const what =
    owner?.op === Op.NAMED_TYPE
      ? `'${(owner as NamedType).id}'`
      : "This record";
  return `${what} has no field '${m.name}'`;
}

/** At a message to something without methods, or without this one. */
function notUnderstood(m: Mistake): string | Wording {
  const isOperator = m.token.type === Op.OPERATOR;
  const what = isOperator ? "operator" : "method";
  const other = isOperator && notKpl(m.name, operatorNames(m.state));
  if (other) {
    return m.fixed(other, notKplFixes);
  } else if (m.actual === "null") {
    return `null has no ${what} '${m.name}'`;
  } else if (m.actual === "'void'") {
    return `'${m.name}' cannot be used on something that returns nothing`;
  }
  return `${m.actual} has no ${what} '${m.name}'`;
}

function wrongOperand(m: Mistake): string {
  const expected = /to be (?:an? )?(.*)$/.exec(m.problem.report.message)?.[1];
  const words = (expected ?? "").split(/, | or /).map((word) => {
    const [name] = word.replace(/^an? /, "").split(" ");
    return name === "ptr"
      ? "a pointer"
      : name === "object"
      ? "an object"
      : `'${name}'`;
  });
  const node = nodeAt(m.token, Op.SEND_EXPR, m.state) as SendExpr | undefined;
  const operand = node?.argList?.expr;
  const type = operand && expressionType(operand);
  const but = !type
    ? ""
    : type.op === Op.VOID_TYPE
    ? ", but it returns nothing"
    : `, but it is ${m.describe(type)}`;
  return `The right side of '${m.name}' must be ${oneOf(words)}${but}`;
}

function oneOf(words: string[]): string {
  return words.length > 2
    ? `${words.slice(0, -1).join(", ")}, or ${words[words.length - 1]}`
    : words.join(" or ");
}

/** The class of a method, from its behavior or from a prototype. */
function className(m: Mistake): string {
  const method = nodeAt(m.token, Op.METHOD, m.state) as Method | undefined;
  const proto = nodeAt(m.token, Op.METHOD_PROTO, m.state) as
    | MethodProto
    | undefined;
  const cl = method?.myClass ?? (proto && classOf(proto, m.state));
  return cl ? `'${cl.id}'` : "This class";
}

const different = (what: string, where: string) => (m: Mistake) =>
  `${what} ${m.actual} here, but ${m.expected} ${where}`;

const parameterCount = (where: string) => (m: Mistake) =>
  `'${m.name}' has a different number of parameters ${where}`;

const parameterName =
  (where: string) =>
  (m: Mistake): Wording => {
    const other = m.detail(/^Here is the name used/);
    return {
      message: `This parameter is '${m.name}' here, but '${other?.value}' ${where}`,
      fixes: other ? matchParameters(m.token, other, m.analysis) : [],
    };
  };

/** For what does not match in a heading and the one that declares it. */
const matched =
  (wording: (m: Mistake) => string) =>
  (m: Mistake): Wording => ({
    message: wording(m),
    fixes: matchHeadings(m.token, m.analysis),
  });

const unused = (m: Mistake) =>
  m.fixed(`'${m.name}' is never used`, (source, i) =>
    // It may be that the rest is not written yet.
    removeVariable(source, i).map((fix) => ({ ...fix, isGuess: true }))
  );

const missingArgument = "This call has too few arguments";
const extraArgument = "This call has too many arguments";
const unusedResult = (m: Mistake) => `The result of '${m.name}' is not used`;
const recursiveType = "This type contains itself";
const unknownArraySize = "The compiler cannot tell the size of this array";
const operatorTaken = (m: Mistake) =>
  `A method '${m.name}' is confusing here, since '${m.name}' is built in for pointers`;
const missingField = (m: Mistake) =>
  `Missing a value for the field '${m.detail(/^Here is the missing/)?.value}'`;
const wrongOverride = "in the class it overrides";
const inInterface = "in the interface";
const conflict =
  "This gets the same method from two unrelated classes or interfaces of another package, which put it in different places";
const constantOutOfRange = "The result does not fit in an 'int'";
const notANumber = "The result of this is not a number";
const shiftAmount = "A shift must be by 0 to 31 bits";
const sizeUnknown = (m: Mistake) =>
  isInItself(m.token, m.state)
    ? recursiveType
    : "The compiler cannot tell the size of this";

/** By the exact words of the compiler. */
const ERRORS: Record<
  string,
  string | ((m: Mistake) => string | Wording) | undefined
> = {
  // Names
  "This variable name is undefined at this point": (m) =>
    `'${m.name}' is not defined`,
  "This type name is undefined": (m) => `There is no type '${m.name}'`,
  "There is no function with this name (nor is there a variable with this name known at this point)":
    (m) => {
      const other = notKpl(m.name, operatorNames(m.state));
      return other
        ? m.fixed(other, notKplFixes) // Such as "(a) or (b)".
        : `There is no function '${m.name}'`;
    },
  "In field access 'record.field', this field is not in this record": noMember,
  "In field access 'ObjectExpr.field', this field is not in this class":
    noMember,
  "In 'expr.field' the expression before the '.' is not a 'class', 'ptr to class', 'record', or 'ptr to record'":
    (m) => `${capitalize(m.actual)} has no fields`,
  "This message is not understood by this type of receiver (1)": notUnderstood,
  "This message is not understood by this type of receiver (2)": notUnderstood,
  "This is not a field in this class": (m) => `There is no field '${m.name}'`,
  "This is not a field in this record": (m) => `There is no field '${m.name}'`,
  "There is no declaration for the error named in this TRY statement": (m) =>
    `There is no error '${m.name}'`,
  "There is no declaration for the error named in this CATCH clause": (m) =>
    `There is no error '${m.name}'`,
  "There is no corresponding class with this name": (m) =>
    `There is no class '${m.name}'`,
  "This superclass could not be located": (m) =>
    `There is no class '${m.name}'`,
  "This interface could not be located": (m) =>
    `There is no interface '${m.name}'`,
  "This variable names something that is not a local, global, parameter, class field, function, or constant":
    (m) => `'${m.name}' is not a variable, constant, or function`,
  "This type names something that is not a class, interface, typeDef, or type parameter":
    (m) => `'${m.name}' is not a type`,
  "You are attempting to invoke something that is not a function (or local, global, parameter, or class field)":
    (m) => `'${m.name}' is not a function`,
  "The thing you are invoking here does not have type 'ptr to function'": (m) =>
    `'${m.name}' is not a function`,
  "The thing listed in the superclass clause names something other than a class":
    (m) => `'${m.name}' is not a class`,
  "Classes may only implement interfaces; this is not an interface": (m) =>
    `'${m.name}' is not an interface`,
  "Interfaces may only extend other interfaces; this is not an interface": (
    m
  ) => `'${m.name}' is not an interface`,
  "The name used here must match the name of a class": (m) =>
    `'${m.name}' is not a class`,
  "This variable was never used in this function; please eliminate it or comment it out":
    unused,
  "This variable was never used in this method; please eliminate it or comment it out":
    unused,
  "Something is wrong with this expression; there should be another error message concerning the problem":
    "This has a problem that another error explains",

  // Names that are used twice
  "This name is already defined within this package": alreadyDefined,
  "This error has already been declared within this package": alreadyDefined,
  "There are two definitions of this function": alreadyDefined,
  "The name to be used for this item also names something else in this package":
    alreadyDefined,
  "The name to be used for this error already names a different error in this package":
    alreadyDefined,
  "This function has the same name as a function supplied in another package": (
    m
  ) => `Another package already has a function '${m.name}'`,
  "The name you have chosen for this variable is already in use at this point; please choose a different name":
    nameTaken,
  "The name you have chosen for this parameter is already in use at this point; please choose a different name":
    nameTaken,
  "The name you have chosen for this field is already in use at this point; please choose a different name":
    nameTaken,
  "The name for this type parameter is already in use": nameTaken,
  "A field with this name already exists in this class": (m) =>
    `This class already has a field '${m.name}'`,
  "Each field name must be different": (m) =>
    `This record already has a field '${m.name}'`,
  "Another method with the same selector already exists in this class": (m) =>
    `This class already has a method '${m.name}'`,
  "A method prototype with this selector already exists in this class": (m) =>
    `This class already lists a method '${m.name}'`,
  "A message with this selector already exists in this interface": (m) =>
    `This interface already lists a method '${m.name}'`,
  "There must not be multiple behaviors for any class": (m) =>
    `The class '${m.name}' already has a behavior`,
  "This happens to be the name of a built-in primitive function; please select a different name":
    isBuiltIn,
  "This item happens to have the same name as that of a built-in primitive function; please select a different name":
    isBuiltIn,
  "This field happens to have the same name as that of a built-in primitive function; please select a different name":
    isBuiltIn,
  "The 'to' symbol happens to be the same as the name of a built-in primitive function; please select a different symbol":
    (m) =>
      `The new name for '${m.name}' is built into KPL; choose another name`,

  // Statements
  "The conditional expression in this IF statement does not have type 'bool'":
    mustBe("An 'if' condition"),
  "The conditional expression in this WHILE statement does not have type 'bool'":
    mustBe("A 'while' condition"),
  "The conditional expression in 'DO stmts UNTIL expr' does not have type 'bool'":
    mustBe("An 'until' condition"),
  "The expression on the righthand side of this assignment does not have the correct type":
    is("The left side"),
  "The lefthand side of this assignment is not an l-value; it is not something that can be assigned to":
    "Only a variable, a field, or an element of an array can be assigned to",
  "The initializing expression does not have the correct type": (m) =>
    is("This variable")(m).replace("but this", "but its value"),
  "The value in this RETURN statement does not have the type being returned by this method/function":
    (m) => mustBe(`This ${m.kind}`, "returns")(m),
  "This method/function does not return a value, yet one is provided in this RETURN statement":
    (m) => `This ${m.kind} has no result, so 'return' cannot have a value`,
  "Execution may fall through the bottom of this function; please add a RETURN statement (with return-expression)":
    (m) =>
      `${
        m.token.type === Op.ID ? `'${m.name}'` : "This function"
      } can end without returning a value; add a 'return'`,
  "Execution may fall through the bottom of this method; please add a RETURN statement (with return-expression)":
    (m) => `'${m.name}' can end without returning a value; add a 'return'`,
  "Execution can never reach the bottom of the loop body; therefore this loop will not iterate":
    "This loop never repeats, since its body never gets to the end",
  "This statement is unreachable (dead code) and will never be executed":
    "This statement can never run",
  "This function returns a value; you must either assign this value to some variable or change the function to return nothing":
    unusedResult,
  "This send-statement returns a value; you must either assign this value to some variable or change the method to return nothing":
    unusedResult,
  "This built-in function returns a value; it may not be used as a statement":
    unusedResult,
  "This built-in method returns a value; it may not be used as a statement":
    unusedResult,
  "The index of this FOR statement must have type 'int'": (m) =>
    `The variable of a 'for' loop must be 'int'${m.butThisIs()}`,
  "The index of this FOR statement is not an l-value; it is not something that can be assigned to":
    "A 'for' loop needs a variable to count with",
  "The starting value in this FOR statement does not have the correct type":
    mustBe("The first value of a 'for' loop"),
  "The stopping value in this FOR statement does not have the correct type":
    mustBe("The last value of a 'for' loop"),
  "The increment value in this FOR statement does not have the correct type":
    mustBe("The step of a 'for' loop"),
  "The step expression in this FOR loop is negative":
    "The step of a 'for' loop must be at least 1",
  "The expression in this SWITCH statement must have type 'int'": mustBe(
    "The value of a 'switch'"
  ),
  "The expression following CASE must have type 'int'": mustBe(
    "The value of a 'case'"
  ),
  "The value following CASE must be an integer whose value can be determined at compile-time":
    "The value of a 'case' must be a constant",
  "This CASE clause has the same value as some other CASE in this SWITCH":
    "Another 'case' has the same value",
  "This CATCH clause catches the same error as some other CATCH in this TRY statement":
    (m) => `Another 'catch' already catches '${m.name}'`,
  "This TRY statement has no CATCH clauses; either eliminate 'try' and 'endTry' or add some CATCH clauses":
    "This 'try' has no 'catch'",
  "This catch does not have the same number of parameters as the corresponding error declaration":
    parameterCount("than where the error is declared"),
  "The type of this parameter fails to match the type of the corresponding parameter in the error declaration (perhaps it is not general enough)":
    different("This parameter is", "where the error is declared"),
  "The expression in this FREE statement is not a pointer": (m) =>
    `'free' needs a pointer${m.butThisIs()}`,

  // Calls
  "The type of this argument is not assignable to the type of the corresponding parameter":
    mustBe("This argument"),
  "The type of this argument is not assignable the type of the corresponding parameter":
    mustBe("This argument"),
  "You are missing one or more arguments in this invocation": missingArgument,
  "You are missing one or more arguments in this message-send": missingArgument,
  "You have supplied too many arguments in this invocation": extraArgument,
  "You have supplied too many arguments in this message-send": extraArgument,
  "Primitive INT_TO_DOUBLE expects its argument to be of type int": mustBe(
    "The argument of 'intToDouble'"
  ),
  "Primitive DOUBLE_TO_INT expects its argument to be of type double": mustBe(
    "The argument of 'doubleToInt'"
  ),
  "Primitive INT_TO_CHAR expects its argument to be of type int": mustBe(
    "The argument of 'intToChar'"
  ),
  "Primitive CHAR_TO_INT expects its argument to be of type char": mustBe(
    "The argument of 'charToInt'"
  ),
  "Primitive PTR_TO_BOOL expects its argument to be of type ptr": mustBe(
    "The argument of 'ptrToBool'"
  ),
  // The compiler calls these two for "x == 0" and "x != 0".
  "Primitive I_IS_ZERO expects its argument to be of type int": mustBe(
    "What is compared with 0"
  ),
  "Primitive I_NOT_ZERO expects its argument to be of type int": mustBe(
    "What is compared with 0"
  ),
  "Primitive INT_TO_DOUBLE expects exactly one argument":
    oneArgument("intToDouble"),
  "Primitive DOUBLE_TO_INT expects exactly one argument":
    oneArgument("doubleToInt"),
  "Primitive INT_TO_CHAR expects exactly one argument":
    oneArgument("intToChar"),
  "Primitive CHAR_TO_INT expects exactly one argument":
    oneArgument("charToInt"),
  "Primitive PTR_TO_BOOL expects exactly one argument":
    oneArgument("ptrToBool"),
  "Primitive I_IS_ZERO expects exactly one argument": oneArgument("iIsZero"),
  "Primitive I_NOT_ZERO expects exactly one argument": oneArgument("iNotZero"),
  "Primitive POS_INF expects no arguments": "'posInf' takes no arguments",
  "Primitive NEG_INF expects no arguments": "'negInf' takes no arguments",
  "Primitive NEG_ZERO expects no arguments": "'negZero' takes no arguments",
  "Self may only be used within a method, not within a function":
    "'self' can only be used in a method",
  "Super may only be used within a method, not within a function":
    "'super' can only be used in a method",
  "Super may only be used as the target of a message send; use 'self' instead":
    "'super' can only be used to call a method",
  "Dereferencing super is not allowed; either use '* self' or use super directly, as in 'super.meth (x)' or 'super at: x put: y' or 'super ++ x'":
    "'*' cannot be used on 'super'",
  "This message was not overridden in this class; use 'self' not 'super'": (
    m
  ) =>
    m.fixed(
      `This class has no '${m.name}' of its own; use 'self', not 'super'`,
      (source, i) => {
        const at = [i - 1, i - 2].find((n) => source.type(n) === Op.SUPER);
        return at === undefined ? [] : [change(source, at, at, "self")];
      }
    ),

  // Operators and arrays
  "The dereference operator may only be applied to ptr types (Objects may understand a prefix * method, but this is not an object)":
    (m) => `'*' needs a pointer, but this is ${m.actual}`,
  "When comparing objects, the types of the two operands must be related but are not":
    (m) =>
      `The two sides of '${m.name}' can never be equal, since their classes are not related`,
  "In array access 'a[i]', the expression 'a' is not an array": (m) =>
    `Only an array can have an index${m.butThisIs()}`,
  "In array access 'a[i]', the index expression 'i' is not an int": mustBe(
    "The index of an array"
  ),
  "In 'Expr sizeOf', this expression is not an array": (m) =>
    `'arraySize' needs an array${m.butThisIs()}`,
  "Taking the address of a function is not allowed; just use the function name directly and a 'ptr to function' will be understood":
    (m) =>
      m.fixed(
        "Leave out the '&'; the name of a function already is a pointer to it",
        (source, i) => [remove(source, i, i)]
      ),
  "You may only coerce a ptr or an int into a ptr type": (m) =>
    `'asPtrTo' needs a pointer or an 'int', but this is ${m.actual}`,
  "You may only coerce a ptr into an int": (m) =>
    `'asInteger' needs a pointer, but this is ${m.actual}`,
  "You do not need 'asPtrTo' here; the expression already has the desired type":
    (m) =>
      m.fixed(
        "'asPtrTo' is not needed here; this already has the right type",
        (source, i) => {
          const end = typeEnd(source, i + 1);
          return end === undefined ? [] : [remove(source, i, end)];
        }
      ),
  "In 'EXPR isInstanceOf TYPE', EXPR is not an object; it is impossible to check its type at runtime":
    (m) => `'isInstanceOf' needs an object, but this is ${m.actual}`,
  "In 'EXPR isKindOf TYPE', EXPR is not an object; it is impossible to check its type at runtime":
    (m) => `'isKindOf' needs an object, but this is ${m.actual}`,
  "In 'EXPR isInstanceOf TYPE', the TYPE must be a concrete class":
    "'isInstanceOf' needs a class after it, not an interface or a type parameter",
  "In 'EXPR isInstanceOf TYPE', the TYPE is not a class":
    "'isInstanceOf' needs a class after it",
  "IMPLEMENTATION RESTRICTION: The type after 'isInstanceOf' must not be parameterized":
    "'isInstanceOf' does not work with a class that has type parameters",
  "In 'EXPR isKindOf TYPE', the TYPE must be a concrete class or interface":
    "'isKindOf' needs a class or interface after it, without type parameters",
  "In 'EXPR isKindOf TYPE', the TYPE is not a class or interface":
    "'isKindOf' needs a class or interface after it",
  "Unable to determine at compile-time the size of this type of data":
    "The compiler cannot tell the size of this type",
  "In this array assignment statement, the types of the array elements must be the same":
    is("The left side"),
  "In this array assignment statement, the sizes of the array are not the same":
    is("The left side"),
  "In this object assignment, there is no subtype relation between the left-hand side type and the right-hand side type; this object copy cannot succeed at runtime":
    is("The left side"),
  "In this object assignment, there is a type error; the pointer on the left-hand side cannot possibly point to an object of the same class as on the right-hand side":
    is("The left side"),
  "In this object assignment, there is a type error; the pointer on the right-hand side cannot possibly point to an object of the same class as on the left-hand side":
    is("The left side"),

  // What needs "-unsafe"
  "Comparing ptrs to ptrs is an unsafe operation; you must compile with the 'unsafe' option if you wish to do this":
    (m) => onlyUnsafe(`'${m.name}' between two pointers`),
  "Adding ptrs to ints is an unsafe operation; you must compile with the 'unsafe' option if you wish to do this":
    onlyUnsafe("Adding to a pointer"),
  "Subtracting an int from a ptr is an unsafe operation; you must compile with the 'unsafe' option if you wish to do this":
    onlyUnsafe("Subtracting from a pointer"),
  "Subtracting a ptr from a ptr is an unsafe operation; you must compile with the 'unsafe' option if you wish to do this":
    onlyUnsafe("Subtracting pointers"),
  "Using 'ptr to void' is unsafe; you must compile with the 'unsafe' option if you wish to do this":
    onlyUnsafe("'ptr to void'"),
  "Using a ptr as an index in a FOR statement is an unsafe operation; you must compile with the 'unsafe' option if you wish to do this":
    onlyUnsafe("Counting with a pointer in a 'for' loop"),
  "Using the FREE statement is an unsafe operation; you must compile with the 'unsafe' option if you wish to do this":
    onlyUnsafe("'free'"),
  "Using 'asPtrTo' is an unsafe operation; you must compile with the 'unsafe' option if you wish to do this":
    onlyUnsafe("'asPtrTo'"),
  "Taking the address of field within a record or object is an unsafe operation; you must compile with the 'unsafe' option if you wish to do this":
    onlyUnsafe("Taking the address of a field"),
  "Taking the address of an element within an array is an unsafe operation; you must compile with the 'unsafe' option if you wish to do this":
    onlyUnsafe("Taking the address of an array element"),
  "Taking the address of a non-global variable is an unsafe operation; you must compile with the 'unsafe' option if you wish to do this":
    onlyUnsafe("Taking the address of a variable that is not global"),

  // Functions and methods, and where they are declared
  "The code file is missing a definition for this function": (m) => ({
    message: `The code file has no function '${m.name}'`,
    fixes: addFunction(m.token, m.analysis),
  }),
  "There is no prototype for the 'main' function in the header file": (m) => ({
    message: "The header file does not list the function 'main'",
    fixes: listMain(m.analysis),
  }),
  "There is no method for this method prototype": (m) => ({
    message: `${className(m)} has no method '${m.name}' in its behavior`,
    fixes: addMethod(m.token, m.analysis),
  }),
  "There is no method prototype for this method": (m) =>
    `The class ${className(m)} does not list a method '${m.name}'`,
  "The 'main' function must not be 'external'": "'main' cannot be 'external'",
  "The 'main' function must not have any parameters":
    "'main' cannot have parameters",
  "The 'main' function must not return a result": "'main' cannot have a result",
  "External functions must not have definitions in the code file": (m) =>
    `'${m.name}' is 'external', so the code file cannot define it`,
  "This function does not have the same number of parameters as the corresponding prototype":
    matched(parameterCount("than in the header file")),
  "The type of this parameter does not match the type of the corresponding parameter in the prototype":
    matched(different("This parameter is", "in the header file")),
  "The name of this parameter does not match the name of the corresponding parameter in the function prototype":
    parameterName("in the header file"),
  "The return type of this function does not match the corresponding prototype":
    matched(different("The result is", "in the header file")),
  "This method is not the same kind (infix, prefix, keyword, normal) as the corresponding prototype":
    matched((m) => `'${m.name}' is declared in another form in the class`),
  "This method does not have the same number of parameters as the corresponding prototype":
    matched(parameterCount("than in the class")),
  "The type of this parameter fails to match the type of the corresponding parameter in the prototype (perhaps the type is not general enough)":
    matched(different("This parameter is", "in the class")),
  "The name of this parameter does not match the name of the corresponding parameter in the method prototype":
    parameterName("in the class"),
  "The return type of this method fails to match the corresponding prototype (perhaps the type is too general)":
    matched(different("The result is", "in the class")),
  "The package name in the code file must be the same as the package name in the header file":
    (m) => {
      const [name, other] = [m.state.code, m.state.mainHeader].map(
        (part) => part?.packageName
      );
      // The compiler finds a package by the name of its files.
      const { packageName } = m.analysis.options;
      const wrong = `${packageName}.${name === packageName ? "h" : "k"}`;
      const source = sourceTokens(m.analysis, wrong);
      return {
        message: `The package is '${name}' here, but '${other}' in the header file`,
        fixes: [
          change(
            ...([source, 1, 1, packageName] as const),
            `Change the name in ${wrong} to '${packageName}'`
          ),
        ],
      };
    },

  // Classes and interfaces
  "This class fails to provide a method": (m) => {
    const proto = m.detail(/^Here is the message/);
    const node = proto && nodeAt(proto, Op.METHOD_PROTO, m.state);
    const method = node ? ` '${nameOf(node)}'` : "";
    return `'${m.name}' has no method${method}, which an interface it implements lists`;
  },
  "This method does not have the correct number of parameters": parameterCount(
    "than in the interface"
  ),
  "This parameter's type is not correct (perhaps it is not general enough)":
    different("This parameter is", inInterface),
  "The return type of this method is not correct (perhaps it is too general)":
    different("The result is", inInterface),
  "This method is not the correct kind (infix, binary, keyword, normal)": (m) =>
    `'${m.name}' is declared in another form in the interface`,
  "This method does not have the same number of parameters as the corresponding method in the super class":
    parameterCount(`than ${wrongOverride}`),
  "When overriding a method... the type of this parameter fails to match the type of the corresponding parameter in the method from the super class (perhaps it is not general enough)":
    different("This parameter is", wrongOverride),
  "When overriding a method... the return type of this method fails to match the corresponding method from the super class (perhaps it is too general)":
    different("The result is", wrongOverride),
  "This message does not have the same number of parameters as the corresponding message in an interface we are extending":
    parameterCount("than in the interface that this one extends"),
  "The type of this parameter fails to match the type of the corresponding parameter in the same message in an interface we are extending (perhaps it is not general enough)":
    different("This parameter is", "in the interface that this one extends"),
  "The return type of this message fails to match the corresponding message in an interface we are extending (perhaps it is too general)":
    different("The result is", "in the interface that this one extends"),
  "This interface extends two other interfaces; both contain the same message but the messages do not have the same number of parameters":
    "Two interfaces that this one extends have the same method, but with a different number of parameters",
  "This interface extends two other interfaces and both contain the same message; since there is no corresponding message in this interface, the types of the parameters must match exactly, but they do not (You might consider adding a message in this interface with a parameter type that is more general)":
    "Two interfaces that this one extends have the same method, but with different types of parameters",
  "This interface extends two other interfaces and both contain the same message; since there is no corresponding message in this interface, the return types of must match exactly, but they do not (You might consider adding a message in this interface with a more specific return type)":
    "Two interfaces that this one extends have the same method, but with different results",
  "Circularity in superclass hierarchy (this class appears to be a subclass of itself, possibly indirectly)":
    "This class is its own superclass, maybe through another class",
  "Circularity in interface-extends hierarchy (this interface appears to extend itself, possibly indirectly)":
    "This interface extends itself, maybe through another interface",
  "Circularity in package-use hierarchy (this package appears to use itself, possibly indirectly)":
    "This package uses itself, maybe through another package",
  "This .h file uses the same package name as another .h file": (m) =>
    `Another header file also has the name '${m.name}'`,
  "This package appears more than once in the 'uses' clause": (m) =>
    m.fixed(`'${m.name}' is already in 'uses'`, (source, i) => [
      source.textAt(i - 1) === ","
        ? remove(source, i - 1, i, `Remove '${m.name}'`)
        : remove(source, i, i + 1, `Remove '${m.name}'`),
    ]),
  "This symbol appears more than once as a 'from' symbol in this renaming clause":
    (m) => `'${m.name}' is renamed twice`,

  // Types, sizes, and constructors
  "This type definition is involved in a circular definition": recursiveType,
  "This type appears to be recursively defined": recursiveType,
  "This type appears to be recursively defined  (24)": recursiveType,
  "The number of type arguments here does not match the number of type parameters in the superclass definition":
    typeArguments("the superclass"),
  "The number of type arguments here does not match the number of type parameters in the interface definition":
    typeArguments("the interface"),
  "This class or interface is parameterized but you have given too few types; please add more types in 'Type [Type, Type, ...]'":
    (m) => `'${m.name}' needs more types, as in '${m.name} [int]'`,
  "You have supplied too many type arguments in 'Type [ Type, Type, ...]'": (
    m
  ) => `'${m.name}' has too many types in '[...]'`,
  "One of the arguments in 'Type [Type, Type, ...]' fails to match the corresponding constraint type in the interface or class definition":
    (m) =>
      `A type in '[...]' of '${m.name}' must be ${m.expected} or based on it`,
  "One of the arguments in 'Type [Type, Type, ...]' has a size that is not 4 bytes or smaller":
    (m) =>
      `A type in '[...]' is too large for '${m.name}'; it can have at most 4 bytes, as a pointer has`,
  "This is the name of a type parameter of this class or interface; this type must not be followed with '[TypeArgs]'":
    (m) => `'${m.name}' is a type parameter and cannot have '[...]' after it`,
  "This is the name of a defined type; this type must not be followed with '[TypeArgs]'":
    (m) => `'${m.name}' cannot have '[...]' after it`,
  "The constraint on this type parameter is a basic type; this is meaningless, since this parameter can only be instantiated by that type itself":
    (m) => `'${m.name}' must be limited to a class, an interface, or 'anyType'`,
  "This Type Parameter is used in way that requires its size to be known, but it cannot be known at compile-time":
    (m) => `The size of '${m.name}' must be known here`,
  "The array size expression must have type 'int'":
    "The size of an array must be 'int'",
  "The array size expression must be an integer value determinable at compile-time":
    "The size of an array must be a constant",
  "The number of array elements must be greater than zero":
    "An array must have at least one element",
  "The size of this array exceeds 2147483647 bytes": "This array is too large",
  "The size of the array cannot be determined at this time": unknownArraySize,
  "You may not have a variable with type 'void' since it has no specific size (Perhaps you can use a 'ptr to void'...)":
    (m) =>
      nodeAt(m.token, Op.CALL_EXPR, m.state) ??
      nodeAt(m.token, Op.SEND_EXPR, m.state)
        ? `'${m.name}' returns nothing, so its result cannot be used`
        : "A variable cannot be 'void'",
  "You may not have a variable with type 'anyType' since it has no specific size (Perhaps you can use a 'ptr to anyType'...)":
    "A variable cannot be 'anyType'",
  "You may not have a variable with type 'function' since it has no specific size (Perhaps you can use a 'ptr to function'...)":
    "A variable cannot be a function",
  "You may not have a variable whose type is an interface since I cannot determine the size of the object (Perhaps you can use a ptr to it...)":
    "A variable cannot be an interface",
  "I am unable to determine the size of this variable since the number of array elements is unspecified; use something like 'array [100] of ...'":
    "This array needs a size, as in 'array [100] of int'",
  "I am unable to determine the size of this variable since the number of array elements cannot be determined at compile time; try using a constant integer value":
    "The size of an array must be a constant",
  "I am unable to determine the size of this variable (since I am unable to determine the size of the array elements)":
    sizeUnknown,
  "I am unable to determine the size of this variable (since I am unable to determine the size of its RecordType)":
    sizeUnknown,
  "I am unable to determine the size of this variable (since I am unable to determine the size of its Class type)":
    sizeUnknown,
  "I am unable to determine the size of this class": sizeUnknown,
  "I am unable to determine the size of this record": sizeUnknown,
  "Unable to determine the size of this parameter": sizeUnknown,
  "Use count-value lists for array constructors; this is a class constructor":
    "Name the fields of the class, as in '{x = 1, y = 2}'",
  "Use count-value lists for array constructors; this is a record constructor":
    "Name the fields of the record, as in '{x = 1, y = 2}'",
  "Use field-init lists for classes or records; this is an array constructor":
    "An array has no fields; list its values, as in '{1, 2, 3}'",
  "This is an array constructor; you must have a count-value list":
    "This array needs its values, as in '{10 of 0}'",
  "You are assigning to this field more than once": (m) =>
    `The field '${m.name}' already has a value here`,
  "This expression does not have the type expected by this field":
    is("This field"),
  "You have failed to provide an initial value for some field in this class":
    missingField,
  "You have failed to provide an initial value for some field in this record":
    missingField,
  "In array constructor, the count expression is not an int": mustBe(
    "The number before 'of'"
  ),
  "In array constructor, this value expression does not have the correct type":
    mustBe("A value of this array"),
  "This count expression must be greater than zero":
    "The number before 'of' must be at least 1",
  "This is an array constructor for an array with a known size but I cannot evaluate this count expression at compile-time":
    "The number before 'of' must be a constant, since the array has a fixed size",
  "This is an array constructor for an array with a known size but the number of initial values you have provided is incorrect":
    (m) => {
      const node = nodeAt(m.token, Op.CONSTRUCTOR, m.state) as
        | Constructor
        | undefined;
      const type = node?.type ? ` ${quoted(node.type)}` : "";
      return `The number of values does not match the size of${
        type || " the array"
      }`;
    },
  "A NEW ARRAY constructor requires that the number of array elements be computable at compile-time":
    "The size of a 'new' array must be a constant",
  "The type in a constructor must be either a class, record, or array type": (
    m
  ) =>
    `Only a class, a record, or an array can come after '${
      m.token.type === Op.ALLOC ? "alloc" : "new"
    }'`,

  // Constants
  "Unable to determine the value of this constant at compile-time":
    "The compiler cannot work out the value of this constant",
  "The initializing expression for this global variable could not be evaluated at compile-time":
    (m) =>
      `The first value of the global variable '${m.name}' must be a constant`,
  "Overflow detected during compile-time evaluation of integer addition":
    constantOutOfRange,
  "Overflow detected during compile-time evaluation of integer subtraction":
    constantOutOfRange,
  "Overflow detected during compile-time evaluation of integer multiplication":
    constantOutOfRange,
  "Overflow detected during compile-time evaluation of -(0x80000000)":
    constantOutOfRange,
  "During the compile-time evaluation of this integer division operation, overflow occurred":
    constantOutOfRange,
  "During the compile-time evaluation of this integer remainder operation, overflow occurred":
    constantOutOfRange,
  "During the compile-time evaluation of this integer division operation, the divisor was found to be zero":
    "This divides by zero",
  "During the compile-time evaluation of this integer remainder operation, the divisor was found to be zero":
    "This divides by zero",
  "During the compile-time evaluation of this double addition operation, the result was not-a-number":
    notANumber,
  "During the compile-time evaluation of this double subtraction operation, the result was not-a-number":
    notANumber,
  "During the compile-time evaluation of this double multiplication operation, the result was not-a-number":
    notANumber,
  "During the compile-time evaluation of this double division operation, the result was not-a-number":
    notANumber,
  "During the compile-time evaluation of intToChar, the argument was not between -128 and 255":
    "The argument of 'intToChar' must be from -128 to 255",
  "During the compile-time evaluation of shift-left-logical, the shift amount was not between 0 and 31":
    shiftAmount,
  "During the compile-time evaluation of shift-right-arithmetic, the shift amount was not between 0 and 31":
    shiftAmount,
  "During the compile-time evaluation of shift-right-logical, the shift amount was not between 0 and 31":
    shiftAmount,
};

/** Families of messages that differ in one detail. */
const FAMILIES: [RegExp, string | ((m: Mistake) => string | Wording)][] = [
  [/^This built-in operator expects the right operand/, wrongOperand],
  [/^Defining an? (prefix|infix) method with this selector/, operatorTaken],
  [/^A problem has been encountered when laying out the dispatch/, conflict],
];

/** An error of the checks after parsing, and what may help to fix it. */
export function typeWording(problem: Problem, analysis: Analysis): Wording {
  const { message } = problem.report;
  const mistake = new Mistake(problem, analysis);
  const wording =
    ERRORS[message] ??
    FAMILIES.find(([pattern]) => pattern.test(message))?.[1] ??
    message;
  const result = typeof wording === "string" ? wording : wording(mistake);
  const { message: text, fixes = [] } =
    typeof result === "string" ? { message: result } : result;
  const hint = hints(problem, analysis);
  return {
    message: [text, ...hint.text].join("\n"),
    fixes: [...hint.fixes, ...fixes],
  };
}

/** What the related place of one of the details of an error is, in our words. */
export function relatedWording(
  { kind, message }: Report,
  details: readonly Report[]
): string {
  if (kind !== "type") {
    return RELATED[message] ?? message;
  }
  const isExpected = (areSwapped(details) ? ACTUAL : EXPECTED).test(message);
  return isExpected
    ? "The expected type comes from here"
    : "The type comes from here";
}

const inOneInterface = "One interface lists the method here";
const inOtherInterface = "The other interface lists the method here";
const inExtendedInterface =
  "The interface that it extends lists the method here";
const overridden = "The method that it overrides is here";

const RELATED: Record<string, string | undefined> = {
  "Here is something else with the same name": "The name is used here already",
  "Here is the other item with the same name": "Here is the other one",
  "The naming conflict was detected within this package":
    "This package uses both",
  "Here is the item being named": "The name is defined here",
  "Here is the definition of the item you are trying to invoke":
    "The name is defined here",
  "Here is its definition": "The name is defined here",
  "Here is the message from an interface this class implements":
    "The interface lists the method here",
  "Here is the corresponding message in an interface this class implements":
    "The interface lists the method here",
  "Here is the corresponding parameter from a message in an interface this class implements":
    "The interface lists the parameter here",
  "Here is the prototype": "It is declared here",
  "Here is the method prototype": "It is declared here",
  "Here is the name used in the function prototype": "It is declared here",
  "Here is the name used in the method prototype": "It is declared here",
  "Here is a matching prototype from other package": "Here is the other one",
  "Here is a parameter for which there is no argument":
    "This parameter has no argument",
  "Here is a parameter for which there is no type":
    "This type parameter has no type",
  "Here is the argument that is incorrect": "This is the type",
  "Here is the argument that is causing the problem": "This is the type",
  "Here is another CASE clause with the same value": "Here is the other 'case'",
  "Here is another CATCH clause for the same error":
    "Here is the other 'catch'",
  "Here is another item with the same name which is not a class":
    "The name is defined here",
  "Here is one of the classes or interfaces in other packages that are contributing to the problem":
    "This is one of the classes or interfaces",
  "Here is the message that is causing the problem": "This is the method",
  "Here is the message from one super interface": inOneInterface,
  "Here is the message in one super-interface": inOneInterface,
  "Here is the message from the other super interface": inOtherInterface,
  "Here is the message in the other super-interface": inOtherInterface,
  "Here is the parameter from one super-interface":
    "One interface lists the parameter here",
  "Here is the parameter from the other super-interface":
    "The other interface lists the parameter here",
  "Here is the message from the super-interface": inExtendedInterface,
  "Here is the prototype from the super-interface": inExtendedInterface,
  "Here is the method from the super class": overridden,
  "Here is the prototype from the super class": overridden,
  "Here is the other message": "Here is the other method",
  "Here is the other method prototype": "Here is the other method",
  "Here is the other .h file": "Here is the other header file",
  "Here is the place where the problem was noticed": "It is needed here",
  "This type parameter was used in a variable declaration somewhere within the class; this restricts it to being instantiated only with types of size 4 bytes or smaller":
    "The class has a variable of this type, so it can have at most 4 bytes",
  "This type appears to be recursively defined": recursiveType,
};

/** The operators that the classes and interfaces of a program define. */
export function operatorNames(state: CompilerState): Set<string> {
  const names = new Set<string>();
  for (const node of state.parsedNodes) {
    if (node.op === Op.METHOD_PROTO) {
      const { kind } = node as MethodProto;
      if (kind === Op.INFIX || kind === Op.PREFIX) {
        names.add(nameOf(node));
      }
    }
  }
  return names;
}

function fileOf(token: Token, state: CompilerState): string {
  return state.files[extractFileIndex(token)]?.name ?? "";
}

function packageOf(token: Token, state: CompilerState): string {
  return fileOf(token, state).replace(/\.\w+$/, "");
}

/**
 * The program as a header sees it.  It knows neither the names of a package
 * that uses it, nor those of its own code file, which other packages cannot
 * see.  For a code file, that is everything.
 */
export function asSeenFrom(file: string, state: CompilerState): CompilerState {
  const name = file.replace(/\.\w+$/, "");
  const header = state.headerMapping?.find(name);
  if (!file.endsWith(".h") || !header) {
    return state;
  }
  const isVisible = ({ tokn }: AstNode) =>
    tokn.tokenPos === 0 || fileOf(tokn, state).endsWith(".h");
  const visible = <T extends AstNode>(all: Mapping<string, T> | null) => {
    const names = new Mapping<string, T>(NULL);
    for (const { name, node } of namesOf(all)) {
      if (isVisible(node)) {
        names.enter(name, node as T);
      }
    }
    return names;
  };
  const mainHeader = copyWith(header, {
    packageMapping: visible(header.packageMapping),
    errorMapping: visible(header.errorMapping),
  });
  return copyWith(state, { mainHeader });
}

function copyWith<T extends object>(original: T, changes: Partial<T>): T {
  const copy = Object.create(Object.getPrototypeOf(original)) as T;
  return Object.assign(copy, original, changes);
}

interface Hint {
  readonly text: readonly string[];
  readonly fixes: readonly KplFix[];
}

/** Help that the compiler does not give. */
function hints(problem: Problem, analysis: Analysis): Hint {
  const { message, token } = problem.report;
  const { state } = analysis;
  if (/^There is no method prototype for this method/.test(message)) {
    const method = nodeAt(token, Op.METHOD, state) as Method | undefined;
    const meant = method && protoNamedLike(method);
    return meant
      ? {
          text: [`Did you mean '${nameOf(meant)}'?`],
          fixes: renamed(problem, [nameOf(meant)], analysis),
        }
      : { text: [], fixes: listMethod(token, analysis) };
  }
  const names = namesInstead(message, token, analysis);
  if (!names) {
    return { text: [], fixes: [] };
  }
  const isMember = /this field is not in this|^This (is not a field|message)/;
  const node = state.parsedNodes.find((n) => n.tokn === token);
  const name = isMember.test(message)
    ? node && nameOf(node)
    : String(token.value);
  const closest =
    name && token.type !== Op.OPERATOR ? closestNames(name, names) : [];
  const fixes = renamed(problem, closest, analysis);
  const text = closest.length ? `Did you mean '${closest[0]}'?` : "";
  if (!isMember.test(message)) {
    return { text: text ? [text] : [], fixes };
  }
  const what = /^This message/.test(message) ? "methods" : "fields";
  const list = `Its ${what} are: ${names.join(", ")}`;
  return {
    text: names.length ? [text ? `${text}  ${list}` : list] : [],
    fixes,
  };
}

/** What can be at a token instead of a name that an error is about. */
function namesInstead(
  message: string,
  token: Token,
  analysis: Analysis
): string[] | undefined {
  const whole = analysis.state;
  const state = asSeenFrom(fileOf(token, whole), whole);
  const named = (names: readonly Named[]) => names.map(({ name }) => name);
  if (
    /^(This type name is undefined|There is no corresponding class|This (superclass|interface) could not)/.test(
      message
    )
  ) {
    return [...typeNames(state)];
  } else if (
    /^(This variable name is undefined|There is no function with this name)/.test(
      message
    )
  ) {
    return [...variableNames(state, token)];
  } else if (/^There is no declaration for the error/.test(message)) {
    return named(errorNames(state));
  }
  const isField = /this field is not in this|^This is not a field/.test(
    message
  );
  if (!isField && !/^This message is not understood/.test(message)) {
    return undefined;
  }
  const node = state.parsedNodes.find((n) => n.tokn === token);
  const all = membersOf(node && ownerOf(node, state), "all");
  return named(
    all.filter(({ node }) => isField === (node.op !== Op.METHOD_PROTO))
  );
}

/** With another name, also in the other places where that one can be. */
function renamed(
  { report, repeats }: Problem,
  names: readonly string[],
  analysis: Analysis
): KplFix[] {
  const { token, message } = report;
  const { parsedNodes } = analysis.state;
  const written = String(token.value).replace("_prefix_", "");
  const others = repeats.flatMap(({ file, start }) => {
    const at = analysis.source(file)?.byteOffsetOf(start);
    const node = parsedNodes.find(
      ({ tokn }) =>
        tokn.start === at &&
        tokn.value === token.value &&
        fileOf(tokn, analysis.state) === file
    );
    return node ? [node.tokn] : [];
  });
  return names.flatMap((name) => {
    // The words of "at:put:" are not next to each other.
    const isOneWord = !/:./.test(name);
    const word = name.replace(/:$/, "");
    if (!isOneWord || word === written) {
      return [];
    }
    const places = others.filter((other) =>
      namesInstead(message, other, analysis)?.includes(name)
    );
    const { length } = places;
    const group = `Change to '${word}'`;
    return [
      {
        title: length ? `${group} in ${length + 1} places` : group,
        group,
        edits: [token, ...places].flatMap((at) => renameAt(at, word, analysis)),
        isGuess: !isSurelyMeant(written, word),
      },
    ];
  });
}

/** The type that a field or message was looked up in. */
function ownerOf(
  node: AstNode | undefined,
  state: CompilerState
): Type | undefined {
  switch (node?.op) {
    case Op.FIELD_ACCESS:
      return expressionType((node as FieldAccess).expr);
    case Op.SEND_EXPR:
      return expressionType((node as SendExpr).receiver);
    case Op.FIELD_INIT:
      for (const other of state.parsedNodes) {
        if (other.op === Op.CONSTRUCTOR) {
          const { type, fieldInits } = other as Constructor;
          for (let init = fieldInits; init; init = init.next) {
            if (init === node) {
              return type;
            }
          }
        }
      }
      return undefined;
    default:
      return undefined;
  }
}

function capitalize(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1);
}
