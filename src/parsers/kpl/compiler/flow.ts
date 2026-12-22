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
import { isVoidType } from "./typeQueries";

// fallsThru (node)
//
// This routine is passed a pointer to a fragment of the AST.  It walks
// walks this branch of the AST.
//
// If this branch is a statement, it returns TRUE if it might possibly fall through,
// and FALSE if it will never fall through.
//
// If this branch is not a statement, it doesn't really matter what we return;
// but we will return FALSE.
//
export function fallsThru(node: AstNode): number {
  let stmt: Statement;

  if (node === NULL) return 0;

  switch (node.op) {
    case Op.HEADER: {
      const header = node as Header;
      fallsThru(header.uses);
      fallsThru(header.consts);
      fallsThru(header.errors);
      fallsThru(header.globals);
      fallsThru(header.typeDefs);
      fallsThru(header.functionProtos);
      fallsThru(header.functions);
      fallsThru(header.closures);
      fallsThru(header.interfaces);
      fallsThru(header.classes);
      return 0;
    }

    //    case CODE:

    case Op.USES: {
      const uses = node as Uses;
      fallsThru(uses.renamings);
      fallsThru(uses.next);
      return 0;
    }

    case Op.RENAMING: {
      const renaming = node as Renaming;
      fallsThru(renaming.next);
      return 0;
    }

    case Op.INTERFACE: {
      const inter = node as Interface;
      fallsThru(inter.typeParms);
      fallsThru(inter.extends);
      fallsThru(inter.methodProtos);
      fallsThru(inter.next);
      return 0;
    }

    case Op.CLASS_DEF: {
      const cl = node as ClassDef;
      fallsThru(cl.typeParms);
      fallsThru(cl.implements);
      fallsThru(cl.superclass);
      fallsThru(cl.fields);
      fallsThru(cl.methodProtos);
      fallsThru(cl.methods);
      fallsThru(cl.next);
      return 0;
    }

    //    case BEHAVIOR:

    case Op.TYPE_DEF: {
      const typeDef = node as TypeDef;
      fallsThru(typeDef.type);
      fallsThru(typeDef.next);
      return 0;
    }

    case Op.CONST_DECL: {
      const constDecl = node as ConstDecl;
      fallsThru(constDecl.expr);
      fallsThru(constDecl.next);
      return 0;
    }

    case Op.ERROR_DECL: {
      const errorDecl = node as ErrorDecl;
      fallsThru(errorDecl.parmList);
      fallsThru(errorDecl.next);
      return 0;
    }

    case Op.FUNCTION_PROTO: {
      const functionProto = node as FunctionProto;
      fallsThru(functionProto.parmList);
      fallsThru(functionProto.retType);
      fallsThru(functionProto.next);
      return 0;
    }

    case Op.FUNCTION: {
      const fun = node as FunctionDef;
      fallsThru(fun.parmList);
      fallsThru(fun.retType);
      fallsThru(fun.locals);
      const falls: number = fallsThruStmtList(fun.stmts);
      if (falls) {
        if (isVoidType(fun.retType)) {
          const returnStmt = new ReturnStmt();
          returnStmt.positionAt(fun);
          returnStmt.enclosingMethOrFunction = fun;
          if (fun.stmts) {
            for (stmt = fun.stmts; stmt.next; stmt = stmt.next) {}
            stmt.next = returnStmt;
            returnStmt.positionAt(stmt);
          } else {
            fun.stmts = returnStmt;
          }
        } else {
          error(
            fun,
            "Execution may fall through the bottom of this function; please add a RETURN statement (with return-expression)",
          );
        }
      }
      fallsThru(fun.next);
      return 0;
    }

    case Op.METHOD_PROTO: {
      const methodProto = node as MethodProto;
      fallsThru(methodProto.parmList);
      fallsThru(methodProto.retType);
      fallsThru(methodProto.next);
      return 0;
    }

    case Op.METHOD: {
      const meth = node as Method;
      fallsThru(meth.parmList);
      fallsThru(meth.retType);
      fallsThru(meth.locals);
      const falls: number = fallsThruStmtList(meth.stmts);
      if (falls) {
        if (isVoidType(meth.retType)) {
          const returnStmt = new ReturnStmt();
          returnStmt.positionAt(meth);
          returnStmt.enclosingMethOrFunction = meth;
          if (meth.stmts) {
            for (stmt = meth.stmts; stmt.next; stmt = stmt.next) {}
            stmt.next = returnStmt;
            returnStmt.positionAt(stmt);
          } else {
            meth.stmts = returnStmt;
          }
        } else {
          error(
            meth,
            "Execution may fall through the bottom of this method; please add a RETURN statement (with return-expression)",
          );
        }
      }
      fallsThru(meth.next);
      return 0;
    }

    case Op.TYPE_PARM: {
      const typeParm = node as TypeParm;
      fallsThru(typeParm.type);
      fallsThru(typeParm.next);
      return 0;
    }

    case Op.TYPE_ARG: {
      const typeArg = node as TypeArg;
      fallsThru(typeArg.type);
      fallsThru(typeArg.next);
      return 0;
    }

    case Op.CHAR_TYPE:
    case Op.INT_TYPE:
    case Op.DOUBLE_TYPE:
    case Op.BOOL_TYPE:
    case Op.VOID_TYPE:
    case Op.TYPE_OF_NULL_TYPE:
    case Op.ANY_TYPE:
      return 0;

    case Op.PTR_TYPE: {
      const pType = node as PtrType;
      fallsThru(pType.baseType);
      return 0;
    }

    case Op.ARRAY_TYPE: {
      const aType = node as ArrayType;
      fallsThru(aType.sizeExpr);
      fallsThru(aType.baseType);
      return 0;
    }

    case Op.RECORD_TYPE: {
      const rType = node as RecordType;
      fallsThru(rType.fields);
      return 0;
    }

    case Op.FUNCTION_TYPE: {
      const fType = node as FunctionType;
      fallsThru(fType.parmTypes);
      fallsThru(fType.retType);
      return 0;
    }

    case Op.NAMED_TYPE: {
      const nType = node as NamedType;
      fallsThru(nType.typeArgs);
      return 0;
    }

    case Op.IF_STMT: {
      const ifStmt = node as IfStmt;
      fallsThru(ifStmt.expr);
      const falls: number = fallsThruStmtList(ifStmt.thenStmts);
      const falls2: number = fallsThruStmtList(ifStmt.elseStmts);
      return falls || falls2;
    }

    case Op.ASSIGN_STMT: {
      const assignStmt = node as AssignStmt;
      fallsThru(assignStmt.lvalue);
      fallsThru(assignStmt.expr);
      return 1;
    }

    case Op.CALL_STMT: {
      const callStmt = node as CallStmt;
      fallsThru(callStmt.expr);
      return 1;
    }

    case Op.SEND_STMT: {
      const sendStmt = node as SendStmt;
      fallsThru(sendStmt.expr);
      return 1;
    }

    case Op.WHILE_STMT: {
      const whileStmt = node as WhileStmt;
      fallsThru(whileStmt.expr);
      const falls: number = fallsThruStmtList(whileStmt.stmts);
      if (!falls && !whileStmt.containsAnyContinues) {
        error(
          whileStmt,
          "Execution can never reach the bottom of the loop body; therefore this loop will not iterate",
        );
      }
      if (
        whileStmt.expr &&
        whileStmt.expr.op === Op.BOOL_CONST &&
        (whileStmt.expr as BoolConst).ivalue === 1 &&
        !whileStmt.containsAnyBreaks
      ) {
        return 0;
      }
      return 1;
    }

    case Op.DO_STMT: {
      const doStmt = node as DoStmt;
      const falls: number = fallsThruStmtList(doStmt.stmts);
      fallsThru(doStmt.expr);
      if (!falls && !doStmt.containsAnyContinues) {
        error(
          doStmt,
          "Execution can never reach the bottom of the loop body; therefore this loop will not iterate",
        );
      }
      return 1;
    }

    case Op.BREAK_STMT:
      return 0;

    case Op.CONTINUE_STMT:
      return 0;

    case Op.RETURN_STMT: {
      const returnStmt = node as ReturnStmt;
      fallsThru(returnStmt.expr);
      return 0;
    }

    case Op.FOR_STMT: {
      const forStmt = node as ForStmt;
      fallsThru(forStmt.lvalue);
      fallsThru(forStmt.expr1);
      fallsThru(forStmt.expr2);
      fallsThru(forStmt.expr3);
      const falls: number = fallsThruStmtList(forStmt.stmts);
      if (!falls && !forStmt.containsAnyContinues) {
        error(
          forStmt,
          "Execution can never reach the bottom of the loop body; therefore this loop will not iterate",
        );
      }
      return 1;
    }

    case Op.SWITCH_STMT: {
      const switchStmt = node as SwitchStmt;
      fallsThru(switchStmt.expr);
      let falls: number = 0;
      for (let cas: Case = switchStmt.caseList; cas; cas = cas.next) {
        fallsThru(cas.expr);
        falls = fallsThruStmtList(cas.stmts);
      }
      if (switchStmt.defaultIncluded) {
        falls = fallsThruStmtList(switchStmt.defaultStmts);
      }
      return falls || switchStmt.containsAnyBreaks;
    }

    case Op.TRY_STMT: {
      const tryStmt = node as TryStmt;
      let falls: number = fallsThruStmtList(tryStmt.stmts);
      for (let cat: Catch = tryStmt.catchList; cat; cat = cat.next) {
        fallsThru(cat.parmList);
        falls = falls || fallsThruStmtList(cat.stmts);
      }
      return falls;
    }

    case Op.THROW_STMT: {
      const throwStmt = node as ThrowStmt;
      fallsThru(throwStmt.argList);
      return 0;
    }

    case Op.FREE_STMT: {
      const freeStmt = node as FreeStmt;
      fallsThru(freeStmt.expr);
      return 1;
    }

    case Op.DEBUG_STMT: {
      const debugStmt = node as DebugStmt;
      return 1;
    }

    case Op.CASE:
      programLogicError("FallsThru: CASEs done in SWITCH");
      return 0;

    case Op.CATCH:
      programLogicError("FallsThru: CATCHes done in TRY");
      return 0;

    case Op.GLOBAL: {
      const global = node as Global;
      fallsThru(global.type);
      fallsThru(global.initExpr);
      fallsThru(global.next);
      return 0;
    }

    case Op.LOCAL: {
      const local = node as Local;
      fallsThru(local.type);
      fallsThru(local.initExpr);
      fallsThru(local.next);
      return 0;
    }

    case Op.PARAMETER: {
      const parm = node as Parameter;
      fallsThru(parm.type);
      fallsThru(parm.next);
      return 0;
    }

    case Op.CLASS_FIELD: {
      const classField = node as ClassField;
      fallsThru(classField.type);
      fallsThru(classField.next);
      return 0;
    }

    case Op.RECORD_FIELD: {
      const recordField = node as RecordField;
      fallsThru(recordField.type);
      fallsThru(recordField.next);
      return 0;
    }

    case Op.INT_CONST:
    case Op.DOUBLE_CONST:
    case Op.CHAR_CONST:
    case Op.STRING_CONST:
    case Op.BOOL_CONST:
    case Op.NULL_CONST:
      return 0;

    case Op.CALL_EXPR: {
      const callExpr = node as CallExpr;
      fallsThru(callExpr.argList);
      return 0;
    }

    case Op.SEND_EXPR: {
      const sendExpr = node as SendExpr;
      fallsThru(sendExpr.receiver);
      fallsThru(sendExpr.argList);
      return 0;
    }

    case Op.SELF_EXPR:
      return 0;

    case Op.SUPER_EXPR:
      return 0;

    case Op.FIELD_ACCESS: {
      const fieldAccess = node as FieldAccess;
      fallsThru(fieldAccess.expr);
      return 0;
    }

    case Op.ARRAY_ACCESS: {
      const arrayAccess = node as ArrayAccess;
      fallsThru(arrayAccess.arrayExpr);
      fallsThru(arrayAccess.indexExpr);
      return 0;
    }

    case Op.CONSTRUCTOR: {
      const constructor = node as Constructor;
      fallsThru(constructor.type);
      fallsThru(constructor.countValueList);
      fallsThru(constructor.fieldInits);
      return 0;
    }

    case Op.CLOSURE_EXPR:
      // Skip this, since we'll fallsThru any functions when we do header->closures...
      return 0;

    case Op.VARIABLE_EXPR:
      return 0;

    case Op.AS_PTR_TO_EXPR: {
      const asPtrToExpr = node as AsPtrToExpr;
      fallsThru(asPtrToExpr.expr);
      fallsThru(asPtrToExpr.type);
      return 0;
    }

    case Op.AS_INTEGER_EXPR: {
      const asIntegerExpr = node as AsIntegerExpr;
      fallsThru(asIntegerExpr.expr);
      return 0;
    }

    case Op.ARRAY_SIZE_EXPR: {
      const arraySizeExpr = node as ArraySizeExpr;
      fallsThru(arraySizeExpr.expr);
      return 0;
    }

    case Op.IS_INSTANCE_OF_EXPR: {
      const isInstanceOfExpr = node as IsInstanceOfExpr;
      fallsThru(isInstanceOfExpr.expr);
      fallsThru(isInstanceOfExpr.type);
      return 0;
    }

    case Op.IS_KIND_OF_EXPR: {
      const isKindOfExpr = node as IsKindOfExpr;
      fallsThru(isKindOfExpr.expr);
      fallsThru(isKindOfExpr.type);
      return 0;
    }

    case Op.SIZE_OF_EXPR: {
      const sizeOfExpr = node as SizeOfExpr;
      fallsThru(sizeOfExpr.type);
      return 0;
    }

    case Op.DYNAMIC_CHECK: {
      const dynamicCheck = node as DynamicCheck;
      fallsThru(dynamicCheck.expr);
      return 0;
    }

    case Op.ARGUMENT: {
      const arg = node as Argument;
      fallsThru(arg.expr);
      fallsThru(arg.next);
      return 0;
    }

    case Op.COUNT_VALUE: {
      const countValue = node as CountValue;
      fallsThru(countValue.count);
      fallsThru(countValue.value);
      fallsThru(countValue.next);
      return 0;
    }

    case Op.FIELD_INIT: {
      const fieldInit = node as FieldInit;
      fallsThru(fieldInit.expr);
      fallsThru(fieldInit.next);
      return 0;
    }

    default:
      programLogicError("Unkown op in fallsThru");
  }
}

// fallsThruStmtList (stmtList) --> bool
//
// Go through all the statements in the given statement list and make sure
// that there are no unreachable statements.  Return TRUE if execution can
// fall out the bottom of the statement list, and FALSE otherwise.
//
export function fallsThruStmtList(stmtList: Statement): number {
  let falls: number = 1;

  for (let stmt: Statement = stmtList; stmt !== NULL; stmt = stmt.next) {
    falls = fallsThru(stmt);
    if (!falls && stmt.next !== NULL) {
      error(
        stmt.next,
        "This statement is unreachable (dead code) and will never be executed",
      );
      falls = 1;
    }
  }
  return falls;
}
