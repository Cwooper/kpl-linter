// Ported from parser.cc of the KPL Compiler.
//
// Copyright 2002-2007, Harry H. Porter III
//
// This file may be freely copied, modified and compiled, on the sole
// condition that if you modify it...
//   (1) Your name and the date of modification is added to this comment
//       under "Modifications by", and
//   (2) Your name and the date of modification is added to the printHelp()
//       routine in file "main.cc" under "Modifications by".
//
// Original Author:
//   06/15/02 - Harry H. Porter III
//
// Modifications by:
//   03/15/06 - Harry H. Porter III
//   12/22/26 - Cooper Morgan - Ported to TypeScript for the kpl-linter extension

import {
  syntaxError,
  syntaxErrorWithToken,
  programLogicError,
  checkTokenSkipping,
} from "./reporting";
import {
  scan,
  extractLineNumber,
  tokenType,
  token2Type,
  token3Type,
} from "./lexer";
import {
  stringAmp,
  stringAmpAmp,
  stringBar,
  stringBarBar,
  stringCaret,
  stringEqualEqual,
  stringGreater,
  stringGreaterEqual,
  stringGreaterGreater,
  stringGreaterGreaterGreater,
  stringLess,
  stringLessEqual,
  stringLessLess,
  stringMinus,
  stringNotEqual,
  stringObject,
  stringPercent,
  stringPlus,
  stringSlash,
  stringStar,
} from "./strings";
import { g } from "./state";
import { NULL, Op } from "./symbols";
import {
  AstNode,
  Header,
  Code,
  Uses,
  Renaming,
  Interface,
  ClassDef,
  Behavior,
  TypeDef,
  ConstDecl,
  ErrorDecl,
  FunctionProto,
  MethodProto,
  MethOrFunction,
  FunctionDef,
  Method,
  TypeParm,
  TypeArg,
  Type,
  CharType,
  IntType,
  DoubleType,
  BoolType,
  VoidType,
  TypeOfNullType,
  AnyType,
  PtrType,
  ArrayType,
  RecordType,
  FunctionType,
  NamedType,
  Statement,
  IfStmt,
  AssignStmt,
  CallStmt,
  SendStmt,
  WhileStmt,
  DoStmt,
  BreakStmt,
  ContinueStmt,
  ReturnStmt,
  ForStmt,
  SwitchStmt,
  TryStmt,
  ThrowStmt,
  FreeStmt,
  DebugStmt,
  Case,
  Catch,
  Global,
  Local,
  Parameter,
  ClassField,
  RecordField,
  Expression,
  IntConst,
  DoubleConst,
  CharConst,
  StringConst,
  BoolConst,
  NullConst,
  CallExpr,
  SendExpr,
  SelfExpr,
  SuperExpr,
  FieldAccess,
  ArrayAccess,
  Constructor,
  ClosureExpr,
  VariableExpr,
  AsPtrToExpr,
  AsIntegerExpr,
  ArraySizeExpr,
  IsInstanceOfExpr,
  IsKindOfExpr,
  SizeOfExpr,
  Argument,
  CountValue,
  FieldInit,
} from "./ast";
import { Token } from "./lexer";

// nextTokenIsID (msg)
//
// This routine checks to see if the next token is an ID, and returns true
// or false.  If not, it also prints a message.  If an ID happens to occur
// in the next couple of tokens, it advances to it and returns true.
//
export function nextTokenIsID(msg: string): boolean {
  if (tokenType() === Op.ID) {
    return true;
  } else {
    syntaxError(msg);
    // See if the desired token happens to occur really soon;
    // If so, scan the extra tokens.
    if (token2Type() === Op.ID) {
      scan();
      checkTokenSkipping(1);
      return true;
    } else if (token3Type() === Op.ID) {
      scan();
      scan();
      checkTokenSkipping(2);
      return true;
    } else {
      checkTokenSkipping(0);
      return false;
    }
  }
}

// mustHaveID (msg)
//
// This routine checks to see if the next token is an ID.  If not, it
// prints the message.  In any case, it returns a valid String.  It
// may scan zero tokens, if there is an error.
//
export function mustHaveID(msg: string): string {
  if (nextTokenIsID(msg)) {
    const retVal = g.token.value as string;
    scan();
    return retVal;
  } else {
    return "<missingIdSyntaxError>";
  }
}

// mustHave (tok, msg)
//
// The next token must be 'tok'.  If so, scan it.  If not, print a syntax
// error.
//
// THIS ROUTINE MAY NOT SCAN ANY TOKENS!!!  Therefore, the caller MUST ensure that
// the parser will scan at least one token in any loop calling this routine.
//
// "opener" is not in the C++: it is the node that the missing token should end,
// for a syntax error to refer back to.
//
export function mustHave(
  tok: number,
  msg: string,
  opener: AstNode = NULL,
): void {
  if (tokenType() === tok) {
    scan();
  } else {
    syntaxError(msg, opener);
    // See if the desired token happens to occur really soon;
    // If so, scan the extra tokens and get it.
    if (token2Type() === tok) {
      scan();
      scan();
      checkTokenSkipping(1);
    } else if (token3Type() === tok) {
      scan();
      scan();
      scan();
      checkTokenSkipping(2);
    } else {
      checkTokenSkipping(0);
    }
  }
}

// scanToFollowType ()
//
// This routine scans until we hit a token that can follow a Type.  It may
// scan zero tokens.
//
export function scanToFollowType(): void {
  let count: number = 0;
  while (tokenType() !== Op.EOF && !inFollowType()) {
    scan();
    count++;
  }
  checkTokenSkipping(count);
  return;
}

// inFirstStmt () --> bool
//
// Return true if the next token could be the first token in a Statement or StmtList.
//
export function inFirstStmt(): boolean {
  switch (tokenType()) {
    case Op.IF:
    case Op.WHILE:
    case Op.DO:
    case Op.BREAK:
    case Op.CONTINUE:
    case Op.RETURN:
    case Op.FOR:
    case Op.SWITCH:
    case Op.TRY:
    case Op.THROW:
    // These are from FIRST(EXPR)...
    case Op.TRUE:
    case Op.FALSE:
    case Op.NULL_KEYWORD:
    case Op.SELF:
    case Op.SUPER:
    case Op.INT_CONST:
    case Op.DOUBLE_CONST:
    case Op.CHAR_CONST:
    case Op.STRING_CONST:
    case Op.FUNCTION:
    case Op.ID:
    case Op.NEW:
    case Op.ALLOC:
    case Op.FREE:
    case Op.DEBUG:
    case Op.SIZE_OF:
    case Op.L_PAREN:
    case Op.OPERATOR:
      return true;
    default:
      return false;
  }
}

// inFollowStmt () --> bool
//
// Return true if the next token could follow a Statement or StmtList.
//
export function inFollowStmt(): boolean {
  switch (tokenType()) {
    case Op.ELSE_IF:
    case Op.ELSE:
    case Op.END_IF:
    case Op.END_WHILE:
    case Op.END_FOR:
    case Op.CASE:
    case Op.DEFAULT:
    case Op.END_SWITCH:
    case Op.CATCH:
    case Op.END_TRY:
    case Op.END_FUNCTION:
    case Op.END_METHOD:
    case Op.SEMI_COLON:
    case Op.R_PAREN:
    case Op.UNTIL:
    // These are from FIRST(STMT)...
    case Op.IF:
    case Op.WHILE:
    case Op.DO:
    case Op.BREAK:
    case Op.CONTINUE:
    case Op.RETURN:
    case Op.FOR:
    case Op.SWITCH:
    case Op.TRY:
    case Op.THROW:
    // These are from FIRST(EXPR)...
    case Op.TRUE:
    case Op.FALSE:
    case Op.NULL_KEYWORD:
    case Op.SELF:
    case Op.SUPER:
    case Op.INT_CONST:
    case Op.DOUBLE_CONST:
    case Op.CHAR_CONST:
    case Op.STRING_CONST:
    case Op.FUNCTION:
    case Op.ID:
    case Op.NEW:
    case Op.ALLOC:
    case Op.FREE:
    case Op.DEBUG:
    case Op.SIZE_OF:
    case Op.L_PAREN:
    case Op.OPERATOR:
      return true;
    default:
      return false;
  }
}

// inFirstExpr (tok) --> bool
//
// Return true if the given token could be the first token in an Expression.
//
export function inFirstExpr(tok: Token): boolean {
  switch (tok.type) {
    case Op.TRUE:
    case Op.FALSE:
    case Op.NULL_KEYWORD:
    case Op.SELF:
    case Op.SUPER:
    case Op.INT_CONST:
    case Op.DOUBLE_CONST:
    case Op.CHAR_CONST:
    case Op.STRING_CONST:
    case Op.FUNCTION:
    case Op.ID:
    case Op.NEW:
    case Op.ALLOC:
    case Op.FREE:
    case Op.DEBUG:
    case Op.SIZE_OF:
    case Op.L_PAREN:
    case Op.OPERATOR:
      return true;
    default:
      return false;
  }
}

// inFollowExpr () --> bool
//
// Return true if the next token could follow an Expression.
//
export function inFollowExpr(): boolean {
  switch (tokenType()) {
    //  case R_PAREN:
    case Op.COMMA:
    case Op.EQUAL:
    case Op.COLON:
    case Op.PERIOD:
    case Op.R_BRACE:
    case Op.R_BRACK:
    case Op.TO:
    case Op.BY:
    case Op.AS_PTR_TO:
    case Op.AS_INTEGER:
    case Op.ARRAY_SIZE:
    case Op.IS_INSTANCE_OF:
    case Op.IS_KIND_OF:
    case Op.OF:
    case Op.CONST:
    case Op.ERRORS:
    case Op.VAR:
    case Op.ENUM:
    case Op.TYPE:
    case Op.FUNCTIONS:
    //  case FUNCTION:      // listed below
    case Op.INTERFACE:
    case Op.CLASS:
    case Op.END_HEADER:
    case Op.END_CODE:
    case Op.BEHAVIOR:
    // These are from FOLLOW(STMT)...
    case Op.ELSE_IF:
    case Op.ELSE:
    case Op.END_IF:
    case Op.END_WHILE:
    case Op.END_FOR:
    case Op.CASE:
    case Op.DEFAULT:
    case Op.END_SWITCH:
    case Op.CATCH:
    case Op.END_TRY:
    case Op.END_FUNCTION:
    case Op.END_METHOD:
    case Op.SEMI_COLON:
    case Op.R_PAREN:
    case Op.UNTIL:
    // These are from FIRST(STMT)...
    case Op.IF:
    case Op.WHILE:
    case Op.DO:
    case Op.BREAK:
    case Op.CONTINUE:
    case Op.RETURN:
    case Op.FOR:
    case Op.SWITCH:
    case Op.TRY:
    case Op.THROW:
    // These are from FIRST(EXPR)...
    case Op.TRUE:
    case Op.FALSE:
    case Op.NULL_KEYWORD:
    case Op.SELF:
    case Op.SUPER:
    case Op.INT_CONST:
    case Op.DOUBLE_CONST:
    case Op.CHAR_CONST:
    case Op.STRING_CONST:
    case Op.FUNCTION:
    case Op.ID:
    case Op.NEW:
    case Op.ALLOC:
    case Op.FREE:
    case Op.DEBUG:
    case Op.SIZE_OF:
    case Op.L_PAREN:
    case Op.OPERATOR:
      return true;
    default:
      return false;
  }
}

// inFirstType (tok) --> bool
//
// Return true if the given token could be the first token in a Type.
//
export function inFirstType(tok: Token): boolean {
  switch (tok.type) {
    case Op.CHAR:
    case Op.INT:
    case Op.DOUBLE:
    case Op.BOOL:
    case Op.VOID:
    case Op.TYPE_OF_NULL:
    case Op.ANY_TYPE:
    case Op.ID:
    case Op.PTR:
    case Op.RECORD:
    case Op.ARRAY:
    case Op.FUNCTION:
      return true;
    default:
      return false;
  }
}

// inFollowType () --> bool
//
// Return true if the next token could follow a Type.
//
// [I'm not 100% sure that this set is correct, but since it is only used for
// an intelligent recovery from syntax errors, it should be adequate.]
//
export function inFollowType(): boolean {
  switch (tokenType()) {
    //  case COMMA:
    //  case R_BRACK:
    //  case ID:
    //  case VAR:
    //  case END_FUNCTION:
    //  case R_PAREN:
    case Op.END_RECORD:
    //  case EQUAL:
    case Op.EXTERNAL:
    case Op.END_CLASS:
    // These are from FOLLOW(EXPR)...
    //  case R_PAREN:
    case Op.COMMA:
    case Op.EQUAL:
    case Op.COLON:
    case Op.PERIOD:
    case Op.R_BRACE:
    case Op.R_BRACK:
    case Op.TO:
    case Op.BY:
    case Op.AS_PTR_TO:
    case Op.AS_INTEGER:
    case Op.ARRAY_SIZE:
    case Op.IS_INSTANCE_OF:
    case Op.IS_KIND_OF:
    case Op.OF:
    case Op.CONST:
    case Op.ERRORS:
    case Op.VAR:
    case Op.ENUM:
    case Op.TYPE:
    case Op.FUNCTIONS:
    //  case FUNCTION:      // listed below
    case Op.INTERFACE:
    case Op.CLASS:
    case Op.END_HEADER:
    case Op.END_CODE:
    case Op.BEHAVIOR:
    // These are from FOLLOW(STMT)...
    case Op.ELSE_IF:
    case Op.ELSE:
    case Op.END_IF:
    case Op.END_WHILE:
    case Op.END_FOR:
    case Op.CASE:
    case Op.DEFAULT:
    case Op.END_SWITCH:
    case Op.CATCH:
    case Op.END_TRY:
    case Op.END_FUNCTION:
    case Op.END_METHOD:
    case Op.SEMI_COLON:
    case Op.R_PAREN:
    case Op.UNTIL:
    // These are from FIRST(STMT)...
    case Op.IF:
    case Op.WHILE:
    case Op.DO:
    case Op.BREAK:
    case Op.CONTINUE:
    case Op.RETURN:
    case Op.FOR:
    case Op.SWITCH:
    case Op.TRY:
    case Op.THROW:
    // These are from FIRST(EXPR)...
    case Op.TRUE:
    case Op.FALSE:
    case Op.NULL_KEYWORD:
    case Op.SELF:
    case Op.SUPER:
    case Op.INT_CONST:
    case Op.DOUBLE_CONST:
    case Op.CHAR_CONST:
    case Op.STRING_CONST:
    case Op.FUNCTION:
    case Op.ID:
    case Op.NEW:
    case Op.ALLOC:
    case Op.FREE:
    case Op.DEBUG:
    case Op.SIZE_OF:
    case Op.L_PAREN:
    case Op.OPERATOR:
      return true;
    default:
      return false;
  }
}

// inHeaderSet () --> bool
//
// Return true if the next token could be something in a header file, or it is EOF.
//
export function inHeaderSet(): boolean {
  switch (tokenType()) {
    case Op.CONST:
    case Op.ERRORS:
    case Op.VAR:
    case Op.ENUM:
    case Op.TYPE:
    case Op.FUNCTIONS:
    case Op.INTERFACE:
    case Op.CLASS:
    case Op.END_HEADER:
    case Op.EOF:
      return true;
    default:
      return false;
  }
}

// inCodeSet () --> bool
//
// Return true if the next token could be something in a code file, or it is EOF.
//
export function inCodeSet(): boolean {
  switch (tokenType()) {
    case Op.CONST:
    case Op.ERRORS:
    case Op.VAR:
    case Op.ENUM:
    case Op.TYPE:
    case Op.FUNCTION:
    case Op.INTERFACE:
    case Op.CLASS:
    case Op.BEHAVIOR:
    case Op.END_CODE:
    case Op.EOF:
      return true;
    default:
      return false;
  }
}

// appendStmtLists (stmtList1, stmtList2) --> stmtList
//
// This routine is passed 2 lists of statements.  It appends them and returns
// the result.  Either input list may be NULL.
//
export function appendStmtLists(
  stmtList1: Statement,
  stmtList2: Statement,
): Statement {
  let p: Statement;

  if (stmtList1 === NULL) return stmtList2;
  if (stmtList2 === NULL) return stmtList1;
  for (p = stmtList1; p.next; p = p.next) {}
  p.next = stmtList2;
  return stmtList1;
}

// parseStmtList (enclosingStmtForBreak,
//                enclosingStmtForContinue,
//                enclosingMethOrFunction,
//                endsWithSemiColon)
//
// This routine parses zero or more consequtive statements and returns
// a pointer to a statement list, possibly NULL.  This routine may scan
// ZERO tokens.
//
// Normally statements are not followed by semi-colons, but it one case they
// are.  (E.g., 'FOR (stmtList; expr; stmtList) stmtList END_FOR')  It is a common
// mistake (from C/Java) to terminate a statement with a semi-colon.  The
// 'endsWithSemiColon' is true only in the 'FOR' case; it is used to print an
// appropriate error and continue otherwise.
//
export function parseStmtList(
  enclosingStmtForBreak: Statement,
  enclosingStmtForContinue: Statement,
  enclosingMethOrFunction: MethOrFunction,
  endsWithSemiColon: number,
): Statement {
  let firstStmt: Statement = NULL;
  let lastStmt: Statement = NULL;

  let count: number = 0;

  for (;;) {
    count++;
    if (count > 100) {
      programLogicError("Looping in parseStmtList");
    }
    if (tokenType() === Op.EOF) {
      syntaxError("Expecting a statement here - EOF encountered");
      return firstStmt;
    } else if (inFirstStmt()) {
      const nextStmt: Statement = parseStmt(
        enclosingStmtForBreak,
        enclosingStmtForContinue,
        enclosingMethOrFunction,
      );
      if (tokenType() === Op.SEMI_COLON && !endsWithSemiColon) {
        syntaxError(
          "Unexpected SEMI_COLON; statements are not terminated with ';' in this language",
        );
        scan();
      }
      if (nextStmt !== NULL) {
        count = 0;
        if (firstStmt === NULL) {
          firstStmt = nextStmt;
        }
        if (lastStmt !== NULL) {
          lastStmt.next = nextStmt;
        }
        lastStmt = nextStmt;
        while (lastStmt.next !== NULL) {
          lastStmt = lastStmt.next;
        }
      }
    } else if (inFollowStmt()) {
      return firstStmt;
    } else {
      syntaxError("Expecting a statement here");
      let count2: number = 0;
      for (;;) {
        if (inFollowStmt()) break;
        if (tokenType() === Op.EOF) break;
        scan();
        count2++;
      }
      checkTokenSkipping(count2);
    }
  }
}

// parseStmt (enclosingStmtForBreak, enclosingStmtForContinue, enclosingMethOrFunction)
//
// This routine parses a single statement and returns a pointer to it.
// It is assumed that we know that the next token is really the first token
// of a statement.  If it runs into problems, it may return NULL.
//
// The 'enclosingStmtForBreak' points to the innermost FOR, WHILE, DO,
// or SWITCH statement, containing the statement we are parsing.  The
// 'enclosingStmtForContinue' points to the innermost FOR, WHILE, or DO
// statement, containing the statement we are parsing.  The purpose of these
// is to allow us to associate a BREAK or CONTINUE statement with the
// statement it refers to.
//
// The 'enclosingMethOrFunction' points to the lexically surrounding function or
// method.  This is needed when we parse a RETURN statement: we need to know whether
// or not to pick up an expression.
//
export function parseStmt(
  enclosingStmtForBreak: Statement,
  enclosingStmtForContinue: Statement,
  enclosingMethOrFunction: MethOrFunction,
): Statement {
  let lastIfStmt: IfStmt;

  let expr2: Expression;

  if (tokenType() === Op.IF) {
    const firstIfStmt = new IfStmt();
    scan();
    firstIfStmt.expr = parseExpr("Expecting a boolean expression after 'if'");
    firstIfStmt.thenStmts = parseStmtList(
      enclosingStmtForBreak,
      enclosingStmtForContinue,
      enclosingMethOrFunction,
      0,
    );
    let nextIfStmt: IfStmt = (lastIfStmt = firstIfStmt);
    while (tokenType() === Op.ELSE_IF) {
      nextIfStmt = new IfStmt();
      scan();
      nextIfStmt.expr = parseExpr(
        "Expecting a boolean expression after 'elseIf'",
      );
      nextIfStmt.thenStmts = parseStmtList(
        enclosingStmtForBreak,
        enclosingStmtForContinue,
        enclosingMethOrFunction,
        0,
      );
      lastIfStmt.elseStmts = nextIfStmt;
      lastIfStmt = nextIfStmt;
    }
    if (tokenType() === Op.ELSE) {
      scan();
      lastIfStmt.elseStmts = parseStmtList(
        enclosingStmtForBreak,
        enclosingStmtForContinue,
        enclosingMethOrFunction,
        0,
      );
    }
    mustHave(Op.END_IF, "Expecting 'endIf'", firstIfStmt);
    return firstIfStmt;
  } else if (tokenType() === Op.WHILE) {
    const whileStmt = new WhileStmt();
    scan();
    whileStmt.expr = parseExpr("Expecting a boolean expression after 'while'");
    whileStmt.stmts = parseStmtList(
      whileStmt,
      whileStmt,
      enclosingMethOrFunction,
      0,
    );
    mustHave(Op.END_WHILE, "Expecting 'endWhile'", whileStmt);
    return whileStmt;
  } else if (tokenType() === Op.DO) {
    const doStmt = new DoStmt();
    scan();
    doStmt.stmts = parseStmtList(doStmt, doStmt, enclosingMethOrFunction, 0);
    mustHave(Op.UNTIL, "Expecting 'until' in 'do StmtList until Expr'", doStmt);
    doStmt.expr = parseExpr("Expecting a boolean expression after 'until'");
    return doStmt;
  } else if (tokenType() === Op.FOR && token2Type() === Op.L_PAREN) {
    const whileStmt = new WhileStmt();
    scan(); // FOR
    scan(); // '('
    const initStmts: Statement = parseStmtList(
      whileStmt,
      whileStmt,
      enclosingMethOrFunction,
      1,
    ); // endsWithSemiColon = 1
    mustHave(
      Op.SEMI_COLON,
      "Expecting first ';' in 'for ( initStmts ; expr ; incrStmts ) bodyStmts endFor'",
    );
    if (tokenType() === Op.SEMI_COLON) {
      whileStmt.expr = new BoolConst(1);
    } else {
      whileStmt.expr = parseExpr(
        "Expecting expr in 'for ( initStmts ; expr ; incrStmts ) bodyStmts endFor'",
      );
    }
    mustHave(
      Op.SEMI_COLON,
      "Expecting second ';' in 'for ( initStmts ; expr ; incrStmts ) bodyStmts endFor'",
    );
    const incrStmts: Statement = parseStmtList(
      whileStmt,
      whileStmt,
      enclosingMethOrFunction,
      1,
    ); // endsWithSemiColon = 1
    mustHave(
      Op.R_PAREN,
      "Expecting ')' in 'for ( initStmts ; expr ; incrStmts ) bodyStmts endFor'",
    );
    const bodyStmts: Statement = parseStmtList(
      whileStmt,
      whileStmt,
      enclosingMethOrFunction,
      0,
    );
    mustHave(Op.END_FOR, "Expecting in 'for ( initStmts ; expr ; incrStmts ) bodyStmts endFor'", whileStmt);
    whileStmt.stmts = appendStmtLists(bodyStmts, incrStmts);
    return appendStmtLists(initStmts, whileStmt);
  } else if (tokenType() === Op.FOR) {
    const forStmt = new ForStmt();
    scan();
    forStmt.lvalue = parseExpr("Expecting an L-Value after 'for'");
    mustHave(Op.EQUAL, "Expecting '=' in 'for lvalue = Expr to Expr...'");
    forStmt.expr1 = parseExpr(
      "Expecting Expr1 in 'for lvalue = Expr1 to Expr2...",
    );
    mustHave(Op.TO, "Expecting 'to' in 'for lvalue = Expr to Expr...'");
    forStmt.expr2 = parseExpr(
      "Expecting Expr2 in 'for lvalue = Expr1 to Expr2...",
    );
    if (tokenType() === Op.BY) {
      scan();
      forStmt.expr3 = parseExpr(
        "Expecting Expr3 in 'for lvalue = Expr1 to Expr2 by Expr3",
      );
    }
    forStmt.stmts = parseStmtList(forStmt, forStmt, enclosingMethOrFunction, 0);
    mustHave(Op.END_FOR, "Expecting 'endFor'", forStmt);
    return forStmt;
  } else if (tokenType() === Op.SWITCH) {
    const switchStmt = new SwitchStmt();
    scan();
    switchStmt.expr = parseExpr("Expecting an expression after 'switch'");
    let lastCase: Case = NULL;
    while (tokenType() === Op.CASE) {
      const cas = new Case();
      scan();
      if (lastCase === NULL) {
        switchStmt.caseList = cas;
      } else {
        lastCase.next = cas;
      }
      lastCase = cas;
      cas.expr = parseExpr("Expecting an expression after 'case'");
      mustHave(Op.COLON, "Expecting ':' in 'case Expr: ...'");
      cas.stmts = parseStmtList(
        switchStmt,
        enclosingStmtForContinue,
        enclosingMethOrFunction,
        0,
      );
    }
    if (tokenType() === Op.DEFAULT) {
      scan();
      switchStmt.defaultIncluded = 1;
      mustHave(Op.COLON, "Expecting ':' after 'default'");
      switchStmt.defaultStmts = parseStmtList(
        switchStmt,
        enclosingStmtForContinue,
        enclosingMethOrFunction,
        0,
      );
    }
    mustHave(Op.END_SWITCH, "Expecting 'endSwitch'", switchStmt);
    return switchStmt;
  } else if (tokenType() === Op.TRY) {
    const tryStmt = new TryStmt();
    scan();
    if (enclosingMethOrFunction === NULL) {
      programLogicError("enclosingMethOrFunction is NULL for TRY stmt");
    }
    enclosingMethOrFunction.containsTry = 1;
    tryStmt.stmts = parseStmtList(
      enclosingStmtForBreak,
      enclosingStmtForContinue,
      enclosingMethOrFunction,
      0,
    );
    let lastCatch: Catch = NULL;
    while (tokenType() === Op.CATCH) {
      scan(); // CATCH
      const cat = new Catch();
      if (lastCatch === NULL) {
        tryStmt.catchList = cat;
      } else {
        lastCatch.next = cat;
      }
      lastCatch = cat;
      if (tokenType() === Op.ID) {
        cat.id = g.token.value as string;
        scan();
      } else {
        syntaxError("Expecting ID after 'catch'");
        cat.id = "<missingIdSyntaxError>";
      }
      cat.parmList = parseParmList();
      mustHave(Op.COLON, "Expecting ':' in 'catch ID (...) : Stmts'");
      cat.stmts = parseStmtList(
        enclosingStmtForBreak,
        enclosingStmtForContinue,
        enclosingMethOrFunction,
        0,
      );
      cat.enclosingMethOrFunction = enclosingMethOrFunction;
      cat.nextInMethOrFunction = enclosingMethOrFunction.catchList;
      enclosingMethOrFunction.catchList = cat;
    }
    mustHave(Op.END_TRY, "Expecting 'endTry'", tryStmt);
    return tryStmt;
  } else if (tokenType() === Op.BREAK) {
    let breakStmt = new BreakStmt();
    if (enclosingStmtForBreak === NULL) {
      syntaxError(
        "This BREAK is not within a WHILE, DO, FOR, or SWITCH statement",
      );
      breakStmt = NULL;
    } else {
      breakStmt.enclosingStmt = enclosingStmtForBreak;
      // Set "containsAnyBreaks" in WHILE, FOR, or DO.
      switch (enclosingStmtForBreak.op) {
        case Op.WHILE_STMT: {
          const whileStmt = breakStmt.enclosingStmt as WhileStmt;
          whileStmt.containsAnyBreaks = 1;
          break;
        }
        case Op.FOR_STMT: {
          const forStmt = breakStmt.enclosingStmt as ForStmt;
          forStmt.containsAnyBreaks = 1;
          break;
        }
        case Op.DO_STMT: {
          const doStmt = breakStmt.enclosingStmt as DoStmt;
          doStmt.containsAnyBreaks = 1;
          break;
        }
        case Op.SWITCH_STMT: {
          const switchStmt = breakStmt.enclosingStmt as SwitchStmt;
          switchStmt.containsAnyBreaks = 1;
          break;
        }
        default:
          programLogicError("Unkown op in fallsThru, breakStmt");
      }
    }
    scan(); // BREAK
    return breakStmt;
  } else if (tokenType() === Op.CONTINUE) {
    let continueStmt = new ContinueStmt();
    continueStmt.enclosingStmt = enclosingStmtForContinue;
    if (enclosingStmtForContinue === NULL) {
      syntaxError("This CONTINUE is not within a WHILE, DO, or FOR statement");
      continueStmt = NULL;
    } else {
      // Set "containsAnyContinues" in WHILE, FOR, or DO
      switch (enclosingStmtForContinue.op) {
        case Op.WHILE_STMT: {
          const whileStmt = continueStmt.enclosingStmt as WhileStmt;
          whileStmt.containsAnyContinues = 1;
          break;
        }
        case Op.FOR_STMT: {
          const forStmt = continueStmt.enclosingStmt as ForStmt;
          forStmt.containsAnyContinues = 1;
          break;
        }
        case Op.DO_STMT: {
          const doStmt = continueStmt.enclosingStmt as DoStmt;
          doStmt.containsAnyContinues = 1;
          break;
        }
        default:
          programLogicError("Unkown op in fallsThru, continue stmt");
      }
    }
    scan(); // CONTINUE
    return continueStmt;
  } else if (tokenType() === Op.RETURN) {
    const returnStmt = new ReturnStmt();
    scan();
    if (enclosingMethOrFunction === NULL) {
      programLogicError("EnclosingMethOrFunction is NULL");
    }
    if (!gotVoidType(enclosingMethOrFunction.retType)) {
      returnStmt.expr = parseExpr("Expecting a return-value after 'return'");
    }
    returnStmt.enclosingMethOrFunction = enclosingMethOrFunction;
    return returnStmt;
  } else if (tokenType() === Op.THROW) {
    scan(); // THROW
    const throwStmt = new ThrowStmt();
    throwStmt.id = mustHaveID("Expecting ID after 'throw'");
    if (tokenType() === Op.L_PAREN) {
      scan(); // L_PAREN
      throwStmt.argList = parseArgList();
    } else {
      syntaxError("Expecting '( arglist )' after ID");
    }
    return throwStmt;
  } else if (tokenType() === Op.FREE) {
    const freeStmt = new FreeStmt();
    scan(); // FREE
    freeStmt.expr = parseExpr("Expecting an expression after 'free'");
    return freeStmt;
  } else if (tokenType() === Op.DEBUG) {
    const debugStmt = new DebugStmt();
    scan(); // DEBUG
    return debugStmt;
  } else if (inFirstExpr(g.token)) {
    const expr1: Expression = parseExpr(
      "In assignment, call, or send statement",
    );
    if (tokenType() === Op.EQUAL) {
      scan();
      expr2 = parseExpr("In expression after '=' in assignment statement");
    } else {
      expr2 = NULL;
    }
    if (expr2 !== NULL) {
      const assignStmt = new AssignStmt();
      assignStmt.positionAt(expr1);
      assignStmt.lvalue = expr1;
      assignStmt.expr = expr2;
      return assignStmt;
    } else if (expr1.op === Op.CALL_EXPR) {
      const callStmt = new CallStmt();
      callStmt.positionAt(expr1);
      callStmt.expr = expr1 as CallExpr;
      return callStmt;
    } else if (
      expr1.op === Op.SEND_EXPR &&
      ((expr1 as SendExpr).kind === Op.KEYWORD ||
        (expr1 as SendExpr).kind === Op.NORMAL)
    ) {
      const sendStmt = new SendStmt();
      sendStmt.positionAt(expr1);
      sendStmt.expr = expr1 as SendExpr;
      return sendStmt;
    } else {
      syntaxErrorWithToken(
        expr1.tokn,
        "Unexpected expression when expecting a statement",
      );
      return NULL;
    }
  } else {
    return NULL;
  }
}

// gotVoidType (type)
//
// Returns true iff this type is 'void'.
//
export function gotVoidType(type: Type): boolean {
  if (type === NULL) {
    programLogicError("Type is NULL within gotVoidType()");
  }
  return type.op === Op.VOID_TYPE;
}

// parseParmList ()
//
// This routine parses a ParmList and returns a pointer to linked list of
// Parameter nodes (or NULL).
//   ParmList --> '(' ')'
//            --> '(' Decl { , Decl } ')'
//   Decl     --> ID { , ID } : Type
//
// If syntax errors, this routine may scan ZERO tokens.
//
export function parseParmList(): Parameter {
  let last: Parameter;

  let idListLast: Parameter;

  let first: Parameter = (last = NULL);
  if (tokenType() !== Op.L_PAREN) {
    syntaxError("Expecting '(' in parameter list");
    return NULL;
  }
  scan(); // L_PAREN
  while (tokenType() === Op.ID) {
    // Pick up a list of ID's
    let idListFirst: Parameter = (idListLast = NULL);
    while (tokenType() === Op.ID) {
      const parm = new Parameter();
      parm.id = g.token.value as string;
      scan(); // ID
      if (idListFirst === NULL) {
        idListFirst = parm;
      } else {
        idListLast.next = parm;
      }
      idListLast = parm;
      if (tokenType() !== Op.COMMA) {
        break;
      }
      scan(); // COMMA
    }
    // Pick up a type
    mustHave(Op.COLON, "Expecting ':' in 'parameterID: Type'");
    const type: Type = parseType(
      "Expecting a type after ':' in 'parameterID: Type'",
    );
    // Now run through the ID's.  Add in the type and add to the growing parm list.
    while (idListFirst) {
      idListFirst.type = type;
      if (first === NULL) {
        first = idListFirst;
      } else {
        last.next = idListFirst;
      }
      last = idListFirst;
      idListFirst = idListFirst.next as Parameter;
    }
    last.next = NULL;
    // Check for COMMA or R_PAREN
    if (tokenType() === Op.COMMA) {
      scan();
    } else if (tokenType() === Op.R_PAREN) {
      break;
    } else if (tokenType() === Op.RETURNS) {
      syntaxError("Expecting ')' to terminate parameter list");
      return first;
    }
  }
  mustHave(Op.R_PAREN, "Expecting next ID or ')' in parameter list");
  return first;
}

// parseFunction (expectingID)
//
// This routine parses a Function and returns a pointer to a Function node.
//
export function parseFunction(expectingID: number): FunctionDef {
  const fun = new FunctionDef();
  if (tokenType() !== Op.FUNCTION) {
    programLogicError("Already checked for 'function' keyword");
  }
  scan(); // FUNCTION
  if (expectingID) {
    // Normal function defn.
    if (tokenType() === Op.ID) {
      fun.tokn = g.token;
      fun.id = g.token.value as string;
      scan(); // ID
    } else {
      syntaxError("Expecting ID after 'function'");
      fun.id = "<missingIdSyntaxError>";
    }
  } else {
    // Closure
    if (tokenType() === Op.ID) {
      syntaxError("Not expecting ID after 'function' in closure");
      scan();
    }
  }
  fun.parmList = parseParmList();
  if (tokenType() === Op.RETURNS) {
    scan();
    fun.retType = parseType("Expecting return type after RETURNS");
    if (gotVoidType(fun.retType)) {
      syntaxError("Do not say 'returns void'; just leave it out");
    }
  } else if (tokenType() === Op.RETURN && token2Type() !== Op.END_FUNCTION) {
    syntaxError("Expecting RETURNS, not RETURN");
    scan();
    fun.retType = parseType("Expecting return type after RETURNS");
  } else {
    fun.retType = new VoidType();
  }
  fun.locals = parseLocalVarDecls();
  fun.bodyTokn = g.token;
  fun.stmts = parseStmtList(
    NULL, // enclosingStmtForBreak
    NULL, // enclosingStmtForContinue
    fun, // enclosingMethOrFunction
    0,
  );
  mustHave(Op.END_FUNCTION, "Expecting 'endFunction'", fun);
  fun.endTokn = g.tokenMinusOne;
  return fun;
}

// parseFunctionProtos ()
//
// This routine parses this syntax rule:
//    FunctionProtos --> functions { [ external ] FunProto }+
//    FunProto       --> ID ParmList [ returns Type ]
//
export function parseFunctionProtos(): FunctionProto {
  let last: FunctionProto;

  let first: FunctionProto = (last = NULL);
  if (tokenType() !== Op.FUNCTIONS) {
    programLogicError("Already checked for 'functions' keyword");
  }
  scan(); // FUNCTIONS
  while (tokenType() === Op.ID || tokenType() === Op.EXTERNAL) {
    const funProto = new FunctionProto();
    if (tokenType() === Op.EXTERNAL) {
      scan();
      funProto.isExternal = 1;
    }
    if (tokenType() === Op.ID) {
      funProto.tokn = g.token;
      funProto.id = g.token.value as string;
      scan(); // ID
    } else {
      syntaxError("Expecting ID after 'external'");
      funProto.id = "<missingIdSyntaxError>";
    }
    funProto.parmList = parseParmList();
    if (tokenType() === Op.RETURNS) {
      scan();
      funProto.retType = parseType("Expecting return type after RETURNS");
      if (gotVoidType(funProto.retType)) {
        syntaxError("Do not say 'returns void'; just leave it out");
      }
    } else if (tokenType() === Op.RETURN) {
      syntaxError("Expecting RETURNS, not RETURN");
      scan();
      funProto.retType = parseType("Expecting return type after RETURNS");
    } else {
      funProto.retType = new VoidType();
    }
    if (first === NULL) {
      first = funProto;
    } else {
      last.next = funProto;
    }
    last = funProto;
  }
  return first;
}

// parseMethod ()
//
// This routine parses a Method and returns a pointer to a Method node.
//
export function parseMethod(): Method {
  if (tokenType() !== Op.METHOD) {
    programLogicError("Already checked for 'method' keyword");
  }
  scan(); // METHOD
  const meth = new Method();
  const methodProto: MethodProto = parseMethodProto();
  meth.positionAt(methodProto);
  meth.kind = methodProto.kind;
  meth.selector = methodProto.selector;
  meth.parmList = methodProto.parmList;
  meth.retType = methodProto.retType;
  if (tokenType() === Op.METHOD) {
    syntaxError("Expecting method body");
    return meth;
  }
  if (tokenType() === Op.END_BEHAVIOR) {
    syntaxError("Expecting method body");
    return meth;
  }
  meth.locals = parseLocalVarDecls();
  meth.bodyTokn = g.token;
  meth.stmts = parseStmtList(
    NULL, // enclosingStmtForBreak
    NULL, // enclosingStmtForContinue
    meth, // enclosingMethOrFunction
    0,
  );
  mustHave(Op.END_METHOD, "Expecting 'endMethod'", meth);
  meth.endTokn = g.tokenMinusOne;
  return meth;
}

// parseMethodProto ()
//
// This routine parses this syntax rule:
//    MethProto  --> ID ParmList [ returns Type ]
//               --> infix OPERATOR '(' ID : Type ')' returns Type
//               --> prefix OPERATOR '(' ')' returns Type
//               --> { ID : '(' ID : Type ')' }+ [ returns Type ]
//
// It may scan ZERO tokens if syntax errors.

//
export function parseMethodProto(): MethodProto {
  let methodProto: MethodProto;

  // Parse a INFIX method prototype...
  if (tokenType() === Op.INFIX) {
    scan();
    methodProto = new MethodProto();
    methodProto.kind = Op.INFIX;
    if (tokenType() !== Op.OPERATOR) {
      syntaxError("Expecting OPERATOR");
      methodProto.selector = "<missingSelectorSyntaxError>";
    } else {
      methodProto.selector = g.token.value as string;
      scan(); // OPERATOR
    }
    methodProto.parmList = parseParmList();
    if (methodProto.parmList === NULL) {
      syntaxError("Expecting exactly one parameter in infix method prototype");
    } else if (methodProto.parmList.next !== NULL) {
      syntaxError("Expecting exactly one parameter in infix method prototype");
    }
    if (tokenType() === Op.RETURNS) {
      scan();
      methodProto.retType = parseType("Expecting return type after RETURNS");
      if (gotVoidType(methodProto.retType)) {
        syntaxError("Infix methods must return a value");
      }
    } else {
      syntaxError("Expecting 'returns Type' for infix method prototype");
      methodProto.retType = new VoidType();
    }

    // Parse a PREFIX method prototype...
  } else if (tokenType() === Op.PREFIX) {
    scan();
    methodProto = new MethodProto();
    methodProto.kind = Op.PREFIX;
    if (tokenType() !== Op.OPERATOR) {
      syntaxError("Expecting OPERATOR");
      methodProto.selector = "<missingSelectorSyntaxError>";
    } else {
      methodProto.selector = ("_prefix_" + g.token.value) as string;
      scan(); // OPERATOR
    }
    mustHave(
      Op.L_PAREN,
      "Expecting '()' after 'prefix OP' in method prototype",
    );
    mustHave(
      Op.R_PAREN,
      "Expecting '()' after 'prefix OP' in method prototype",
    );
    if (tokenType() === Op.RETURNS) {
      scan();
      methodProto.retType = parseType("Expecting return type after RETURNS");
      if (gotVoidType(methodProto.retType)) {
        syntaxError("Prefix methods must return a value");
      }
    } else {
      syntaxError("Expecting 'returns Type' for prefix method prototype");
      methodProto.retType = new VoidType();
    }

    // Parse a NORMAL method prototype...
  } else if (tokenType() === Op.ID && token2Type() === Op.L_PAREN) {
    methodProto = new MethodProto();
    methodProto.selector = g.token.value as string;
    methodProto.kind = Op.NORMAL;
    scan(); // ID
    methodProto.parmList = parseParmList();
    if (tokenType() === Op.RETURNS) {
      scan();
      methodProto.retType = parseType("Expecting return type after RETURNS");
      if (gotVoidType(methodProto.retType)) {
        syntaxError("Do not say 'returns void'; just leave it out");
      }
    } else if (tokenType() === Op.RETURN && token2Type() !== Op.END_METHOD) {
      syntaxError("Expecting RETURNS, not RETURN");
      scan();
      methodProto.retType = parseType("Expecting return type after RETURNS");
    } else {
      methodProto.retType = new VoidType();
    }

    // Parse a KEYWORD method prototype...
  } else if (tokenType() === Op.ID && token2Type() === Op.COLON) {
    methodProto = new MethodProto();
    methodProto.kind = Op.KEYWORD;
    let newSelector: string = (g.token.value as string) + ":";
    scan(); // ID
    scan(); // COLON
    mustHave(Op.L_PAREN, "Expecting '(ID: Type)' in keyword method prototype");
    let parm = new Parameter();
    parm.id = mustHaveID("Expecting ID in '(ID: Type)'");
    mustHave(Op.COLON, "Expecting ':' in '(ID: Type)'");
    parm.type = parseType("Expecting type after ':' in '(ID: Type)'");
    mustHave(Op.R_PAREN, "Expecting ')' in '(ID: Type)'");
    methodProto.parmList = parm;
    let lastParm: Parameter = parm;
    // Each iteration of this loop parses "ID: (ID: Type)"...
    for (;;) {
      if (tokenType() !== Op.ID || token2Type() !== Op.COLON) {
        break;
      }
      newSelector = ((newSelector + g.token.value) as string) + ":";
      scan(); // ID
      scan(); // COLON
      mustHave(
        Op.L_PAREN,
        "Expecting '(ID: Type)' in keyword method prototype",
      );
      parm = new Parameter();
      parm.id = mustHaveID("Expecting ID in '(ID: Type)'");
      mustHave(Op.COLON, "Expecting : in '(ID: Type)'");
      parm.type = parseType("Expecting type after ':' in '(ID: Type)'");
      mustHave(Op.R_PAREN, "Expecting ')' in '(ID: Type)'");
      lastParm.next = parm;
      lastParm = parm;
    }
    methodProto.selector = newSelector;
    // Parse "returns Type"...
    if (tokenType() === Op.RETURNS) {
      scan();
      methodProto.retType = parseType("Expecting return type after RETURNS");
      if (gotVoidType(methodProto.retType)) {
        syntaxError("Do not say 'returns void'; just leave it out");
      }
    } else if (tokenType() === Op.RETURN && token2Type() !== Op.END_METHOD) {
      syntaxError("Expecting RETURNS, not RETURN");
      scan();
      methodProto.retType = parseType("Expecting return type after RETURNS");
    } else {
      methodProto.retType = new VoidType();
    }

    // Deal with syntax errors...
  } else if (tokenType() === Op.ID) {
    methodProto = new MethodProto();
    syntaxError("Expecting ParmList or ': (ID:Type)' in Method Prototype");
    methodProto.selector = "<missingSelectorSyntaxError>";
    methodProto.kind = Op.NORMAL;
    methodProto.retType = new VoidType();
  } else {
    methodProto = new MethodProto();
    syntaxError("Expecting a Method Prototype");
    methodProto.selector = "<missingSelectorSyntaxError>";
    methodProto.kind = Op.NORMAL;
    methodProto.retType = new VoidType();
  }

  return methodProto;
}

// parseHeader ()
//
// This routine parses:
//    HeaderFile   --> header ID
//                       Uses
//                       { Const |
//                         Errors |
//                         VarDecls |
//                         Enum |
//                         TypeDef |
//                         FunctionProtos |
//                         Interface |
//                         Class }
//                     endHeader
//
export function parseHeader(): Header {
  if (tokenType() !== Op.HEADER) {
    syntaxError("Expecting 'header' at beginning of header file");
    return NULL;
  }
  scan(); // HEADER
  const header = new Header();
  g.partial = header;

  if (tokenType() === Op.ID) {
    header.packageName = g.token.value as string;
    scan(); // ID
  } else {
    syntaxError("Expecting package name after 'header'");
    header.packageName = "<missingPackageName>";
  }
  header.uses = parseUses();
  for (;;) {
    switch (tokenType()) {
      case Op.CONST: {
        const newConsts: ConstDecl = parseConstDecls();
        if (header.consts === NULL) {
          header.consts = newConsts;
        } else {
          let lastConst: ConstDecl = header.consts;
          while (lastConst.next !== NULL) {
            lastConst = lastConst.next;
          }
          lastConst.next = newConsts;
        }
        break;
      }
      case Op.ERRORS: {
        const newErrors: ErrorDecl = parseErrorDecls();
        if (header.errors === NULL) {
          header.errors = newErrors;
        } else {
          let lastError: ErrorDecl = header.errors;
          while (lastError.next !== NULL) {
            lastError = lastError.next;
          }
          lastError.next = newErrors;
        }
        break;
      }
      case Op.VAR: {
        const newGlobals: Global = parseGlobalVarDecls();
        if (header.globals === NULL) {
          header.globals = newGlobals;
        } else {
          let lastGlobal: Global = header.globals;
          while (lastGlobal.next !== NULL) {
            lastGlobal = lastGlobal.next as Global;
          }
          lastGlobal.next = newGlobals;
        }
        break;
      }
      case Op.ENUM: {
        const newConsts: ConstDecl = parseEnums();
        if (header.consts === NULL) {
          header.consts = newConsts;
        } else {
          let lastConst: ConstDecl = header.consts;
          while (lastConst.next !== NULL) {
            lastConst = lastConst.next;
          }
          lastConst.next = newConsts;
        }
        break;
      }
      case Op.TYPE: {
        const typeDef: TypeDef = parseTypeDefs();
        if (header.typeDefs === NULL) {
          header.typeDefs = typeDef;
        } else {
          let lastTypeDef: TypeDef = header.typeDefs;
          while (lastTypeDef.next !== NULL) {
            lastTypeDef = lastTypeDef.next;
          }
          lastTypeDef.next = typeDef;
        }
        break;
      }
      case Op.FUNCTIONS: {
        const funProto: FunctionProto = parseFunctionProtos();
        if (header.functionProtos === NULL) {
          header.functionProtos = funProto;
        } else {
          let lastFunProto: FunctionProto = header.functionProtos;
          while (lastFunProto.next !== NULL) {
            lastFunProto = lastFunProto.next;
          }
          lastFunProto.next = funProto;
        }
        break;
      }
      case Op.INTERFACE: {
        const inter: Interface = parseInterface();
        if (header.interfaces === NULL) {
          header.interfaces = inter;
        } else {
          let lastInterface: Interface = header.interfaces;
          while (lastInterface.next !== NULL) {
            lastInterface = lastInterface.next;
          }
          lastInterface.next = inter;
        }
        break;
      }
      case Op.CLASS: {
        const cl: ClassDef = parseClass();
        if (header.classes === NULL) {
          header.classes = cl;
        } else {
          let lastClass: ClassDef = header.classes;
          while (lastClass.next !== NULL) {
            lastClass = lastClass.next;
          }
          lastClass.next = cl;
        }
        break;
      }
      case Op.EOF:
        syntaxError("Missing 'endHeader'");
        return header;
      case Op.END_HEADER:
        scan();
        if (tokenType() !== Op.EOF) {
          syntaxError("There should be nothing more after 'endHeader'");
        }
        return header;
      default: {
        if (tokenType() === Op.BEHAVIOR) {
          syntaxError(
            "Behaviors must be placed in a CodeFile, not in a HeaderFile",
          );
        } else {
          syntaxError(
            "Expecting CONST, ERRORS, VAR, ENUM, TYPE, FUNCTIONS, INTERFACE, CLASS, or END_HEADER in HeaderFile",
          );
        }
        let count: number = 0;
        for (;;) {
          if (inHeaderSet()) break;
          scan();
          count++;
        }
        checkTokenSkipping(count);
      }
    }
  }
}

// parseCode ()
//
// This routine parses:
//    CodeFile     --> code ID
//                       { Const |
//                         Errors |
//                         VarDecls |
//                         Enum |
//                         TypeDef |
//                         Function |
//                         Interface |
//                         Class |
//                         Behavior }
//                     endCode
//
export function parseCode(): Code {
  if (tokenType() !== Op.CODE) {
    syntaxError("Expecting 'code' at beginning of code file");
    return NULL;
  }
  scan(); // CODE

  const code = new Code();
  g.partial = code;

  if (tokenType() === Op.ID) {
    code.packageName = g.token.value as string;
    scan(); // ID
  } else {
    syntaxError("Expecting package name after 'code'");
    code.packageName = "<missingPackageName>";
  }
  for (;;) {
    switch (tokenType()) {
      case Op.CONST: {
        const newConsts: ConstDecl = parseConstDecls();
        if (code.consts === NULL) {
          code.consts = newConsts;
        } else {
          let lastConst: ConstDecl = code.consts;
          while (lastConst.next !== NULL) {
            lastConst = lastConst.next;
          }
          lastConst.next = newConsts;
        }
        break;
      }
      case Op.ERRORS: {
        const newErrors: ErrorDecl = parseErrorDecls();
        if (code.errors === NULL) {
          code.errors = newErrors;
        } else {
          let lastError: ErrorDecl = code.errors;
          while (lastError.next !== NULL) {
            lastError = lastError.next;
          }
          lastError.next = newErrors;
        }
        break;
        break;
      }
      case Op.VAR: {
        const newGlobals: Global = parseGlobalVarDecls();
        if (code.globals === NULL) {
          code.globals = newGlobals;
        } else {
          let lastGlobal: Global = code.globals;
          while (lastGlobal.next !== NULL) {
            lastGlobal = lastGlobal.next as Global;
          }
          lastGlobal.next = newGlobals;
        }
        break;
      }
      case Op.ENUM: {
        const newConsts: ConstDecl = parseEnums();
        if (code.consts === NULL) {
          code.consts = newConsts;
        } else {
          let lastConst: ConstDecl = code.consts;
          while (lastConst.next !== NULL) {
            lastConst = lastConst.next;
          }
          lastConst.next = newConsts;
        }
        break;
      }
      case Op.TYPE: {
        const typeDef: TypeDef = parseTypeDefs();
        if (code.typeDefs === NULL) {
          code.typeDefs = typeDef;
        } else {
          let lastTypeDef: TypeDef = code.typeDefs;
          while (lastTypeDef.next !== NULL) {
            lastTypeDef = lastTypeDef.next;
          }
          lastTypeDef.next = typeDef;
        }
        break;
      }
      case Op.FUNCTION: {
        const fun: FunctionDef = parseFunction(1); //  Expecting ID = 1
        if (code.functions === NULL) {
          code.functions = fun;
        } else {
          let lastFun: FunctionDef = code.functions;
          while (lastFun.next !== NULL) {
            lastFun = lastFun.next;
          }
          lastFun.next = fun;
        }
        break;
      }
      case Op.INTERFACE: {
        const inter: Interface = parseInterface();
        if (code.interfaces === NULL) {
          code.interfaces = inter;
        } else {
          let lastInterface: Interface = code.interfaces;
          while (lastInterface.next !== NULL) {
            lastInterface = lastInterface.next;
          }
          lastInterface.next = inter;
        }
        break;
      }
      case Op.CLASS: {
        const cl: ClassDef = parseClass();
        if (code.classes === NULL) {
          code.classes = cl;
        } else {
          let lastClass: ClassDef = code.classes;
          while (lastClass.next !== NULL) {
            lastClass = lastClass.next;
          }
          lastClass.next = cl;
        }
        break;
      }
      case Op.BEHAVIOR: {
        const behavior: Behavior = parseBehavior();
        if (code.behaviors === NULL) {
          code.behaviors = behavior;
        } else {
          let lastBehavior: Behavior = code.behaviors;
          while (lastBehavior.next !== NULL) {
            lastBehavior = lastBehavior.next;
          }
          lastBehavior.next = behavior;
        }
        break;
      }
      case Op.EOF:
        syntaxError("Missing 'endCode'");
        return code;
      case Op.END_CODE:
        scan();
        if (tokenType() !== Op.EOF) {
          syntaxError("There should be nothing more after 'endCode'");
        }
        return code;
      default: {
        syntaxError(
          "Expecting CONST, ERRORS, VAR, ENUM, TYPE, FUNCTION, INTERFACE, CLASS, BEHAVIOR, or END_CODE in CodeFile",
        );
        let count: number = 0;
        for (;;) {
          if (inCodeSet()) break;
          scan();
          count++;
        }
        checkTokenSkipping(count);
      }
    }
  }
}

// parseBehavior ()
//
// This routine parses:
//    Behavior     --> behavior ID
//                       { Method }
//                     endBehavior
//
export function parseBehavior(): Behavior {
  let lastMeth: Method = NULL;

  if (tokenType() !== Op.BEHAVIOR) {
    programLogicError("Already checked for behavior keyword");
  }
  scan(); // BEHAVIOR
  const behavior = new Behavior();
  behavior.id = mustHaveID("Expecting name of class after 'behavior' keyword");
  for (;;) {
    switch (tokenType()) {
      case Op.METHOD: {
        const meth: Method = parseMethod();
        if (behavior.methods === NULL) {
          behavior.methods = meth;
        } else {
          lastMeth.next = meth;
        }
        lastMeth = meth;
        break;
      }
      case Op.EOF:
        syntaxError("Missing 'endBehavior'");
        return behavior;
      case Op.END_BEHAVIOR:
        scan();
        behavior.endTokn = g.tokenMinusOne;
        return behavior;
      default: {
        syntaxError("Expecting METHOD, END_CODE, or END_BEHAVIOR");
        let count: number = 0;
        for (;;) {
          if (tokenType() === Op.METHOD) break;
          if (tokenType() === Op.END_CODE) break;
          if (tokenType() === Op.END_BEHAVIOR) break;
          if (tokenType() === Op.EOF) break;
          scan();
          count++;
        }
        checkTokenSkipping(count);
        if (tokenType() === Op.END_CODE) return behavior;
      }
    }
  }
}

// parseUses ()
//
// This routine parses the following:
//
//    Uses         --> [ uses OtherPackage { , OtherPackage } ]
//
//    OtherPackage --> ID ID [ renaming Rename { , Rename } ]
//
export function parseUses(): Uses {
  let last: Uses;

  if (tokenType() !== Op.USES) {
    return NULL;
  }
  let first: Uses = (last = NULL);
  scan(); // USES

  //  Each iteration of this loop picks up another OtherPackage...
  for (;;) {
    const uses = new Uses();
    if (tokenType() === Op.ID || tokenType() === Op.STRING_CONST) {
      uses.id = g.token.value as string;
      scan(); // ID or STRING_CONST
    } else {
      syntaxError("Expecting next package name in 'uses' clause");
      uses.id = "<missingIdSyntaxError>";
    }
    if (first) {
      last.next = uses;
    } else {
      first = uses;
    }
    last = uses;
    uses.renamings = parseRenamings();

    // See if we have more and scan the comma
    if (tokenType() === Op.COMMA) {
      scan(); // COMMA
    } else if (tokenType() === Op.ID) {
      syntaxError("Expecting COMMA before next package name");
    } else {
      break;
    }
  }
  return first;
}

// parseRenamings ()
//
// This routine parses the following:
//
//                 --> ID [ renaming Rename { , Rename } ]
//
//    Rename       --> ID to ID
//
export function parseRenamings(): Renaming {
  let lastRenaming: Renaming;

  if (tokenType() !== Op.RENAMING) {
    return NULL;
  }
  scan(); // RENAMING
  // Each iteration of this loop picks up another Renaming...
  let firstRenaming: Renaming = (lastRenaming = NULL);
  for (;;) {
    const renaming = new Renaming();
    if (tokenType() === Op.ID) {
      renaming.from = g.token.value as string;
      scan(); // from-ID
      mustHave(Op.TO, "Expecting 'to' in Renaming 'xxx to yyy'");
      renaming.to = mustHaveID("Expecting ID2 in Renaming 'ID1 to ID2'");
    } else {
      syntaxError("Expecting 'ID' in next renaming 'xxx to yyy'");
      scan();
      if (tokenType() === Op.TO) {
        scan();
        scan();
      }
      renaming.from = "<missingIdSyntaxError>";
      renaming.to = "<missingIdSyntaxError>";
    }
    if (firstRenaming) {
      lastRenaming.next = renaming;
    } else {
      firstRenaming = renaming;
    }
    lastRenaming = renaming;
    // See if we have more renamings
    if (
      tokenType() === Op.COMMA &&
      (token3Type() === Op.COLON || token3Type() === Op.TO)
    ) {
      scan(); // COMMA
    } else if (token2Type() === Op.TO || token2Type() === Op.COLON) {
      syntaxError("Expecting COMMA before next renaming clause");
    } else {
      break;
    }
  }
  return firstRenaming;
}

// parseInterface ()
//
// This routine parses the following:
//    Interface    --> interface ID [ TypeParms ]
//                       [ extends TypeInstanceList ]
//                       [ messages { MethProto }+ ]
//                     endInterface

//
export function parseInterface(): Interface {
  if (tokenType() !== Op.INTERFACE) {
    programLogicError("Already checked for INTERFACE keyword");
  }
  scan(); // INTERFACE
  const inter = new Interface();
  inter.id = mustHaveID("Expecting interface name after 'interface'");
  // Pick up TypeParms...
  inter.typeParms = parseTypeParms();
  // Pick up 'extends' clause...
  if (tokenType() === Op.EXTENDS) {
    scan();
    let lastTypeArg: TypeArg = NULL;
    for (;;) {
      const typeArg = new TypeArg();
      typeArg.type = parseNamedType(
        "Expecting an interface name after 'extends'",
      );
      if (lastTypeArg === NULL) {
        inter.extends = typeArg;
      } else {
        lastTypeArg.next = typeArg;
      }
      lastTypeArg = typeArg;
      if (tokenType() !== Op.COMMA) {
        break;
      }
      scan();
    }
  }
  // Pick up 'messages' clause...
  if (tokenType() === Op.MESSAGES || tokenType() === Op.METHODS) {
    if (tokenType() === Op.METHODS) {
      syntaxError("Expecting 'messages', not 'methods'");
    }
    scan();
    let lastMethProto: MethodProto = parseMethodProto();
    inter.methodProtos = lastMethProto;
    for (;;) {
      if (
        tokenType() === Op.INFIX ||
        tokenType() === Op.PREFIX ||
        (tokenType() === Op.ID && token2Type() === Op.L_PAREN) ||
        (tokenType() === Op.ID && token2Type() === Op.COLON)
      ) {
        const methProto: MethodProto = parseMethodProto();
        lastMethProto.next = methProto;
        lastMethProto = methProto;
      } else if (tokenType() === Op.END_INTERFACE) {
        break;
      } else {
        syntaxError("Expecting next message prototype or 'endInterface'");
        let count: number = 0;
        for (;;) {
          if (inHeaderSet()) break;
          if (tokenType() === Op.INFIX) break;
          if (tokenType() === Op.PREFIX) break;
          if (tokenType() === Op.ID && token2Type() === Op.L_PAREN) break;
          if (tokenType() === Op.ID && token2Type() === Op.COLON) break;
          if (tokenType() === Op.END_INTERFACE) break;
          scan();
          count++;
        }
        checkTokenSkipping(count);
        if (inHeaderSet()) break;
      }
    }
  }
  mustHave(Op.END_INTERFACE, "Expecting endInterface", inter);
  inter.endTokn = g.tokenMinusOne;
  return inter;
}

// parseTypeParms ()
//
// This routine parses...
//                 --> [ TypeParms ]
//    TypeParms    --> '[' ID : Type { , ID : Type } ']'
//
// It returns a pointer to linked list of TypeParms (or NULL).
//
export function parseTypeParms(): TypeParm {
  let last: TypeParm;

  if (tokenType() !== Op.L_BRACK) {
    return NULL;
  }
  scan(); // L_BRACK
  let newParm = new TypeParm();
  newParm.id = mustHaveID("Expecting 'ID: Type' after '['");
  mustHave(Op.COLON, "Expecting ':' in 'ID: Type'");
  newParm.type = parseType("Expecting type after ':' in 'ID: Type'");
  const first: TypeParm = (last = newParm);
  while (tokenType() === Op.COMMA) {
    scan(); // COMMA
    newParm = new TypeParm();
    newParm.id = mustHaveID("Expecting 'ID: Type' after '['");
    mustHave(Op.COLON, "Expecting ':' in 'ID: Type'");
    newParm.type = parseType("Expecting type after ':' in 'ID: Type'");
    last.next = newParm;
    last = newParm;
  }
  if (tokenType() === Op.R_BRACK) {
    scan(); // R_BRACK
  } else {
    syntaxError("Expecting ',' or ']' in type parameter list");
    if (token2Type() === Op.R_BRACK) {
      scan(); // Junk
      scan(); // R_BRACK
    }
  }
  return first;
}

// parseClass ()
//
// This routine parses the following:
//    Class        --> class ID [ TypeParms ]
//                       [ implements TypeInstanceList ]
//                         superclass TypeInstance
//                       [ fields { Decl }+ ]
//                       [ methods { MethProto }+ ]
//                     endClass

//
export function parseClass(): ClassDef {
  let gotObject: number;

  if (tokenType() !== Op.CLASS) {
    programLogicError("Already checked for CLASS keyword");
  }
  scan(); // CLASS
  const cl = new ClassDef();
  cl.id = mustHaveID("Expecting class name after 'class'");
  if (cl.id === stringObject) {
    gotObject = 1;
  } else {
    gotObject = 0;
  }
  // Pick up TypeParms...
  cl.typeParms = parseTypeParms();
  if (gotObject && cl.typeParms) {
    syntaxError("Not expecting typeParms in class Object");
  }

  // Pick up 'implements' clause...
  while (
    tokenType() !== Op.IMPLEMENTS &&
    tokenType() !== Op.SUPER_CLASS &&
    tokenType() !== Op.FIELDS &&
    tokenType() !== Op.MESSAGES &&
    tokenType() !== Op.METHODS &&
    tokenType() !== Op.END_CLASS &&
    tokenType() !== Op.EOF
  ) {
    syntaxError(
      "Expecting IMPLEMENTS, SUPER_CLASS, FIELDS, METHODS, or END_CLASS in a class definition",
    );
    scan();
  }
  if (tokenType() === Op.IMPLEMENTS) {
    scan();
    let lastTypeArg: TypeArg = NULL;
    for (;;) {
      const typeArg = new TypeArg();
      typeArg.type = parseNamedType(
        "Expecting an interface name after 'implements'",
      );
      if (lastTypeArg === NULL) {
        cl.implements = typeArg;
      } else {
        lastTypeArg.next = typeArg;
      }
      lastTypeArg = typeArg;
      if (tokenType() !== Op.COMMA) {
        break;
      }
      scan();
    }
  }

  // Pick up the superclass clause...
  while (
    tokenType() !== Op.SUPER_CLASS &&
    tokenType() !== Op.FIELDS &&
    tokenType() !== Op.MESSAGES &&
    tokenType() !== Op.METHODS &&
    tokenType() !== Op.END_CLASS &&
    tokenType() !== Op.EOF
  ) {
    syntaxError(
      "Expecting SUPER_CLASS, FIELDS, METHODS, or END_CLASS in a class definition",
    );
    scan();
  }
  if (tokenType() === Op.SUPER_CLASS) {
    scan();
    cl.superclass = parseNamedType("Expecting a class name after 'superclass'");
    if (gotObject) {
      syntaxError("Not expecting 'superclass...' in class Object");
    }
  } else {
    if (!gotObject) {
      syntaxError(
        "Expecting 'superclass...'; all classes except 'Object' must have a single superclass",
      );
    }
  }

  // Check for common errors...
  if (tokenType() === Op.IMPLEMENTS) {
    syntaxError(
      "The 'implements' clause should come before the 'superclass' clause",
    );
  }

  // Pick up 'fields' clause...
  while (
    tokenType() !== Op.FIELDS &&
    tokenType() !== Op.MESSAGES &&
    tokenType() !== Op.METHODS &&
    tokenType() !== Op.END_CLASS &&
    tokenType() !== Op.EOF
  ) {
    syntaxError(
      "Expecting FIELDS, METHODS, or END_CLASS in a class definition",
    );
    scan();
  }
  if (tokenType() === Op.FIELDS) {
    scan();
    cl.fields = parseClassFields();
  }

  // Pick up 'methods' clause...
  while (
    tokenType() !== Op.METHODS &&
    tokenType() !== Op.MESSAGES &&
    tokenType() !== Op.END_CLASS &&
    tokenType() !== Op.EOF
  ) {
    syntaxError("Expecting METHODS or END_CLASS in a class definition");
    scan();
  }
  if (tokenType() === Op.METHODS || tokenType() === Op.MESSAGES) {
    if (tokenType() === Op.MESSAGES) {
      syntaxError("Use METHODS, not MESSAGES");
    }
    scan();
    let lastMethProto: MethodProto = parseMethodProto();
    cl.methodProtos = lastMethProto;
    for (;;) {
      if (
        tokenType() === Op.INFIX ||
        tokenType() === Op.PREFIX ||
        (tokenType() === Op.ID && token2Type() === Op.L_PAREN) ||
        (tokenType() === Op.ID && token2Type() === Op.COLON)
      ) {
        const methProto: MethodProto = parseMethodProto();
        lastMethProto.next = methProto;
        lastMethProto = methProto;
      } else if (tokenType() === Op.END_CLASS) {
        break;
      } else {
        if (tokenType() === Op.METHOD) {
          syntaxError(
            "Methods must be placed in a 'behavior', not in the class specification",
          );
        } else {
          syntaxError("Expecting next method prototype or 'endClass'");
        }
        let count: number = 0;
        for (;;) {
          if (inHeaderSet()) break;
          if (tokenType() === Op.INFIX) break;
          if (tokenType() === Op.PREFIX) break;
          if (tokenType() === Op.ID && token2Type() === Op.L_PAREN) break;
          if (tokenType() === Op.ID && token2Type() === Op.COLON) break;
          if (tokenType() === Op.END_CLASS) break;
          scan();
          count++;
        }
        checkTokenSkipping(count);
        if (inHeaderSet()) break;
      }
    }
  }
  mustHave(Op.END_CLASS, "Expecting END_CLASS in a class definition", cl);
  cl.endTokn = g.tokenMinusOne;
  return cl;
}

// parseType (errorMsg)
//
// This routine parses a Type and returns a pointer to a Type node.  If problems,
// it prints the 'msg' and returns a pointer to a VoidType.
//
// If syntax errors occur, IT MAY SCAN ZERO TOKENS.
//
export function parseType(errorMsg: string): Type {
  // If the current token is wrong, try just skipping it.
  if (!inFirstType(g.token) && inFirstType(g.token2)) {
    syntaxError(errorMsg);
    scan();
  }

  switch (tokenType()) {
    case Op.INT: {
      const type: Type = new IntType();
      scan();
      return type;
    }

    case Op.DOUBLE: {
      const type: Type = new DoubleType();
      scan();
      return type;
    }

    case Op.CHAR: {
      const type: Type = new CharType();
      scan();
      return type;
    }

    case Op.BOOL: {
      const type: Type = new BoolType();
      scan();
      return type;
    }

    case Op.VOID: {
      const type: Type = new VoidType();
      scan();
      return type;
    }

    case Op.TYPE_OF_NULL: {
      const type: Type = new TypeOfNullType();
      scan();
      return type;
    }

    case Op.ANY_TYPE: {
      const type: Type = new AnyType();
      scan();
      return type;
    }

    case Op.PTR: {
      const ptrType = new PtrType();
      scan();
      mustHave(Op.TO, "Expecting 'to' in 'ptr to Type'");
      ptrType.baseType = parseType(
        "Expecting type after 'to' in 'ptr to Type'",
      );
      return ptrType;
    }

    case Op.ARRAY: {
      const tokenForPos: Token = g.token;
      scan(); // ARRAY
      if (tokenType() === Op.L_BRACK) {
        scan();
        return parseArrayType(tokenForPos);
      } else {
        // In the old syntax "[*]" was not optional; now it is optional...

        const arrayType = new ArrayType();
        arrayType.positionAtToken(tokenForPos);
        if (tokenType() === Op.OF) {
          scan();
        } else {
          syntaxError("Expecting '[' or 'of' in 'array [...] of Type'");
          scanToFollowType();
          arrayType.baseType = new VoidType();
          return arrayType;
        }
        arrayType.baseType = parseType(
          "Expecting base type in 'array of BaseType'",
        );
        return arrayType;
      }
    }

    case Op.RECORD: {
      const recordType = new RecordType();
      scan();
      recordType.fields = parseRecordFieldList();
      return recordType;
    }

    case Op.FUNCTION:
      return parseFunctionType();

    case Op.ID:
      return parseNamedType(
        "Program Logic Error: only prints error if an ID is not seen",
      );

    default: {
      syntaxError(errorMsg);
      const type: Type = new VoidType();
      return type;
    }
  }
  return new VoidType();
}

// parseRecordFieldList ()
//
// This routine parses
//    { Decl }+ endRecord
// and returns a pointer to linked list of RecordFields.  If problems, it
// may return NULL.  It may scan zero tokens.
//
export function parseRecordFieldList(): RecordField {
  let last: RecordField;

  let idListLast: RecordField;

  let first: RecordField = (last = NULL);
  while (tokenType() === Op.ID) {
    // Pick up a list of ID's
    let idListFirst: RecordField = (idListLast = NULL);
    while (tokenType() === Op.ID) {
      const field = new RecordField();
      field.id = g.token.value as string;
      scan(); // ID
      if (idListFirst === NULL) {
        idListFirst = field;
      } else {
        idListLast.next = field;
      }
      idListLast = field;
      if (tokenType() !== Op.COMMA) {
        break;
      }
      scan(); // COMMA
    }
    // Pick up a type
    mustHave(Op.COLON, "Expecting ':' in 'fieldID: Type'");
    const type: Type = parseType("Expecting type after ':' in 'fieldID: Type'");
    // Now run through the ID's.  Add in the type and add to the growing field list.
    while (idListFirst) {
      idListFirst.type = type;
      if (first === NULL) {
        first = idListFirst;
      } else {
        last.next = idListFirst;
      }
      last = idListFirst;
      idListFirst = idListFirst.next as RecordField;
    }
    last.next = NULL;
  }
  mustHave(Op.END_RECORD, "Expecting next field or 'endRecord' in record type");
  if (first === NULL) {
    syntaxError("Must have at least one field in a record type");
  }
  return first;
}

// parseFunctionType ()
//
// This routine parses
//    function '(' [ Type { , Type } ] ')' [ returns Type ]
// and returns a FunctionType.  It will scan at least one token.
//
export function parseFunctionType(): FunctionType {
  const functionType = new FunctionType();
  scan(); // FUNCTION keyword
  mustHave(
    Op.L_PAREN,
    "Expecting '(Type, Type, ...)' after 'function' in function type",
  );
  if (tokenType() !== Op.R_PAREN) {
    let last: TypeArg = NULL;
    for (;;) {
      const typeArg = new TypeArg();
      typeArg.type = parseType(
        "Expecting next type in 'function (Type, Type, ...)'",
      );
      if (last === NULL) {
        functionType.parmTypes = typeArg;
      } else {
        last.next = typeArg;
      }
      last = typeArg;
      if (tokenType() !== Op.COMMA) {
        break;
      }
      scan();
    }
  }
  if (tokenType() === Op.COLON) {
    mustHave(Op.R_PAREN, "Parameter names are not allowed in function types");
  } else {
    mustHave(Op.R_PAREN, "Expecting ',' or ')' in parameter type list");
  }
  if (tokenType() === Op.RETURNS) {
    scan();
    functionType.retType = parseType("Expecting return type after RETURNS");
    // A common error is to use 'return' instead of 'returns', but we
    // cannot do a special check for this error.  Consider
    //      if x isKindOf ptr to function (int)
    //        return 123
    //      else
    //        return 456
    //      endIf
    // } else if ((token.type == RETURN) &&
    if (gotVoidType(functionType.retType)) {
      syntaxError("Do not say 'returns void'; just leave it out");
    }
  } else {
    functionType.retType = new VoidType();
  }
  return functionType;
}

// parseNamedType (errorMsg)
//
// This routine parses
//    ID [ '[' Type { , Type } ']' ]
// and returns a NamedType.  It may scan zero tokens, if there are errors.
//
export function parseNamedType(errorMsg: string): NamedType {
  const namedType = new NamedType();
  namedType.id = mustHaveID(errorMsg);
  if (tokenType() === Op.L_BRACK) {
    scan(); // L_BRACK
    let last: TypeArg = NULL;
    for (;;) {
      const typeArg = new TypeArg();
      typeArg.type = parseType(
        "Expecting next type in parameterized type 'ID[Type,Type,...]'",
      );
      if (last === NULL) {
        namedType.typeArgs = typeArg;
      } else {
        last.next = typeArg;
      }
      last = typeArg;
      if (tokenType() !== Op.COMMA) {
        break;
      }
      scan(); // COMMA
    }
    mustHave(Op.R_BRACK, "Expecting ',' or ']' in parameter type list");
  }
  return namedType;
}

// parseArrayType (tokenForPos)
//
// This routine parses according to this syntax:
//    ( '*' | Expr ) { , ( '*' | Expr ) } ']' of Type
// and returns an ArrayType.  It calls itself recursively; Each invocation
// will pick up one sizeExpression and will allocate one ArrayType node.
//
// It positions the ArrayType node on the "tokenForPos".
//
export function parseArrayType(tokenForPos: Token): ArrayType {
  const arrayType = new ArrayType();
  arrayType.positionAtToken(tokenForPos);
  arrayType.baseType = new VoidType();
  if (tokenType() === Op.OPERATOR && g.token.value === stringStar) {
    scan(); // implicitly set arrayType->sizeExpr to NULL
  } else if (inFirstExpr(g.token)) {
    arrayType.sizeExpr = parseExpr("Expecting a size expression");
  } else {
    syntaxError(
      "Expecting Expr or '*' after '[' or ',' in 'array [...] of Type'",
    );
    scanToFollowType();
    return arrayType;
  }
  if (tokenType() === Op.R_BRACK) {
    scan();
    if (tokenType() === Op.OF) {
      scan();
    } else {
      syntaxError("Expecting 'of' in 'array [...] of Type'");
      scanToFollowType();
      return arrayType;
    }
    arrayType.baseType = parseType(
      "Expecting base type in 'array [...] of BaseType'",
    );
    return arrayType;
  } else if (tokenType() === Op.COMMA) {
    scan();
    arrayType.baseType = parseArrayType(tokenForPos);
    return arrayType;
  } else {
    syntaxError("Expecting ']' or ',' in 'array [...] of Type'");
    scanToFollowType();
    return arrayType;
  }
}

// parseExpr (errorMsg)
//
// This routine parses the grammar rule:
//    Expr  -->  Expr1
//
// This routine never returns NULL, even if there are parsing errors.
// This routine may scan ZERO tokens.
//
export function parseExpr(errorMsg: string): Expression {
  // If the current token is wrong, try just skipping it.
  if (!inFirstExpr(g.token) && inFirstExpr(g.token2)) {
    syntaxError(errorMsg);
    scan();
  }

  return parseExpr1(errorMsg);
}

// parseExpr0 (errorMsg)
//
// This routine parses the grammar rule:
//    Expr  -->  Expr2
//
// It has basically the same behavior as "parseExpr", except that keyword messages
// (which are handled in parseExpr1) are not recognized unless they are in
// parentheses.  This routine is used in parsing VarDecls (instead of parseExpr),
// since we have a problem with keyword expressions being confused with additional
// declarations.
//
// Consider
//    var  x: T = a at: b
// and
//    var x: T = a
//        y: T ...
// In each case, we have:
//    VAR ID : Type = ID ID : ...
// Since it is impossible to distinguish these two rather different interpretations,
// we needed to do something.  The following changes to the grammar were
// considered and ruled out.
//     (1)   var x: T = a at: b;
//               y: T = ...;
//     (2)   var x: T = a at: b,
//               y: T = ...
//     (3)   var x: T = a at: b
//               y: T = ...
//           endVar
//     (4)   var x: T = a at: b
//               y: T = ...
//           do...
// By using parseExpr0, the user will be required to insert something (namely,
// parentheses) only for this particular problem case:
//     var x: T = a + 1
//         y: T = (a at: b)
//         z: T = c
//
export function parseExpr0(errorMsg: string): Expression {
  // If the current token is wrong, try just skipping it.
  if (!inFirstExpr(g.token) && inFirstExpr(g.token2)) {
    syntaxError(errorMsg);
    scan();
  }

  return parseExpr2(errorMsg);
}

// parseExpr1 (errorMsg)
//
// This routine parses the grammar rule:
//    Expr1  -->  Expr2 { ID ':' Expr2 }*            // SendExpr
// For example:
//    x at: y put: z
//
// This routine builds up a string such as "at:put:" and (by calling "lookupAndAdd")
// enters it in the string table as an ID.
//
export function parseExpr1(errorMsg: string): Expression {
  const a: Expression = parseExpr2(errorMsg);
  if (tokenType() !== Op.ID || token2Type() !== Op.COLON) {
    return a;
  }
  const sendExpr = new SendExpr();
  let newSelector: string = (g.token.value as string) + ":";
  sendExpr.kind = Op.KEYWORD;
  scan(); // ID
  scan(); // COLON
  sendExpr.receiver = a;
  let arg = new Argument();
  arg.expr = parseExpr2("Expecting first argument expression after ':'");
  sendExpr.argList = arg;
  let lastArg: Argument = arg;
  for (;;) {
    if (tokenType() !== Op.ID || token2Type() !== Op.COLON) {
      sendExpr.selector = newSelector;
      return sendExpr;
    }
    newSelector = ((newSelector + g.token.value) as string) + ":";
    arg = new Argument();
    scan(); // ID
    scan(); // COLON
    arg.expr = parseExpr2("Expecting next argument expression after ':'");
    lastArg.next = arg;
    lastArg = arg;
  }
}

// parseExpr2 (errorMsg)
//
// This routine parses the grammar rule:
//    Expr2  -->  Expr3 { OPERATOR Expr3 }            // SendExpr (INFIX)
//
export function parseExpr2(errorMsg: string): Expression {
  let a: Expression = parseExpr3(errorMsg);
  for (;;) {
    if (
      tokenType() === Op.OPERATOR &&
      g.token.value !== stringBarBar &&
      g.token.value !== stringAmpAmp &&
      g.token.value !== stringBar &&
      g.token.value !== stringCaret &&
      g.token.value !== stringAmp &&
      g.token.value !== stringEqualEqual &&
      g.token.value !== stringNotEqual &&
      g.token.value !== stringLess &&
      g.token.value !== stringLessEqual &&
      g.token.value !== stringGreater &&
      g.token.value !== stringGreaterEqual &&
      g.token.value !== stringLessLess &&
      g.token.value !== stringGreaterGreater &&
      g.token.value !== stringGreaterGreaterGreater &&
      g.token.value !== stringPlus &&
      g.token.value !== stringMinus &&
      g.token.value !== stringStar &&
      g.token.value !== stringSlash &&
      g.token.value !== stringPercent
    ) {
      const sendExpr = new SendExpr();
      sendExpr.selector = g.token.value as string;
      sendExpr.kind = Op.INFIX;
      scan();
      sendExpr.receiver = a;
      const arg = new Argument();
      arg.expr = parseExpr3(errorMsg);
      sendExpr.argList = arg;
      a = sendExpr;
    } else {
      return a;
    }
  }
}

// parseExpr3 (errorMsg)
//
// This routine parses the grammar rule:
//    Expr3  -->  Expr5 { '||' Expr5 }        // SendExpr (INFIX)
//
export function parseExpr3(errorMsg: string): Expression {
  let a: Expression = parseExpr5(errorMsg);
  for (;;) {
    if (tokenType() === Op.OPERATOR && g.token.value === stringBarBar) {
      const sendExpr = new SendExpr();
      sendExpr.selector = g.token.value as string;
      sendExpr.kind = Op.INFIX;
      scan();
      sendExpr.receiver = a;
      const arg = new Argument();
      arg.expr = parseExpr5(errorMsg);
      sendExpr.argList = arg;
      a = sendExpr;
    } else {
      return a;
    }
  }
}

// parseExpr5 (errorMsg)
//
// This routine parses the grammar rule:
//    Expr5  -->  Expr6 { '&&' Expr6 }           // SendExpr (INFIX)
//
export function parseExpr5(errorMsg: string): Expression {
  let a: Expression = parseExpr6(errorMsg);
  for (;;) {
    if (tokenType() === Op.OPERATOR && g.token.value === stringAmpAmp) {
      const sendExpr = new SendExpr();
      sendExpr.selector = g.token.value as string;
      sendExpr.kind = Op.INFIX;
      scan();
      sendExpr.receiver = a;
      const arg = new Argument();
      arg.expr = parseExpr6(errorMsg);
      sendExpr.argList = arg;
      a = sendExpr;
    } else {
      return a;
    }
  }
}

// parseExpr6 (errorMsg)
//
// This routine parses the grammar rule:
//    Expr6  -->  Expr7 { '|' Expr7 }           // SendExpr (INFIX)
//
export function parseExpr6(errorMsg: string): Expression {
  let a: Expression = parseExpr7(errorMsg);
  for (;;) {
    if (tokenType() === Op.OPERATOR && g.token.value === stringBar) {
      const sendExpr = new SendExpr();
      sendExpr.selector = g.token.value as string;
      sendExpr.kind = Op.INFIX;
      scan();
      sendExpr.receiver = a;
      const arg = new Argument();
      arg.expr = parseExpr7(errorMsg);
      sendExpr.argList = arg;
      a = sendExpr;
    } else {
      return a;
    }
  }
}

// parseExpr7 (errorMsg)
//
// This routine parses the grammar rule:
//    Expr7  -->  Expr8 { '^' Expr8 }           // SendExpr (INFIX)
//
export function parseExpr7(errorMsg: string): Expression {
  let a: Expression = parseExpr8(errorMsg);
  for (;;) {
    if (tokenType() === Op.OPERATOR && g.token.value === stringCaret) {
      const sendExpr = new SendExpr();
      sendExpr.selector = g.token.value as string;
      sendExpr.kind = Op.INFIX;
      scan();
      sendExpr.receiver = a;
      const arg = new Argument();
      arg.expr = parseExpr8(errorMsg);
      sendExpr.argList = arg;
      a = sendExpr;
    } else {
      return a;
    }
  }
}

// parseExpr8 (errorMsg)
//
// This routine parses the grammar rule:
//    Expr8  -->  Expr9 { '&' Expr9 }           // SendExpr (INFIX)
//
export function parseExpr8(errorMsg: string): Expression {
  let a: Expression = parseExpr9(errorMsg);
  for (;;) {
    if (tokenType() === Op.OPERATOR && g.token.value === stringAmp) {
      const sendExpr = new SendExpr();
      sendExpr.selector = g.token.value as string;
      sendExpr.kind = Op.INFIX;
      scan();
      sendExpr.receiver = a;
      const arg = new Argument();
      arg.expr = parseExpr9(errorMsg);
      sendExpr.argList = arg;
      a = sendExpr;
    } else {
      return a;
    }
  }
}

// parseExpr9 (errorMsg)
//
// This routine parses the grammar rule:
//    Expr9  -->  Expr10 {
//                           '==' Expr10            // SendExpr (INFIX)
//                           '!=' Expr10            // SendExpr (INFIX)
//                                       }
//
export function parseExpr9(errorMsg: string): Expression {
  let a: Expression = parseExpr10(errorMsg);
  for (;;) {
    if (
      tokenType() === Op.OPERATOR &&
      (g.token.value === stringEqualEqual || g.token.value === stringNotEqual)
    ) {
      const sendExpr = new SendExpr();
      sendExpr.selector = g.token.value as string;
      sendExpr.kind = Op.INFIX;
      scan();
      sendExpr.receiver = a;
      const arg = new Argument();
      arg.expr = parseExpr10(errorMsg);
      sendExpr.argList = arg;
      a = sendExpr;
    } else {
      return a;
    }
  }
}

// parseExpr10 (errorMsg)
//
// This routine parses the grammar rule:
//    Expr10  -->  Expr11 {
//                           '<' Expr11            // SendExpr (INFIX)
//                           '<=' Expr11            // SendExpr (INFIX)
//                           '>' Expr11            // SendExpr (INFIX)
//                           '>=' Expr11            // SendExpr (INFIX)
//                                       }
//
export function parseExpr10(errorMsg: string): Expression {
  let a: Expression = parseExpr11(errorMsg);
  for (;;) {
    if (
      tokenType() === Op.OPERATOR &&
      (g.token.value === stringLess ||
        g.token.value === stringLessEqual ||
        g.token.value === stringGreater ||
        g.token.value === stringGreaterEqual)
    ) {
      const sendExpr = new SendExpr();
      sendExpr.selector = g.token.value as string;
      sendExpr.kind = Op.INFIX;
      scan();
      sendExpr.receiver = a;
      const arg = new Argument();
      arg.expr = parseExpr11(errorMsg);
      sendExpr.argList = arg;
      a = sendExpr;
    } else {
      return a;
    }
  }
}

// parseExpr11 (errorMsg)
//
// This routine parses the grammar rule:
//    Expr11  -->  Expr12 {
//                           '<<' Expr12            // SendExpr (INFIX)
//                           '>>' Expr12            // SendExpr (INFIX)
//                           '>>>' Expr12            // SendExpr (INFIX)
//                                       }
//
export function parseExpr11(errorMsg: string): Expression {
  let a: Expression = parseExpr12(errorMsg);
  for (;;) {
    if (
      tokenType() === Op.OPERATOR &&
      (g.token.value === stringLessLess ||
        g.token.value === stringGreaterGreater ||
        g.token.value === stringGreaterGreaterGreater)
    ) {
      const sendExpr = new SendExpr();
      sendExpr.selector = g.token.value as string;
      sendExpr.kind = Op.INFIX;
      scan();
      sendExpr.receiver = a;
      const arg = new Argument();
      arg.expr = parseExpr12(errorMsg);
      sendExpr.argList = arg;
      a = sendExpr;
    } else {
      return a;
    }
  }
}

// parseExpr12 (errorMsg)
//
// This routine parses the grammar rule:
//    Expr12  -->  Expr13 {
//                           '+' Expr13            // SendExpr (INFIX)
//                           '-' Expr13            // SendExpr (INFIX)
//                                       }
//
export function parseExpr12(errorMsg: string): Expression {
  let a: Expression = parseExpr13(errorMsg);
  for (;;) {
    if (
      tokenType() === Op.OPERATOR &&
      (g.token.value === stringPlus || g.token.value === stringMinus)
    ) {
      const sendExpr = new SendExpr();
      sendExpr.selector = g.token.value as string;
      sendExpr.kind = Op.INFIX;
      scan();
      sendExpr.receiver = a;
      const arg = new Argument();
      arg.expr = parseExpr13(errorMsg);
      sendExpr.argList = arg;
      a = sendExpr;
    } else {
      return a;
    }
  }
}

// parseExpr13 (errorMsg)
//
// This routine parses the grammar rule:
//    Expr13  -->  Expr15 {
//                           '*' Expr15            // SendExpr (INFIX)
//                           '/' Expr15            // SendExpr (INFIX)
//                           '%' Expr15            // SendExpr (INFIX)
//                                       }
//
// There is an ambiguity in the grammer.  Consider:
//   expr -->  expr '*' expr
// Any opertor, such as '*', may be interpreted as infix or prefix.
// Here are two examples, that *might* look legal.
//   x = 123 * p.foo()
//
//   x = 123
//   *p.foo()
//
// However, the last stmt is not actually legal since it would be interpreted as:
//   *(p.foo())
// since prefix binds more loosely than message-send-dot.  This violates the
// syntax of the language (prefix expressions always returns values, so they cannot
// be used at the statement level).  If you want the other interpretation, you would
// have to add parentheses anyway, so it would look like this:
//   x = 123
//   (*p).foo()
// This would preclude the interpretation of * as a binary operator.
//
// This applies to all operator symbols, such as +, -, and *.  However, there is a
// second use of "*" that causes parsing problems.  Consider this sequence of tokens:
//   x = 123 * p ...
// This could have two interpretations, as shown by these examples:
//   x = 123
//   *p = 456       -- prefix operator (deref is OK for lhs of assignment)
// or
//   x = 123 * p    -- binary operator
//
// Since "p" could be an arbitrary expression, we must distinguish the cases here in
// this routine before parsing "p".  We do this with the following (non-CFG)
// restrictions:
//
//   (1) If a "*" is preceded by a newline, it is assumed to be a prefix operator
//   (2) If a "*" occurs on the same line as the previous token, we assume it is
//       an infix operator.
//
// In the rare case when you want two such statements on the same line, you would have
// to use parentheses to force the desired interpretation.  For example:
//   x = 123   (*p) = 456
// If you have long infix expressions which must be spread over several lines, do it
// like this:
//   x = aaaaaa *
//         bbbbbb *
//         cccccc
//
export function parseExpr13(errorMsg: string): Expression {
  let a: Expression = parseExpr15(errorMsg);
  for (;;) {
    // If this token is "*" and it is on the same line as the last token,
    // or we have "/" or "%"...
    if (
      tokenType() === Op.OPERATOR &&
      ((g.token.value === stringStar &&
        extractLineNumber(g.tokenMinusOne) === extractLineNumber(g.token)) ||
        g.token.value === stringSlash ||
        g.token.value === stringPercent)
    ) {
      const sendExpr = new SendExpr();
      sendExpr.selector = g.token.value as string;
      sendExpr.kind = Op.INFIX;
      scan();
      sendExpr.receiver = a;
      const arg = new Argument();
      arg.expr = parseExpr15(errorMsg);
      sendExpr.argList = arg;
      a = sendExpr;
    } else {
      return a;
    }
  }
}

// parseExpr15 (errorMsg)
//
// This routine parses the grammar rule:
//    Expr15  -->  OPERATOR Expr15       // PREFIX
//            -->  Expr16
//
export function parseExpr15(errorMsg: string): Expression {
  switch (tokenType()) {
    case Op.OPERATOR: {
      const prefix = new SendExpr();
      prefix.selector = ("_prefix_" + g.token.value) as string;
      prefix.kind = Op.PREFIX;
      scan();
      prefix.receiver = parseExpr15(errorMsg);
      return prefix;
    }
    default:
      return parseExpr16(errorMsg);
  }
}

// parseExpr16 (errorMsg)
//
// This routine parses the grammar rule:
//    Expr16  -->  Expr17 { '.' ID ArgList               // SendExpr
//                        | '.' ID                       // FieldAccess
//                        | 'asPtrTo' Type
//                        | 'asInteger'
//                        | 'arraySize'
//                        | 'isInstanceOf' Type
//                        | 'isKindOf' Type
//                        | '[' Expr { ',' Expr } ']'     // ArrayAccess
//                       }
//
export function parseExpr16(errorMsg: string): Expression {
  let a: Expression = parseExpr17(errorMsg);
  for (;;) {
    switch (tokenType()) {
      case Op.PERIOD:
        if (token2Type() === Op.ID) {
          // If we have ". ID (" and the ID and "(" are on the same line...
          if (
            token3Type() === Op.L_PAREN &&
            extractLineNumber(g.token2) === extractLineNumber(g.token3)
          ) {
            scan(); // PERIOD
            const sendExpr = new SendExpr();
            sendExpr.receiver = a;
            sendExpr.kind = Op.NORMAL;
            sendExpr.selector = g.token.value as string;
            scan(); // ID
            scan(); // L_PAREN
            sendExpr.argList = parseArgList();
            a = sendExpr;
          } else {
            scan(); // PERIOD
            const fieldAccess = new FieldAccess();
            fieldAccess.id = g.token.value as string;
            scan(); // ID
            fieldAccess.expr = a;
            a = fieldAccess;
          }
        } else {
          syntaxError("Expecting field ID or message selector after '.'");
          scan(); // PERIOD
        }
        break;

      case Op.AS_PTR_TO: {
        const asPtrToExpr = new AsPtrToExpr();
        scan();
        asPtrToExpr.expr = a;
        asPtrToExpr.type = parseType("Expecting type in 'expr asPtrTo Type'");
        a = asPtrToExpr;
        break;
      }

      case Op.AS_INTEGER: {
        const asIntegerExpr = new AsIntegerExpr();
        scan();
        asIntegerExpr.expr = a;
        a = asIntegerExpr;
        break;
      }

      case Op.ARRAY_SIZE: {
        const arraySizeExpr = new ArraySizeExpr();
        scan();
        arraySizeExpr.expr = a;
        a = arraySizeExpr;
        break;
      }

      case Op.IS_INSTANCE_OF: {
        const isInstanceOfExpr = new IsInstanceOfExpr();
        scan();
        isInstanceOfExpr.expr = a;
        isInstanceOfExpr.type = parseType(
          "Expecting type in 'expr isInstanceOf Type'",
        );
        a = isInstanceOfExpr;
        break;
      }

      case Op.IS_KIND_OF: {
        const isKindOfExpr = new IsKindOfExpr();
        scan();
        isKindOfExpr.expr = a;
        isKindOfExpr.type = parseType("Expecting type in 'expr isKindOf Type'");
        a = isKindOfExpr;
        break;
      }

      case Op.L_BRACK: {
        const tok: Token = g.token;
        scan(); // L_BRACK
        a = parseArrayAccess(tok, a);
        break;
      }

      default:
        return a;
    }
  }
}

// parseExpr17 (errorMsg)
//
// This routine parses the grammar rule:
//    Expr17  -->  '(' Expr ')'
//            -->  'null'
//            -->  'true'
//            -->  'false'
//            -->  'self'
//            -->  'super'
//            -->  INTEGER
//            -->  DOUBLE
//            -->  CHAR
//            -->  STRING
//            -->  Closure
//            -->  ID                   // Variable
//            -->  ID ArgList           // Call Expr
//            -->  'new' Constructor
//            -->  'alloc' Constructor
//            -->  'sizeOf' Type
//
//
// There is an ambiguity in the grammar.  Consider this sequence of tokens:
//     x = f ( ...
// This could have two interpretations, as suggested by these examples:
//     x = f (123)      -- function call
// and
//     x = f
//     (p.foo).bar()    -- next stmt begins with a '('
//
// Unfortunately, when we get an ID followed by a '(', we can't tell whether we are
// looking at a function call or some other expression.  We differentiate these
// two cases by making the following (non-CFG) rules:
//   (1) For a function call, the '(' must appear on the same line as the function name
//   (2) Otherwise, we interpret it as a separate expression.
// If you really must have 2 statements on the same line, but you do not wish the
// interpretation as a function call, you must insert an extra set of parens, e.g.,
//     x = (f)     (p.foo).bar()
// If you really must have a function call that is spread over several lines,
// do it like this:
//     x = f (a,
//            b,
//            g (x,
//               y,
//               z),
//            c)
// or like this if you can't get 'f' and 'a' on one line and want to really spread
// it out:
//     x = ffffffffff (
//            a,
//            b,
//            ggggggggg (
//              x,
//              y,
//              z
//            ),
//            c
//         )
//
export function parseExpr17(errorMsg: string): Expression {
  switch (tokenType()) {
    case Op.INT_CONST: {
      const e1 = new IntConst();
      e1.ivalue = g.token.value as number;
      scan();
      return e1;
    }

    case Op.DOUBLE_CONST: {
      const e2 = new DoubleConst();
      e2.rvalue = g.token.value as number;
      scan();
      return e2;
    }

    case Op.CHAR_CONST: {
      const e3 = new CharConst();
      e3.ivalue = g.token.value as number;
      scan();
      return e3;
    }

    case Op.STRING_CONST: {
      const e4 = new StringConst();
      e4.svalue = g.token.value as string;
      scan();
      return e4;
    }

    case Op.TRUE: {
      const exp: Expression = new BoolConst(1);
      scan();
      return exp;
    }

    case Op.FALSE: {
      const exp: Expression = new BoolConst(0);
      scan();
      return exp;
    }

    case Op.NULL_KEYWORD: {
      const exp: Expression = new NullConst();
      scan();
      return exp;
    }

    case Op.SELF: {
      const exp: Expression = new SelfExpr();
      scan();
      return exp;
    }

    case Op.SUPER: {
      const exp: Expression = new SuperExpr();
      scan();
      return exp;
    }

    case Op.L_PAREN: {
      scan();
      const exp: Expression = parseExpr("Expecting an expression after '('");
      if (tokenType() === Op.R_PAREN) {
        scan();
      } else if (token2Type() === Op.R_PAREN) {
        syntaxError("Expecting ')'");
        scan();
        scan();
      } else {
        syntaxError("Expecting ')'");
      }
      return exp;
    }

    case Op.SIZE_OF: {
      const sizeOfExpr = new SizeOfExpr();
      scan();
      sizeOfExpr.type = parseType("Expecting type after 'sizeOf'");
      return sizeOfExpr;
    }

    case Op.ID:
      // If we have "ID (" and they are on the same line...
      if (
        token2Type() === Op.L_PAREN &&
        extractLineNumber(g.token) === extractLineNumber(g.token2)
      ) {
        // Call Expression
        const callExpr = new CallExpr();
        callExpr.id = g.token.value as string;
        scan(); // ID
        scan(); // L_PAREN
        callExpr.argList = parseArgList();
        return callExpr;
      } else {
        // Simple variable
        const varExpr = new VariableExpr();
        varExpr.id = g.token.value as string;
        scan();
        return varExpr;
      }

    case Op.FUNCTION: {
      // Closure expression
      const closureExpr = new ClosureExpr();
      closureExpr.function = parseFunction(0); // Expecting ID = False
      return closureExpr;
    }

    case Op.NEW:
    case Op.ALLOC:
      return parseConstructor();

    default:
      syntaxError(errorMsg);
      scan();
      return new NullConst();
  }
}

// parseArrayAccess (tokenForPos, soFar)
//
// This routine parses according to this syntax:
//    Expr { , Expr } ']'
// and returns an ArrayAccess.  It calls itself recursively; Each invocation
// will pick up one Expression and will allocate one ArrayAccess node.
//
// 'soFar' is whatever expression we have parsed so far, e.g., 'a[1,2'.
//
// It positions the ArrayAccess node on the "tokenForPos".
//
export function parseArrayAccess(
  tokenForPos: Token,
  soFar: Expression,
): ArrayAccess {
  const arrayAccess = new ArrayAccess();
  arrayAccess.positionAtToken(tokenForPos);
  arrayAccess.arrayExpr = soFar;
  arrayAccess.indexExpr = parseExpr("Expecting an index expression here");
  if (tokenType() === Op.R_BRACK) {
    scan();
    return arrayAccess;
  } else if (tokenType() === Op.COMMA) {
    scan();
    return parseArrayAccess(tokenForPos, arrayAccess);
  } else {
    syntaxError("Expecting ']' or ',' in 'arr [...]'");
    // Scan until we hit either FIRST-EXPR or , or ]
    let count: number = 0;
    for (;;) {
      if (tokenType() === Op.EOF) {
        break;
      } else if (tokenType() === Op.R_BRACK) {
        scan();
        break;
      } else if (tokenType() === Op.COMMA) {
        scan();
        checkTokenSkipping(count);
        return parseArrayAccess(tokenForPos, arrayAccess);
      } else if (inFirstExpr(g.token)) {
        checkTokenSkipping(count);
        return parseArrayAccess(tokenForPos, arrayAccess);
      }
      scan();
      count++;
    }
    checkTokenSkipping(count);
    return arrayAccess;
  }
}

// parseArgList ()
//
// Parse a comma separated list of expressions, followed by the closing ')'.
//     ArgList --> Expr ',' Expr ',' ... ',' Expr ')'
//             --> ')'
// This routine builds and returns a linked-list of Argument nodes.
// If no arguments are present, then it returns NULL.
//
// If there are syntax errors, this routine may scan ZERO tokens.
//
export function parseArgList(): Argument {
  let last: Argument;
  if (tokenType() === Op.R_PAREN) {
    scan();
    return NULL;
  }
  let newArg = new Argument();
  newArg.expr = parseExpr("Expecting an argument or ')' here");
  const first: Argument = (last = newArg);
  while (tokenType() === Op.COMMA) {
    scan(); // COMMA
    newArg = new Argument();
    newArg.expr = parseExpr("Expecting the next argument after comma");
    last.next = newArg;
    last = newArg;
  }
  if (tokenType() === Op.R_PAREN) {
    scan(); // R_PAREN
  } else {
    syntaxError("Expecting ',' or ')' in ArgList");
    if (token2Type() === Op.R_PAREN) {
      scan(); // Junk
      scan(); // R_PAREN
    }
  }
  return first;
}

// parseConstructor ()
//
// Parse the following syntax rules:
//
// Expr            --> NEW Constructor
//                 --> ALLOC Constructor
//
// Constructor     --> Type ( ClassRecordInit | ArrayInit | <none> )
//
// ClassRecordInit --> '{'     ID = Expr
//                         { , ID = Expr }   '}'  ]
// ArrayInit       --> '{'    [ Expr 'of' ] Expr
//                        { , [ Expr 'of' ] Expr }   '}'
//
// This routine builds a Constructor node.  A constructor can be used to create/
// initialize either:
//    a class instance     Person { name = "harry", age = 46 }
//    a record instance    Node { val = 5, next = p }
//    an array             array of int { 100 of -1, 100 of -2}
//
// It could be that there is no initialization list, for example:
//    MyType
// (Note that we never have an empty list like "MyType { }"...)
// This routine makes no attempt to check that the sort of initialization in any
// way matches the type; this will be done during semantic checking.
//
// Even if errors, this routine will not return NULL.
//
export function parseConstructor(): Constructor {
  let lastFieldInit: FieldInit;

  let lastCountValue: CountValue;

  const constructor = new Constructor();
  constructor.allocKind = tokenType(); // NEW or ALLOC
  scan();
  constructor.type = parseType(
    "Expecting type in constructor, after NEW or ALLOC",
  );

  if (tokenType() !== Op.L_BRACE) {
    return constructor;
  }
  scan();

  // If we have a Class/Record initialization list...
  if (tokenType() === Op.ID && token2Type() === Op.EQUAL) {
    let fieldInit = new FieldInit();
    fieldInit.id = g.token.value as string;
    scan(); // ID
    scan(); // EQUAL
    fieldInit.expr = parseExpr("Expecting an initial value after '='");
    const firstFieldInit: FieldInit = (lastFieldInit = fieldInit);
    while (tokenType() === Op.COMMA) {
      scan(); // COMMA
      fieldInit = new FieldInit();
      fieldInit.id = mustHaveID(
        "Expecting ID after ',' in class/record constructor initialization list",
      );
      mustHave(
        Op.EQUAL,
        "Expecting '=' after ID in class/record constructor initialization list",
      );
      fieldInit.expr = parseExpr("Expecting an initial value after '='");
      lastFieldInit.next = fieldInit;
      lastFieldInit = fieldInit;
      if (tokenType() !== Op.COMMA && tokenType() !== Op.R_BRACE) {
        syntaxError(
          "Expecting ',' or '}' in class/record constructor initialization list",
        );
        if (token2Type() === Op.COMMA || token2Type() === Op.R_BRACE) {
          scan(); // junk
        }
      }
    }
    mustHave(
      Op.R_BRACE,
      "Expecting ',' or '}' in class/record constructor initialization list",
    );
    constructor.fieldInits = firstFieldInit;
    return constructor;

    // If we have an Array initialization list...
  } else {
    if (tokenType() === Op.R_BRACE) {
      syntaxError(
        "Empty list in constructor is not allowed; just omit the '{}' entirely",
      );
      scan(); // R_BRACE
      return constructor;
    }
    let countValue = new CountValue();
    countValue.value = parseExpr(
      "Expecting an expression after '[' in array constructor initialization list",
    );
    if (tokenType() === Op.OF) {
      scan();
      countValue.count = countValue.value;
      countValue.value = parseExpr(
        "Expecting an expression after 'of' in 'CountExpr of ValueExpr'",
      );
    }
    const firstCountValue: CountValue = (lastCountValue = countValue);
    while (tokenType() === Op.COMMA) {
      scan(); // COMMA
      countValue = new CountValue();
      countValue.value = parseExpr(
        "Expecting next expression after ',' in array constructor initialization list",
      );
      if (tokenType() === Op.OF) {
        scan();
        countValue.count = countValue.value;
        countValue.value = parseExpr(
          "Expecting an expression after 'of' in 'CountExpr of ValueExpr'",
        );
      }
      lastCountValue.next = countValue;
      lastCountValue = countValue;
      if (tokenType() !== Op.COMMA && tokenType() !== Op.R_BRACE) {
        syntaxError("Expecting ',' or '}' in array constructor");
        if (token2Type() === Op.COMMA || token2Type() === Op.R_BRACE) {
          scan(); // junk
        }
      }
    }
    mustHave(
      Op.R_BRACE,
      "Expecting ',' or '}' in array constructor initialization list",
    );
    constructor.countValueList = firstCountValue;
    return constructor;
  }
}

// parseLocalVarDecls ()
//
// This routine parses the following syntax:
//     VarDecls --> [ 'var' { VarDecl }+ ]
//     VarDecl  --> Decl [ '=' Expr0 ]
//     Decl     --> ID { ',' ID } ':' Type
//
// It returns a linked list of Locals.
//
// NOTE: THIS ROUTINE IS VERY SIMILAR TO parseGlobalVarDecls.
//
export function parseLocalVarDecls(): Local {
  let last: Local;

  let idListLast: Local;

  if (tokenType() !== Op.VAR) {
    return NULL;
  }
  let first: Local = (last = NULL);
  scan(); // VAR
  do {
    // Pick up a list of ID's
    let idListFirst: Local = (idListLast = NULL);
    do {
      const local = new Local();
      local.id = mustHaveID("Expecting a variable name ID");
      if (idListFirst === NULL) {
        idListFirst = local;
      } else {
        idListLast.next = local;
      }
      idListLast = local;
      if (tokenType() !== Op.COMMA) {
        break;
      }
      scan(); // COMMA
      // Check for common errors (i.e., use of keyword as a name)...
      if (tokenType() !== Op.ID) {
        syntaxError("Expecting next local variable name ID after COMMA");
        scan();
        if (tokenType() === Op.COMMA) {
          scan();
        } else if (tokenType() === Op.COLON) {
          break;
        }
      }
    } while (tokenType() === Op.ID);
    // Pick up a type
    mustHave(Op.COLON, "Expecting ': Type' in variable decl");
    const type: Type = parseType("Expecting Type after ':' in variable decl");
    // See if we have an initializing expression
    let init: Expression = NULL;
    if (tokenType() === Op.EQUAL) {
      scan(); // EQUAL
      init = parseExpr0("Expecting initializing expression after '='");
    }
    // Now run through the ID's.  "idListFirst" points to the next one to examine.
    while (idListFirst) {
      // Add in a ptr to the (shared) type.
      idListFirst.type = type;
      // Add "idListFirst" to the end of the main list.
      if (first === NULL) {
        first = idListFirst;
      } else {
        last.next = idListFirst;
      }
      last = idListFirst;
      // Move to the next id in the secondary list.
      idListFirst = idListFirst.next as Local;
      // Add in an initializing expression if there is one.
      if (init) {
        last.initExpr = init;
        // We will treat "x,y,z: int = 123" as "x=123  y=x  z=y"
        const varExpr = new VariableExpr();
        varExpr.positionAt(init);
        varExpr.id = last.id;
        init = varExpr;
      }
    }
    last.next = NULL;
    // Continue looping if we have...
    //      ID :
    //      ID ,
    // Anything else (like a lone ID) might be an expression or stmt...
  } while (
    tokenType() === Op.ID &&
    (token2Type() === Op.COMMA || token2Type() === Op.COLON)
  );
  return first;
}

// parseGlobalVarDecls ()
//
// This routine parses the following syntax:
//     VarDecls --> [ 'var' { VarDecl }+ ]
//     VarDecl  --> Decl [ '=' Expr0 ]
//     Decl     --> ID { ',' ID } ':' Type
//
// It returns a linked list of Globals.
//
// NOTE: THIS ROUTINE IS VERY SIMILAR TO parseLocalVarDecls.
//
export function parseGlobalVarDecls(): Global {
  let last: Global;

  let idListLast: Global;

  if (tokenType() !== Op.VAR) {
    programLogicError("Already checked for 'var' keyword");
  }
  let first: Global = (last = NULL);
  scan(); // VAR
  for (;;) {
    const firstToken = g.token;
    // Pick up a list of ID's
    let idListFirst: Global = (idListLast = NULL);
    do {
      const global = new Global();
      global.id = mustHaveID("Expecting a global variable name ID");
      if (idListFirst === NULL) {
        idListFirst = global;
      } else {
        idListLast.next = global;
      }
      idListLast = global;
      if (tokenType() !== Op.COMMA) {
        break;
      }
      scan(); // COMMA
      // Check for common errors (i.e., use of keyword as a name)...
      if (tokenType() !== Op.ID) {
        syntaxError("Expecting next global variable name ID after COMMA");
        scan();
        if (tokenType() === Op.COMMA) {
          scan();
        } else if (tokenType() === Op.COLON) {
          break;
        }
      }
    } while (tokenType() === Op.ID);
    // Pick up a type
    mustHave(Op.COLON, "Expecting ': Type' in variable decl");
    const type: Type = parseType("Expecting Type after ':' in variable decl");
    // See if we have an initializing expression
    let init: Expression = NULL;
    if (tokenType() === Op.EQUAL) {
      scan(); // EQUAL
      init = parseExpr0("Expecting initializing expression after '='");
    }
    // Now run through the ID's.  "idListFirst" points to the next one to examine.
    while (idListFirst) {
      // Add in a ptr to the (shared) type.
      idListFirst.type = type;
      // Add "idListFirst" to the end of the main list.
      if (first === NULL) {
        first = idListFirst;
      } else {
        last.next = idListFirst;
      }
      last = idListFirst;
      // Move to the next id in the secondary list.
      idListFirst = idListFirst.next as Global;
      // Add in an initializing expression if there is one.
      if (init) {
        last.initExpr = init;
        // We will treat "x,y,z: int = 123" as "x=123  y=x  z=y"
        const varExpr = new VariableExpr();
        varExpr.positionAt(init);
        varExpr.id = last.id;
        init = varExpr;
      }
    }
    last.next = NULL;
    // Continue looping if we have...
    //      ID
    //      xxx ,      (E.g., using a keyword as a var name)
    //      xxx :
    if (
      tokenType() !== Op.ID &&
      token2Type() !== Op.COMMA &&
      token2Type() !== Op.COLON
    ) {
      break;
    }
    // Not in the C++, which loops forever on "fields methods :".
    if (g.token === firstToken) {
      scan();
    }
  }
  return first;
}

// parseClassFields ()
//
// This routine parses the following syntax:
//     { ID { ',' ID } ':' Type }+
//
// It returns a linked list of ClassFields.
//
export function parseClassFields(): ClassField {
  let last: ClassField;

  let idListLast: ClassField;

  let first: ClassField = (last = NULL);
  for (;;) {
    const firstToken = g.token;
    // Pick up a list of ID's
    let idListFirst: ClassField = (idListLast = NULL);
    do {
      const field = new ClassField();
      field.id = mustHaveID("Expecting a field name ID");
      if (idListFirst === NULL) {
        idListFirst = field;
      } else {
        idListLast.next = field;
      }
      idListLast = field;
      if (tokenType() !== Op.COMMA) {
        break;
      }
      scan(); // COMMA
      // Check for common errors (i.e., use of keyword as a name)...
      if (tokenType() !== Op.ID) {
        syntaxError("Expecting next field name ID after COMMA");
        scan();
        if (tokenType() === Op.COMMA) {
          scan();
        } else if (tokenType() === Op.COLON) {
          break;
        }
      }
    } while (tokenType() === Op.ID);
    // Pick up a type
    mustHave(Op.COLON, "Expecting ': Type' in field decl");
    const type: Type = parseType("Expecting Type after ':' in field decl");
    if (tokenType() === Op.EQUAL) {
      syntaxError(
        "Fields may not be initialized; they are always initialized to zero-equivalents",
      );
      scan();
      parseExpr("Problems after '=' in field declaration");
    }
    // Now run through the ID's.  "idListFirst" points to the next one to examine.
    while (idListFirst) {
      // Add in a ptr to the (shared) type.
      idListFirst.type = type;
      // Add "idListFirst" to the end of the main list.
      if (first === NULL) {
        first = idListFirst;
      } else {
        last.next = idListFirst;
      }
      last = idListFirst;
      // Move to the next id in the secondary list.
      idListFirst = idListFirst.next as ClassField;
    }
    last.next = NULL;
    // Continue looping if we have...
    //      ID
    //      xxx ,      (E.g., using a keyword as a var name)
    //      xxx :
    if (
      tokenType() !== Op.ID &&
      token2Type() !== Op.COMMA &&
      token2Type() !== Op.COLON
    ) {
      break;
    }
    // Not in the C++, which loops forever on "fields methods :".
    if (g.token === firstToken) {
      scan();
    }
  }
  return first;
}

// parseErrorDecls ()
//
// This routine parses the following syntax:
//     Errors --> 'errors' { ID ParmList }+
//
// It returns a linked list of ConstDecls.
//
export function parseErrorDecls(): ErrorDecl {
  let last: ErrorDecl;

  if (tokenType() !== Op.ERRORS) {
    programLogicError("Already checked for 'errors' keyword");
  }
  let first: ErrorDecl = (last = NULL);
  scan(); // ERRORS
  if (tokenType() !== Op.ID) {
    syntaxError("Expecting ID after 'errors'");
    return NULL;
  }
  while (tokenType() === Op.ID) {
    const errorDecl = new ErrorDecl();
    errorDecl.id = g.token.value as string;
    scan(); // ID
    errorDecl.parmList = parseParmList();
    if (first === NULL) {
      first = errorDecl;
    } else {
      last.next = errorDecl;
    }
    last = errorDecl;
  }
  return first;
}

// parseConstDecls ()
//
// This routine parses the following syntax:
//     Const --> 'const' { ID = Expr }+
//
// It returns a linked list of ConstDecls.
//
export function parseConstDecls(): ConstDecl {
  let last: ConstDecl;

  if (tokenType() !== Op.CONST) {
    programLogicError("Already checked for 'const' keyword");
  }
  let first: ConstDecl = (last = NULL);
  scan(); // CONST
  if (tokenType() !== Op.ID) {
    syntaxError("Expecting ID after 'const'");
    return NULL;
  }
  while (tokenType() === Op.ID) {
    const constDecl = new ConstDecl();
    constDecl.id = g.token.value as string;
    scan(); // ID
    if (first === NULL) {
      first = constDecl;
    } else {
      last.next = constDecl;
    }
    last = constDecl;
    // Pick up the Expression
    mustHave(Op.EQUAL, "Expecting '= Expr' in const decl");
    constDecl.expr = parseExpr("In constant initializing expression");
  }
  return first;
}

// parseEnums ()
//
// This routine parses the following syntax:
//     Enum --> 'enum' ID [ = Expr ] { , ID }
//
// It returns a linked list of ConstDecls.
//
export function parseEnums(): ConstDecl {
  let last: ConstDecl;

  let gotInitializer: number;

  if (tokenType() !== Op.ENUM) {
    programLogicError("Already checked for 'enum' keyword");
  }
  let first: ConstDecl = (last = NULL);
  scan(); // ENUM
  let constDecl = new ConstDecl();
  constDecl.id = mustHaveID("Expecting ID after 'ENUM'");

  // If there is an expression, pick it up; Else the default is "= 1".
  let counter: number = 1;
  if (tokenType() === Op.EQUAL) {
    scan();
    constDecl.expr = parseExpr("In initializing expression after 'ENUM ID ='");
    gotInitializer = 1;
  } else {
    const intConst = new IntConst();
    intConst.positionAt(constDecl);
    intConst.ivalue = 1;
    constDecl.expr = intConst;
    gotInitializer = 0;
  }
  first = last = constDecl;
  while (tokenType() === Op.COMMA) {
    scan(); // COMMA
    constDecl = new ConstDecl();
    constDecl.id = mustHaveID("Expecting next ID in 'enum ID, ID, ...'");
    // There should not be "= Expr" here...
    if (tokenType() === Op.EQUAL) {
      syntaxError(
        "An initial expression is only allowed for the first 'enum ID'",
      );
      scan();
      const junk: Expression = parseExpr("In ENUM initializing expression");
    }
    last.next = constDecl;
    last = constDecl;
    // If we had an initializing expression, then create "firstID + N"...
    if (gotInitializer) {
      const varExpr = new VariableExpr();
      varExpr.positionAt(constDecl);
      varExpr.id = first.id;
      const intConst = new IntConst();
      intConst.positionAt(constDecl);
      intConst.ivalue = counter;
      const arg = new Argument();
      arg.positionAt(constDecl);
      arg.expr = intConst;
      const sendExpr = new SendExpr();
      sendExpr.positionAt(constDecl);
      sendExpr.receiver = varExpr;
      sendExpr.selector = "+";
      sendExpr.argList = arg;
      sendExpr.kind = Op.INFIX;
      constDecl.expr = sendExpr;
      counter++;
    } else {
      // Else, if no initial expression, then create an integerConst...
      counter++;
      const intConst = new IntConst();
      intConst.positionAt(constDecl);
      intConst.ivalue = counter;
      constDecl.expr = intConst;
    }
  }
  return first;
}

// parseTypeDefs ()
//
// This routine parses the following syntax:
//     TypeDef --> 'type' { ID = Type }+
//
// It returns a linked list of TypeDefs.
//
export function parseTypeDefs(): TypeDef {
  let last: TypeDef;

  if (tokenType() !== Op.TYPE) {
    programLogicError("Already checked for 'type' keyword");
  }
  let first: TypeDef = (last = NULL);
  scan(); // TYPE
  if (tokenType() !== Op.ID) {
    syntaxError("Expecting ID after 'type'");
    return NULL;
  }
  while (tokenType() === Op.ID) {
    const typeDef = new TypeDef();
    typeDef.id = g.token.value as string;
    scan(); // ID
    if (first === NULL) {
      first = typeDef;
    } else {
      last.next = typeDef;
    }
    last = typeDef;
    // Pick up the Type
    mustHave(Op.EQUAL, "Expecting '= Type' in type definition");
    typeDef.type = parseType("Expecting Type after '=' in type definition");
  }
  return first;
}
