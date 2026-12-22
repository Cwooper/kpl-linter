// Ported from check.cc of the KPL Compiler.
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

import { error, programLogicError } from "./reporting";
import { primitiveSymbolOf } from "./strings";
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
  FunctionDef,
  Method,
  TypeParm,
  TypeArg,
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
  DynamicCheck,
  Argument,
  CountValue,
  FieldInit,
} from "./ast";
import { insertIntIsZero, insertIntNotZero, argCount } from "./checkAssignment";
import { sizeInBytesOfWhole } from "./offsets";

// evalExprsIn (node) --> node
//
// This routine walks the entire program.  It evaluates several statically
// evaluable expressions, replacing some branches in the tree with
// new branches indicating the reduced, simplified values.  If any simplication
// is made, it sets "changed".
//
// When passed an expression, this routine returns the (possibly revised) expression
// subtree.  Otherwise, it returns the node itself.
//
// This routine performs the following expression evaluations:
//
//    bool == bool
//    bool != bool
//    bool & bool    - logical and
//    bool | bool    - logical or
//    bool ^ bool    - logical xor  (same as "bool != bool")
//    ! bool         - logical not
//
//    - int
//    int + int
//    int - int
//    int * int
//    int / int
//    int % int
//    int == int
//    int != int
//    int <  int
//    int <= int
//    int >  int
//    int >= int
//    int && int   - bitwise and
//    int || int   - bitwise or
//    int ^^ int   - bitwise xor
//    ! int        - bitwise negation
//    int << int   - shift left logical
//    int >> int   - shift right arithmetic
//    int >>> int  - shift right logical
//
//    0 == int    --> intIsZero (int)
//    0 != int    --> intNotZero (int)
//    int == 0    --> intIsZero (int)
//    int != 0    --> intNotZero (int)
//
//    -double
//    double+double
//    double-double
//    double*double
//    double/double
//
//    charToInt (char)
//    intToChar (int)
//    intToDouble (int)
//    doubleToInt (double)
//    negInf ()
//    posInf ()
//    negZero ()
//
//    sizeOf <TYPE>
//
// More compile-time evaluation may be added, if and when they become important.
//
// This routine also scans for uses of variables that have been declared as constants
// and substitutes their initializing expressions in place of the variable.
//
// Note that this routine will be called repeatedly.  It may print errors, but it
// should return a modified tree that will not result in further error messages when
// this routine again visits that same portion of the tree.
//
export function evalExprsIn(node: AstNode): AstNode {
  let boolConst: BoolConst;

  let overflow: boolean;

  if (node === NULL) return node;

  switch (node.op) {
    case Op.HEADER: {
      const header = node as Header;
      let x: AstNode = evalExprsIn(header.uses);
      x = evalExprsIn(header.consts);
      x = evalExprsIn(header.errors);
      x = evalExprsIn(header.globals);
      x = evalExprsIn(header.typeDefs);
      x = evalExprsIn(header.functionProtos);
      x = evalExprsIn(header.functions);
      x = evalExprsIn(header.closures);
      x = evalExprsIn(header.interfaces);
      x = evalExprsIn(header.classes);
      return node;
    }

    //    case CODE:

    case Op.USES: {
      const uses = node as Uses;
      let x: AstNode = evalExprsIn(uses.renamings);
      x = evalExprsIn(uses.next);
      return node;
    }

    case Op.RENAMING: {
      const renaming = node as Renaming;
      const x: AstNode = evalExprsIn(renaming.next);
      return node;
    }

    case Op.INTERFACE: {
      const inter = node as Interface;
      let x: AstNode = evalExprsIn(inter.typeParms);
      x = evalExprsIn(inter.extends);
      x = evalExprsIn(inter.methodProtos);
      x = evalExprsIn(inter.next);
      return node;
    }

    case Op.CLASS_DEF: {
      const cl = node as ClassDef;
      let x: AstNode = evalExprsIn(cl.typeParms);
      x = evalExprsIn(cl.implements);
      x = evalExprsIn(cl.superclass);
      x = evalExprsIn(cl.fields);
      x = evalExprsIn(cl.methodProtos);
      x = evalExprsIn(cl.methods);
      x = evalExprsIn(cl.next);
      return node;
    }

    //    case BEHAVIOR:

    case Op.TYPE_DEF: {
      const typeDef = node as TypeDef;
      let x: AstNode = evalExprsIn(typeDef.type);
      x = evalExprsIn(typeDef.next);
      return node;
    }

    case Op.CONST_DECL: {
      const constDecl = node as ConstDecl;
      constDecl.expr = evalExprsIn(constDecl.expr) as Expression;
      const x: AstNode = evalExprsIn(constDecl.next);
      return node;
    }

    case Op.ERROR_DECL: {
      const errorDecl = node as ErrorDecl;
      let x: AstNode = evalExprsIn(errorDecl.parmList);
      x = evalExprsIn(errorDecl.next);
      return node;
    }

    case Op.FUNCTION_PROTO: {
      const functionProto = node as FunctionProto;
      let x: AstNode = evalExprsIn(functionProto.parmList);
      x = evalExprsIn(functionProto.retType);
      x = evalExprsIn(functionProto.next);
      return node;
    }

    case Op.FUNCTION: {
      const fun = node as FunctionDef;
      let x: AstNode = evalExprsIn(fun.parmList);
      x = evalExprsIn(fun.retType);
      x = evalExprsIn(fun.locals);
      x = evalExprsIn(fun.stmts);
      x = evalExprsIn(fun.next);
      return node;
    }

    case Op.METHOD_PROTO: {
      const methodProto = node as MethodProto;
      let x: AstNode = evalExprsIn(methodProto.parmList);
      x = evalExprsIn(methodProto.retType);
      x = evalExprsIn(methodProto.next);
      return node;
    }

    case Op.METHOD: {
      const meth = node as Method;
      let x: AstNode = evalExprsIn(meth.parmList);
      x = evalExprsIn(meth.retType);
      x = evalExprsIn(meth.locals);
      x = evalExprsIn(meth.stmts);
      x = evalExprsIn(meth.next);
      return node;
    }

    case Op.TYPE_PARM: {
      const typeParm = node as TypeParm;
      let x: AstNode = evalExprsIn(typeParm.type);
      x = evalExprsIn(typeParm.next);
      return node;
    }

    case Op.TYPE_ARG: {
      const typeArg = node as TypeArg;
      let x: AstNode = evalExprsIn(typeArg.type);
      x = evalExprsIn(typeArg.next);
      return node;
    }

    case Op.CHAR_TYPE: {
      const charType = node as CharType;
      return node;
    }

    case Op.INT_TYPE: {
      const intType = node as IntType;
      return node;
    }

    case Op.DOUBLE_TYPE: {
      const doubleType = node as DoubleType;
      return node;
    }

    case Op.BOOL_TYPE: {
      const boolType = node as BoolType;
      return node;
    }

    case Op.VOID_TYPE: {
      const voidType = node as VoidType;
      return node;
    }

    case Op.TYPE_OF_NULL_TYPE: {
      const typeOfNullType = node as TypeOfNullType;
      return node;
    }

    case Op.ANY_TYPE: {
      const anyType = node as AnyType;
      return node;
    }

    case Op.PTR_TYPE: {
      const pType = node as PtrType;
      const x: AstNode = evalExprsIn(pType.baseType);
      return node;
    }

    case Op.ARRAY_TYPE: {
      const aType = node as ArrayType;
      aType.sizeExpr = evalExprsIn(aType.sizeExpr) as Expression;
      const x: AstNode = evalExprsIn(aType.baseType);
      return node;
    }

    case Op.RECORD_TYPE: {
      const rType = node as RecordType;
      const x: AstNode = evalExprsIn(rType.fields);
      return node;
    }

    case Op.FUNCTION_TYPE: {
      const fType = node as FunctionType;
      let x: AstNode = evalExprsIn(fType.parmTypes);
      x = evalExprsIn(fType.retType);
      return node;
    }

    case Op.NAMED_TYPE: {
      const nType = node as NamedType;
      const x: AstNode = evalExprsIn(nType.typeArgs);
      return node;
    }

    case Op.IF_STMT: {
      const ifStmt = node as IfStmt;
      ifStmt.expr = evalExprsIn(ifStmt.expr) as Expression;
      let x: AstNode = evalExprsIn(ifStmt.thenStmts);
      x = evalExprsIn(ifStmt.elseStmts);
      x = evalExprsIn(ifStmt.next);
      return node;
    }

    case Op.ASSIGN_STMT: {
      const assignStmt = node as AssignStmt;
      assignStmt.lvalue = evalExprsIn(assignStmt.lvalue) as Expression;
      assignStmt.expr = evalExprsIn(assignStmt.expr) as Expression;
      const x: AstNode = evalExprsIn(assignStmt.next);
      return node;
    }

    case Op.CALL_STMT: {
      const callStmt = node as CallStmt;
      callStmt.expr = evalExprsIn(callStmt.expr) as CallExpr;
      if (callStmt.expr && callStmt.expr.op !== Op.CALL_EXPR) {
        error(
          node,
          "This built-in function returns a value; it may not be used as a statement",
        );
        callStmt.expr = NULL;
      }
      const x: AstNode = evalExprsIn(callStmt.next);
      return node;
    }

    case Op.SEND_STMT: {
      const sendStmt = node as SendStmt;
      sendStmt.expr = evalExprsIn(sendStmt.expr) as SendExpr;
      // This next test is theoretically unnecessary, since evalExprs will only
      // modify infix and prefix messages (unless others primitive methods are added
      // later).  Since infix and prefix messages cannot appears at the statement
      // level (else syntax error), the call to evalExprs should never modify
      // the sendStmt node.  Nevertheless, the test is left in since we may later
      // add primitive methods which would get simplified in evalExpr...
      if (sendStmt.expr && sendStmt.expr.op !== Op.SEND_EXPR) {
        error(
          node,
          "This built-in method returns a value; it may not be used as a statement",
        );
        sendStmt.expr = NULL;
      }
      const x: AstNode = evalExprsIn(sendStmt.next);
      return node;
    }

    case Op.WHILE_STMT: {
      const whileStmt = node as WhileStmt;
      whileStmt.expr = evalExprsIn(whileStmt.expr) as Expression;
      let x: AstNode = evalExprsIn(whileStmt.stmts);
      x = evalExprsIn(whileStmt.next);
      return node;
    }

    case Op.DO_STMT: {
      const doStmt = node as DoStmt;
      let x: AstNode = evalExprsIn(doStmt.stmts);
      doStmt.expr = evalExprsIn(doStmt.expr) as Expression;
      x = evalExprsIn(doStmt.next);
      return node;
    }

    case Op.BREAK_STMT: {
      const breakStmt = node as BreakStmt;
      const x: AstNode = evalExprsIn(breakStmt.next);
      return node;
    }

    case Op.CONTINUE_STMT: {
      const continueStmt = node as ContinueStmt;
      const x: AstNode = evalExprsIn(continueStmt.next);
      return node;
    }

    case Op.RETURN_STMT: {
      const returnStmt = node as ReturnStmt;
      returnStmt.expr = evalExprsIn(returnStmt.expr) as Expression;
      const x: AstNode = evalExprsIn(returnStmt.next);
      return node;
    }

    case Op.FOR_STMT: {
      const forStmt = node as ForStmt;
      forStmt.lvalue = evalExprsIn(forStmt.lvalue) as Expression;
      forStmt.expr1 = evalExprsIn(forStmt.expr1) as Expression;
      forStmt.expr2 = evalExprsIn(forStmt.expr2) as Expression;
      forStmt.expr3 = evalExprsIn(forStmt.expr3) as Expression;
      let x: AstNode = evalExprsIn(forStmt.stmts);
      x = evalExprsIn(forStmt.next);
      return node;
    }

    case Op.SWITCH_STMT: {
      const switchStmt = node as SwitchStmt;
      switchStmt.expr = evalExprsIn(switchStmt.expr) as Expression;
      let x: AstNode = evalExprsIn(switchStmt.caseList);
      x = evalExprsIn(switchStmt.defaultStmts);
      x = evalExprsIn(switchStmt.next);
      return node;
    }

    case Op.TRY_STMT: {
      const tryStmt = node as TryStmt;
      let x: AstNode = evalExprsIn(tryStmt.stmts);
      x = evalExprsIn(tryStmt.catchList);
      x = evalExprsIn(tryStmt.next);
      return node;
    }

    case Op.THROW_STMT: {
      const throwStmt = node as ThrowStmt;
      let x: AstNode = evalExprsIn(throwStmt.argList);
      x = evalExprsIn(throwStmt.next);
      return node;
    }

    case Op.FREE_STMT: {
      const freeStmt = node as FreeStmt;
      freeStmt.expr = evalExprsIn(freeStmt.expr) as Expression;
      const x: AstNode = evalExprsIn(freeStmt.next);
      return node;
    }

    case Op.DEBUG_STMT: {
      const debugStmt = node as DebugStmt;
      const x: AstNode = evalExprsIn(debugStmt.next);
      return node;
    }

    case Op.CASE: {
      const cas = node as Case;
      cas.expr = evalExprsIn(cas.expr) as Expression;
      let x: AstNode = evalExprsIn(cas.stmts);
      x = evalExprsIn(cas.next);
      return node;
    }

    case Op.CATCH: {
      const cat = node as Catch;
      let x: AstNode = evalExprsIn(cat.parmList);
      x = evalExprsIn(cat.stmts);
      x = evalExprsIn(cat.next);
      return node;
    }

    case Op.GLOBAL: {
      const global = node as Global;
      let x: AstNode = evalExprsIn(global.type);
      global.initExpr = evalExprsIn(global.initExpr) as Expression;
      x = evalExprsIn(global.next);
      return node;
    }

    case Op.LOCAL: {
      const local = node as Local;
      let x: AstNode = evalExprsIn(local.type);
      local.initExpr = evalExprsIn(local.initExpr) as Expression;
      x = evalExprsIn(local.next);
      return node;
    }

    case Op.PARAMETER: {
      const parm = node as Parameter;
      let x: AstNode = evalExprsIn(parm.type);
      x = evalExprsIn(parm.next);
      return node;
    }

    case Op.CLASS_FIELD: {
      const classField = node as ClassField;
      let x: AstNode = evalExprsIn(classField.type);
      x = evalExprsIn(classField.next);
      return node;
    }

    case Op.RECORD_FIELD: {
      const recordField = node as RecordField;
      let x: AstNode = evalExprsIn(recordField.type);
      x = evalExprsIn(recordField.next);
      return node;
    }

    case Op.INT_CONST: {
      const intConst = node as IntConst;
      return node;
    }

    case Op.DOUBLE_CONST: {
      const doubleConst = node as DoubleConst;
      return node;
    }

    case Op.CHAR_CONST: {
      const charConst = node as CharConst;
      return node;
    }

    case Op.STRING_CONST: {
      const stringConst = node as StringConst;
      return node;
    }

    case Op.BOOL_CONST:
      boolConst = node as BoolConst;
      return node;

    case Op.NULL_CONST: {
      const nullConst = node as NullConst;
      return node;
    }

    case Op.CALL_EXPR: {
      const callExpr = node as CallExpr;
      const x: AstNode = evalExprsIn(callExpr.argList);

      // See if we are dealing with a known function, such as "charToInt"...
      switch (primitiveSymbolOf(callExpr.id)) {
        case Op.CHAR_TO_INT:
          if (
            argCount(callExpr.argList) === 1 &&
            isCharConst(callExpr.argList.expr)
          ) {
            const i: number = (callExpr.argList.expr as CharConst).ivalue;
            const intConst = new IntConst();
            intConst.positionAt(node);
            intConst.ivalue = i;
            g.changed = true;
            return intConst;
          }
          break;

        case Op.INT_TO_CHAR:
          if (
            argCount(callExpr.argList) === 1 &&
            isIntConst(callExpr.argList.expr)
          ) {
            const i: number = (callExpr.argList.expr as IntConst).ivalue;
            if (i < -128 || i > 255) {
              error(
                node,
                "During the compile-time evaluation of intToChar, the argument was not between -128 and 255",
              );
            }
            const charConst = new CharConst();
            charConst.positionAt(node);
            charConst.ivalue = i & 0x000000ff;
            g.changed = true;
            return charConst;
          }
          break;

        case Op.INT_TO_DOUBLE:
          if (
            argCount(callExpr.argList) === 1 &&
            isIntConst(callExpr.argList.expr)
          ) {
            const i: number = (callExpr.argList.expr as IntConst).ivalue;
            const doubleConst = new DoubleConst();
            doubleConst.positionAt(node);
            doubleConst.rvalue = i;
            g.changed = true;
            return doubleConst;
          }
          break;

        case Op.DOUBLE_TO_INT:
          if (
            argCount(callExpr.argList) === 1 &&
            isDoubleConst(callExpr.argList.expr)
          ) {
            const r: number = (callExpr.argList.expr as DoubleConst).rvalue;
            const intConst = new IntConst();
            intConst.positionAt(node);
            intConst.ivalue = truncateToInt(r);
            g.changed = true;
            return intConst;
          }
          break;

        case Op.POS_INF: {
          if (argCount(callExpr.argList) !== 0) {
            error(callExpr, "Primitive POS_INF expects no arguments");
          }
          const doubleConst = new DoubleConst();
          doubleConst.positionAt(node);
          const r: number = 0.0;
          doubleConst.rvalue = 1.0 / r;
          g.changed = true;
          return doubleConst;
        }

        case Op.NEG_INF: {
          if (argCount(callExpr.argList) !== 0) {
            error(callExpr, "Primitive NEG_INF expects no arguments");
          }
          const doubleConst = new DoubleConst();
          doubleConst.positionAt(node);
          const r: number = 0.0;
          doubleConst.rvalue = -1.0 / r;
          g.changed = true;
          return doubleConst;
        }

        case Op.NEG_ZERO: {
          if (argCount(callExpr.argList) !== 0) {
            error(callExpr, "Primitive NEG_ZERO expects no arguments");
          }
          const doubleConst = new DoubleConst();
          doubleConst.positionAt(node);
          const r: number = 0.0;
          doubleConst.rvalue = -1.0 * r;
          g.changed = true;
          return doubleConst;
        }

        // The following cases are not handled here, since they are unlikely to occur
        // often and are more likely to be inserted by the compiler later.  By not
        // reducing them here, we make it easier to test them later.
        //
        //    case I_IS_ZERO:
        //    case I_NOT_ZERO:
      }
      return node;
    }

    case Op.SEND_EXPR: {
      const sendExpr = node as SendExpr;
      sendExpr.receiver = evalExprsIn(sendExpr.receiver) as Expression;
      const x: AstNode = evalExprsIn(sendExpr.argList);

      // See if we are dealing with a known message, such as "+"...
      switch (primitiveSymbolOf(sendExpr.selector)) {
        case Op.PLUS:
          if (isIntConst(sendExpr.receiver)) {
            const i: number = (sendExpr.receiver as IntConst).ivalue;
            if (sendExpr.argList && isIntConst(sendExpr.argList.expr)) {
              const j: number = (sendExpr.argList.expr as IntConst).ivalue;
              const intConst = new IntConst();
              intConst.positionAt(node);
              intConst.ivalue = (i + j) | 0;
              // Check for overflow...
              if (i < 0 && j < 0) {
                overflow = ((i + j) | 0) >= 0;
              } else if (i > 0 && j > 0) {
                overflow = ((i + j) | 0) <= 0;
              } else {
                overflow = false;
              }
              if (overflow) {
                error(
                  node,
                  "Overflow detected during compile-time evaluation of integer addition",
                );
              }
              g.changed = true;
              return intConst;
            }
          } else if (isDoubleConst(sendExpr.receiver)) {
            const d: number = (sendExpr.receiver as DoubleConst).rvalue;
            if (sendExpr.argList && isDoubleConst(sendExpr.argList.expr)) {
              const d2: number = (sendExpr.argList.expr as DoubleConst).rvalue;
              const doubleConst = new DoubleConst();
              doubleConst.positionAt(node);
              doubleConst.rvalue = d + d2;
              // Check for not-a-number; if result is +inf or -inf it will be okay
              if (Number.isNaN(doubleConst.rvalue)) {
                error(
                  node,
                  "During the compile-time evaluation of this double addition operation, the result was not-a-number",
                );
              }
              g.changed = true;
              return doubleConst;
            }
          }
          break;

        case Op.MINUS:
          if (isIntConst(sendExpr.receiver)) {
            const i: number = (sendExpr.receiver as IntConst).ivalue;
            if (sendExpr.argList && isIntConst(sendExpr.argList.expr)) {
              const j: number = (sendExpr.argList.expr as IntConst).ivalue;
              const intConst = new IntConst();
              intConst.positionAt(node);
              intConst.ivalue = (i - j) | 0;
              // Check for overflow...
              if (i >= 0 && j < 0) {
                overflow = ((i - j) | 0) <= 0;
              } else if (i < 0 && j > 0) {
                overflow = ((i - j) | 0) >= 0;
              } else {
                overflow = false;
              }
              if (overflow) {
                error(
                  node,
                  "Overflow detected during compile-time evaluation of integer subtraction",
                );
              }
              g.changed = true;
              return intConst;
            }
          } else if (isDoubleConst(sendExpr.receiver)) {
            const d: number = (sendExpr.receiver as DoubleConst).rvalue;
            if (sendExpr.argList && isDoubleConst(sendExpr.argList.expr)) {
              const d2: number = (sendExpr.argList.expr as DoubleConst).rvalue;
              const doubleConst = new DoubleConst();
              doubleConst.positionAt(node);
              doubleConst.rvalue = d - d2;
              // Check for not-a-number; if result is +inf or -inf it will be okay
              if (Number.isNaN(doubleConst.rvalue)) {
                error(
                  node,
                  "During the compile-time evaluation of this double subtraction operation, the result was not-a-number",
                );
              }
              g.changed = true;
              return doubleConst;
            }
          }
          break;

        case Op.UNARY_MINUS:
          if (isIntConst(sendExpr.receiver)) {
            const i: number = (sendExpr.receiver as IntConst).ivalue;
            if (sendExpr.argList === NULL) {
              const intConst = new IntConst();
              intConst.positionAt(node);
              // Check for overflow...
              if (i === -0x80000000) {
                error(
                  node,
                  "Overflow detected during compile-time evaluation of -(0x80000000)",
                );
                g.changed = true;
                return sendExpr.receiver;
              }
              intConst.ivalue = -i | 0;
              g.changed = true;
              return intConst;
            }
          } else if (isDoubleConst(sendExpr.receiver)) {
            const d: number = (sendExpr.receiver as DoubleConst).rvalue;
            if (sendExpr.argList === NULL) {
              const doubleConst = new DoubleConst();
              doubleConst.positionAt(node);
              doubleConst.rvalue = -d;
              g.changed = true;
              return doubleConst;
            }
          }
          break;

        case Op.STAR:
          if (isIntConst(sendExpr.receiver)) {
            const i: number = (sendExpr.receiver as IntConst).ivalue;
            if (sendExpr.argList && isIntConst(sendExpr.argList.expr)) {
              const j: number = (sendExpr.argList.expr as IntConst).ivalue;
              const intConst = new IntConst();
              intConst.positionAt(node);
              intConst.ivalue = Math.imul(i, j);
              // Check for overflow...
              if (i * j !== Math.imul(i, j)) {
                error(
                  node,
                  "Overflow detected during compile-time evaluation of integer multiplication",
                );
              }
              g.changed = true;
              return intConst;
            }
          } else if (isDoubleConst(sendExpr.receiver)) {
            const d: number = (sendExpr.receiver as DoubleConst).rvalue;
            if (sendExpr.argList && isDoubleConst(sendExpr.argList.expr)) {
              const d2: number = (sendExpr.argList.expr as DoubleConst).rvalue;
              const doubleConst = new DoubleConst();
              doubleConst.positionAt(node);
              doubleConst.rvalue = d * d2;
              // Check for not-a-number; if result is +inf or -inf it will be okay
              if (Number.isNaN(doubleConst.rvalue)) {
                error(
                  node,
                  "During the compile-time evaluation of this double multiplication operation, the result was not-a-number",
                );
              }
              g.changed = true;
              return doubleConst;
            }
          }
          break;

        case Op.SLASH:
          if (isIntConst(sendExpr.receiver)) {
            const i: number = (sendExpr.receiver as IntConst).ivalue;
            if (sendExpr.argList && isIntConst(sendExpr.argList.expr)) {
              const j: number = (sendExpr.argList.expr as IntConst).ivalue;
              // Check for overflow...
              if (j === 0) {
                error(
                  node,
                  "During the compile-time evaluation of this integer division operation, the divisor was found to be zero",
                );
              }
              if (i === -0x80000000 && j === -1) {
                error(
                  node,
                  "During the compile-time evaluation of this integer division operation, overflow occurred",
                );
              }
              const intConst = new IntConst();
              intConst.positionAt(node);
              intConst.ivalue = divide(i, j).quo;
              g.changed = true;
              return intConst;
            }
          } else if (isDoubleConst(sendExpr.receiver)) {
            const d: number = (sendExpr.receiver as DoubleConst).rvalue;
            if (sendExpr.argList && isDoubleConst(sendExpr.argList.expr)) {
              const d2: number = (sendExpr.argList.expr as DoubleConst).rvalue;
              const doubleConst = new DoubleConst();
              doubleConst.positionAt(node);
              doubleConst.rvalue = d / d2;
              // Check for not-a-number; if result is +inf or -inf it will be okay
              if (Number.isNaN(doubleConst.rvalue)) {
                error(
                  node,
                  "During the compile-time evaluation of this double division operation, the result was not-a-number",
                );
              }
              g.changed = true;
              return doubleConst;
            }
          }
          break;

        case Op.PERCENT:
          if (isIntConst(sendExpr.receiver)) {
            const i: number = (sendExpr.receiver as IntConst).ivalue;
            if (sendExpr.argList && isIntConst(sendExpr.argList.expr)) {
              const j: number = (sendExpr.argList.expr as IntConst).ivalue;
              // Check for overflow...
              if (j === 0) {
                error(
                  node,
                  "During the compile-time evaluation of this integer remainder operation, the divisor was found to be zero",
                );
              }
              if (i === -0x80000000 && j === -1) {
                error(
                  node,
                  "During the compile-time evaluation of this integer remainder operation, overflow occurred",
                );
              }
              const intConst = new IntConst();
              intConst.positionAt(node);
              intConst.ivalue = divide(i, j).rem;
              g.changed = true;
              return intConst;
            }
          }
          break;

        case Op.UNARY_BANG:
          if (isBoolConst(sendExpr.receiver)) {
            const i: number = (sendExpr.receiver as BoolConst).ivalue;
            if (sendExpr.argList === NULL) {
              if (i) {
                boolConst = new BoolConst(0);
                boolConst.positionAt(node);
              } else {
                boolConst = new BoolConst(1);
                boolConst.positionAt(node);
              }
              g.changed = true;
              return boolConst;
            }
          }
          if (isIntConst(sendExpr.receiver)) {
            const i: number = (sendExpr.receiver as IntConst).ivalue;
            if (sendExpr.argList === NULL) {
              const intConst = new IntConst();
              intConst.positionAt(node);
              intConst.ivalue = ~i;
              g.changed = true;
              return intConst;
            }
          }
          break;

        case Op.BAR_BAR:
          if (isBoolConst(sendExpr.receiver)) {
            const i: number = (sendExpr.receiver as BoolConst).ivalue;
            if (sendExpr.argList && isBoolConst(sendExpr.argList.expr)) {
              const j: number = (sendExpr.argList.expr as BoolConst).ivalue;
              if (i || j) {
                boolConst = new BoolConst(1);
                boolConst.positionAt(node);
              } else {
                boolConst = new BoolConst(0);
                boolConst.positionAt(node);
              }
              g.changed = true;
              return boolConst;
            }
          }
          break;

        case Op.AMP_AMP:
          if (isBoolConst(sendExpr.receiver)) {
            const i: number = (sendExpr.receiver as BoolConst).ivalue;
            if (sendExpr.argList && isBoolConst(sendExpr.argList.expr)) {
              const j: number = (sendExpr.argList.expr as BoolConst).ivalue;
              if (i && j) {
                boolConst = new BoolConst(1);
                boolConst.positionAt(node);
              } else {
                boolConst = new BoolConst(0);
                boolConst.positionAt(node);
              }
              g.changed = true;
              return boolConst;
            }
          }
          break;

        case Op.EQUAL_EQUAL:
          if (isBoolConst(sendExpr.receiver)) {
            const i: number = (sendExpr.receiver as BoolConst).ivalue;
            if (sendExpr.argList && isBoolConst(sendExpr.argList.expr)) {
              const j: number = (sendExpr.argList.expr as BoolConst).ivalue;
              if (i === j) {
                boolConst = new BoolConst(1);
                boolConst.positionAt(node);
              } else {
                boolConst = new BoolConst(0);
                boolConst.positionAt(node);
              }
              g.changed = true;
              return boolConst;
            }
          }
          if (isIntConst(sendExpr.receiver)) {
            const i: number = (sendExpr.receiver as IntConst).ivalue;
            if (sendExpr.argList && isIntConst(sendExpr.argList.expr)) {
              const j: number = (sendExpr.argList.expr as IntConst).ivalue;
              if (i === j) {
                boolConst = new BoolConst(1);
                boolConst.positionAt(node);
              } else {
                boolConst = new BoolConst(0);
                boolConst.positionAt(node);
              }
              g.changed = true;
              return boolConst;
            }
          }
          if (isIntConst(sendExpr.receiver)) {
            const i: number = (sendExpr.receiver as IntConst).ivalue;
            if (sendExpr.argList && i === 0) {
              g.changed = true;
              return insertIntIsZero(sendExpr.argList.expr);
            }
          }
          if (sendExpr.argList && isIntConst(sendExpr.argList.expr)) {
            const i: number = (sendExpr.argList.expr as IntConst).ivalue;
            if (i === 0) {
              g.changed = true;
              return insertIntIsZero(sendExpr.receiver);
            }
          }
          break;

        case Op.NOT_EQUAL:
          if (isBoolConst(sendExpr.receiver)) {
            const i: number = (sendExpr.receiver as BoolConst).ivalue;
            if (sendExpr.argList && isBoolConst(sendExpr.argList.expr)) {
              const j: number = (sendExpr.argList.expr as BoolConst).ivalue;
              if (i !== j) {
                boolConst = new BoolConst(1);
                boolConst.positionAt(node);
              } else {
                boolConst = new BoolConst(0);
                boolConst.positionAt(node);
              }
              g.changed = true;
              return boolConst;
            }
          }
          if (isIntConst(sendExpr.receiver)) {
            const i: number = (sendExpr.receiver as IntConst).ivalue;
            if (sendExpr.argList && isIntConst(sendExpr.argList.expr)) {
              const j: number = (sendExpr.argList.expr as IntConst).ivalue;
              if (i !== j) {
                boolConst = new BoolConst(1);
                boolConst.positionAt(node);
              } else {
                boolConst = new BoolConst(0);
                boolConst.positionAt(node);
              }
              g.changed = true;
              return boolConst;
            }
          }
          if (isIntConst(sendExpr.receiver)) {
            const i: number = (sendExpr.receiver as IntConst).ivalue;
            if (sendExpr.argList && i === 0) {
              g.changed = true;
              return insertIntNotZero(sendExpr.argList.expr);
            }
          }
          if (sendExpr.argList && isIntConst(sendExpr.argList.expr)) {
            const i: number = (sendExpr.argList.expr as IntConst).ivalue;
            if (i === 0) {
              g.changed = true;
              return insertIntNotZero(sendExpr.receiver);
            }
          }
          break;

        case Op.BAR:
          if (isIntConst(sendExpr.receiver)) {
            const i: number = (sendExpr.receiver as IntConst).ivalue;
            if (sendExpr.argList && isIntConst(sendExpr.argList.expr)) {
              const j: number = (sendExpr.argList.expr as IntConst).ivalue;
              const intConst = new IntConst();
              intConst.positionAt(node);
              intConst.ivalue = i | j;
              g.changed = true;
              return intConst;
            }
          }
          break;

        case Op.AMP:
          if (isIntConst(sendExpr.receiver)) {
            const i: number = (sendExpr.receiver as IntConst).ivalue;
            if (sendExpr.argList && isIntConst(sendExpr.argList.expr)) {
              const j: number = (sendExpr.argList.expr as IntConst).ivalue;
              const intConst = new IntConst();
              intConst.positionAt(node);
              intConst.ivalue = i & j;
              g.changed = true;
              return intConst;
            }
          }
          break;

        case Op.CARET:
          if (isIntConst(sendExpr.receiver)) {
            const i: number = (sendExpr.receiver as IntConst).ivalue;
            if (sendExpr.argList && isIntConst(sendExpr.argList.expr)) {
              const j: number = (sendExpr.argList.expr as IntConst).ivalue;
              const intConst = new IntConst();
              intConst.positionAt(node);
              intConst.ivalue = i ^ j;
              g.changed = true;
              return intConst;
            }
          }
          break;

        case Op.LESS:
          if (isIntConst(sendExpr.receiver)) {
            const i: number = (sendExpr.receiver as IntConst).ivalue;
            if (sendExpr.argList && isIntConst(sendExpr.argList.expr)) {
              const j: number = (sendExpr.argList.expr as IntConst).ivalue;
              if (i < j) {
                boolConst = new BoolConst(1);
                boolConst.positionAt(node);
              } else {
                boolConst = new BoolConst(0);
                boolConst.positionAt(node);
              }
              g.changed = true;
              return boolConst;
            }
          }
          break;

        case Op.LESS_EQUAL:
          if (isIntConst(sendExpr.receiver)) {
            const i: number = (sendExpr.receiver as IntConst).ivalue;
            if (sendExpr.argList && isIntConst(sendExpr.argList.expr)) {
              const j: number = (sendExpr.argList.expr as IntConst).ivalue;
              if (i <= j) {
                boolConst = new BoolConst(1);
                boolConst.positionAt(node);
              } else {
                boolConst = new BoolConst(0);
                boolConst.positionAt(node);
              }
              g.changed = true;
              return boolConst;
            }
          }
          break;

        case Op.GREATER:
          if (isIntConst(sendExpr.receiver)) {
            const i: number = (sendExpr.receiver as IntConst).ivalue;
            if (sendExpr.argList && isIntConst(sendExpr.argList.expr)) {
              const j: number = (sendExpr.argList.expr as IntConst).ivalue;
              if (i > j) {
                boolConst = new BoolConst(1);
                boolConst.positionAt(node);
              } else {
                boolConst = new BoolConst(0);
                boolConst.positionAt(node);
              }
              g.changed = true;
              return boolConst;
            }
          }
          break;

        case Op.GREATER_EQUAL:
          if (isIntConst(sendExpr.receiver)) {
            const i: number = (sendExpr.receiver as IntConst).ivalue;
            if (sendExpr.argList && isIntConst(sendExpr.argList.expr)) {
              const j: number = (sendExpr.argList.expr as IntConst).ivalue;
              if (i >= j) {
                boolConst = new BoolConst(1);
                boolConst.positionAt(node);
              } else {
                boolConst = new BoolConst(0);
                boolConst.positionAt(node);
              }
              g.changed = true;
              return boolConst;
            }
          }
          break;

        case Op.LESS_LESS:
          if (isIntConst(sendExpr.receiver)) {
            const i: number = (sendExpr.receiver as IntConst).ivalue;
            if (sendExpr.argList && isIntConst(sendExpr.argList.expr)) {
              const j: number = (sendExpr.argList.expr as IntConst).ivalue;
              if (j > 31 || j < 0) {
                error(
                  node,
                  "During the compile-time evaluation of shift-left-logical, the shift amount was not between 0 and 31",
                );
              }
              const intConst = new IntConst();
              intConst.positionAt(node);
              intConst.ivalue = i << j;
              g.changed = true;
              return intConst;
            }
          }
          break;

        case Op.GREATER_GREATER:
          if (isIntConst(sendExpr.receiver)) {
            const i: number = (sendExpr.receiver as IntConst).ivalue;
            if (sendExpr.argList && isIntConst(sendExpr.argList.expr)) {
              const j: number = (sendExpr.argList.expr as IntConst).ivalue;
              if (j > 31 || j < 0) {
                error(
                  node,
                  "During the compile-time evaluation of shift-right-arithmetic, the shift amount was not between 0 and 31",
                );
              }
              const intConst = new IntConst();
              intConst.positionAt(node);
              intConst.ivalue = i >> j;
              g.changed = true;
              return intConst;
            }
          }
          break;

        case Op.GREATER_GREATER_GREATER:
          if (isIntConst(sendExpr.receiver)) {
            const i: number = (sendExpr.receiver as IntConst).ivalue;
            if (sendExpr.argList && isIntConst(sendExpr.argList.expr)) {
              const j: number = (sendExpr.argList.expr as IntConst).ivalue;
              if (j > 31 || j < 0) {
                error(
                  node,
                  "During the compile-time evaluation of shift-right-logical, the shift amount was not between 0 and 31",
                );
              }
              const intConst = new IntConst();
              intConst.positionAt(node);
              intConst.ivalue = (i >>> j) | 0;
              g.changed = true;
              return intConst;
            }
          }
          break;
      }
      return node;
    }

    case Op.SELF_EXPR: {
      const selfExpr = node as SelfExpr;
      return node;
    }

    case Op.SUPER_EXPR: {
      const superExpr = node as SuperExpr;
      return node;
    }

    case Op.FIELD_ACCESS: {
      const fieldAccess = node as FieldAccess;
      fieldAccess.expr = evalExprsIn(fieldAccess.expr) as Expression;
      return node;
    }

    case Op.ARRAY_ACCESS: {
      const arrayAccess = node as ArrayAccess;
      arrayAccess.arrayExpr = evalExprsIn(arrayAccess.arrayExpr) as Expression;
      arrayAccess.indexExpr = evalExprsIn(arrayAccess.indexExpr) as Expression;
      return node;
    }

    case Op.CONSTRUCTOR: {
      const constructor = node as Constructor;
      let x: AstNode = evalExprsIn(constructor.type);
      x = evalExprsIn(constructor.countValueList);
      x = evalExprsIn(constructor.fieldInits);
      return node;
    }

    case Op.CLOSURE_EXPR: {
      const closureExpr = node as ClosureExpr;
      // Skip this, since we'll x = evalExprsIn the function when we do header->closures...
      return node;
    }

    case Op.VARIABLE_EXPR: {
      const varExpr = node as VariableExpr;
      // If this variable names a constant, and that constant has a definition
      // which is a single value, then return that value...
      if (varExpr.myDef) {
        const constDecl = varExpr.myDef as ConstDecl;
        if (constDecl.op === Op.CONST_DECL && constDecl.expr.op) {
          if (
            constDecl.expr.op === Op.CHAR_CONST ||
            constDecl.expr.op === Op.INT_CONST ||
            constDecl.expr.op === Op.DOUBLE_CONST ||
            constDecl.expr.op === Op.BOOL_CONST ||
            constDecl.expr.op === Op.NULL_CONST ||
            constDecl.expr.op === Op.STRING_CONST
          ) {
            g.changed = true;
            return constDecl.expr;
          } else {
            // Otherwise, we must do nothing; perhaps it will be resolved on
            // a subsequent pass.
          }
        }
      }
      return node;
    }

    case Op.AS_PTR_TO_EXPR: {
      const asPtrToExpr = node as AsPtrToExpr;
      asPtrToExpr.expr = evalExprsIn(asPtrToExpr.expr) as Expression;
      const x: AstNode = evalExprsIn(asPtrToExpr.type);
      return node;
    }

    case Op.AS_INTEGER_EXPR: {
      const asIntegerExpr = node as AsIntegerExpr;
      asIntegerExpr.expr = evalExprsIn(asIntegerExpr.expr) as Expression;
      return node;
    }

    case Op.ARRAY_SIZE_EXPR: {
      const arraySizeExpr = node as ArraySizeExpr;
      arraySizeExpr.expr = evalExprsIn(arraySizeExpr.expr) as Expression;
      return node;
    }

    case Op.IS_INSTANCE_OF_EXPR: {
      const isInstanceOfExpr = node as IsInstanceOfExpr;
      isInstanceOfExpr.expr = evalExprsIn(isInstanceOfExpr.expr) as Expression;
      const x: AstNode = evalExprsIn(isInstanceOfExpr.type);
      return node;
    }

    case Op.IS_KIND_OF_EXPR: {
      const isKindOfExpr = node as IsKindOfExpr;
      isKindOfExpr.expr = evalExprsIn(isKindOfExpr.expr) as Expression;
      const x: AstNode = evalExprsIn(isKindOfExpr.type);
      return node;
    }

    case Op.SIZE_OF_EXPR: {
      const sizeOfExpr = node as SizeOfExpr;
      const x: AstNode = evalExprsIn(sizeOfExpr.type);
      const i: number = sizeInBytesOfWhole(sizeOfExpr.type, node, 0); // Want printing = 0
      // (If we have a problem, we'll print the error in checkTypes.)
      if (i >= 0) {
        const intConst = new IntConst();
        intConst.positionAt(node);
        intConst.ivalue = i;
        g.changed = true;
        return intConst;
      }
      return node;
    }

    case Op.DYNAMIC_CHECK: {
      const dynamicCheck = node as DynamicCheck;
      const x: AstNode = evalExprsIn(dynamicCheck.expr);
      return node;
    }

    case Op.ARGUMENT: {
      const arg = node as Argument;
      arg.expr = evalExprsIn(arg.expr) as Expression;
      const x: AstNode = evalExprsIn(arg.next);
      return node;
    }

    case Op.COUNT_VALUE: {
      const countValue = node as CountValue;
      countValue.count = evalExprsIn(countValue.count) as Expression;
      countValue.value = evalExprsIn(countValue.value) as Expression;
      const x: AstNode = evalExprsIn(countValue.next);
      return node;
    }

    case Op.FIELD_INIT: {
      const fieldInit = node as FieldInit;
      fieldInit.expr = evalExprsIn(fieldInit.expr) as Expression;
      const x: AstNode = evalExprsIn(fieldInit.next);
      return node;
    }

    default:
      programLogicError("Unkown op in evalExprsIn");
  }
}

// isIntConst (node) --> bool
//
// Returns true if we have an INT_CONST.  Return false if any problems.
//
export function isIntConst(node: AstNode): boolean {
  if (node && node.op === Op.INT_CONST) {
    return true;
  }
  return false;
}

// isCharConst (node) --> bool
//
// Returns true if we have an CHAR_CONST.  Return false if any problems.
//
export function isCharConst(node: AstNode): boolean {
  if (node && node.op === Op.CHAR_CONST) {
    return true;
  }
  return false;
}

// isBoolConst (node) --> bool
//
// Returns true if we have an BOOL_CONST.  Return false if any problems.
//
export function isBoolConst(node: AstNode): boolean {
  if (node && node.op === Op.BOOL_CONST) {
    return true;
  }
  return false;
}

// isDoubleConst (node) --> bool
//
// Returns true if we have an DOUBLE_CONST.  Return false if any problems.
//
export function isDoubleConst(node: AstNode): boolean {
  if (node && node.op === Op.DOUBLE_CONST) {
    return true;
  }
  return false;
}

// divide (a, b)
//
// This routine divides a by b to get a quotient and remainder, such that
//       a = b*quo + rem
// The quotient is rounded down, so the remainder has the same sign as b.
// If b=0 both are zero.
//
function divide(a: number, b: number): { quo: number; rem: number } {
  if (b === 0) return { quo: 0, rem: 0 };
  let quo = (a / b) | 0;
  let rem = (a % b) | 0;
  if (rem !== 0 && rem < 0 !== b < 0) {
    quo--;
    rem = rem + b;
  }
  return { quo, rem };
}

// truncateToInt (double) --> int
//
// This routine truncates toward zero.  Values that do not fit in an int
// become -2147483648, which is what the compiler produces on x86.
//
function truncateToInt(d: number): number {
  const i = Math.trunc(d);
  return i >= -2147483648 && i <= 2147483647 ? i | 0 : -2147483648;
}
