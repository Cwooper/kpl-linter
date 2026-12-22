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
import { primitiveSymbolOf } from "./strings";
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
  VoidType,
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
  CallExpr,
  SendExpr,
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

// bindTypeNames (node, typeMapping)
//
// This routine walks the entire Abstract Syntax Tree, visiting every node.
// It looks for every "NamedType" node and fills in its "myDef", which can
// point to either a ClassDef, Interface, TypeDef, or TypeParm.
//
// The "typeMapping" is a Mapping in which to look up type names.
// It will be NULL only for Headers.
//
export function bindTypeNames(
  node: AstNode,
  typeMapping: Mapping<string, AstNode>,
): void {
  let newMap: Mapping<string, AstNode>;

  // Mapping <TypeParm, Type> * testingMap;

  if (node === NULL) return;

  switch (node.op) {
    case Op.HEADER: {
      const header = node as Header;
      if (header.packageMapping === NULL) return;
      bindTypeNames(header.uses, header.packageMapping);
      bindTypeNames(header.consts, header.packageMapping);
      bindTypeNames(header.errors, header.packageMapping);
      bindTypeNames(header.globals, header.packageMapping);
      bindTypeNames(header.typeDefs, header.packageMapping);
      bindTypeNames(header.functionProtos, header.packageMapping);
      bindTypeNames(header.functions, header.packageMapping);
      bindTypeNames(header.interfaces, header.packageMapping);
      bindTypeNames(header.classes, header.packageMapping);
      // bindTypeNames (header->next, typeMapping);
      return;
    }

    case Op.CODE:
      // We have added all this stuff to the header, so skip doing it a second time.
      // bindTypeNames (code->consts, typeMapping);
      // bindTypeNames (code->globals, typeMapping);
      // bindTypeNames (code->typeDefs, typeMapping);
      // bindTypeNames (code->functions, typeMapping);
      // bindTypeNames (code->interfaces, typeMapping);
      // bindTypeNames (code->classes, typeMapping);
      // bindTypeNames (code->behaviors, typeMapping);
      return;

    case Op.USES: {
      const uses = node as Uses;
      bindTypeNames(uses.renamings, typeMapping);
      bindTypeNames(uses.next, typeMapping);
      return;
    }

    case Op.RENAMING: {
      const renaming = node as Renaming;
      bindTypeNames(renaming.next, typeMapping);
      return;
    }

    case Op.INTERFACE: {
      const inter = node as Interface;
      // Run through our type parms and add them to the mapping...
      if (inter.typeParms) {
        newMap = new Mapping<string, AstNode>(typeMapping);
        for (
          let typeParm: TypeParm = inter.typeParms;
          typeParm;
          typeParm = typeParm.next
        ) {
          const def: AstNode = newMap.find(typeParm.id);
          if (def) {
            error(
              typeParm,
              "The name for this type parameter is already in use",
            );
            error2(def, "Here is something else with the same name");
          } else {
            newMap.enter(typeParm.id, typeParm);
            if (primitiveSymbolOf(typeParm.id)) {
              error(
                typeParm,
                "This item happens to have the same name as that of a built-in primitive function; please select a different name",
              );
            }
          }
        }
      } else {
        newMap = typeMapping;
      }
      bindTypeNames(inter.typeParms, typeMapping);
      bindTypeNames(inter.extends, newMap);
      bindTypeNames(inter.methodProtos, newMap);
      bindTypeNames(inter.next, typeMapping);
      return;
    }

    case Op.CLASS_DEF: {
      const cl = node as ClassDef;
      // Run through our type parms and add them to the mapping...
      if (cl.typeParms) {
        newMap = new Mapping<string, AstNode>(typeMapping);

        // testing:
        //        testingMap = new Mapping <TypeParm, Type> (5, NULL);

        for (
          let typeParm: TypeParm = cl.typeParms;
          typeParm;
          typeParm = typeParm.next
        ) {
          const def: AstNode = newMap.find(typeParm.id);
          if (def) {
            error(
              typeParm,
              "The name for this type parameter is already in use",
            );
            error2(def, "Here is something else with the same name");
          } else {
            newMap.enter(typeParm.id, typeParm);
            if (primitiveSymbolOf(typeParm.id)) {
              error(
                typeParm,
                "This item happens to have the same name as that of a built-in primitive function; please select a different name",
              );
            }

            // testing:
            //          testingMap->enter (typeParm, typeParm->type);
          }
        }
      } else {
        newMap = typeMapping;
      }
      bindTypeNames(cl.typeParms, typeMapping);
      bindTypeNames(cl.implements, newMap); // class "C[T:O] implements D[T]" is OK
      bindTypeNames(cl.superclass, newMap); // class "C[T:O] superclass D[T]" is OK
      bindTypeNames(cl.fields, newMap);
      bindTypeNames(cl.methodProtos, newMap);
      bindTypeNames(cl.methods, newMap);
      bindTypeNames(cl.next, typeMapping);

      //---------- This is for testing only ------------------
      //
      //  To use this code, use something like this:
      //           class C [T1: int, T2: double]
      //             superclass Object
      //             fields
      //               x: ptr to T2
      //           endClass
      //
      //--------------------------------------------------------

      return;
    }

    case Op.BEHAVIOR: {
      const behavior = node as Behavior;
      bindTypeNames(behavior.methods, typeMapping);
      bindTypeNames(behavior.next, typeMapping);
      return;
    }

    case Op.TYPE_DEF: {
      const typeDef = node as TypeDef;
      bindTypeNames(typeDef.type, typeMapping);
      bindTypeNames(typeDef.next, typeMapping);
      return;
    }

    case Op.CONST_DECL: {
      const constDecl = node as ConstDecl;
      bindTypeNames(constDecl.expr, typeMapping);
      bindTypeNames(constDecl.next, typeMapping);
      return;
    }

    case Op.ERROR_DECL: {
      const errorDecl = node as ErrorDecl;
      bindTypeNames(errorDecl.parmList, typeMapping);
      bindTypeNames(errorDecl.next, typeMapping);
      return;
    }

    case Op.FUNCTION_PROTO: {
      const functionProto = node as FunctionProto;
      bindTypeNames(functionProto.parmList, typeMapping);
      bindTypeNames(functionProto.retType, typeMapping);
      bindTypeNames(functionProto.next, typeMapping);
      return;
    }

    case Op.FUNCTION: {
      const fun = node as FunctionDef;
      bindTypeNames(fun.parmList, typeMapping);
      bindTypeNames(fun.retType, typeMapping);
      bindTypeNames(fun.locals, typeMapping);
      bindTypeNames(fun.stmts, typeMapping);
      bindTypeNames(fun.next, typeMapping);
      return;
    }

    case Op.METHOD_PROTO: {
      const methodProto = node as MethodProto;
      bindTypeNames(methodProto.parmList, typeMapping);
      bindTypeNames(methodProto.retType, typeMapping);
      bindTypeNames(methodProto.next, typeMapping);
      return;
    }

    case Op.METHOD: {
      const meth = node as Method;
      bindTypeNames(meth.parmList, typeMapping);
      bindTypeNames(meth.retType, typeMapping);
      bindTypeNames(meth.locals, typeMapping);
      bindTypeNames(meth.stmts, typeMapping);
      bindTypeNames(meth.next, typeMapping);
      return;
    }

    case Op.TYPE_PARM: {
      const typeParm = node as TypeParm;
      bindTypeNames(typeParm.type, typeMapping);
      bindTypeNames(typeParm.next, typeMapping);
      return;
    }

    case Op.TYPE_ARG: {
      const typeArg = node as TypeArg;
      bindTypeNames(typeArg.type, typeMapping);
      bindTypeNames(typeArg.next, typeMapping);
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
      bindTypeNames(pType.baseType, typeMapping);
      return;
    }

    case Op.ARRAY_TYPE: {
      const aType = node as ArrayType;
      bindTypeNames(aType.sizeExpr, typeMapping);
      bindTypeNames(aType.baseType, typeMapping);
      return;
    }

    case Op.RECORD_TYPE: {
      const rType = node as RecordType;
      bindTypeNames(rType.fields, typeMapping);
      return;
    }

    case Op.FUNCTION_TYPE: {
      const fType = node as FunctionType;
      bindTypeNames(fType.parmTypes, typeMapping);
      bindTypeNames(fType.retType, typeMapping);
      return;
    }

    case Op.NAMED_TYPE: {
      const nType = node as NamedType;
      const def: AstNode = typeMapping.find(nType.id);
      if (def === NULL) {
        error(nType, "This type name is undefined");
      } else {
        if (
          def.op === Op.CLASS_DEF ||
          def.op === Op.INTERFACE ||
          def.op === Op.TYPE_DEF ||
          def.op === Op.TYPE_PARM
        ) {
          if (nType.myDef) {
            if (nType.myDef !== def) {
              programLogicError(
                "myDef already filled in with something different",
              );
            }
          } else {
            // We'll check for this error in checkTypes, so don't do it here...
            // if ((def->op == TYPE_DEF) ||
            //     error (nType, "Parameters are not expected after this type name");
            nType.myDef = def;
          }
        } else {
          error(
            nType,
            "This type names something that is not a class, interface, typeDef, or type parameter",
          );
          error2(def, "Here is the item being named");
        }
      }
      bindTypeNames(nType.typeArgs, typeMapping);
      return;
    }

    case Op.IF_STMT: {
      const ifStmt = node as IfStmt;
      bindTypeNames(ifStmt.expr, typeMapping);
      bindTypeNames(ifStmt.thenStmts, typeMapping);
      bindTypeNames(ifStmt.elseStmts, typeMapping);
      bindTypeNames(ifStmt.next, typeMapping);
      return;
    }

    case Op.ASSIGN_STMT: {
      const assignStmt = node as AssignStmt;
      bindTypeNames(assignStmt.lvalue, typeMapping);
      bindTypeNames(assignStmt.expr, typeMapping);
      bindTypeNames(assignStmt.next, typeMapping);
      return;
    }

    case Op.CALL_STMT: {
      const callStmt = node as CallStmt;
      bindTypeNames(callStmt.expr, typeMapping);
      bindTypeNames(callStmt.next, typeMapping);
      return;
    }

    case Op.SEND_STMT: {
      const sendStmt = node as SendStmt;
      bindTypeNames(sendStmt.expr, typeMapping);
      bindTypeNames(sendStmt.next, typeMapping);
      return;
    }

    case Op.WHILE_STMT: {
      const whileStmt = node as WhileStmt;
      bindTypeNames(whileStmt.expr, typeMapping);
      bindTypeNames(whileStmt.stmts, typeMapping);
      bindTypeNames(whileStmt.next, typeMapping);
      return;
    }

    case Op.DO_STMT: {
      const doStmt = node as DoStmt;
      bindTypeNames(doStmt.stmts, typeMapping);
      bindTypeNames(doStmt.expr, typeMapping);
      bindTypeNames(doStmt.next, typeMapping);
      return;
    }

    case Op.BREAK_STMT: {
      const breakStmt = node as BreakStmt;
      bindTypeNames(breakStmt.next, typeMapping);
      return;
    }

    case Op.CONTINUE_STMT: {
      const continueStmt = node as ContinueStmt;
      bindTypeNames(continueStmt.next, typeMapping);
      return;
    }

    case Op.RETURN_STMT: {
      const returnStmt = node as ReturnStmt;
      bindTypeNames(returnStmt.expr, typeMapping);
      bindTypeNames(returnStmt.next, typeMapping);
      return;
    }

    case Op.FOR_STMT: {
      const forStmt = node as ForStmt;
      bindTypeNames(forStmt.lvalue, typeMapping);
      bindTypeNames(forStmt.expr1, typeMapping);
      bindTypeNames(forStmt.expr2, typeMapping);
      bindTypeNames(forStmt.expr3, typeMapping);
      bindTypeNames(forStmt.stmts, typeMapping);
      bindTypeNames(forStmt.next, typeMapping);
      return;
    }

    case Op.SWITCH_STMT: {
      const switchStmt = node as SwitchStmt;
      bindTypeNames(switchStmt.expr, typeMapping);
      bindTypeNames(switchStmt.caseList, typeMapping);
      bindTypeNames(switchStmt.defaultStmts, typeMapping);
      bindTypeNames(switchStmt.next, typeMapping);
      return;
    }

    case Op.TRY_STMT: {
      const tryStmt = node as TryStmt;
      bindTypeNames(tryStmt.stmts, typeMapping);
      bindTypeNames(tryStmt.catchList, typeMapping);
      bindTypeNames(tryStmt.next, typeMapping);
      return;
    }

    case Op.THROW_STMT: {
      const throwStmt = node as ThrowStmt;
      const errorDecl: ErrorDecl = g.currentHeader.errorMapping.find(
        throwStmt.id,
      );
      if (errorDecl === NULL) {
        error(
          throwStmt,
          "There is no declaration for the error named in this TRY statement",
        );
      } else if (errorDecl.op !== Op.ERROR_DECL) {
        programLogicError("We only store ErrorDecls in this mapping");
      }
      throwStmt.myDef = errorDecl;
      bindTypeNames(throwStmt.argList, typeMapping);
      bindTypeNames(throwStmt.next, typeMapping);
      return;
    }

    case Op.FREE_STMT: {
      const freeStmt = node as FreeStmt;
      bindTypeNames(freeStmt.expr, typeMapping);
      bindTypeNames(freeStmt.next, typeMapping);
      return;
    }

    case Op.DEBUG_STMT: {
      const debugStmt = node as DebugStmt;
      bindTypeNames(debugStmt.next, typeMapping);
      return;
    }

    case Op.CASE: {
      const cas = node as Case;
      bindTypeNames(cas.expr, typeMapping);
      bindTypeNames(cas.stmts, typeMapping);
      bindTypeNames(cas.next, typeMapping);
      return;
    }

    case Op.CATCH: {
      const cat = node as Catch;
      const errorDecl: ErrorDecl = g.currentHeader.errorMapping.find(cat.id);
      if (errorDecl === NULL) {
        error(
          cat,
          "There is no declaration for the error named in this CATCH clause",
        );
      } else if (errorDecl.op !== Op.ERROR_DECL) {
        programLogicError("We only store ErrorDecls in this mapping");
      }
      cat.myDef = errorDecl;
      bindTypeNames(cat.parmList, typeMapping);
      bindTypeNames(cat.stmts, typeMapping);
      bindTypeNames(cat.next, typeMapping);
      return;
    }

    case Op.GLOBAL: {
      const global = node as Global;
      bindTypeNames(global.type, typeMapping);
      bindTypeNames(global.initExpr, typeMapping);
      bindTypeNames(global.next, typeMapping);
      return;
    }

    case Op.LOCAL: {
      const local = node as Local;
      bindTypeNames(local.type, typeMapping);
      bindTypeNames(local.initExpr, typeMapping);
      bindTypeNames(local.next, typeMapping);
      return;
    }

    case Op.PARAMETER: {
      const parm = node as Parameter;
      bindTypeNames(parm.type, typeMapping);
      bindTypeNames(parm.next, typeMapping);
      return;
    }

    case Op.CLASS_FIELD: {
      const classField = node as ClassField;
      bindTypeNames(classField.type, typeMapping);
      bindTypeNames(classField.next, typeMapping);
      return;
    }

    case Op.RECORD_FIELD: {
      const recordField = node as RecordField;
      bindTypeNames(recordField.type, typeMapping);
      bindTypeNames(recordField.next, typeMapping);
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
      bindTypeNames(callExpr.argList, typeMapping);
      return;
    }

    case Op.SEND_EXPR: {
      const sendExpr = node as SendExpr;
      bindTypeNames(sendExpr.receiver, typeMapping);
      bindTypeNames(sendExpr.argList, typeMapping);
      return;
    }

    case Op.SELF_EXPR:
      return;

    case Op.SUPER_EXPR:
      return;

    case Op.FIELD_ACCESS: {
      const fieldAccess = node as FieldAccess;
      bindTypeNames(fieldAccess.expr, typeMapping);
      return;
    }

    case Op.ARRAY_ACCESS: {
      const arrayAccess = node as ArrayAccess;
      bindTypeNames(arrayAccess.arrayExpr, typeMapping);
      bindTypeNames(arrayAccess.indexExpr, typeMapping);
      return;
    }

    case Op.CONSTRUCTOR: {
      const constructor = node as Constructor;
      bindTypeNames(constructor.type, typeMapping);
      bindTypeNames(constructor.countValueList, typeMapping);
      bindTypeNames(constructor.fieldInits, typeMapping);
      return;
    }

    case Op.CLOSURE_EXPR: {
      const closureExpr = node as ClosureExpr;
      bindTypeNames(closureExpr.function, typeMapping);
      // Add this closure to the list of closures...
      if (g.mainHeader === NULL) {
        programLogicError("mainHeader should not be NULL");
      }
      if (closureExpr.function === NULL) {
        programLogicError("We should have a function here");
      }
      if (closureExpr.function.next) {
        programLogicError("closureExpr->function->next should be NULL");
      }
      closureExpr.function.next = g.mainHeader.closures;
      g.mainHeader.closures = closureExpr.function;
      return;
    }

    case Op.VARIABLE_EXPR:
      return;

    case Op.AS_PTR_TO_EXPR: {
      const asPtrToExpr = node as AsPtrToExpr;
      bindTypeNames(asPtrToExpr.expr, typeMapping);
      bindTypeNames(asPtrToExpr.type, typeMapping);
      return;
    }

    case Op.AS_INTEGER_EXPR: {
      const asIntegerExpr = node as AsIntegerExpr;
      bindTypeNames(asIntegerExpr.expr, typeMapping);
      return;
    }

    case Op.ARRAY_SIZE_EXPR: {
      const arraySizeExpr = node as ArraySizeExpr;
      bindTypeNames(arraySizeExpr.expr, typeMapping);
      return;
    }

    case Op.IS_INSTANCE_OF_EXPR: {
      const isInstanceOfExpr = node as IsInstanceOfExpr;
      bindTypeNames(isInstanceOfExpr.expr, typeMapping);
      bindTypeNames(isInstanceOfExpr.type, typeMapping);
      return;
    }

    case Op.IS_KIND_OF_EXPR: {
      const isKindOfExpr = node as IsKindOfExpr;
      bindTypeNames(isKindOfExpr.expr, typeMapping);
      bindTypeNames(isKindOfExpr.type, typeMapping);
      return;
    }

    case Op.SIZE_OF_EXPR: {
      const sizeOfExpr = node as SizeOfExpr;
      bindTypeNames(sizeOfExpr.type, typeMapping);
      return;
    }

    case Op.ARGUMENT: {
      const arg = node as Argument;
      bindTypeNames(arg.expr, typeMapping);
      bindTypeNames(arg.next, typeMapping);
      return;
    }

    case Op.COUNT_VALUE: {
      const countValue = node as CountValue;
      bindTypeNames(countValue.count, typeMapping);
      bindTypeNames(countValue.value, typeMapping);
      bindTypeNames(countValue.next, typeMapping);
      return;
    }

    case Op.FIELD_INIT: {
      const fieldInit = node as FieldInit;
      bindTypeNames(fieldInit.expr, typeMapping);
      bindTypeNames(fieldInit.next, typeMapping);
      return;
    }

    default:
      programLogicError("Unkown op in bindTypeNames");
  }
}

// checkTypeDefCircularity (hdr)
//
// This routine checks that for the following sort of error:
//     type S = T
//          T = U
//          U = S
// Also, in cases like this:
//     type T = S
//          S = record...
// it redirects the typedef for T to point straight to the underlying type.
//
// Note that it does nothing for typedefs like this:
//     type T = S[U,V]
//
export function checkTypeDefCircularity(hdr: Header): void {
  // Run through all typedefs...
  for (let typeDef: TypeDef = hdr.typeDefs; typeDef; typeDef = typeDef.next) {
    typeDef.type = findCoreType(typeDef.type);
  }
}

// findCoreType (typ)
//
// This routine is passed a type.  If there are indirections (due to aliasing)
// it returns the underlying type.  If there are problems due to cirularity,
// it returns VoidType.
//
export function findCoreType(typ: Type): Type {
  if (typ === NULL) {
    programLogicError("In findCoreType, 'typ' should never be NULL");
  }
  switch (typ.op) {
    case Op.CHAR_TYPE:
    case Op.INT_TYPE:
    case Op.DOUBLE_TYPE:
    case Op.BOOL_TYPE:
    case Op.VOID_TYPE:
    case Op.TYPE_OF_NULL_TYPE:
    case Op.ANY_TYPE:
    case Op.PTR_TYPE:
    case Op.ARRAY_TYPE:
    case Op.RECORD_TYPE:
    case Op.FUNCTION_TYPE:
      return typ;
    case Op.NAMED_TYPE: {
      const nType = typ as NamedType;
      if (nType.typeArgs) {
        return typ;
      }
      const def: AstNode = nType.myDef;
      if (def !== NULL) {
        if (def.op === Op.TYPE_DEF) {
          const typeDef = def as TypeDef;
          if (typeDef.mark !== 0) {
            error(
              typeDef,
              "This type definition is involved in a circular definition",
            );
          } else {
            typeDef.mark = 1;
            typeDef.type = findCoreType(typeDef.type);
            typeDef.mark = 0;
            return typeDef.type;
          }
        } else {
          // it is CLASS, INTERFACE, TYPE_PARM
          return typ;
        }
      }
      const t: Type = new VoidType();
      t.positionAt(typ);
      return t;
    }
    default:
      programLogicError("Unexpected op in findCoreType");
  }
}
