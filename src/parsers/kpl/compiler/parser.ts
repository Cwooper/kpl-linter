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

/**
 * Whether the token is an ID.  If not, this reports it, and skips the token if
 * the next one is an ID.
 */
export function nextTokenIsID(msg: string): boolean {
  if (tokenType() === Op.ID) {
    return true;
  } else {
    syntaxError(msg);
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

/** The name, or a made-up one after an error, which may scan no tokens. */
export function mustHaveID(msg: string): string {
  if (nextTokenIsID(msg)) {
    const retVal = g.token.value as string;
    scan();
    return retVal;
  } else {
    return "<missingIdSyntaxError>";
  }
}

/**
 * Scans this token, or reports that it is missing.  It may then scan no tokens,
 * so a loop that calls this must scan at least one itself.
 *
 * "opener" is not in the C++: it is the node that the missing token should end,
 * for a syntax error to refer back to.
 */
export function mustHave(
  tok: number,
  msg: string,
  opener: AstNode = NULL
): void {
  if (tokenType() === tok) {
    scan();
  } else {
    syntaxError(msg, opener);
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

export function scanToFollowType(): void {
  let count: number = 0;
  while (tokenType() !== Op.EOF && !inFollowType()) {
    scan();
    count++;
  }
  checkTokenSkipping(count);
  return;
}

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
    // FIRST(Expr)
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
    // FIRST(Stmt)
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
    // FIRST(Expr)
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

export function inFollowExpr(): boolean {
  switch (tokenType()) {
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
    case Op.INTERFACE:
    case Op.CLASS:
    case Op.END_HEADER:
    case Op.END_CODE:
    case Op.BEHAVIOR:
    // FOLLOW(Stmt)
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
    // FIRST(Stmt)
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
    // FIRST(Expr)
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

/**
 * This set may not be quite right, but it is only used to recover from errors.
 */
export function inFollowType(): boolean {
  switch (tokenType()) {
    case Op.END_RECORD:
    case Op.EXTERNAL:
    case Op.END_CLASS:
    // FOLLOW(Expr)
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
    case Op.INTERFACE:
    case Op.CLASS:
    case Op.END_HEADER:
    case Op.END_CODE:
    case Op.BEHAVIOR:
    // FOLLOW(Stmt)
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
    // FIRST(Stmt)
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
    // FIRST(Expr)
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

export function appendStmtLists(
  stmtList1: Statement,
  stmtList2: Statement
): Statement {
  if (stmtList1 === NULL) return stmtList2;
  if (stmtList2 === NULL) return stmtList1;
  let p = stmtList1;
  while (p.next) p = p.next;
  p.next = stmtList2;
  return stmtList1;
}

/**
 *     { Stmt }
 *
 * May scan no tokens.  "endsWithSemiColon" is set for the lists in
 * "for (StmtList; Expr; StmtList)".  A semicolon after a statement elsewhere is
 * a common mistake, which is reported and skipped.
 */
export function parseStmtList(
  enclosingStmtForBreak: Statement,
  enclosingStmtForContinue: Statement,
  enclosingMethOrFunction: MethOrFunction,
  endsWithSemiColon: number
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
        enclosingMethOrFunction
      );
      if (tokenType() === Op.SEMI_COLON && !endsWithSemiColon) {
        syntaxError(
          "Unexpected SEMI_COLON; statements are not terminated with ';' in this language"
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

/**
 * The token must be in FIRST(Stmt).  May return NULL after an error.
 *
 * "enclosingStmtForBreak" is the innermost FOR, WHILE, DO, or SWITCH, and
 * "enclosingStmtForContinue" the innermost FOR, WHILE, or DO.  A RETURN has an
 * expression only if "enclosingMethOrFunction" returns a value.
 */
export function parseStmt(
  enclosingStmtForBreak: Statement,
  enclosingStmtForContinue: Statement,
  enclosingMethOrFunction: MethOrFunction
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
      0
    );
    let nextIfStmt: IfStmt = (lastIfStmt = firstIfStmt);
    while (tokenType() === Op.ELSE_IF) {
      nextIfStmt = new IfStmt();
      scan();
      nextIfStmt.expr = parseExpr(
        "Expecting a boolean expression after 'elseIf'"
      );
      nextIfStmt.thenStmts = parseStmtList(
        enclosingStmtForBreak,
        enclosingStmtForContinue,
        enclosingMethOrFunction,
        0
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
        0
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
      0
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
    scan();
    scan();
    const initStmts: Statement = parseStmtList(
      whileStmt,
      whileStmt,
      enclosingMethOrFunction,
      1
    ); // endsWithSemiColon = 1
    mustHave(
      Op.SEMI_COLON,
      "Expecting first ';' in 'for ( initStmts ; expr ; incrStmts ) bodyStmts endFor'"
    );
    if (tokenType() === Op.SEMI_COLON) {
      whileStmt.expr = new BoolConst(1);
    } else {
      whileStmt.expr = parseExpr(
        "Expecting expr in 'for ( initStmts ; expr ; incrStmts ) bodyStmts endFor'"
      );
    }
    mustHave(
      Op.SEMI_COLON,
      "Expecting second ';' in 'for ( initStmts ; expr ; incrStmts ) bodyStmts endFor'"
    );
    const incrStmts: Statement = parseStmtList(
      whileStmt,
      whileStmt,
      enclosingMethOrFunction,
      1
    ); // endsWithSemiColon = 1
    mustHave(
      Op.R_PAREN,
      "Expecting ')' in 'for ( initStmts ; expr ; incrStmts ) bodyStmts endFor'"
    );
    const bodyStmts: Statement = parseStmtList(
      whileStmt,
      whileStmt,
      enclosingMethOrFunction,
      0
    );
    mustHave(
      Op.END_FOR,
      "Expecting in 'for ( initStmts ; expr ; incrStmts ) bodyStmts endFor'",
      whileStmt
    );
    whileStmt.stmts = appendStmtLists(bodyStmts, incrStmts);
    return appendStmtLists(initStmts, whileStmt);
  } else if (tokenType() === Op.FOR) {
    const forStmt = new ForStmt();
    scan();
    forStmt.lvalue = parseExpr("Expecting an L-Value after 'for'");
    mustHave(Op.EQUAL, "Expecting '=' in 'for lvalue = Expr to Expr...'");
    forStmt.expr1 = parseExpr(
      "Expecting Expr1 in 'for lvalue = Expr1 to Expr2..."
    );
    mustHave(Op.TO, "Expecting 'to' in 'for lvalue = Expr to Expr...'");
    forStmt.expr2 = parseExpr(
      "Expecting Expr2 in 'for lvalue = Expr1 to Expr2..."
    );
    if (tokenType() === Op.BY) {
      scan();
      forStmt.expr3 = parseExpr(
        "Expecting Expr3 in 'for lvalue = Expr1 to Expr2 by Expr3"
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
        0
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
        0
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
      0
    );
    let lastCatch: Catch = NULL;
    while (tokenType() === Op.CATCH) {
      scan();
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
        0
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
        "This BREAK is not within a WHILE, DO, FOR, or SWITCH statement"
      );
      breakStmt = NULL;
    } else {
      breakStmt.enclosingStmt = enclosingStmtForBreak;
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
    scan();
    return breakStmt;
  } else if (tokenType() === Op.CONTINUE) {
    let continueStmt = new ContinueStmt();
    continueStmt.enclosingStmt = enclosingStmtForContinue;
    if (enclosingStmtForContinue === NULL) {
      syntaxError("This CONTINUE is not within a WHILE, DO, or FOR statement");
      continueStmt = NULL;
    } else {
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
    scan();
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
    scan();
    const throwStmt = new ThrowStmt();
    throwStmt.id = mustHaveID("Expecting ID after 'throw'");
    if (tokenType() === Op.L_PAREN) {
      scan();
      throwStmt.argList = parseArgList();
    } else {
      syntaxError("Expecting '( arglist )' after ID");
    }
    return throwStmt;
  } else if (tokenType() === Op.FREE) {
    const freeStmt = new FreeStmt();
    scan();
    freeStmt.expr = parseExpr("Expecting an expression after 'free'");
    return freeStmt;
  } else if (tokenType() === Op.DEBUG) {
    const debugStmt = new DebugStmt();
    scan();
    return debugStmt;
  } else if (inFirstExpr(g.token)) {
    const expr1: Expression = parseExpr(
      "In assignment, call, or send statement"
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
        "Unexpected expression when expecting a statement"
      );
      return NULL;
    }
  } else {
    return NULL;
  }
}

export function gotVoidType(type: Type): boolean {
  if (type === NULL) {
    programLogicError("Type is NULL within gotVoidType()");
  }
  return type.op === Op.VOID_TYPE;
}

/**
 *     ParmList --> '(' ')'
 *              --> '(' Decl { , Decl } ')'
 *     Decl     --> ID { , ID } : Type
 *
 * May scan no tokens after an error.
 */
export function parseParmList(): Parameter {
  let last: Parameter;

  let idListLast: Parameter;

  let first: Parameter = (last = NULL);
  if (tokenType() !== Op.L_PAREN) {
    syntaxError("Expecting '(' in parameter list");
    return NULL;
  }
  scan();
  while (tokenType() === Op.ID) {
    let idListFirst: Parameter = (idListLast = NULL);
    while (tokenType() === Op.ID) {
      const parm = new Parameter();
      parm.id = g.token.value as string;
      scan();
      if (idListFirst === NULL) {
        idListFirst = parm;
      } else {
        idListLast.next = parm;
      }
      idListLast = parm;
      if (tokenType() !== Op.COMMA) {
        break;
      }
      scan();
    }
    mustHave(Op.COLON, "Expecting ':' in 'parameterID: Type'");
    const type: Type = parseType(
      "Expecting a type after ':' in 'parameterID: Type'"
    );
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

/** A closure if "expectingID" is 0. */
export function parseFunction(expectingID: number): FunctionDef {
  const fun = new FunctionDef();
  if (tokenType() !== Op.FUNCTION) {
    programLogicError("Already checked for 'function' keyword");
  }
  scan();
  if (expectingID) {
    if (tokenType() === Op.ID) {
      fun.tokn = g.token;
      fun.id = g.token.value as string;
      scan();
    } else {
      syntaxError("Expecting ID after 'function'");
      fun.id = "<missingIdSyntaxError>";
    }
  } else {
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
  fun.localsTokn = g.token;
  fun.locals = parseLocalVarDecls();
  fun.bodyTokn = g.token;
  fun.stmts = parseStmtList(
    NULL, // enclosingStmtForBreak
    NULL, // enclosingStmtForContinue
    fun, // enclosingMethOrFunction
    0
  );
  mustHave(Op.END_FUNCTION, "Expecting 'endFunction'", fun);
  fun.endTokn = g.tokenMinusOne;
  return fun;
}

/**
 *     FunctionProtos --> functions { [ external ] FunProto }+
 *     FunProto       --> ID ParmList [ returns Type ]
 */
export function parseFunctionProtos(): FunctionProto {
  let last: FunctionProto;

  let first: FunctionProto = (last = NULL);
  if (tokenType() !== Op.FUNCTIONS) {
    programLogicError("Already checked for 'functions' keyword");
  }
  scan();
  while (tokenType() === Op.ID || tokenType() === Op.EXTERNAL) {
    const funProto = new FunctionProto();
    if (tokenType() === Op.EXTERNAL) {
      scan();
      funProto.isExternal = 1;
    }
    if (tokenType() === Op.ID) {
      funProto.tokn = g.token;
      funProto.id = g.token.value as string;
      scan();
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

export function parseMethod(): Method {
  if (tokenType() !== Op.METHOD) {
    programLogicError("Already checked for 'method' keyword");
  }
  scan();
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
  meth.localsTokn = g.token;
  meth.locals = parseLocalVarDecls();
  meth.bodyTokn = g.token;
  meth.stmts = parseStmtList(
    NULL, // enclosingStmtForBreak
    NULL, // enclosingStmtForContinue
    meth, // enclosingMethOrFunction
    0
  );
  mustHave(Op.END_METHOD, "Expecting 'endMethod'", meth);
  meth.endTokn = g.tokenMinusOne;
  return meth;
}

/**
 *     MethProto --> ID ParmList [ returns Type ]
 *               --> infix OPERATOR '(' ID : Type ')' returns Type
 *               --> prefix OPERATOR '(' ')' returns Type
 *               --> { ID : '(' ID : Type ')' }+ [ returns Type ]
 *
 * May scan no tokens after an error.
 */

export function parseMethodProto(): MethodProto {
  let methodProto: MethodProto;

  if (tokenType() === Op.INFIX) {
    scan();
    methodProto = new MethodProto();
    methodProto.kind = Op.INFIX;
    if (tokenType() !== Op.OPERATOR) {
      syntaxError("Expecting OPERATOR");
      methodProto.selector = "<missingSelectorSyntaxError>";
    } else {
      methodProto.selector = g.token.value as string;
      scan();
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
  } else if (tokenType() === Op.PREFIX) {
    scan();
    methodProto = new MethodProto();
    methodProto.kind = Op.PREFIX;
    if (tokenType() !== Op.OPERATOR) {
      syntaxError("Expecting OPERATOR");
      methodProto.selector = "<missingSelectorSyntaxError>";
    } else {
      methodProto.selector = ("_prefix_" + g.token.value) as string;
      scan();
    }
    mustHave(
      Op.L_PAREN,
      "Expecting '()' after 'prefix OP' in method prototype"
    );
    mustHave(
      Op.R_PAREN,
      "Expecting '()' after 'prefix OP' in method prototype"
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
  } else if (tokenType() === Op.ID && token2Type() === Op.L_PAREN) {
    methodProto = new MethodProto();
    methodProto.selector = g.token.value as string;
    methodProto.kind = Op.NORMAL;
    scan();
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
  } else if (tokenType() === Op.ID && token2Type() === Op.COLON) {
    methodProto = new MethodProto();
    methodProto.kind = Op.KEYWORD;
    let newSelector: string = (g.token.value as string) + ":";
    scan();
    scan();
    mustHave(Op.L_PAREN, "Expecting '(ID: Type)' in keyword method prototype");
    let parm = new Parameter();
    parm.id = mustHaveID("Expecting ID in '(ID: Type)'");
    mustHave(Op.COLON, "Expecting ':' in '(ID: Type)'");
    parm.type = parseType("Expecting type after ':' in '(ID: Type)'");
    mustHave(Op.R_PAREN, "Expecting ')' in '(ID: Type)'");
    methodProto.parmList = parm;
    let lastParm: Parameter = parm;
    for (;;) {
      if (tokenType() !== Op.ID || token2Type() !== Op.COLON) {
        break;
      }
      newSelector = ((newSelector + g.token.value) as string) + ":";
      scan();
      scan();
      mustHave(
        Op.L_PAREN,
        "Expecting '(ID: Type)' in keyword method prototype"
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

/**
 *     HeaderFile --> header ID
 *                      Uses
 *                      { Const | Errors | VarDecls | Enum | TypeDef |
 *                        FunctionProtos | Interface | Class }
 *                    endHeader
 */
export function parseHeader(): Header {
  if (tokenType() !== Op.HEADER) {
    syntaxError("Expecting 'header' at beginning of header file");
    return NULL;
  }
  scan();
  const header = new Header();
  g.partial = header;

  if (tokenType() === Op.ID) {
    header.packageName = g.token.value as string;
    scan();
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
            "Behaviors must be placed in a CodeFile, not in a HeaderFile"
          );
        } else {
          syntaxError(
            "Expecting CONST, ERRORS, VAR, ENUM, TYPE, FUNCTIONS, INTERFACE, CLASS, or END_HEADER in HeaderFile"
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

/**
 *     CodeFile --> code ID
 *                    { Const | Errors | VarDecls | Enum | TypeDef |
 *                      Function | Interface | Class | Behavior }
 *                  endCode
 */
export function parseCode(): Code {
  if (tokenType() !== Op.CODE) {
    syntaxError("Expecting 'code' at beginning of code file");
    return NULL;
  }
  scan();

  const code = new Code();
  g.partial = code;

  if (tokenType() === Op.ID) {
    code.packageName = g.token.value as string;
    scan();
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
        const fun: FunctionDef = parseFunction(1); // expectingID = 1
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
          "Expecting CONST, ERRORS, VAR, ENUM, TYPE, FUNCTION, INTERFACE, CLASS, BEHAVIOR, or END_CODE in CodeFile"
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

/** Behavior --> behavior ID { Method } endBehavior */
export function parseBehavior(): Behavior {
  let lastMeth: Method = NULL;

  if (tokenType() !== Op.BEHAVIOR) {
    programLogicError("Already checked for behavior keyword");
  }
  scan();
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

/**
 *     Uses         --> [ uses OtherPackage { , OtherPackage } ]
 *     OtherPackage --> ( ID | STRING ) [ renaming Rename { , Rename } ]
 */
export function parseUses(): Uses {
  let last: Uses;

  if (tokenType() !== Op.USES) {
    return NULL;
  }
  let first: Uses = (last = NULL);
  scan();

  for (;;) {
    const uses = new Uses();
    if (tokenType() === Op.ID || tokenType() === Op.STRING_CONST) {
      uses.id = g.token.value as string;
      scan();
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

    if (tokenType() === Op.COMMA) {
      scan();
    } else if (tokenType() === Op.ID) {
      syntaxError("Expecting COMMA before next package name");
    } else {
      break;
    }
  }
  return first;
}

/**
 *     [ renaming Rename { , Rename } ]
 *     Rename --> ID to ID
 */
export function parseRenamings(): Renaming {
  let lastRenaming: Renaming;

  if (tokenType() !== Op.RENAMING) {
    return NULL;
  }
  scan();
  let firstRenaming: Renaming = (lastRenaming = NULL);
  for (;;) {
    const renaming = new Renaming();
    if (tokenType() === Op.ID) {
      renaming.from = g.token.value as string;
      scan();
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
    if (
      tokenType() === Op.COMMA &&
      (token3Type() === Op.COLON || token3Type() === Op.TO)
    ) {
      scan();
    } else if (token2Type() === Op.TO || token2Type() === Op.COLON) {
      syntaxError("Expecting COMMA before next renaming clause");
    } else {
      break;
    }
  }
  return firstRenaming;
}

/**
 *     Interface --> interface ID [ TypeParms ]
 *                     [ extends TypeInstanceList ]
 *                     [ messages { MethProto }+ ]
 *                   endInterface
 */

export function parseInterface(): Interface {
  if (tokenType() !== Op.INTERFACE) {
    programLogicError("Already checked for INTERFACE keyword");
  }
  scan();
  const inter = new Interface();
  inter.id = mustHaveID("Expecting interface name after 'interface'");
  inter.typeParms = parseTypeParms();
  if (tokenType() === Op.EXTENDS) {
    scan();
    let lastTypeArg: TypeArg = NULL;
    for (;;) {
      const typeArg = new TypeArg();
      typeArg.type = parseNamedType(
        "Expecting an interface name after 'extends'"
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

/**
 *     [ TypeParms ]
 *     TypeParms --> '[' ID : Type { , ID : Type } ']'
 */
export function parseTypeParms(): TypeParm {
  let last: TypeParm;

  if (tokenType() !== Op.L_BRACK) {
    return NULL;
  }
  scan();
  let newParm = new TypeParm();
  newParm.id = mustHaveID("Expecting 'ID: Type' after '['");
  mustHave(Op.COLON, "Expecting ':' in 'ID: Type'");
  newParm.type = parseType("Expecting type after ':' in 'ID: Type'");
  const first: TypeParm = (last = newParm);
  while (tokenType() === Op.COMMA) {
    scan();
    newParm = new TypeParm();
    newParm.id = mustHaveID("Expecting 'ID: Type' after '['");
    mustHave(Op.COLON, "Expecting ':' in 'ID: Type'");
    newParm.type = parseType("Expecting type after ':' in 'ID: Type'");
    last.next = newParm;
    last = newParm;
  }
  if (tokenType() === Op.R_BRACK) {
    scan();
  } else {
    syntaxError("Expecting ',' or ']' in type parameter list");
    if (token2Type() === Op.R_BRACK) {
      scan(); // junk
      scan();
    }
  }
  return first;
}

/**
 *     Class --> class ID [ TypeParms ]
 *                 [ implements TypeInstanceList ]
 *                 superclass TypeInstance
 *                 [ fields { Decl }+ ]
 *                 [ methods { MethProto }+ ]
 *               endClass
 */

export function parseClass(): ClassDef {
  let gotObject: number;

  if (tokenType() !== Op.CLASS) {
    programLogicError("Already checked for CLASS keyword");
  }
  scan();
  const cl = new ClassDef();
  cl.id = mustHaveID("Expecting class name after 'class'");
  if (cl.id === stringObject) {
    gotObject = 1;
  } else {
    gotObject = 0;
  }
  cl.typeParms = parseTypeParms();
  if (gotObject && cl.typeParms) {
    syntaxError("Not expecting typeParms in class Object");
  }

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
      "Expecting IMPLEMENTS, SUPER_CLASS, FIELDS, METHODS, or END_CLASS in a class definition"
    );
    scan();
  }
  if (tokenType() === Op.IMPLEMENTS) {
    scan();
    let lastTypeArg: TypeArg = NULL;
    for (;;) {
      const typeArg = new TypeArg();
      typeArg.type = parseNamedType(
        "Expecting an interface name after 'implements'"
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

  while (
    tokenType() !== Op.SUPER_CLASS &&
    tokenType() !== Op.FIELDS &&
    tokenType() !== Op.MESSAGES &&
    tokenType() !== Op.METHODS &&
    tokenType() !== Op.END_CLASS &&
    tokenType() !== Op.EOF
  ) {
    syntaxError(
      "Expecting SUPER_CLASS, FIELDS, METHODS, or END_CLASS in a class definition"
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
        "Expecting 'superclass...'; all classes except 'Object' must have a single superclass"
      );
    }
  }

  if (tokenType() === Op.IMPLEMENTS) {
    syntaxError(
      "The 'implements' clause should come before the 'superclass' clause"
    );
  }

  while (
    tokenType() !== Op.FIELDS &&
    tokenType() !== Op.MESSAGES &&
    tokenType() !== Op.METHODS &&
    tokenType() !== Op.END_CLASS &&
    tokenType() !== Op.EOF
  ) {
    syntaxError(
      "Expecting FIELDS, METHODS, or END_CLASS in a class definition"
    );
    scan();
  }
  if (tokenType() === Op.FIELDS) {
    scan();
    cl.fields = parseClassFields();
  }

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
            "Methods must be placed in a 'behavior', not in the class specification"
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

/**
 * After an error this reports "errorMsg", may scan no tokens, and returns a
 * VoidType.
 */
export function parseType(errorMsg: string): Type {
  // If the current token is wrong, try skipping it.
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
        "Expecting type after 'to' in 'ptr to Type'"
      );
      return ptrType;
    }

    case Op.ARRAY: {
      const tokenForPos: Token = g.token;
      scan();
      if (tokenType() === Op.L_BRACK) {
        scan();
        return parseArrayType(tokenForPos);
      } else {
        // The "[*]" was required in an older version of the language.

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
          "Expecting base type in 'array of BaseType'"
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
        "Program Logic Error: only prints error if an ID is not seen"
      );

    default: {
      syntaxError(errorMsg);
      const type: Type = new VoidType();
      return type;
    }
  }
  return new VoidType();
}

/**
 *     { Decl }+ endRecord
 *
 * May scan no tokens after an error, and may then return NULL.
 */
export function parseRecordFieldList(): RecordField {
  let last: RecordField;

  let idListLast: RecordField;

  let first: RecordField = (last = NULL);
  while (tokenType() === Op.ID) {
    let idListFirst: RecordField = (idListLast = NULL);
    while (tokenType() === Op.ID) {
      const field = new RecordField();
      field.id = g.token.value as string;
      scan();
      if (idListFirst === NULL) {
        idListFirst = field;
      } else {
        idListLast.next = field;
      }
      idListLast = field;
      if (tokenType() !== Op.COMMA) {
        break;
      }
      scan();
    }
    mustHave(Op.COLON, "Expecting ':' in 'fieldID: Type'");
    const type: Type = parseType("Expecting type after ':' in 'fieldID: Type'");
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

/** function '(' [ Type { , Type } ] ')' [ returns Type ] */
export function parseFunctionType(): FunctionType {
  const functionType = new FunctionType();
  scan();
  mustHave(
    Op.L_PAREN,
    "Expecting '(Type, Type, ...)' after 'function' in function type"
  );
  if (tokenType() !== Op.R_PAREN) {
    let last: TypeArg = NULL;
    for (;;) {
      const typeArg = new TypeArg();
      typeArg.type = parseType(
        "Expecting next type in 'function (Type, Type, ...)'"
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
    // Using "return" for "returns" is a common mistake, but it cannot be
    // reported here, since this is correct:
    //
    //   if x isKindOf ptr to function (int)
    //     return 123
    //   endIf
    if (gotVoidType(functionType.retType)) {
      syntaxError("Do not say 'returns void'; just leave it out");
    }
  } else {
    functionType.retType = new VoidType();
  }
  return functionType;
}

/**
 *     ID [ '[' Type { , Type } ']' ]
 *
 * May scan no tokens after an error.
 */
export function parseNamedType(errorMsg: string): NamedType {
  const namedType = new NamedType();
  namedType.id = mustHaveID(errorMsg);
  if (tokenType() === Op.L_BRACK) {
    scan();
    let last: TypeArg = NULL;
    for (;;) {
      const typeArg = new TypeArg();
      typeArg.type = parseType(
        "Expecting next type in parameterized type 'ID[Type,Type,...]'"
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
      scan();
    }
    mustHave(Op.R_BRACK, "Expecting ',' or ']' in parameter type list");
  }
  return namedType;
}

/**
 *     ( '*' | Expr ) { , ( '*' | Expr ) } ']' of Type
 *
 * Calls itself for each further size, so "array [2, 3] of int" is an array of
 * arrays.  The nodes are positioned at "tokenForPos".
 */
export function parseArrayType(tokenForPos: Token): ArrayType {
  const arrayType = new ArrayType();
  arrayType.positionAtToken(tokenForPos);
  arrayType.baseType = new VoidType();
  if (tokenType() === Op.OPERATOR && g.token.value === stringStar) {
    scan(); // "sizeExpr" stays NULL.
  } else if (inFirstExpr(g.token)) {
    arrayType.sizeExpr = parseExpr("Expecting a size expression");
  } else {
    syntaxError(
      "Expecting Expr or '*' after '[' or ',' in 'array [...] of Type'"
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
      "Expecting base type in 'array [...] of BaseType'"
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

/**
 *     Expr --> Expr1
 *
 * Never returns NULL, but may scan no tokens after an error.
 */
export function parseExpr(errorMsg: string): Expression {
  // If the current token is wrong, try skipping it.
  if (!inFirstExpr(g.token) && inFirstExpr(g.token2)) {
    syntaxError(errorMsg);
    scan();
  }

  return parseExpr1(errorMsg);
}

/**
 *     Expr0 --> Expr2
 *
 * Used for the initial values of variables.  It leaves out keyword messages
 * unless they are in parentheses, because an ID and ':' after the value could
 * also be the next declaration:
 *
 *     var x: T = a at: b
 *
 *     var x: T = a
 *         y: T
 */
export function parseExpr0(errorMsg: string): Expression {
  // If the current token is wrong, try skipping it.
  if (!inFirstExpr(g.token) && inFirstExpr(g.token2)) {
    syntaxError(errorMsg);
    scan();
  }

  return parseExpr2(errorMsg);
}

/**
 *     Expr1 --> Expr2 { ID ':' Expr2 }
 *
 * For example, "x at: y put: z", which has the selector "at:put:".
 */
export function parseExpr1(errorMsg: string): Expression {
  const a: Expression = parseExpr2(errorMsg);
  if (tokenType() !== Op.ID || token2Type() !== Op.COLON) {
    return a;
  }
  const sendExpr = new SendExpr();
  let newSelector: string = (g.token.value as string) + ":";
  sendExpr.kind = Op.KEYWORD;
  scan();
  scan();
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
    scan();
    scan();
    arg.expr = parseExpr2("Expecting next argument expression after ':'");
    lastArg.next = arg;
    lastArg = arg;
  }
}

/**
 *     Expr2 --> Expr3 { OPERATOR Expr3 }
 *
 * For the operators that the rules below do not have.
 */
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

/** Expr3 --> Expr5 { '||' Expr5 } */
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

/** Expr5 --> Expr6 { '&&' Expr6 } */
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

/** Expr6 --> Expr7 { '|' Expr7 } */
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

/** Expr7 --> Expr8 { '^' Expr8 } */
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

/** Expr8 --> Expr9 { '&' Expr9 } */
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

/** Expr9 --> Expr10 { ( '==' | '!=' ) Expr10 } */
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

/** Expr10 --> Expr11 { ( '<' | '<=' | '>' | '>=' ) Expr11 } */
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

/** Expr11 --> Expr12 { ( '<<' | '>>' | '>>>' ) Expr12 } */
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

/** Expr12 --> Expr13 { ( '+' | '-' ) Expr13 } */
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

/**
 *     Expr13 --> Expr15 { ( '*' | '/' | '%' ) Expr15 }
 *
 * Statements have no separator, so a "*" could continue an expression or begin
 * the next statement:
 *
 *     x = 123 * p
 *
 *     x = 123
 *     *p = 456
 *
 * It is taken as infix only if it is on the same line as the token before it.
 * The other operators have no such problem, since no statement can begin with
 * them.
 */
export function parseExpr13(errorMsg: string): Expression {
  let a: Expression = parseExpr15(errorMsg);
  for (;;) {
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

/**
 *     Expr15 --> OPERATOR Expr15
 *            --> Expr16
 */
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

/**
 *     Expr16 --> Expr17 { '.' ID ArgList
 *                       | '.' ID
 *                       | asPtrTo Type
 *                       | asInteger
 *                       | arraySize
 *                       | isInstanceOf Type
 *                       | isKindOf Type
 *                       | '[' Expr { , Expr } ']' }
 *
 * The '(' of an ArgList must be on the same line as the ID; see "parseExpr17".
 */
export function parseExpr16(errorMsg: string): Expression {
  let a: Expression = parseExpr17(errorMsg);
  for (;;) {
    switch (tokenType()) {
      case Op.PERIOD:
        if (token2Type() === Op.ID) {
          if (
            token3Type() === Op.L_PAREN &&
            extractLineNumber(g.token2) === extractLineNumber(g.token3)
          ) {
            scan();
            const sendExpr = new SendExpr();
            sendExpr.receiver = a;
            sendExpr.kind = Op.NORMAL;
            sendExpr.selector = g.token.value as string;
            scan();
            scan();
            sendExpr.argList = parseArgList();
            a = sendExpr;
          } else {
            scan();
            const fieldAccess = new FieldAccess();
            fieldAccess.id = g.token.value as string;
            scan();
            fieldAccess.expr = a;
            a = fieldAccess;
          }
        } else {
          syntaxError("Expecting field ID or message selector after '.'");
          scan();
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
          "Expecting type in 'expr isInstanceOf Type'"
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
        scan();
        a = parseArrayAccess(tok, a);
        break;
      }

      default:
        return a;
    }
  }
}

/**
 *     Expr17 --> '(' Expr ')'
 *            --> null | true | false | self | super
 *            --> INTEGER | DOUBLE | CHAR | STRING
 *            --> Closure
 *            --> ID
 *            --> ID ArgList
 *            --> new Constructor
 *            --> alloc Constructor
 *            --> sizeOf Type
 *
 * Statements have no separator, so a '(' after an ID could begin the arguments
 * of a call or the next statement:
 *
 *     x = f (123)
 *
 *     x = f
 *     (p.foo).bar()
 *
 * It is taken as a call only if the '(' is on the same line as the ID.
 */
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
      if (
        token2Type() === Op.L_PAREN &&
        extractLineNumber(g.token) === extractLineNumber(g.token2)
      ) {
        const callExpr = new CallExpr();
        callExpr.id = g.token.value as string;
        scan();
        scan();
        callExpr.argList = parseArgList();
        return callExpr;
      } else {
        const varExpr = new VariableExpr();
        varExpr.id = g.token.value as string;
        scan();
        return varExpr;
      }

    case Op.FUNCTION: {
      const closureExpr = new ClosureExpr();
      closureExpr.function = parseFunction(0); // expectingID = 0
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

/**
 *     Expr { , Expr } ']'
 *
 * Calls itself for each further index.  "soFar" is what is being indexed, such
 * as "a[1,2" for the 3 in "a[1,2,3]".  The nodes are positioned at
 * "tokenForPos".
 */
export function parseArrayAccess(
  tokenForPos: Token,
  soFar: Expression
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
    // Skip to FIRST(Expr), ',' or ']'.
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

/**
 *     ArgList --> Expr { , Expr } ')'
 *             --> ')'
 *
 * May scan no tokens after an error.
 */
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
    scan();
    newArg = new Argument();
    newArg.expr = parseExpr("Expecting the next argument after comma");
    last.next = newArg;
    last = newArg;
  }
  if (tokenType() === Op.R_PAREN) {
    scan();
  } else {
    syntaxError("Expecting ',' or ')' in ArgList");
    if (token2Type() === Op.R_PAREN) {
      scan(); // junk
      scan();
    }
  }
  return first;
}

/**
 *     Expr            --> new Constructor
 *                     --> alloc Constructor
 *     Constructor     --> Type [ ClassRecordInit | ArrayInit ]
 *     ClassRecordInit --> '{' ID = Expr { , ID = Expr } '}'
 *     ArrayInit       --> '{' [ Expr of ] Expr { , [ Expr of ] Expr } '}'
 *
 * For example, "Person { name = "harry", age = 46 }" or
 * "array of int { 100 of -1, 100 of -2 }".  Whether the values suit the type is
 * checked later.  Never returns NULL.
 */
export function parseConstructor(): Constructor {
  let lastFieldInit: FieldInit;

  let lastCountValue: CountValue;

  const constructor = new Constructor();
  constructor.allocKind = tokenType(); // NEW or ALLOC
  scan();
  constructor.type = parseType(
    "Expecting type in constructor, after NEW or ALLOC"
  );

  if (tokenType() !== Op.L_BRACE) {
    return constructor;
  }
  scan();

  if (tokenType() === Op.ID && token2Type() === Op.EQUAL) {
    let fieldInit = new FieldInit();
    fieldInit.id = g.token.value as string;
    scan();
    scan();
    fieldInit.expr = parseExpr("Expecting an initial value after '='");
    const firstFieldInit: FieldInit = (lastFieldInit = fieldInit);
    while (tokenType() === Op.COMMA) {
      scan();
      fieldInit = new FieldInit();
      fieldInit.id = mustHaveID(
        "Expecting ID after ',' in class/record constructor initialization list"
      );
      mustHave(
        Op.EQUAL,
        "Expecting '=' after ID in class/record constructor initialization list"
      );
      fieldInit.expr = parseExpr("Expecting an initial value after '='");
      lastFieldInit.next = fieldInit;
      lastFieldInit = fieldInit;
      if (tokenType() !== Op.COMMA && tokenType() !== Op.R_BRACE) {
        syntaxError(
          "Expecting ',' or '}' in class/record constructor initialization list"
        );
        if (token2Type() === Op.COMMA || token2Type() === Op.R_BRACE) {
          scan(); // junk
        }
      }
    }
    mustHave(
      Op.R_BRACE,
      "Expecting ',' or '}' in class/record constructor initialization list"
    );
    constructor.fieldInits = firstFieldInit;
    return constructor;
  } else {
    if (tokenType() === Op.R_BRACE) {
      syntaxError(
        "Empty list in constructor is not allowed; just omit the '{}' entirely"
      );
      scan();
      return constructor;
    }
    let countValue = new CountValue();
    countValue.value = parseExpr(
      "Expecting an expression after '[' in array constructor initialization list"
    );
    if (tokenType() === Op.OF) {
      scan();
      countValue.count = countValue.value;
      countValue.value = parseExpr(
        "Expecting an expression after 'of' in 'CountExpr of ValueExpr'"
      );
    }
    const firstCountValue: CountValue = (lastCountValue = countValue);
    while (tokenType() === Op.COMMA) {
      scan();
      countValue = new CountValue();
      countValue.value = parseExpr(
        "Expecting next expression after ',' in array constructor initialization list"
      );
      if (tokenType() === Op.OF) {
        scan();
        countValue.count = countValue.value;
        countValue.value = parseExpr(
          "Expecting an expression after 'of' in 'CountExpr of ValueExpr'"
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
      "Expecting ',' or '}' in array constructor initialization list"
    );
    constructor.countValueList = firstCountValue;
    return constructor;
  }
}

/**
 *     VarDecls --> [ var { VarDecl }+ ]
 *     VarDecl  --> Decl [ = Expr0 ]
 *     Decl     --> ID { , ID } : Type
 *
 * "parseGlobalVarDecls" is very similar.
 */
export function parseLocalVarDecls(): Local {
  let last: Local;

  let idListLast: Local;

  if (tokenType() !== Op.VAR) {
    return NULL;
  }
  let first: Local = (last = NULL);
  scan();
  do {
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
      scan();
      // A keyword used as a name.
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
    mustHave(Op.COLON, "Expecting ': Type' in variable decl");
    const type: Type = parseType("Expecting Type after ':' in variable decl");
    let init: Expression = NULL;
    if (tokenType() === Op.EQUAL) {
      scan();
      init = parseExpr0("Expecting initializing expression after '='");
    }
    while (idListFirst) {
      idListFirst.type = type;
      if (first === NULL) {
        first = idListFirst;
      } else {
        last.next = idListFirst;
      }
      last = idListFirst;
      idListFirst = idListFirst.next as Local;
      if (init) {
        last.initExpr = init;
        // "x,y,z: int = 123" becomes "x=123 y=x z=y".
        const varExpr = new VariableExpr();
        varExpr.positionAt(init);
        varExpr.id = last.id;
        init = varExpr;
      }
    }
    last.next = NULL;
    // A lone ID may begin a statement.
  } while (
    tokenType() === Op.ID &&
    (token2Type() === Op.COMMA || token2Type() === Op.COLON)
  );
  return first;
}

/** The same syntax as for "parseLocalVarDecls", which is very similar. */
export function parseGlobalVarDecls(): Global {
  let last: Global;

  let idListLast: Global;

  if (tokenType() !== Op.VAR) {
    programLogicError("Already checked for 'var' keyword");
  }
  let first: Global = (last = NULL);
  scan();
  for (;;) {
    const firstToken = g.token;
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
      scan();
      // A keyword used as a name.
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
    mustHave(Op.COLON, "Expecting ': Type' in variable decl");
    const type: Type = parseType("Expecting Type after ':' in variable decl");
    let init: Expression = NULL;
    if (tokenType() === Op.EQUAL) {
      scan();
      init = parseExpr0("Expecting initializing expression after '='");
    }
    while (idListFirst) {
      idListFirst.type = type;
      if (first === NULL) {
        first = idListFirst;
      } else {
        last.next = idListFirst;
      }
      last = idListFirst;
      idListFirst = idListFirst.next as Global;
      if (init) {
        last.initExpr = init;
        // "x,y,z: int = 123" becomes "x=123 y=x z=y".
        const varExpr = new VariableExpr();
        varExpr.positionAt(init);
        varExpr.id = last.id;
        init = varExpr;
      }
    }
    last.next = NULL;
    // The token may also be a keyword used as a name.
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

/** { ID { , ID } : Type }+ */
export function parseClassFields(): ClassField {
  let last: ClassField;

  let idListLast: ClassField;

  let first: ClassField = (last = NULL);
  for (;;) {
    const firstToken = g.token;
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
      scan();
      // A keyword used as a name.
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
    mustHave(Op.COLON, "Expecting ': Type' in field decl");
    const type: Type = parseType("Expecting Type after ':' in field decl");
    if (tokenType() === Op.EQUAL) {
      syntaxError(
        "Fields may not be initialized; they are always initialized to zero-equivalents"
      );
      scan();
      parseExpr("Problems after '=' in field declaration");
    }
    while (idListFirst) {
      idListFirst.type = type;
      if (first === NULL) {
        first = idListFirst;
      } else {
        last.next = idListFirst;
      }
      last = idListFirst;
      idListFirst = idListFirst.next as ClassField;
    }
    last.next = NULL;
    // The token may also be a keyword used as a name.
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

/** Errors --> errors { ID ParmList }+ */
export function parseErrorDecls(): ErrorDecl {
  let last: ErrorDecl;

  if (tokenType() !== Op.ERRORS) {
    programLogicError("Already checked for 'errors' keyword");
  }
  let first: ErrorDecl = (last = NULL);
  scan();
  if (tokenType() !== Op.ID) {
    syntaxError("Expecting ID after 'errors'");
    return NULL;
  }
  while (tokenType() === Op.ID) {
    const errorDecl = new ErrorDecl();
    errorDecl.id = g.token.value as string;
    scan();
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

/** Const --> const { ID = Expr }+ */
export function parseConstDecls(): ConstDecl {
  let last: ConstDecl;

  if (tokenType() !== Op.CONST) {
    programLogicError("Already checked for 'const' keyword");
  }
  let first: ConstDecl = (last = NULL);
  scan();
  if (tokenType() !== Op.ID) {
    syntaxError("Expecting ID after 'const'");
    return NULL;
  }
  while (tokenType() === Op.ID) {
    const constDecl = new ConstDecl();
    constDecl.id = g.token.value as string;
    scan();
    if (first === NULL) {
      first = constDecl;
    } else {
      last.next = constDecl;
    }
    last = constDecl;
    mustHave(Op.EQUAL, "Expecting '= Expr' in const decl");
    constDecl.expr = parseExpr("In constant initializing expression");
  }
  return first;
}

/** Enum --> enum ID [ = Expr ] { , ID } */
export function parseEnums(): ConstDecl {
  let last: ConstDecl;

  let gotInitializer: number;

  if (tokenType() !== Op.ENUM) {
    programLogicError("Already checked for 'enum' keyword");
  }
  let first: ConstDecl = (last = NULL);
  scan();
  let constDecl = new ConstDecl();
  constDecl.id = mustHaveID("Expecting ID after 'ENUM'");

  // Without an expression the first value is 1.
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
    scan();
    constDecl = new ConstDecl();
    constDecl.id = mustHaveID("Expecting next ID in 'enum ID, ID, ...'");
    if (tokenType() === Op.EQUAL) {
      syntaxError(
        "An initial expression is only allowed for the first 'enum ID'"
      );
      scan();
      parseExpr("In ENUM initializing expression");
    }
    last.next = constDecl;
    last = constDecl;
    // The value is "firstID + N", since the expression may not be known yet.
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
      counter++;
      const intConst = new IntConst();
      intConst.positionAt(constDecl);
      intConst.ivalue = counter;
      constDecl.expr = intConst;
    }
  }
  return first;
}

/** TypeDef --> type { ID = Type }+ */
export function parseTypeDefs(): TypeDef {
  let last: TypeDef;

  if (tokenType() !== Op.TYPE) {
    programLogicError("Already checked for 'type' keyword");
  }
  let first: TypeDef = (last = NULL);
  scan();
  if (tokenType() !== Op.ID) {
    syntaxError("Expecting ID after 'type'");
    return NULL;
  }
  while (tokenType() === Op.ID) {
    const typeDef = new TypeDef();
    typeDef.id = g.token.value as string;
    scan();
    if (first === NULL) {
      first = typeDef;
    } else {
      last.next = typeDef;
    }
    last = typeDef;
    mustHave(Op.EQUAL, "Expecting '= Type' in type definition");
    typeDef.type = parseType("Expecting Type after '=' in type definition");
  }
  return first;
}
