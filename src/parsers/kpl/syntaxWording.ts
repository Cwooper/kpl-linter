import { Token } from "./compiler/lexer";
import { inFirstExpr, inFirstType } from "./compiler/parser";
import type { Report } from "./compiler/reporting";
import { Op } from "./compiler/symbols";
import { Block, OPENERS, SourceTokens } from "./sourceTokens";
import { misspelledKeyword } from "./syntaxMistakes";

export interface Wording {
  readonly message: string;
  /** What is still open, such as the "if" of an expected "endIf". */
  readonly open?: Token;
}

export interface SyntaxContext {
  readonly source: SourceTokens;
  /** There is no error before it, so what the parser says can be trusted. */
  readonly isFirst: boolean;
  readonly types: ReadonlySet<string>;
  readonly functions: ReadonlySet<string>;
  /** Those that a class of the program defines. */
  readonly operators: ReadonlySet<string>;
}

/** Declarations and ends that cannot be inside of a function or method. */
const OUTSIDE_ROUTINES = new Set([
  ...[Op.EOF, Op.METHOD, Op.BEHAVIOR, Op.CLASS, Op.INTERFACE, Op.CONST],
  ...[Op.ERRORS, Op.TYPE, Op.ENUM, Op.FUNCTIONS, Op.USES, Op.CODE, Op.HEADER],
  ...[Op.END_CODE, Op.END_HEADER],
]);

const ROUTINES = new Set([Op.FUNCTION, Op.METHOD]);

const LOOPS = [Op.WHILE, Op.DO, Op.FOR];

const CONDITIONS = new Set([Op.IF, Op.ELSE_IF, Op.WHILE, Op.UNTIL]);

const NOT_A_STATEMENT = "Unexpected expression when expecting a statement";

/** A place in the source where the parser stopped, and what is around it. */
class Place {
  readonly text: string;
  readonly type: Op;
  /** The text of the tokens before and after. */
  readonly before: string;
  readonly after: string;

  constructor(readonly i: number, readonly context: SyntaxContext) {
    const { source } = context;
    this.text = source.textAt(i);
    this.type = source.type(i);
    this.before = source.textAt(i - 1);
    this.after = source.textAt(i + 1);
  }

  get source(): SourceTokens {
    return this.context.source;
  }

  /** The token for the middle of a sentence. */
  get found(): string {
    return this.text ? quoted(this.text) : "the end of the file";
  }

  isType(i: number): boolean {
    const token = this.source.tokens[i];
    return token?.type === Op.ID
      ? this.context.types.has(this.source.textAt(i))
      : !!token && inFirstType(token);
  }

  isSameLine(i: number): boolean {
    return !this.source.startsLine(i);
  }

  /** The first token of the line. */
  get line(): Op {
    return this.source.type(this.source.lineStart(this.i));
  }

  /** Whether the token is in the condition of an "if" or a loop. */
  get isInCondition(): boolean {
    const start = this.source.lineStart(this.i);
    return this.source.tokens
      .slice(start, this.i)
      .some(({ type }) => CONDITIONS.has(type));
  }

  /** Whether the token is in what C has for a comment. */
  get isAfterSlashes(): boolean {
    const { source, i } = this;
    for (let n = source.lineStart(i); n <= i; n++) {
      if (source.textAt(n) === "//") {
        return true;
      }
    }
    return false;
  }

  /** Whether names and a type follow, as in "x, y: int". */
  get isDeclaration(): boolean {
    let i = this.i;
    while (this.source.type(i) === Op.ID && this.source.textAt(i + 1) === ",") {
      i += 2;
    }
    return (
      this.source.type(i) === Op.ID &&
      this.source.textAt(i + 1) === ":" &&
      this.isType(i + 2)
    );
  }

  /** Whether a method such as "at: (i: int)" or "size ()" starts here. */
  get isPrototype(): boolean {
    return (
      this.after === "(" ||
      (this.after === ":" && this.source.textAt(this.i + 2) === "(")
    );
  }

  /** A keyword used as a name, as in "type: int". */
  get isKeywordAsName(): boolean {
    return (
      /^[a-z]/i.test(this.text) &&
      this.type !== Op.ID &&
      [":", ",", "=", "."].includes(this.after) &&
      this.isSameLine(this.i + 1)
    );
  }
}

/** A string can be long, or go on for many lines if its end is missing. */
function quoted(text: string): string {
  const short = text.split("\n")[0].slice(0, 30);
  return short === text ? `'${text}'` : `'${short}...'`;
}

const notExpected = (p: Place) => `${capitalize(p.found)} is not expected here`;

/**
 * What the parser needs, and what it got.  Whether something is missing or
 * the wrong thing is there cannot be told, so this does not say.
 */
const expected =
  (what: string, example?: string) =>
  (p: Place): string =>
    `Expected ${what}${example ? `, as in '${example}',` : ","} but found ${
      p.found
    }`;

const expectedAfter = (p: Place, what: string): string =>
  expected(p.before ? `${what} after ${quoted(p.before)}` : what)(p);

/** For the "errorMsg" that the parser passes on to parse an expression. */
const expectedValue =
  (what = "a value") =>
  (p: Place): string => {
    if (p.text === "=" && p.isInCondition) {
      return COMPARE;
    } else if (p.before === "++" && !p.context.operators.has("++")) {
      return NO_INCREMENT;
    }
    const isOperator = /^\W+$/.test(p.before) && !/^[()[\]{},]$/.test(p.before);
    return expectedAfter(p, isOperator ? "a value" : what);
  };

/** "total: int" outside of "var" looks like the message "total:". */
const argumentOrVariable = (p: Place): string =>
  p.type !== Op.ID && p.isType(p.i)
    ? AFTER_VAR
    : expectedValue("an argument")(p);

const expectedType = (p: Place): string => expectedAfter(p, "a type");

const expectedName =
  (what: string) =>
  (p: Place): string =>
    p.isKeywordAsName
      ? isKeyword(p)
      : typeBeforeName(p) ?? expectedAfter(p, what);

const BASIC_TYPES = new Set([Op.INT, Op.CHAR, Op.BOOL, Op.DOUBLE]);

/** At the "int" of "int x". */
function typeBeforeName(p: Place): string | undefined {
  return BASIC_TYPES.has(p.type) &&
    p.source.type(p.i + 1) === Op.ID &&
    p.isSameLine(p.i + 1)
    ? `Write the name before its type, as in '${p.after}: ${p.text}'`
    : undefined;
}

const isKeyword = (p: Place) =>
  `'${p.text}' is a KPL keyword, so it cannot be a name`;

const COMPARE = "Use '==' to compare; '=' assigns a value";
const AFTER_VAR =
  "A variable must be declared after 'var', before the first statement";
const NO_SEMICOLONS = "Lines do not end with ';' in KPL";
const NO_INCREMENT = "KPL has no '++'; write 'x = x + 1'";

/** At what follows a name in a declaration, where there should be a ":". */
const expectedColon =
  (what: string) =>
  (p: Place): string => {
    const name = p.source.type(p.i - 1) === Op.ID ? p.before : "x";
    if (p.isType(p.i)) {
      return colonBetween(name, p, p.i);
    }
    return `This ${what} needs a type, as in '${name}: int'`;
  };

function colonBetween(name: string, p: Place, type: number): string {
  const word = p.source.textAt(type);
  const rest = /^(ptr|array|record|function)$/.test(word) ? " ..." : "";
  return `Missing ':' between the name and its type, as in '${name}: ${word}${rest}'`;
}

function expectedEnd(p: Place, { token, closer }: Block): string | Wording {
  const { source } = p;
  if (p.text === closer) {
    return notExpected(p); // Of a block that an earlier error took away.
  }
  // "else if" starts a second "if", which needs an "endIf" of its own.
  const from = source.indexOf(token);
  const isElseIf =
    token.type === Op.IF &&
    source.tokens.some(
      ({ type }, i) =>
        type === Op.IF &&
        i > from &&
        i < p.i &&
        source.type(i - 1) === Op.ELSE &&
        !source.startsLine(i)
    );
  return {
    message:
      expected(`'${closer}'`)(p) +
      (isElseIf ? "\nDid you mean 'elseIf' instead of 'else if'?" : ""),
    open: token,
  };
}

/** At an "endIf" and the like that closes nothing. */
function unmatched(p: Place, opener: string): string {
  return p.context.isFirst
    ? `This '${p.text}' has no matching '${opener}'`
    : notExpected(p);
}

/**
 * A name that was meant to be a keyword.  The parser may only stop at a token
 * after it, as at the "of" in "arrya of int".
 */
function misspelled({ i, source, context }: Place): string | undefined {
  for (const near of new Set([i, i - 1, source.lineStart(i)])) {
    const keyword = misspelledKeyword(source, near, context.isFirst);
    if (keyword) {
      return `'${source.textAt(
        near
      )}' is not a keyword\nDid you mean '${keyword}'?`;
    }
  }
  return undefined;
}

const isRoutineEnd = (p: Place) =>
  p.type === Op.END_FUNCTION || p.type === Op.END_METHOD;

/** At a token that no statement starts with. */
function inBody(p: Place): string | Wording {
  const open = p.source.openBlocks(p.i);
  const innermost = open[open.length - 1];
  const isOpen = (type: Op) => open.some(({ token }) => token.type === type);
  const opener = OPENERS.get(p.type);

  if (p.isKeywordAsName && !PART_OF.has(p.type)) {
    return isKeyword(p);
  } else if (innermost && OUTSIDE_ROUTINES.has(p.type)) {
    return expectedEnd(p, innermost);
  } else if (opener) {
    // With only the function open, the end of a statement is one too many.
    const isExtra =
      !innermost || (ROUTINES.has(innermost.token.type) && !isRoutineEnd(p));
    return isExtra ? unmatched(p, opener) : expectedEnd(p, innermost);
  }
  const partOf = PART_OF.get(p.type);
  if (partOf) {
    const { block, opener, last, late } = partOf;
    if (!isOpen(block)) {
      return unmatched(p, opener);
    } else if (innermost.token.type !== block) {
      return expectedEnd(p, innermost);
    }
    // After an earlier error it can be in the right place.
    return p.source.hasPart(innermost, last, p.i) ? late : notExpected(p);
  }
  switch (p.text) {
    case "=":
      return p.isInCondition ? COMPARE : notExpected(p);
    case ";":
      return NO_SEMICOLONS;
    case ")":
      return unmatched(p, "(");
    case "]":
      return unmatched(p, "[");
    case "{":
    case "}":
      return `KPL does not use '${p.text}' around statements`;
    case "var":
      return "'var' can only come once, before the first statement";
  }
  if (p.isType(p.i) && p.before === ")" && isHeading(p)) {
    return `Missing 'returns' before the result type, as in 'returns ${p.text}'`;
  } else if (innermost?.token.type === Op.SWITCH && isInStatement(p)) {
    return "A statement in a 'switch' must come after a 'case'";
  }
  return typeBeforeName(p) ?? notExpected(p);
}

/** Whether the line starts a function or method. */
const isHeading = (p: Place) =>
  [Op.FUNCTION, Op.METHOD, Op.INFIX, Op.PREFIX].includes(p.line);

/** Parts of a block, and what is wrong with one that is after the last. */
const PART_OF = new Map([
  [
    Op.ELSE,
    {
      block: Op.IF,
      opener: "if",
      last: Op.ELSE,
      late: "This 'if' already has an 'else'",
    },
  ],
  [
    Op.ELSE_IF,
    {
      block: Op.IF,
      opener: "if",
      last: Op.ELSE,
      late: "'elseIf' must come before the 'else'",
    },
  ],
  [
    Op.CASE,
    {
      block: Op.SWITCH,
      opener: "switch",
      last: Op.DEFAULT,
      late: "'case' must come before the 'default'",
    },
  ],
  [
    Op.DEFAULT,
    {
      block: Op.SWITCH,
      opener: "switch",
      last: Op.DEFAULT,
      late: "This 'switch' already has a 'default'",
    },
  ],
  [
    Op.CATCH,
    {
      block: Op.TRY,
      opener: "try",
      last: Op.CATCH,
      late: "'catch' is not expected here",
    },
  ],
]);

/** "break" or "continue", which the parser can lose the loop of. */
const onlyInside =
  (blocks: readonly Op[], message: string) =>
  (p: Place): string => {
    for (const { token } of p.source.openBlocks(p.i).reverse()) {
      if (blocks.includes(token.type)) {
        return notExpected(p);
      } else if (ROUTINES.has(token.type)) {
        break;
      }
    }
    return message;
  };

/** What other languages have, and what to write instead. */
const NOT_KPL = new Map([
  ["and", "Use '&&', not 'and'"],
  ["or", "Use '||', not 'or'"],
  ["then", "KPL has no 'then'; leave it out"],
  ["elif", "Use 'elseIf', not 'elif'"],
  ["//", "A comment starts with '--', not '//'"],
  ["++", NO_INCREMENT],
  ...["+=", "-=", "*=", "/="].map(
    (op) => [op, `KPL has no '${op}'; write 'x = x ${op[0]} ...'`] as const
  ),
]);

/** Unless the program itself defines an operator such as "++". */
export function notKpl(
  text: string,
  operators: ReadonlySet<string>
): string | undefined {
  return operators.has(text) ? undefined : NOT_KPL.get(text);
}

/** At an expression that is not part of a statement. */
function notAStatement(p: Place): string {
  const { source, context } = p;
  const routine = source
    .openBlocks(p.i)
    .find(({ token }) => ROUTINES.has(token.type));
  if (routine && p.line === Op.RETURN) {
    const heading = source.tokens.slice(source.indexOf(routine.token), p.i);
    if (!heading.some(({ type }) => type === Op.RETURNS)) {
      const what = routine.token.type === Op.METHOD ? "method" : "function";
      return `This ${what} has no 'returns', so 'return' cannot have a value`;
    }
  }
  if (p.type === Op.ID && p.isSameLine(p.i + 1)) {
    if (p.isType(p.i + 1)) {
      return colonBetween(p.text, p, p.i + 1);
    } else if (p.isDeclaration) {
      return AFTER_VAR;
    }
  }
  const other =
    p.text === "=="
      ? "Use '=' to assign a value; '==' compares"
      : notKpl(p.text, context.operators);
  if (other) {
    return other;
  } else if (p.type === Op.ID && context.functions.has(p.text)) {
    return `'${p.text}' is not a statement by itself; to call it, write '${p.text} (...)'`;
  }
  return "This is not a statement by itself";
}

/** At a token between the declarations of a code file. */
function inCodeFile(p: Place): string | Wording {
  const opener = OPENERS.get(p.type);
  if (opener) {
    return unmatched(p, opener);
  }
  switch (p.type) {
    case Op.END_HEADER:
      return "A code file ends with 'endCode', not 'endHeader'";
    case Op.METHOD:
      return "A method must be inside a 'behavior'";
    case Op.FUNCTIONS:
      return "Use 'function' in a code file; 'functions' belongs in the header file";
    case Op.USES:
      return "'uses' belongs in the header file";
  }
  return (
    misplacedDeclaration(p) ??
    (isInStatement(p) && !p.isSameLine(p.i)
      ? "Statements must be inside a function or method"
      : `${notExpected(p)}, outside of a function`)
  );
}

function inHeaderFile(p: Place): string | Wording {
  const opener = OPENERS.get(p.type);
  if (opener) {
    return unmatched(p, opener);
  }
  switch (p.type) {
    case Op.END_CODE:
      return "A header file ends with 'endHeader', not 'endCode'";
    case Op.FUNCTION:
      return "Use 'functions' in a header file; 'function' belongs in the code file";
    case Op.METHOD:
    case Op.METHODS:
      return "Methods must be inside a 'class'";
    case Op.USES:
      return "'uses' must come first, right after the name of the package";
  }
  return (
    misplacedDeclaration(p) ??
    (p.type === Op.ID && p.after === "("
      ? "Functions must be listed after 'functions'"
      : isInStatement(p) && !p.isSameLine(p.i)
      ? "Statements do not belong in a header file"
      : notExpected(p))
  );
}

function misplacedDeclaration(p: Place): string | undefined {
  if (p.text === ";") {
    return NO_SEMICOLONS;
  } else if (p.type !== Op.ID) {
    return undefined;
  } else if (p.line === Op.ENUM && p.isSameLine(p.i)) {
    return expected("','")(p);
  }
  return p.isDeclaration
    ? "Global variables must be declared after 'var'"
    : undefined;
}

function isInStatement(p: Place): boolean {
  const token = p.source.tokens[p.i];
  return (
    (!!token && inFirstExpr(token) && p.type !== Op.FUNCTION) ||
    PART_OF.has(p.type) ||
    [
      ...[Op.IF, Op.WHILE, Op.DO, Op.FOR, Op.SWITCH, Op.TRY, Op.THROW],
      ...[Op.BREAK, Op.CONTINUE, Op.RETURN],
    ].includes(p.type)
  );
}

function inBehavior(p: Place): string | Wording {
  const [open] = p.source.openBlocks(p.i);
  if (p.type === Op.END_METHOD) {
    return unmatched(p, "method");
  } else if (p.type === Op.FUNCTION || OUTSIDE_ROUTINES.has(p.type)) {
    const message = expected("a method or 'endBehavior'")(p);
    return { message, open: open?.token };
  }
  const opener = OPENERS.get(p.type);
  if (opener) {
    return unmatched(p, opener);
  }
  if (p.text === ";") {
    return NO_SEMICOLONS;
  }
  return isInStatement(p) || p.type === Op.VAR
    ? "Statements must be inside a method"
    : notExpected(p);
}

/** At a "superclass" or "fields" that is in the wrong place in a class. */
function outOfOrder(p: Place): string | undefined {
  const cl = p.source.openBlocks(p.i).pop();
  const has = (part: Op) => !!cl && p.source.hasPart(cl, part, p.i);
  if (cl?.token.type !== Op.CLASS || has(p.type)) {
    return undefined;
  }
  const hasMethods = has(Op.METHODS) || has(Op.MESSAGES);
  if (p.type === Op.SUPER_CLASS && (hasMethods || has(Op.FIELDS))) {
    return "'superclass' must come before 'fields' and 'methods'";
  }
  return p.type === Op.FIELDS && hasMethods
    ? "'fields' must come before 'methods'"
    : undefined;
}

/** At a token between the parts of a class. */
const inClass =
  (what: string) =>
  (p: Place): string =>
    p.text === ";" ? NO_SEMICOLONS : outOfOrder(p) ?? expected(what)(p);

/** At the token that is not a prototype, in "methods" or "messages". */
const inMethodList =
  (what: string) =>
  (p: Place): string | Wording => {
    const [open] = p.source.openBlocks(p.i).slice(-1);
    if (p.text === ";") {
      return NO_SEMICOLONS;
    } else if (p.type === Op.ID && p.isSameLine(p.i)) {
      return notExpected(p);
    } else if (p.type === Op.ID && !["(", ":"].includes(p.after)) {
      return expectedParentheses(p, p.i);
    } else if (p.type === Op.ID && p.isPrototype) {
      // The parser takes these anywhere but before "messages".
      return "Methods must be listed after 'messages'";
    }
    const late = outOfOrder(p);
    if (late) {
      return late;
    }
    const isLater = p.type === Op.EOF || /^[a-z]+$/i.test(p.text);
    return {
      message: expected(what)(p),
      open: isLater ? open?.token : undefined,
    };
  };

/** After the name of a function, which must have "()" even if it is empty. */
function expectedParentheses({ source }: Place, name: number): string {
  const text = source.textAt(name);
  return source.startsLine(name + 1)
    ? `Expected '()' after '${text}', as in '${text} ()'`
    : `Expected '(' after '${text}', but found '${source.textAt(name + 1)}'`;
}

/** At the ")" of a list of parameters, or what is there instead. */
function inParameters(p: Place): string {
  if (!["(", ","].includes(p.before)) {
    return expected("',' or ')'")(p);
  } else if (p.isKeywordAsName) {
    return isKeyword(p);
  } else if (p.type !== Op.ID && p.isType(p.i)) {
    return (
      typeBeforeName(p) ?? `This parameter needs a name, as in 'x: ${p.text}'`
    );
  }
  return expectedAfter(
    p,
    p.before === "," ? "a parameter" : "a parameter or ')'"
  );
}

/** After a value in a list. */
const inList =
  (end: string) =>
  (p: Place): string => {
    if (p.text === "=" && p.isInCondition) {
      return COMPARE;
    }
    return expected(`',' or '${end}'`)(p);
  };

const expectedBody = (p: Place): string | Wording => {
  const [method] = p.source.openBlocks(p.i).slice(-1);
  return method?.token.type === Op.METHOD
    ? expectedEnd(p, method)
    : "Missing the body of this method";
};
const oneParameter =
  "An infix method has exactly one parameter, as in 'infix + (x: int)'";
const parameterInParentheses = expected("'('", "at: (i: int)");
const recordEnd = (p: Place) =>
  p.isKeywordAsName ? isKeyword(p) : expected("a field or 'endRecord'")(p);
const forParts = "for (i = 0; i < 10; i = i + 1)";

/** By the exact words of the compiler. */
const SYNTAX: Record<
  string,
  string | ((place: Place) => string | Wording) | undefined
> = {
  // Statements
  "Expecting a statement here": inBody,
  "Expecting a statement here - EOF encountered": inBody,
  "Expecting 'endIf'": inBody,
  "Expecting 'endWhile'": inBody,
  "Expecting 'endFor'": inBody,
  "Expecting in 'for ( initStmts ; expr ; incrStmts ) bodyStmts endFor'":
    inBody,
  "Expecting 'until' in 'do StmtList until Expr'": inBody,
  "Expecting 'endSwitch'": inBody,
  "Expecting 'endTry'": inBody,
  "Expecting 'endFunction'": inBody,
  "Expecting 'endMethod'": inBody,
  "Not expecting ID after 'function' in closure": (p) => {
    const open = p.source.openBlocks(p.i - 1).pop();
    if (!p.source.isNamedFunction(p.i - 1)) {
      return "A function that is used as a value has no name";
    }
    // Without an open block, this comes after the "=" of a global variable.
    return open
      ? {
          message: `Expected '${open.closer}', but found 'function'`,
          open: open.token,
        }
      : `Expected a value after '${p.source.textAt(p.i - 2)}'`;
  },
  [NOT_A_STATEMENT]: notAStatement,
  "Unexpected SEMI_COLON; statements are not terminated with ';' in this language":
    NO_SEMICOLONS,
  "This BREAK is not within a WHILE, DO, FOR, or SWITCH statement": onlyInside(
    [...LOOPS, Op.SWITCH],
    "'break' must be inside a loop or a 'switch'"
  ),
  "This CONTINUE is not within a WHILE, DO, or FOR statement": onlyInside(
    LOOPS,
    "'continue' must be inside a loop"
  ),
  "Expecting a boolean expression after 'if'": expectedValue("a condition"),
  "Expecting a boolean expression after 'elseIf'": expectedValue("a condition"),
  "Expecting a boolean expression after 'while'": expectedValue("a condition"),
  "Expecting a boolean expression after 'until'": expectedValue("a condition"),
  "Expecting an L-Value after 'for'": expectedValue("a variable"),
  "Expecting '=' in 'for lvalue = Expr to Expr...'": expected(
    "'='",
    "for i = 1 to 10"
  ),
  "Expecting Expr1 in 'for lvalue = Expr1 to Expr2...": expectedValue(),
  "Expecting 'to' in 'for lvalue = Expr to Expr...'": expected(
    "'to'",
    "for i = 1 to 10"
  ),
  "Expecting Expr2 in 'for lvalue = Expr1 to Expr2...": expectedValue(),
  "Expecting Expr3 in 'for lvalue = Expr1 to Expr2 by Expr3": expectedValue(),
  "Expecting first ';' in 'for ( initStmts ; expr ; incrStmts ) bodyStmts endFor'":
    expected("';'", forParts),
  "Expecting second ';' in 'for ( initStmts ; expr ; incrStmts ) bodyStmts endFor'":
    expected("';'", forParts),
  "Expecting expr in 'for ( initStmts ; expr ; incrStmts ) bodyStmts endFor'":
    expectedValue("a condition"),
  "Expecting ')' in 'for ( initStmts ; expr ; incrStmts ) bodyStmts endFor'":
    expected("')'", forParts),
  "Expecting an expression after 'switch'": expectedValue(),
  "Expecting an expression after 'case'": expectedValue(),
  "Expecting ':' in 'case Expr: ...'": expected("':'", "case 1:"),
  "Expecting ':' after 'default'": expected("':'", "default:"),
  "Expecting ID after 'catch'": expectedName("the name of an error"),
  "Expecting ':' in 'catch ID (...) : Stmts'": expected(
    "':'",
    "catch MyError ():"
  ),
  "Expecting ID after 'throw'": expectedName("the name of an error"),
  "Expecting '( arglist )' after ID": (p) => expectedParentheses(p, p.i - 1),
  "Expecting a return-value after 'return'": expectedValue(),
  "Expecting an expression after 'free'": expectedValue(),
  "In assignment, call, or send statement": expectedValue(),
  "In expression after '=' in assignment statement": expectedValue(),

  // Expressions
  "Expecting an expression after '('": expectedValue(),
  "Expecting ')'": (p) =>
    p.text === "=" && p.isInCondition ? COMPARE : expected("')'")(p),
  "Expecting an argument or ')' here": expectedValue("')' or an argument"),
  "Expecting the next argument after comma": expectedValue("an argument"),
  "Expecting ',' or ')' in ArgList": inList(")"),
  "Expecting first argument expression after ':'": argumentOrVariable,
  "Expecting next argument expression after ':'": argumentOrVariable,
  "Expecting field ID or message selector after '.'": (p) =>
    `Expected a field or method after '.', but found ${
      p.after ? quoted(p.after) : "the end of the file"
    }`,
  "Expecting an index expression here": expectedValue("an index"),
  "Expecting ']' or ',' in 'arr [...]'": expected("',' or ']'"),
  "Expecting type in 'expr asPtrTo Type'": expectedType,
  "Expecting type in 'expr isInstanceOf Type'": expectedType,
  "Expecting type in 'expr isKindOf Type'": expectedType,
  "Expecting type after 'sizeOf'": expectedType,
  "Expecting type in constructor, after NEW or ALLOC": expectedType,
  "Expecting an initial value after '='": expectedValue(),
  "Expecting ID after ',' in class/record constructor initialization list":
    expectedName("the name of a field"),
  "Expecting '=' after ID in class/record constructor initialization list":
    expected("'='", "{x = 1, y = 2}"),
  "Expecting ',' or '}' in class/record constructor initialization list":
    inList("}"),
  "Expecting an expression after '[' in array constructor initialization list":
    expectedValue(),
  "Expecting an expression after 'of' in 'CountExpr of ValueExpr'":
    expectedValue(),
  "Expecting next expression after ',' in array constructor initialization list":
    expectedValue(),
  "Expecting ',' or '}' in array constructor": inList("}"),
  "Expecting ',' or '}' in array constructor initialization list": inList("}"),
  "Empty list in constructor is not allowed; just omit the '{}' entirely":
    "Leave out the empty '{}'",

  // Variables, parameters, and fields
  "Expecting a variable name ID": expectedName("a variable name"),
  "Expecting a global variable name ID": expectedName("a variable name"),
  "Expecting next local variable name ID after COMMA":
    expectedName("a variable name"),
  "Expecting next global variable name ID after COMMA":
    expectedName("a variable name"),
  "Expecting ': Type' in variable decl": expectedColon("variable"),
  "Expecting Type after ':' in variable decl": expectedType,
  "Expecting initializing expression after '='": expectedValue(),
  "Expecting '(' in parameter list": (p) => expectedParentheses(p, p.i - 1),
  "Expecting ':' in 'parameterID: Type'": expectedColon("parameter"),
  "Expecting a type after ':' in 'parameterID: Type'": expectedType,
  "Expecting ')' to terminate parameter list": expected("')'"),
  "Expecting next ID or ')' in parameter list": inParameters,
  "Expecting a field name ID": expectedName("a field name"),
  "Expecting next field name ID after COMMA": expectedName("a field name"),
  "Expecting ': Type' in field decl": (p) =>
    p.text === "("
      ? "Methods must be listed after 'methods'"
      : expectedColon("field")(p),
  "Expecting Type after ':' in field decl": expectedType,
  "Fields may not be initialized; they are always initialized to zero-equivalents":
    "A field cannot have a value here; all fields start as zero",
  "Problems after '=' in field declaration": expectedValue(),

  // Functions and methods
  "Expecting ID after 'function'": expectedName("the name of the function"),
  "Expecting ID after 'external'": expectedName("the name of the function"),
  "Expecting RETURNS, not RETURN": (p) =>
    p.isType(p.i + 1)
      ? "Use 'returns', not 'return', before the result type"
      : expected("'returns' and a type")(p),
  "Expecting return type after RETURNS": expectedType,
  "Do not say 'returns void'; just leave it out":
    "Leave out 'returns void'; without 'returns' there is no result",
  "Expecting method body": expectedBody,
  "Expecting a Method Prototype": (p) => {
    if (p.before === "method") {
      return expectedAfter(p, "the name of the method");
    }
    return /^[a-z]/i.test(p.text) && (p.after === ":" || p.after === "(")
      ? isKeyword(p)
      : expectedAfter(p, "a method");
  },
  "Expecting ParmList or ': (ID:Type)' in Method Prototype": (p) =>
    expectedParentheses(p, p.i),
  "Expecting '(ID: Type)' in keyword method prototype": parameterInParentheses,
  "Expecting ID in '(ID: Type)'": expectedName("the name of the parameter"),
  "Expecting ':' in '(ID: Type)'": expectedColon("parameter"),
  "Expecting : in '(ID: Type)'": expectedColon("parameter"),
  "Expecting type after ':' in '(ID: Type)'": expectedType,
  "Expecting ')' in '(ID: Type)'": expected("')'"),
  "Expecting OPERATOR": (p) => expectedAfter(p, "an operator such as '+'"),
  "Expecting exactly one parameter in infix method prototype": oneParameter,
  "Expecting 'returns Type' for infix method prototype":
    "An infix method must have a result, as in 'returns int'",
  "Infix methods must return a value": "An infix method cannot return 'void'",
  "Expecting '()' after 'prefix OP' in method prototype":
    "Expected '()' after the operator, as in 'prefix - ()'",
  "Expecting 'returns Type' for prefix method prototype":
    "A prefix method must have a result, as in 'returns int'",
  "Prefix methods must return a value": "A prefix method cannot return 'void'",

  // Files and packages
  "Expecting 'header' at beginning of header file": (p) =>
    `A header file must start with 'header ${packageName(p)}'`,
  "Expecting package name after 'header'": (p) =>
    `Expected the name of the package, as in 'header ${packageName(p)}'`,
  "Expecting 'code' at beginning of code file": (p) =>
    `A code file must start with 'code ${packageName(p)}'`,
  "Expecting package name after 'code'": (p) =>
    `Expected the name of the package, as in 'code ${packageName(p)}'`,
  "Expecting CONST, ERRORS, VAR, ENUM, TYPE, FUNCTIONS, INTERFACE, CLASS, or END_HEADER in HeaderFile":
    inHeaderFile,
  "Behaviors must be placed in a CodeFile, not in a HeaderFile":
    "A 'behavior' belongs in the code file, not in the header file",
  "Missing 'endHeader'": "Missing 'endHeader' at the end of the file",
  "There should be nothing more after 'endHeader'":
    "Nothing can come after 'endHeader'",
  "Expecting CONST, ERRORS, VAR, ENUM, TYPE, FUNCTION, INTERFACE, CLASS, BEHAVIOR, or END_CODE in CodeFile":
    inCodeFile,
  "Missing 'endCode'": "Missing 'endCode' at the end of the file",
  "There should be nothing more after 'endCode'":
    "Nothing can come after 'endCode'",
  "Expecting next package name in 'uses' clause": expectedName(
    "the name of a package"
  ),
  "Expecting COMMA before next package name": expected("','"),
  "Expecting 'ID' in next renaming 'xxx to yyy'":
    expectedName("the name to change"),
  "Expecting 'to' in Renaming 'xxx to yyy'": expected(
    "'to'",
    "renaming oldName to newName"
  ),
  "Expecting ID2 in Renaming 'ID1 to ID2'": expectedName("the new name"),
  "Expecting COMMA before next renaming clause": expected("','"),
  "Unexpected EOF... aborting": "The file ends too early",

  // Constants, errors, and types
  "Expecting ID after 'const'": expectedName("the name of a constant"),
  "Expecting '= Expr' in const decl": expected("'='", "MAX = 10"),
  "In constant initializing expression": expectedValue(),
  "Expecting ID after 'ENUM'": expectedName("a name"),
  "Expecting next ID in 'enum ID, ID, ...'": expectedName("a name"),
  "In initializing expression after 'ENUM ID ='": expectedValue(),
  "In ENUM initializing expression": expectedValue(),
  "An initial expression is only allowed for the first 'enum ID'":
    "Only the first name of an 'enum' can have a value; the others count up",
  "Expecting ID after 'errors'": expectedName("the name of an error"),
  "Expecting ID after 'type'": expectedName("the name of a type"),
  "Expecting '= Type' in type definition": expected("'='", "type T = int"),
  "Expecting Type after '=' in type definition": expectedType,
  "Expecting 'to' in 'ptr to Type'": expected("'to'", "ptr to int"),
  "Expecting type after 'to' in 'ptr to Type'": expectedType,
  "Expecting '[' or 'of' in 'array [...] of Type'": expected(
    "'[' or 'of'",
    "array [10] of int"
  ),
  "Expecting 'of' in 'array [...] of Type'": expected(
    "'of'",
    "array [10] of int"
  ),
  "Expecting Expr or '*' after '[' or ',' in 'array [...] of Type'": (p) =>
    expectedAfter(p, "the size of the array"),
  "Expecting ']' or ',' in 'array [...] of Type'": expected(
    "',' or ']'",
    "array [10] of int"
  ),
  "Expecting a size expression": expectedValue("the size of the array"),
  "Expecting base type in 'array of BaseType'": expectedType,
  "Expecting base type in 'array [...] of BaseType'": expectedType,
  "Expecting ':' in 'fieldID: Type'": expectedColon("field"),
  "Expecting type after ':' in 'fieldID: Type'": expectedType,
  "Expecting next field or 'endRecord' in record type": recordEnd,
  "Must have at least one field in a record type":
    "A record must have at least one field",
  "Expecting '(Type, Type, ...)' after 'function' in function type": expected(
    "'('",
    "ptr to function (int)"
  ),
  "Expecting next type in 'function (Type, Type, ...)'": expectedType,
  "Expecting ',' or ')' in parameter type list": expected("',' or ')'"),
  "Parameter names are not allowed in function types":
    "Leave out the names of the parameters, as in 'ptr to function (int)'",
  "Expecting next type in parameterized type 'ID[Type,Type,...]'": expectedType,
  "Expecting ',' or ']' in parameter type list": expected("',' or ']'"),
  "Expecting 'ID: Type' after '['": expectedName(
    "the name of a type parameter"
  ),
  "Expecting ':' in 'ID: Type'": expected("':'", "[T: Object]"),
  "Expecting type after ':' in 'ID: Type'": expectedType,
  "Expecting ',' or ']' in type parameter list": expected("',' or ']'"),

  // Classes and interfaces
  "Expecting class name after 'class'": expectedName("the name of the class"),
  "Expecting IMPLEMENTS, SUPER_CLASS, FIELDS, METHODS, or END_CLASS in a class definition":
    inClass("'superclass'"),
  "Expecting SUPER_CLASS, FIELDS, METHODS, or END_CLASS in a class definition":
    inClass("'superclass'"),
  "Expecting FIELDS, METHODS, or END_CLASS in a class definition": inClass(
    "'fields', 'methods', or 'endClass'"
  ),
  "Expecting METHODS or END_CLASS in a class definition": inClass(
    "'methods' or 'endClass'"
  ),
  "Expecting END_CLASS in a class definition": inMethodList("'endClass'"),
  "Expecting an interface name after 'implements'": expectedName(
    "the name of an interface"
  ),
  "Expecting a class name after 'superclass'": expectedName(
    "the name of a class"
  ),
  "Expecting 'superclass...'; all classes except 'Object' must have a single superclass":
    expected("'superclass'", "superclass Object"),
  "The 'implements' clause should come before the 'superclass' clause":
    "'implements' must come before 'superclass'",
  "Not expecting typeParms in class Object":
    "The class 'Object' cannot have type parameters",
  "Not expecting 'superclass...' in class Object":
    "The class 'Object' cannot have a superclass",
  "Use METHODS, not MESSAGES": "Use 'methods', not 'messages', in a class",
  "Methods must be placed in a 'behavior', not in the class specification":
    "Leave out 'method' here; its body goes in a 'behavior' in the code file",
  "Expecting next method prototype or 'endClass'": inMethodList(
    "a method or 'endClass'"
  ),
  "Expecting interface name after 'interface'": expectedName(
    "the name of the interface"
  ),
  "Expecting an interface name after 'extends'": expectedName(
    "the name of an interface"
  ),
  "Expecting 'messages', not 'methods'":
    "Use 'messages', not 'methods', in an interface",
  "Expecting next message prototype or 'endInterface'": inMethodList(
    "a method or 'endInterface'"
  ),
  "Expecting endInterface": inMethodList("'messages' or 'endInterface'"),
  "Expecting name of class after 'behavior' keyword": expectedName(
    "the name of a class"
  ),
  "Missing 'endBehavior'": inBehavior,
  "Expecting METHOD, END_CODE, or END_BEHAVIOR": inBehavior,
};

export function syntaxWording(report: Report, context: SyntaxContext): Wording {
  const wording = SYNTAX[report.message] ?? report.message;
  if (typeof wording === "string") {
    return { message: wording };
  }
  const place = new Place(context.source.indexOf(report.token), context);
  const result =
    (place.isAfterSlashes
      ? notKpl("//", context.operators)
      : misspelled(place)) ?? wording(place);
  return typeof result === "string" ? { message: result } : result;
}

function packageName(p: Place): string {
  return p.source.file.replace(/\.\w+$/, "");
}

function capitalize(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1);
}
