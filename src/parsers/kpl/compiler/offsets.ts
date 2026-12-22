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
  SelfExpr,
  SuperExpr,
  FieldAccess,
  ArrayAccess,
  Constructor,
  ClosureExpr,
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

// assignOffsetsAndEvalExprs (hdr)
//
// This routine runs through all classes and assigns offsets
// to each class and record field and computes the size of each class object.
//
// This routine also evaluates all static expressions.
//
// This routine catches...
//    Errors related to problems evaluating static expressions (eg, 4/0)
//    Errors in determining the size of fields, locals, and parms
//    Errors in assigning offsets to fields, locals, and parms
//    Errors in determining the size of classes or records
//
// NOTE: We have a chicken-and-egg problem.  Sizes of types can depend on expressions
// and expressions can depend on the sizes of types.  Here is an example:
//        const MAX = 1000
//        type T1 = array [MAX+1] of char
//        const SIZ = (sizeOf T1) - 4
//        type T2 = array [SIZ] of int
// Therefore, we use an iterative approach, which keeps processing until there are
// no further changes.  Then, in a final pass, it prints errors.
//
export function assignOffsetsAndEvalExprs(hdr: Header): void {
  // Keep making passes until we are not making any progress.
  g.changed = true;
  while (g.changed) {
    g.changed = false;
    assignOffsets2(hdr, 0); // wantPrinting = false
    evalExprsIn(hdr);
  }

  // Make one more pass to print any errors.
  assignOffsets2(hdr, 1); // wantPrinting = true
}

// assignOffsets2 (node, wantPrinting)
//
// This routine visits all nodes.
//
// For each class, it attempts to assign offsets to each field and to compute the
// size of each class object.
//
// For each record, it attempts to assign offsets to each field and to compute the
// size of each record object.
//
// It also attempts to assign offsets to parameters and local variables.
//
// This routine is passed "wantPrinting".  If true, any errors are reported.
// If false, errors are not printed.
//
// This routine sets 'changed' if anything was changed.
//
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
          wantPrinting,
        );
      }
      assignOffsets2(header.typeDefs, wantPrinting);
      assignOffsets2(header.functionProtos, wantPrinting);
      assignOffsets2(header.functions, wantPrinting);
      assignOffsets2(header.closures, wantPrinting);
      assignOffsets2(header.interfaces, wantPrinting);
      assignOffsets2(header.classes, wantPrinting);
      // assignOffsets2 (header->next, wantPrinting);
      return;
    }

    //    case CODE:
    //      assignOffsets2 (code->consts, wantPrinting);
    //      assignOffsets2 (code->globals, wantPrinting);
    //      assignOffsets2 (code->typeDefs, wantPrinting);
    //      assignOffsets2 (code->functions, wantPrinting);
    //      assignOffsets2 (code->interfaces, wantPrinting);
    //      assignOffsets2 (code->classes, wantPrinting);
    //      assignOffsets2 (code->behaviors, wantPrinting);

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

      // Assign offsets to the fields...
      assignOffsetsInClass(cl, wantPrinting);

      assignOffsets2(cl.typeParms, wantPrinting);
      assignOffsets2(cl.implements, wantPrinting);
      assignOffsets2(cl.superclass, wantPrinting);
      //      assignOffsets2 (cl->renamings, wantPrinting);
      assignOffsets2(cl.fields, wantPrinting);
      assignOffsets2(cl.methodProtos, wantPrinting);
      assignOffsets2(cl.methods, wantPrinting);
      assignOffsets2(cl.next, wantPrinting);
      return;
    }

    //    case BEHAVIOR:
    //      assignOffsets2 (behavior->methods, wantPrinting);
    //      assignOffsets2 (behavior->next, wantPrinting);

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
      // Assign offsets to the parameters...
      errorDecl.totalParmSize = assignOffsetsInParmList(
        errorDecl.parmList,
        wantPrinting,
        8,
      );
      // starting offset = 8

      return;
    }

    case Op.FUNCTION_PROTO: {
      const functionProto = node as FunctionProto;
      assignOffsets2(functionProto.parmList, wantPrinting);
      // Assign offsets to the parameters...
      functionProto.totalParmSize = assignOffsetsInParmList(
        functionProto.parmList,
        wantPrinting,
        8,
      );
      // starting offset = 8
      assignOffsets2(functionProto.retType, wantPrinting);
      assignOffsets2(functionProto.next, wantPrinting);
      return;
    }

    case Op.FUNCTION: {
      const fun = node as FunctionDef;
      assignOffsets2(fun.parmList, wantPrinting);

      // Assign offsets to the parameters...
      fun.totalParmSize = assignOffsetsInParmList(
        fun.parmList,
        wantPrinting,
        8,
      );
      // starting offset = 8

      assignOffsets2(fun.retType, wantPrinting);
      assignOffsets2(fun.locals, wantPrinting);
      // Offsets for locals will be assigned later, since tems may get added later...
      assignOffsets2(fun.stmts, wantPrinting);
      assignOffsets2(fun.next, wantPrinting);
      return;
    }

    case Op.METHOD_PROTO: {
      const methodProto = node as MethodProto;
      assignOffsets2(methodProto.parmList, wantPrinting);

      // Assign offsets to the parameters...
      methodProto.totalParmSize =
        4 + // Space for receiver
        assignOffsetsInParmList(methodProto.parmList, wantPrinting, 12);
      // starting offset = 12
      assignOffsets2(methodProto.retType, wantPrinting);
      assignOffsets2(methodProto.next, wantPrinting);
      return;
    }

    case Op.METHOD: {
      const meth = node as Method;
      assignOffsets2(meth.parmList, wantPrinting);

      // Assign offsets to the parameters...
      meth.totalParmSize =
        4 + // Space for receiver
        assignOffsetsInParmList(meth.parmList, wantPrinting, 12);
      // starting offset = 12

      assignOffsets2(meth.retType, wantPrinting);
      assignOffsets2(meth.locals, wantPrinting);
      // Offsets will be assigned to the locals, since temps may get added later...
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
      // Compute the size of the array, if we can.  If not, no problem...
      if (aType.sizeInBytes < 0) {
        aType.sizeInBytes = sizeInBytesOfWhole(aType, node, 0); // wantPrinting = 0
        aType.sizeOfElements = sizeInBytesOfWhole(aType.baseType, node, 0);
        // wantPrinting = 0
      }
      const junk: number = sizeInBytesOfWhole(
        aType.baseType,
        aType.baseType,
        wantPrinting,
      );
      return;
    }

    case Op.RECORD_TYPE: {
      const rType = node as RecordType;

      // Assign offsets to the fields...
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

      // Assign offsets to the parameters...
      //    printString (stdout, cat->id);
      //               extractFilename (cat->tokn),
      assignOffsetsInParmList(cat.parmList, wantPrinting, 0); // starting offset = 0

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
      const selfExpr = node as SelfExpr;
      return;
    }

    case Op.SUPER_EXPR: {
      const superExpr = node as SuperExpr;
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
      const closureExpr = node as ClosureExpr;
      // Skip this, since we'll walk the function when we do header->closures...
      // assignOffsets2 (closureExpr->function, wantPrinting);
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

// assignOffsetsInClass (cl, wantPrinting)
//
// This routine attempts to assign offsets in a class and sets 'changed' if
// anything was changed.
//
export function assignOffsetsInClass(cl: ClassDef, wantPrinting: number): void {
  // We start numbering class fields at 4.  (The class ptr is at offset 0.)
  const STARTING_CLASS_OFFSET = 4;

  if (wantPrinting && cl.sizeInBytes < 0) {
    error(cl, "I am unable to determine the size of this class");
  }

  // Print the class layout, if desired...

  // If we have not already done this class...
  if (cl.sizeInBytes !== -1) return;

  // printString (stdout, cl->id);

  // Initialize "nextOffset"...
  let nextOffset: number = STARTING_CLASS_OFFSET;

  // Look at each field...
  for (
    let classField: ClassField = cl.fields;
    classField !== NULL;
    classField = classField.next as ClassField
  ) {
    // Insert padding bytes, if necessary...
    if (needsAlignment(classField.type)) {
      const padding: number = 3 - ((nextOffset + 3) % 4);
      nextOffset += padding;
    }

    // Determine size, set "offset", and increment "nextOffset"...
    classField.offset = nextOffset;
    const incr: number = sizeInBytesOfWhole(
      classField.type,
      classField,
      wantPrinting,
    );
    classField.sizeInBytes = incr;
    if (incr < 0) {
      nextOffset = -1;
      break;
    }
    nextOffset = nextOffset + incr;

    // printString (stdout, classField->id);
  }

  // Fill in the size of this class...
  if (nextOffset >= 0) {
    const padding: number = 3 - ((nextOffset + 3) % 4);
    nextOffset += padding;
    cl.sizeInBytes = nextOffset;
    g.changed = true;
  } else {
  }
}

// assignOffsetsInRecord (recordType, wantPrinting)
//
// This routine attempts to assign offsets in a record and sets 'changed' if
// anything was changed.
//
export function assignOffsetsInRecord(
  recordType: RecordType,
  wantPrinting: number,
): void {
  // We start numbering record fields at 4.
  const STARTING_RECORD_OFFSET = 0;

  if (wantPrinting && recordType.sizeInBytes < 0) {
    error(recordType, "I am unable to determine the size of this record");
  }

  // Print the record layout, if desired...

  // If this is the last time through and we have not already created the field
  // mapping, then do so...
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

  // Initialize "nextOffset"...
  let nextOffset: number = STARTING_RECORD_OFFSET;

  // If we have not already done this record...
  if (recordType.sizeInBytes !== -1) return;

  // Look at each field...
  for (
    let recordField: RecordField = recordType.fields;
    recordField !== NULL;
    recordField = recordField.next as RecordField
  ) {
    // Insert padding bytes, if necessary...
    if (needsAlignment(recordField.type)) {
      const padding: number = 3 - ((nextOffset + 3) % 4);
      nextOffset += padding;
    } else {
      const padding: number = 0;
    }

    // Determine size, set "offset", and increment "nextOffset"...
    recordField.offset = nextOffset;
    const incr: number = sizeInBytesOfWhole(
      recordField.type,
      recordField,
      wantPrinting,
    );
    recordField.sizeInBytes = incr;
    if (incr < 0) {
      nextOffset = -1;
      break;
    }
    nextOffset = nextOffset + incr;
  }

  // Fill in the size of this record.
  if (nextOffset >= 0) {
    const padding: number = 3 - ((nextOffset + 3) % 4);
    nextOffset += padding;
    recordType.sizeInBytes = nextOffset;
    g.changed = true;
  } else {
  }
}

// assignOffsetsInParmList (parmList, wantPrinting, startingOffset) --> int
//
// This routine attempts to assign offsets to the parameters in a list
// and sets 'changed' if anything was changed.
//
// It returns the total size of the parameters, including padding.
//
export function assignOffsetsInParmList(
  parmList: Parameter,
  wantPrinting: number,
  startingOffset: number,
): number {
  // We start numbering parameters at the 'startingOffset'...
  let nextOffset: number = startingOffset;

  // Look at each field...
  for (
    let parm: Parameter = parmList;
    parm !== NULL;
    parm = parm.next as Parameter
  ) {
    // Insert padding bytes, if necessary...
    if (needsAlignment(parm.type)) {
      const padding: number = 3 - ((nextOffset + 3) % 4);
      nextOffset += padding;
    } else {
      const padding: number = 0;
    }

    // Determine size, set "offset", and increment "nextOffset"...
    const incr: number = sizeInBytesOfWhole(parm.type, parm, wantPrinting);
    if (parm.offset !== nextOffset) {
      if (incr < 0) {
        if (wantPrinting) {
          // Need this message for cyclic problems...
          error(parm, "Unable to determine the size of this parameter");
        }
        nextOffset = -1;
        break;
      }
      parm.offset = nextOffset;
      parm.sizeInBytes = incr;
      g.changed = true;
    }

    nextOffset = nextOffset + incr;
  }

  // Figure out the padding (if necessary)...
  if (nextOffset >= 0) {
    const padding: number = 3 - ((nextOffset + 3) % 4);
    nextOffset += padding;
  } else {
  }
  return nextOffset - startingOffset;
}

// setParmSizeInFunctionType (fType)
//
// This routine computes the total size of all of the parameters and the
// size of the return value.  It then fills in "totalParmSize" in the
// FunctionType with whichever is greater.  Later, this will become the
// amount of space needed to call this type of function.
//
// If problems arise, this routine will print errors.
//
export function setParmSizeInFunctionType(fType: FunctionType): void {
  let nextOffset: number = 0;

  let incr: number;

  // We start numbering function parameters at offset 8.
  const STARTING_FUNCTION_OFFSET = 8;

  // If we have already done the work, return immediately...
  if (fType.totalParmSize >= 0) return;

  // Look at each parameter...
  for (let parm: TypeArg = fType.parmTypes; parm !== NULL; parm = parm.next) {
    // Insert padding bytes, if necessary...
    if (needsAlignment(parm.type)) {
      const padding: number = 3 - ((nextOffset + 3) % 4);
      nextOffset += padding;
    }

    // Determine the size of this parameter...
    incr = sizeInBytesOfWhole(parm.type, parm, 1); // wantPrinting = 1
    if (incr < 0) {
      return;
    }

    // Set the offset and sizeInBytes
    parm.offset = nextOffset + STARTING_FUNCTION_OFFSET;
    parm.sizeInBytes = incr;

    // Increment the running sum...
    nextOffset = nextOffset + incr;
  }

  // Figure out the padding (if necessary)...
  const padding: number = 3 - ((nextOffset + 3) % 4);
  nextOffset += padding;

  // Figure out the size of the return value...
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

  // Set "totalParmSize" to whichever is greater...
  if (nextOffset > incr) {
    fType.totalParmSize = nextOffset;
  } else {
    fType.totalParmSize = incr;
  }

  return;
}

// needsAlignment (type) --> boolean
//
// This routine returns true if variables of this type will need to
// be word aligned; and false otherwise.
//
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

// getTypeDef (type) --> node
//
// This routine handles cases where the type is a NamedType, which will name
//        TypeDef
//        ClassDef
//        Interface
//        TypeParm
// This routine returns a ptr to the underlying definition, i.e., to a...
//        xxxx_TYPE
//        CLASS_DEF
//        INTERFACE
//        TYPE_PARM
//
// If it names a TypeDef, e.g., "type T = ptr to int", we return the underlying type.
// If it names a ClassDef or Interface, we return a ptr to the definition.
// It it names a TypeParm; then we return a ptr to the TYPE_PARM node itself, not the
// constraint type.
//
// This routine returns NULL if problems occur.
//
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

// sizeInBytesOfWhole (type, errNode, wantPrinting) --> int
//
// This routine returns the size of objects of the given type.  It returns -1
// if there is a problem or the size cannot be determined.
//
// If "wantPrinting" is true, then we will also print an error message
// if we run into problems.
//
// When passed a NULL, it indicates that previous errors have occured; this
// routine will simply return -1 without printing anything.
//
// This routine sets 'changed' if anything was changed.
//
export function sizeInBytesOfWhole(
  type: Type,
  errNode: AstNode,
  wantPrinting: number,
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
          "You may not have a variable with type 'void' since it has no specific size (Perhaps you can use a 'ptr to void'...)",
        );
      }
      return -1;

    case Op.TYPE_OF_NULL_TYPE:
      return 4;

    case Op.ANY_TYPE:
      if (wantPrinting) {
        error(
          errNode,
          "You may not have a variable with type 'anyType' since it has no specific size (Perhaps you can use a 'ptr to anyType'...)",
        );
      }
      return -1;

    case Op.PTR_TYPE:
      return 4;

    case Op.ARRAY_TYPE: {
      const arrayType = node as ArrayType;
      // See if we've already done the work...
      if (arrayType.sizeInBytes >= 0) {
        return arrayType.sizeInBytes;
      }
      if (g.recursionCounter++ > 100) {
        error(arrayType, "This type appears to be recursively defined");
        g.recursionCounter--;
        arrayType.sizeInBytes = 100; // Save an arbitrary size to suppress other errors
        return -1;
      }
      const elementSize: number = sizeInBytesOfWhole(
        arrayType.baseType,
        errNode,
        wantPrinting,
      );
      g.recursionCounter--;
      if (elementSize < 0) {
        if (wantPrinting) {
          error(
            errNode,
            "I am unable to determine the size of this variable (since I am unable to determine the size of the array elements)",
          );
        }
        return -1;
      }
      if (arrayType.sizeExpr === NULL) {
        if (wantPrinting) {
          error(
            errNode,
            "I am unable to determine the size of this variable since the number of array elements is unspecified; use something like 'array [100] of ...'",
          );
        }
        return -1;
      }
      const intConst = arrayType.sizeExpr as IntConst;
      if (intConst.op !== Op.INT_CONST) {
        if (wantPrinting) {
          error(
            errNode,
            "I am unable to determine the size of this variable since the number of array elements cannot be determined at compile time; try using a constant integer value",
          );
        }
        return -1;
      }
      let size: number = intConst.ivalue * elementSize + 4; // 4 bytes for "number of elements"
      if (intConst.ivalue <= 0) {
        if (wantPrinting) {
          error(
            errNode,
            "The number of array elements must be greater than zero",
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
      // Pad to a multiple of 4...
      const padding: number = 3 - ((size + 3) % 4);
      size += padding;
      //           size-padding, padding, size);
      arrayType.sizeInBytes = size;
      arrayType.sizeOfElements = elementSize;
      g.changed = true;
      return size;
    }

    case Op.RECORD_TYPE:
      if (wantPrinting && (node as RecordType).sizeInBytes === -1) {
        error(
          errNode,
          "I am unable to determine the size of this variable (since I am unable to determine the size of its RecordType)",
        );
      }
      return (node as RecordType).sizeInBytes;

    case Op.FUNCTION_TYPE:
      if (wantPrinting) {
        error(
          errNode,
          "You may not have a variable with type 'function' since it has no specific size (Perhaps you can use a 'ptr to function'...)",
        );
      }
      return -1;

    case Op.CLASS_DEF:
      if (wantPrinting && (node as ClassDef).sizeInBytes === -1) {
        error(
          errNode,
          "I am unable to determine the size of this variable (since I am unable to determine the size of its Class type)",
        );
      }
      return (node as ClassDef).sizeInBytes;

    case Op.INTERFACE:
      if (wantPrinting) {
        error(
          errNode,
          "You may not have a variable whose type is an interface since I cannot determine the size of the object (Perhaps you can use a ptr to it...)",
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
            "This Type Parameter is used in way that requires its size to be known, but it cannot be known at compile-time",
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
