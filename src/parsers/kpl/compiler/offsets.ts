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

import { error, error2, programLogicError } from "./reporting";
import { Mapping } from "./mapping";
import { g } from "./state";
import { NULL, Op } from "./symbols";
import {
  AstNode,
  Header,
  Uses,
  Renaming,
  Interface,
  ClassDef,
  TypeDef,
  ConstDecl,
  ErrorDecl,
  FunctionProto,
  MethodProto,
  FunctionDef,
  Method,
  TypeParm,
  TypeArg,
  Type,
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
  IntConst,
  CallExpr,
  SendExpr,
  FieldAccess,
  ArrayAccess,
  Constructor,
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
import { evalExprsIn } from "./evalExprs";
import { isVoidType } from "./typeQueries";

/**
 * Folds constant expressions, and lays out the classes, records, and
 * parameters.  Sizes depend on expressions and expressions on sizes, as in:
 *
 *     const MAX = 1000
 *     type T1 = array [MAX+1] of char
 *     const SIZ = (sizeOf T1) - 4
 *     type T2 = array [SIZ] of int
 *
 * So this makes passes until nothing changes, and then one more that reports
 * what is still unknown.
 */
export function assignOffsetsAndEvalExprs(hdr: Header): void {
  g.changed = true;
  while (g.changed) {
    g.changed = false;
    assignOffsets2(hdr, 0);
    evalExprsIn(hdr);
  }

  assignOffsets2(hdr, 1);
}

/**
 * One pass over the sizes and offsets.  Sets "changed" if it found any, and
 * reports errors only if "wantPrinting" is set.  Locals get no offsets here,
 * since "checkTypes" may still add temporaries.
 */
export function assignOffsets2(node: AstNode, wantPrinting: number): void {
  if (node === NULL) return;

  switch (node.op) {
    case Op.HEADER: {
      const header = node as Header;
      assignOffsets2(header.uses, wantPrinting);
      assignOffsets2(header.consts, wantPrinting);
      assignOffsets2(header.errors, wantPrinting);
      assignOffsets2(header.globals, wantPrinting);
      for (
        let global: Global = header.globals;
        global;
        global = global.next as Global
      ) {
        global.sizeInBytes = sizeInBytesOfWhole(
          global.type,
          global,
          wantPrinting
        );
      }
      assignOffsets2(header.typeDefs, wantPrinting);
      assignOffsets2(header.functionProtos, wantPrinting);
      assignOffsets2(header.functions, wantPrinting);
      assignOffsets2(header.closures, wantPrinting);
      assignOffsets2(header.interfaces, wantPrinting);
      assignOffsets2(header.classes, wantPrinting);
      return;
    }

    case Op.USES: {
      const uses = node as Uses;
      assignOffsets2(uses.renamings, wantPrinting);
      assignOffsets2(uses.next, wantPrinting);
      return;
    }

    case Op.RENAMING: {
      const renaming = node as Renaming;
      assignOffsets2(renaming.next, wantPrinting);
      return;
    }

    case Op.INTERFACE: {
      const inter = node as Interface;
      assignOffsets2(inter.typeParms, wantPrinting);
      assignOffsets2(inter.extends, wantPrinting);
      assignOffsets2(inter.methodProtos, wantPrinting);
      assignOffsets2(inter.next, wantPrinting);
      return;
    }

    case Op.CLASS_DEF: {
      const cl = node as ClassDef;

      assignOffsetsInClass(cl, wantPrinting);

      assignOffsets2(cl.typeParms, wantPrinting);
      assignOffsets2(cl.implements, wantPrinting);
      assignOffsets2(cl.superclass, wantPrinting);
      assignOffsets2(cl.fields, wantPrinting);
      assignOffsets2(cl.methodProtos, wantPrinting);
      assignOffsets2(cl.methods, wantPrinting);
      assignOffsets2(cl.next, wantPrinting);
      return;
    }

    case Op.TYPE_DEF: {
      const typeDef = node as TypeDef;
      assignOffsets2(typeDef.type, wantPrinting);
      assignOffsets2(typeDef.next, wantPrinting);
      return;
    }

    case Op.CONST_DECL: {
      const constDecl = node as ConstDecl;
      assignOffsets2(constDecl.expr, wantPrinting);
      assignOffsets2(constDecl.next, wantPrinting);
      return;
    }

    case Op.ERROR_DECL: {
      const errorDecl = node as ErrorDecl;
      assignOffsets2(errorDecl.parmList, wantPrinting);
      assignOffsets2(errorDecl.next, wantPrinting);
      errorDecl.totalParmSize = assignOffsetsInParmList(
        errorDecl.parmList,
        wantPrinting,
        8
      );

      return;
    }

    case Op.FUNCTION_PROTO: {
      const functionProto = node as FunctionProto;
      assignOffsets2(functionProto.parmList, wantPrinting);
      functionProto.totalParmSize = assignOffsetsInParmList(
        functionProto.parmList,
        wantPrinting,
        8
      );
      assignOffsets2(functionProto.retType, wantPrinting);
      assignOffsets2(functionProto.next, wantPrinting);
      return;
    }

    case Op.FUNCTION: {
      const fun = node as FunctionDef;
      assignOffsets2(fun.parmList, wantPrinting);

      fun.totalParmSize = assignOffsetsInParmList(
        fun.parmList,
        wantPrinting,
        8
      );

      assignOffsets2(fun.retType, wantPrinting);
      assignOffsets2(fun.locals, wantPrinting);
      assignOffsets2(fun.stmts, wantPrinting);
      assignOffsets2(fun.next, wantPrinting);
      return;
    }

    case Op.METHOD_PROTO: {
      const methodProto = node as MethodProto;
      assignOffsets2(methodProto.parmList, wantPrinting);

      methodProto.totalParmSize =
        4 + // space for the receiver
        assignOffsetsInParmList(methodProto.parmList, wantPrinting, 12);
      assignOffsets2(methodProto.retType, wantPrinting);
      assignOffsets2(methodProto.next, wantPrinting);
      return;
    }

    case Op.METHOD: {
      const meth = node as Method;
      assignOffsets2(meth.parmList, wantPrinting);

      meth.totalParmSize =
        4 + // space for the receiver
        assignOffsetsInParmList(meth.parmList, wantPrinting, 12);

      assignOffsets2(meth.retType, wantPrinting);
      assignOffsets2(meth.locals, wantPrinting);
      assignOffsets2(meth.stmts, wantPrinting);
      assignOffsets2(meth.next, wantPrinting);
      return;
    }

    case Op.TYPE_PARM: {
      const typeParm = node as TypeParm;
      assignOffsets2(typeParm.type, wantPrinting);
      assignOffsets2(typeParm.next, wantPrinting);
      return;
    }

    case Op.TYPE_ARG: {
      const typeArg = node as TypeArg;
      assignOffsets2(typeArg.type, wantPrinting);
      assignOffsets2(typeArg.next, wantPrinting);
      return;
    }

    case Op.CHAR_TYPE:
      return;

    case Op.INT_TYPE:
      return;

    case Op.DOUBLE_TYPE:
      return;

    case Op.BOOL_TYPE:
      return;

    case Op.VOID_TYPE:
      return;

    case Op.TYPE_OF_NULL_TYPE:
      return;

    case Op.ANY_TYPE:
      return;

    case Op.PTR_TYPE: {
      const pType = node as PtrType;
      assignOffsets2(pType.baseType, wantPrinting);
      return;
    }

    case Op.ARRAY_TYPE: {
      const aType = node as ArrayType;
      assignOffsets2(aType.sizeExpr, wantPrinting);
      assignOffsets2(aType.baseType, wantPrinting);
      if (aType.sizeInBytes < 0) {
        aType.sizeInBytes = sizeInBytesOfWhole(aType, node, 0); // wantPrinting = 0
        aType.sizeOfElements = sizeInBytesOfWhole(aType.baseType, node, 0);
      }
      sizeInBytesOfWhole(aType.baseType, aType.baseType, wantPrinting);
      return;
    }

    case Op.RECORD_TYPE: {
      const rType = node as RecordType;

      assignOffsetsInRecord(rType, wantPrinting);

      assignOffsets2(rType.fields, wantPrinting);
      return;
    }

    case Op.FUNCTION_TYPE: {
      const fType = node as FunctionType;
      assignOffsets2(fType.parmTypes, wantPrinting);
      assignOffsets2(fType.retType, wantPrinting);
      return;
    }

    case Op.NAMED_TYPE: {
      const nType = node as NamedType;
      assignOffsets2(nType.typeArgs, wantPrinting);
      return;
    }

    case Op.IF_STMT: {
      const ifStmt = node as IfStmt;
      assignOffsets2(ifStmt.expr, wantPrinting);
      assignOffsets2(ifStmt.thenStmts, wantPrinting);
      assignOffsets2(ifStmt.elseStmts, wantPrinting);
      assignOffsets2(ifStmt.next, wantPrinting);
      return;
    }

    case Op.ASSIGN_STMT: {
      const assignStmt = node as AssignStmt;
      assignOffsets2(assignStmt.lvalue, wantPrinting);
      assignOffsets2(assignStmt.expr, wantPrinting);
      assignOffsets2(assignStmt.next, wantPrinting);
      return;
    }

    case Op.CALL_STMT: {
      const callStmt = node as CallStmt;
      assignOffsets2(callStmt.expr, wantPrinting);
      assignOffsets2(callStmt.next, wantPrinting);
      return;
    }

    case Op.SEND_STMT: {
      const sendStmt = node as SendStmt;
      assignOffsets2(sendStmt.expr, wantPrinting);
      assignOffsets2(sendStmt.next, wantPrinting);
      return;
    }

    case Op.WHILE_STMT: {
      const whileStmt = node as WhileStmt;
      assignOffsets2(whileStmt.expr, wantPrinting);
      assignOffsets2(whileStmt.stmts, wantPrinting);
      assignOffsets2(whileStmt.next, wantPrinting);
      return;
    }

    case Op.DO_STMT: {
      const doStmt = node as DoStmt;
      assignOffsets2(doStmt.stmts, wantPrinting);
      assignOffsets2(doStmt.expr, wantPrinting);
      assignOffsets2(doStmt.next, wantPrinting);
      return;
    }

    case Op.BREAK_STMT: {
      const breakStmt = node as BreakStmt;
      assignOffsets2(breakStmt.next, wantPrinting);
      return;
    }

    case Op.CONTINUE_STMT: {
      const continueStmt = node as ContinueStmt;
      assignOffsets2(continueStmt.next, wantPrinting);
      return;
    }

    case Op.RETURN_STMT: {
      const returnStmt = node as ReturnStmt;
      assignOffsets2(returnStmt.expr, wantPrinting);
      assignOffsets2(returnStmt.next, wantPrinting);
      return;
    }

    case Op.FOR_STMT: {
      const forStmt = node as ForStmt;
      assignOffsets2(forStmt.lvalue, wantPrinting);
      assignOffsets2(forStmt.expr1, wantPrinting);
      assignOffsets2(forStmt.expr2, wantPrinting);
      assignOffsets2(forStmt.expr3, wantPrinting);
      assignOffsets2(forStmt.stmts, wantPrinting);
      assignOffsets2(forStmt.next, wantPrinting);
      return;
    }

    case Op.SWITCH_STMT: {
      const switchStmt = node as SwitchStmt;
      assignOffsets2(switchStmt.expr, wantPrinting);
      assignOffsets2(switchStmt.caseList, wantPrinting);
      assignOffsets2(switchStmt.defaultStmts, wantPrinting);
      assignOffsets2(switchStmt.next, wantPrinting);
      return;
    }

    case Op.TRY_STMT: {
      const tryStmt = node as TryStmt;
      assignOffsets2(tryStmt.stmts, wantPrinting);
      assignOffsets2(tryStmt.catchList, wantPrinting);
      assignOffsets2(tryStmt.next, wantPrinting);
      return;
    }

    case Op.THROW_STMT: {
      const throwStmt = node as ThrowStmt;
      assignOffsets2(throwStmt.argList, wantPrinting);
      assignOffsets2(throwStmt.next, wantPrinting);
      return;
    }

    case Op.FREE_STMT: {
      const freeStmt = node as FreeStmt;
      assignOffsets2(freeStmt.expr, wantPrinting);
      assignOffsets2(freeStmt.next, wantPrinting);
      return;
    }

    case Op.DEBUG_STMT: {
      const debugStmt = node as DebugStmt;
      assignOffsets2(debugStmt.next, wantPrinting);
      return;
    }

    case Op.CASE: {
      const cas = node as Case;
      assignOffsets2(cas.expr, wantPrinting);
      assignOffsets2(cas.stmts, wantPrinting);
      assignOffsets2(cas.next, wantPrinting);
      return;
    }

    case Op.CATCH: {
      const cat = node as Catch;
      assignOffsets2(cat.parmList, wantPrinting);

      assignOffsetsInParmList(cat.parmList, wantPrinting, 0);

      assignOffsets2(cat.stmts, wantPrinting);
      assignOffsets2(cat.next, wantPrinting);
      return;
    }

    case Op.GLOBAL: {
      const global = node as Global;
      assignOffsets2(global.type, wantPrinting);
      assignOffsets2(global.initExpr, wantPrinting);
      assignOffsets2(global.next, wantPrinting);
      return;
    }

    case Op.LOCAL: {
      const local = node as Local;
      assignOffsets2(local.type, wantPrinting);
      assignOffsets2(local.initExpr, wantPrinting);
      assignOffsets2(local.next, wantPrinting);
      return;
    }

    case Op.PARAMETER: {
      const parm = node as Parameter;
      assignOffsets2(parm.type, wantPrinting);
      assignOffsets2(parm.next, wantPrinting);
      return;
    }

    case Op.CLASS_FIELD: {
      const classField = node as ClassField;
      assignOffsets2(classField.type, wantPrinting);
      assignOffsets2(classField.next, wantPrinting);
      return;
    }

    case Op.RECORD_FIELD: {
      const recordField = node as RecordField;
      assignOffsets2(recordField.type, wantPrinting);
      assignOffsets2(recordField.next, wantPrinting);
      return;
    }

    case Op.INT_CONST:
      return;

    case Op.DOUBLE_CONST:
      return;

    case Op.CHAR_CONST:
      return;

    case Op.STRING_CONST:
      return;

    case Op.BOOL_CONST:
      return;

    case Op.NULL_CONST:
      return;

    case Op.CALL_EXPR: {
      const callExpr = node as CallExpr;
      assignOffsets2(callExpr.argList, wantPrinting);
      return;
    }

    case Op.SEND_EXPR: {
      const sendExpr = node as SendExpr;
      assignOffsets2(sendExpr.receiver, wantPrinting);
      assignOffsets2(sendExpr.argList, wantPrinting);
      return;
    }

    case Op.SELF_EXPR: {
      return;
    }

    case Op.SUPER_EXPR: {
      return;
    }

    case Op.FIELD_ACCESS: {
      const fieldAccess = node as FieldAccess;
      assignOffsets2(fieldAccess.expr, wantPrinting);
      return;
    }

    case Op.ARRAY_ACCESS: {
      const arrayAccess = node as ArrayAccess;
      assignOffsets2(arrayAccess.arrayExpr, wantPrinting);
      assignOffsets2(arrayAccess.indexExpr, wantPrinting);
      return;
    }

    case Op.CONSTRUCTOR: {
      const constructor = node as Constructor;
      assignOffsets2(constructor.type, wantPrinting);
      assignOffsets2(constructor.countValueList, wantPrinting);
      assignOffsets2(constructor.fieldInits, wantPrinting);
      return;
    }

    case Op.CLOSURE_EXPR: {
      // Its function is in "header.closures".
      return;
    }

    case Op.VARIABLE_EXPR:
      return;

    case Op.AS_PTR_TO_EXPR: {
      const asPtrToExpr = node as AsPtrToExpr;
      assignOffsets2(asPtrToExpr.expr, wantPrinting);
      assignOffsets2(asPtrToExpr.type, wantPrinting);
      return;
    }

    case Op.AS_INTEGER_EXPR: {
      const asIntegerExpr = node as AsIntegerExpr;
      assignOffsets2(asIntegerExpr.expr, wantPrinting);
      return;
    }

    case Op.ARRAY_SIZE_EXPR: {
      const arraySizeExpr = node as ArraySizeExpr;
      assignOffsets2(arraySizeExpr.expr, wantPrinting);
      return;
    }

    case Op.IS_INSTANCE_OF_EXPR: {
      const isInstanceOfExpr = node as IsInstanceOfExpr;
      assignOffsets2(isInstanceOfExpr.expr, wantPrinting);
      assignOffsets2(isInstanceOfExpr.type, wantPrinting);
      return;
    }

    case Op.IS_KIND_OF_EXPR: {
      const isKindOfExpr = node as IsKindOfExpr;
      assignOffsets2(isKindOfExpr.expr, wantPrinting);
      assignOffsets2(isKindOfExpr.type, wantPrinting);
      return;
    }

    case Op.SIZE_OF_EXPR: {
      const sizeOfExpr = node as SizeOfExpr;
      assignOffsets2(sizeOfExpr.type, wantPrinting);
      return;
    }

    case Op.ARGUMENT: {
      const arg = node as Argument;
      assignOffsets2(arg.expr, wantPrinting);
      assignOffsets2(arg.next, wantPrinting);
      return;
    }

    case Op.COUNT_VALUE: {
      const countValue = node as CountValue;
      assignOffsets2(countValue.count, wantPrinting);
      assignOffsets2(countValue.value, wantPrinting);
      assignOffsets2(countValue.next, wantPrinting);
      return;
    }

    case Op.FIELD_INIT: {
      const fieldInit = node as FieldInit;
      assignOffsets2(fieldInit.expr, wantPrinting);
      assignOffsets2(fieldInit.next, wantPrinting);
      return;
    }

    default:
      programLogicError("Unkown op in assignOffsets2");
  }
}

export function assignOffsetsInClass(cl: ClassDef, wantPrinting: number): void {
  // The class pointer is at offset 0.
  const STARTING_CLASS_OFFSET = 4;

  if (wantPrinting && cl.sizeInBytes < 0) {
    error(cl, "I am unable to determine the size of this class");
  }

  if (cl.sizeInBytes !== -1) return;

  let nextOffset: number = STARTING_CLASS_OFFSET;

  for (
    let classField: ClassField = cl.fields;
    classField !== NULL;
    classField = classField.next as ClassField
  ) {
    if (needsAlignment(classField.type)) {
      const padding: number = 3 - ((nextOffset + 3) % 4);
      nextOffset += padding;
    }

    classField.offset = nextOffset;
    const incr: number = sizeInBytesOfWhole(
      classField.type,
      classField,
      wantPrinting
    );
    classField.sizeInBytes = incr;
    if (incr < 0) {
      nextOffset = -1;
      break;
    }
    nextOffset = (nextOffset + incr) | 0;
  }

  if (nextOffset >= 0) {
    const padding: number = 3 - ((nextOffset + 3) % 4);
    nextOffset += padding;
    cl.sizeInBytes = nextOffset;
    g.changed = true;
  }
}

export function assignOffsetsInRecord(
  recordType: RecordType,
  wantPrinting: number
): void {
  const STARTING_RECORD_OFFSET = 0;

  if (wantPrinting && recordType.sizeInBytes < 0) {
    error(recordType, "I am unable to determine the size of this record");
  }

  if (wantPrinting && recordType.fieldMapping === NULL) {
    recordType.fieldMapping = new Mapping<string, RecordField>(NULL);
    for (
      let recordField: RecordField = recordType.fields;
      recordField !== NULL;
      recordField = recordField.next as RecordField
    ) {
      const def: AstNode = recordType.fieldMapping.find(recordField.id);
      if (def) {
        error(recordField, "Each field name must be different");
      } else {
        recordType.fieldMapping.enter(recordField.id, recordField);
      }
    }
  }

  let nextOffset: number = STARTING_RECORD_OFFSET;

  if (recordType.sizeInBytes !== -1) return;

  for (
    let recordField: RecordField = recordType.fields;
    recordField !== NULL;
    recordField = recordField.next as RecordField
  ) {
    if (needsAlignment(recordField.type)) {
      const padding: number = 3 - ((nextOffset + 3) % 4);
      nextOffset += padding;
    }

    recordField.offset = nextOffset;
    const incr: number = sizeInBytesOfWhole(
      recordField.type,
      recordField,
      wantPrinting
    );
    recordField.sizeInBytes = incr;
    if (incr < 0) {
      nextOffset = -1;
      break;
    }
    nextOffset = (nextOffset + incr) | 0;
  }

  if (nextOffset >= 0) {
    const padding: number = 3 - ((nextOffset + 3) % 4);
    nextOffset += padding;
    recordType.sizeInBytes = nextOffset;
    g.changed = true;
  }
}

/**
 * Returns the total size of the parameters, including padding.  The parameters
 * of a function start at offset 8; those of a method at 12, after the receiver.
 */
export function assignOffsetsInParmList(
  parmList: Parameter,
  wantPrinting: number,
  startingOffset: number
): number {
  let nextOffset: number = startingOffset;

  for (
    let parm: Parameter = parmList;
    parm !== NULL;
    parm = parm.next as Parameter
  ) {
    if (needsAlignment(parm.type)) {
      const padding: number = 3 - ((nextOffset + 3) % 4);
      nextOffset += padding;
    }

    const incr: number = sizeInBytesOfWhole(parm.type, parm, wantPrinting);
    if (parm.offset !== nextOffset) {
      if (incr < 0) {
        if (wantPrinting) {
          // Needed where a type contains itself.
          error(parm, "Unable to determine the size of this parameter");
        }
        nextOffset = -1;
        break;
      }
      parm.offset = nextOffset;
      parm.sizeInBytes = incr;
      g.changed = true;
    }

    nextOffset = (nextOffset + incr) | 0;
  }

  if (nextOffset >= 0) {
    const padding: number = 3 - ((nextOffset + 3) % 4);
    nextOffset += padding;
  }
  return nextOffset - startingOffset;
}

/**
 * Sets "totalParmSize" to the space needed to call such a function: the size of
 * its parameters or of its result, whichever is greater.
 */
export function setParmSizeInFunctionType(fType: FunctionType): void {
  let nextOffset: number = 0;

  let incr: number;

  // The same as for a function; see "assignOffsetsInParmList".
  const STARTING_FUNCTION_OFFSET = 8;

  if (fType.totalParmSize >= 0) return;

  for (let parm: TypeArg = fType.parmTypes; parm !== NULL; parm = parm.next) {
    if (needsAlignment(parm.type)) {
      const padding: number = 3 - ((nextOffset + 3) % 4);
      nextOffset += padding;
    }

    incr = sizeInBytesOfWhole(parm.type, parm, 1); // wantPrinting = 1
    if (incr < 0) {
      return;
    }

    parm.offset = nextOffset + STARTING_FUNCTION_OFFSET;
    parm.sizeInBytes = incr;

    nextOffset = (nextOffset + incr) | 0;
  }

  const padding: number = 3 - ((nextOffset + 3) % 4);
  nextOffset += padding;

  if (isVoidType(fType.retType)) {
    incr = 0;
    fType.retSize = -1;
  } else {
    incr = sizeInBytesOfWhole(fType.retType, fType.retType, 1); // wantPrinting = 1
    fType.retSize = incr;
    if (incr < 0) {
      incr = 0;
    } else {
      if (incr < 4) {
        incr = 4;
      }
    }
  }

  if (nextOffset > incr) {
    fType.totalParmSize = nextOffset;
  } else {
    fType.totalParmSize = incr;
  }

  return;
}

/** Whether variables of this type must start at a multiple of 4. */
export function needsAlignment(type: Type): number {
  const node: AstNode = getTypeDef(type);
  if (node === NULL) return 0;
  switch (node.op) {
    case Op.CHAR_TYPE:
      return 0;
    case Op.INT_TYPE:
      return 1;
    case Op.DOUBLE_TYPE:
      return 1;
    case Op.BOOL_TYPE:
      return 0;
    case Op.VOID_TYPE:
      return 0;
    case Op.TYPE_OF_NULL_TYPE:
      return 1;
    case Op.ANY_TYPE:
      return 1;
    case Op.PTR_TYPE:
      return 1;
    case Op.ARRAY_TYPE:
      return 1;
    case Op.RECORD_TYPE:
      return 1;
    case Op.FUNCTION_TYPE:
      return 1;
    case Op.CLASS_DEF:
      return 1;
    case Op.INTERFACE:
      return 1;
    case Op.TYPE_PARM:
      return 1;
    default:
      programLogicError("Unknown op in needsAlignment");
      return 0;
  }
}

/**
 * The definition of a class, interface, or type parameter if the type is the
 * name of one, and otherwise the type itself, without typedef names.  NULL
 * after an error.
 */
export function getTypeDef(type: Type): AstNode {
  if (type === NULL) return NULL;
  if (type.op !== Op.NAMED_TYPE) return type;
  const def: AstNode = (type as NamedType).myDef;
  if (def === NULL) return NULL;

  switch (def.op) {
    case Op.INTERFACE:
    case Op.CLASS_DEF:
    case Op.TYPE_PARM:
      return def;
    case Op.TYPE_DEF:
      return getTypeDef((def as TypeDef).type);
    default:
      programLogicError("Unexpected op in getTypeDef");
  }
}

/**
 * The size of a variable of this type, or -1 if it is not known (yet), which is
 * reported only if "wantPrinting" is set.
 */
export function sizeInBytesOfWhole(
  type: Type,
  errNode: AstNode,
  wantPrinting: number
): number {
  const node: AstNode = getTypeDef(type);
  if (node === NULL) return -1;

  switch (node.op) {
    case Op.CHAR_TYPE:
      return 1;

    case Op.INT_TYPE:
      return 4;

    case Op.DOUBLE_TYPE:
      return 8;

    case Op.BOOL_TYPE:
      return 1;

    case Op.VOID_TYPE:
      if (wantPrinting) {
        error(
          errNode,
          "You may not have a variable with type 'void' since it has no specific size (Perhaps you can use a 'ptr to void'...)"
        );
      }
      return -1;

    case Op.TYPE_OF_NULL_TYPE:
      return 4;

    case Op.ANY_TYPE:
      if (wantPrinting) {
        error(
          errNode,
          "You may not have a variable with type 'anyType' since it has no specific size (Perhaps you can use a 'ptr to anyType'...)"
        );
      }
      return -1;

    case Op.PTR_TYPE:
      return 4;

    case Op.ARRAY_TYPE: {
      const arrayType = node as ArrayType;
      if (arrayType.sizeInBytes >= 0) {
        return arrayType.sizeInBytes;
      }
      if (g.recursionCounter++ > 100) {
        error(arrayType, "This type appears to be recursively defined");
        g.recursionCounter--;
        arrayType.sizeInBytes = 100; // arbitrary, to suppress other errors
        return -1;
      }
      const elementSize: number = sizeInBytesOfWhole(
        arrayType.baseType,
        errNode,
        wantPrinting
      );
      g.recursionCounter--;
      if (elementSize < 0) {
        if (wantPrinting) {
          error(
            errNode,
            "I am unable to determine the size of this variable (since I am unable to determine the size of the array elements)"
          );
        }
        return -1;
      }
      if (arrayType.sizeExpr === NULL) {
        if (wantPrinting) {
          error(
            errNode,
            "I am unable to determine the size of this variable since the number of array elements is unspecified; use something like 'array [100] of ...'"
          );
        }
        return -1;
      }
      const intConst = arrayType.sizeExpr as IntConst;
      if (intConst.op !== Op.INT_CONST) {
        if (wantPrinting) {
          error(
            errNode,
            "I am unable to determine the size of this variable since the number of array elements cannot be determined at compile time; try using a constant integer value"
          );
        }
        return -1;
      }
      let size: number = (Math.imul(intConst.ivalue, elementSize) + 4) | 0; // 4 bytes for the number of elements
      if (intConst.ivalue <= 0) {
        if (wantPrinting) {
          error(
            errNode,
            "The number of array elements must be greater than zero"
          );
        }
        return -1;
      }
      if (intConst.ivalue * elementSize + 4.0 > 2147483647.0) {
        if (wantPrinting) {
          error(errNode, "The size of this array exceeds 2147483647 bytes");
        }
        return -1;
      }
      const padding: number = 3 - ((size + 3) % 4);
      size += padding;
      arrayType.sizeInBytes = size;
      arrayType.sizeOfElements = elementSize;
      g.changed = true;
      return size;
    }

    case Op.RECORD_TYPE:
      if (wantPrinting && (node as RecordType).sizeInBytes === -1) {
        error(
          errNode,
          "I am unable to determine the size of this variable (since I am unable to determine the size of its RecordType)"
        );
      }
      return (node as RecordType).sizeInBytes;

    case Op.FUNCTION_TYPE:
      if (wantPrinting) {
        error(
          errNode,
          "You may not have a variable with type 'function' since it has no specific size (Perhaps you can use a 'ptr to function'...)"
        );
      }
      return -1;

    case Op.CLASS_DEF:
      if (wantPrinting && (node as ClassDef).sizeInBytes === -1) {
        error(
          errNode,
          "I am unable to determine the size of this variable (since I am unable to determine the size of its Class type)"
        );
      }
      return (node as ClassDef).sizeInBytes;

    case Op.INTERFACE:
      if (wantPrinting) {
        error(
          errNode,
          "You may not have a variable whose type is an interface since I cannot determine the size of the object (Perhaps you can use a ptr to it...)"
        );
      }
      return -1;

    case Op.TYPE_PARM:
      if ((node as TypeParm).fourByteRestricted) {
        return 4;
      } else {
        if (wantPrinting) {
          error(
            node,
            "This Type Parameter is used in way that requires its size to be known, but it cannot be known at compile-time"
          );
          error2(errNode, "Here is the place where the problem was noticed");
        }
        return -1;
      }

    default:
      programLogicError("Unknown op in sizeInBytesOfWhole");
      return -1;
  }
}
