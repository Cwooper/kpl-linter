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
import { NULL, Op } from "./symbols";
import {
  AstNode,
  Header,
  Code,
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
  CallExpr,
  SendExpr,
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

// bindVarNames (node, varMapping)
//
// This routine walks the entire Abstract Syntax Tree, visiting every node.
// It looks for every "Variable" node and fills in its "myDef", which will
// point to one of the following:
//    Local
//    Global
//    Parameter
//    ClassField
//    FunctionProto
//    ConstDecl
//
// It catches the following errors:
//         Undefined variable name
//         This name already in use in this scope
//         This variable names something that is not global, local, parm, etc.
//         This variable was never used in this Function / Method
//         Attempt to invoke something that is not a function (or variable)
//
// This routine also fills in the "myDef" field in CallExprs.
//
// This routine sets "fourByteRestricted" whenever a TypeParm is used as the
// type of a local, parameter, record field, or class field.
//
// The "varMapping" is a Mapping in which to look up variable names.
// It will be NULL only for Headers.
//
export function bindVarNames(
  node: AstNode,
  varMapping: Mapping<string, AstNode>,
): void {
  if (node === NULL) return;

  switch (node.op) {
    case Op.HEADER: {
      const header = node as Header;
      if (header.packageMapping === NULL) return;
      bindVarNames(header.uses, header.packageMapping);
      bindVarNames(header.consts, header.packageMapping);
      bindVarNames(header.errors, header.packageMapping);
      bindVarNames(header.globals, header.packageMapping);
      bindVarNames(header.typeDefs, header.packageMapping);
      bindVarNames(header.functionProtos, header.packageMapping);
      bindVarNames(header.functions, header.packageMapping);
      bindVarNames(header.closures, header.packageMapping);
      bindVarNames(header.interfaces, header.packageMapping);
      bindVarNames(header.classes, header.packageMapping);
      // bindVarNames (header->next, varMapping);
      return;
    }

    case Op.CODE: {
      const code = node as Code;
      // All this stuff has been moved into the main header, and we'll do it there.
      // bindVarNames (code->consts, varMapping);
      // bindVarNames (code->globals, varMapping);
      // bindVarNames (code->typeDefs, varMapping);
      // bindVarNames (code->functions, varMapping);
      // bindVarNames (code->interfaces, varMapping);
      // bindVarNames (code->classes, varMapping);
      // bindVarNames (code->behaviors, varMapping);
      return;
    }

    case Op.USES: {
      const uses = node as Uses;
      bindVarNames(uses.renamings, varMapping);
      bindVarNames(uses.next, varMapping);
      return;
    }

    case Op.RENAMING: {
      const renaming = node as Renaming;
      bindVarNames(renaming.next, varMapping);
      return;
    }

    case Op.INTERFACE: {
      const inter = node as Interface;
      bindVarNames(inter.typeParms, varMapping);
      bindVarNames(inter.extends, varMapping);
      bindVarNames(inter.methodProtos, varMapping);
      bindVarNames(inter.next, varMapping);
      return;
    }

    case Op.CLASS_DEF: {
      const cl = node as ClassDef;
      // Run through our parameters and add them to the mapping...
      const newMap: Mapping<string, AstNode> = new Mapping<string, AstNode>(
        varMapping,
      );
      for (
        let classField: ClassField = cl.fields;
        classField;
        classField = classField.next as ClassField
      ) {
        const def: AstNode = newMap.find(classField.id);
        if (def) {
          error(
            classField,
            "The name you have chosen for this field is already in use at this point; please choose a different name",
          );
          error2(def, "Here is something else with the same name");
        } else {
          newMap.enter(classField.id, classField);
        }
      }
      bindVarNames(cl.typeParms, varMapping);
      bindVarNames(cl.implements, varMapping);
      bindVarNames(cl.superclass, varMapping);
      bindVarNames(cl.fields, varMapping);
      bindVarNames(cl.methodProtos, newMap);
      bindVarNames(cl.methods, newMap);
      // Okay to delete newMap here, but don't waste the time.
      bindVarNames(cl.next, varMapping);
      return;
    }

    case Op.BEHAVIOR:
      // The methods have been moved into their classes and we'll do them there.
      // bindVarNames (behavior->methods, varMapping);
      // bindVarNames (behavior->next, varMapping);
      return;

    case Op.TYPE_DEF: {
      const typeDef = node as TypeDef;
      bindVarNames(typeDef.type, varMapping);
      bindVarNames(typeDef.next, varMapping);
      return;
    }

    case Op.CONST_DECL: {
      const constDecl = node as ConstDecl;
      bindVarNames(constDecl.expr, varMapping);
      bindVarNames(constDecl.next, varMapping);
      return;
    }

    case Op.ERROR_DECL: {
      const errorDecl = node as ErrorDecl;
      // Make sure that each parm has a distinct name...
      const newMap: Mapping<string, AstNode> = new Mapping<string, AstNode>(
        varMapping,
      );
      for (
        let parm: Parameter = errorDecl.parmList;
        parm;
        parm = parm.next as Parameter
      ) {
        const def: AstNode = newMap.find(parm.id);
        if (def) {
          error(
            parm,
            "The name you have chosen for this parameter is already in use at this point; please choose a different name",
          );
          error2(def, "Here is something else with the same name");
        } else {
          newMap.enter(parm.id, parm);
        }
      }
      // Okay to delete newMap here, but don't waste the time.
      bindVarNames(errorDecl.parmList, varMapping);
      bindVarNames(errorDecl.next, varMapping);
      return;
    }

    case Op.FUNCTION_PROTO: {
      const functionProto = node as FunctionProto;

      // Make sure that each parm has a distinct name...
      const newMap: Mapping<string, AstNode> = new Mapping<string, AstNode>(
        varMapping,
      );
      for (
        let parm: Parameter = functionProto.parmList;
        parm;
        parm = parm.next as Parameter
      ) {
        const def: AstNode = newMap.find(parm.id);
        if (def) {
          error(
            parm,
            "The name you have chosen for this parameter is already in use at this point; please choose a different name",
          );
          error2(def, "Here is something else with the same name");
        } else {
          newMap.enter(parm.id, parm);
          if (primitiveSymbolOf(parm.id)) {
            error(
              parm,
              "This happens to be the name of a built-in primitive function; please select a different name",
            );
          }
        }
      }
      // Okay to delete newMap here, but don't waste the time.
      bindVarNames(functionProto.parmList, varMapping);
      bindVarNames(functionProto.retType, varMapping);
      bindVarNames(functionProto.next, varMapping);
      return;
    }

    case Op.FUNCTION: {
      const fun = node as FunctionDef;

      // Run through our parameters and add them to the mapping...
      const newMap: Mapping<string, AstNode> = new Mapping<string, AstNode>(
        varMapping,
      );
      for (
        let parm: Parameter = fun.parmList;
        parm;
        parm = parm.next as Parameter
      ) {
        const def: AstNode = newMap.find(parm.id);
        if (def) {
          error(
            parm,
            "The name you have chosen for this parameter is already in use at this point; please choose a different name",
          );
          error2(def, "Here is something else with the same name");
        } else {
          newMap.enter(parm.id, parm);
          if (primitiveSymbolOf(parm.id)) {
            error(
              parm,
              "This happens to be the name of a built-in primitive function; please select a different name",
            );
          }
        }
      }

      // Now walk the sub-trees...
      bindVarNames(fun.parmList, varMapping);
      bindVarNames(fun.retType, varMapping);
      bindVarNames(fun.locals, newMap);
      bindVarNames(fun.stmts, newMap);

      // Okay to delete newMap here, but don't waste the time.

      // Run through the locals and make sure each got used...
      for (let local: Local = fun.locals; local; local = local.next as Local) {
        if (!local.wasUsed) {
          error(
            local,
            "This variable was never used in this function; please eliminate it or comment it out",
          );
        }
      }
      bindVarNames(fun.next, varMapping);
      return;
    }

    case Op.METHOD_PROTO: {
      const methodProto = node as MethodProto;

      // Run through our parameters and add them to the mapping...
      const newMap: Mapping<string, AstNode> = new Mapping<string, AstNode>(
        varMapping,
      );
      for (
        let parm: Parameter = methodProto.parmList;
        parm;
        parm = parm.next as Parameter
      ) {
        const def: AstNode = newMap.find(parm.id);
        if (def) {
          error(
            parm,
            "The name you have chosen for this parameter is already in use at this point; please choose a different name",
          );
          error2(def, "Here is something else with the same name");
        } else {
          newMap.enter(parm.id, parm);
          if (primitiveSymbolOf(parm.id)) {
            error(
              parm,
              "This happens to be the name of a built-in primitive function; please select a different name",
            );
          }
        }
      }
      // Okay to delete newMap here, but don't waste the time.

      // The locals will be added as they are encountered...

      bindVarNames(methodProto.parmList, varMapping);
      bindVarNames(methodProto.retType, varMapping);
      bindVarNames(methodProto.next, varMapping);
      return;
    }

    case Op.METHOD: {
      const meth = node as Method;
      // Run through our parameters and add them to the mapping...
      const newMap: Mapping<string, AstNode> = new Mapping<string, AstNode>(
        varMapping,
      );
      for (
        let parm: Parameter = meth.parmList;
        parm;
        parm = parm.next as Parameter
      ) {
        const def: AstNode = newMap.find(parm.id);
        if (def) {
          error(
            parm,
            "The name you have chosen for this parameter is already in use at this point; please choose a different name",
          );
          error2(def, "Here is something else with the same name");
        } else {
          newMap.enter(parm.id, parm);
          if (primitiveSymbolOf(parm.id)) {
            error(
              parm,
              "This happens to be the name of a built-in primitive function; please select a different name",
            );
          }
        }
      }
      bindVarNames(meth.parmList, varMapping);
      bindVarNames(meth.retType, varMapping);
      bindVarNames(meth.locals, newMap);
      bindVarNames(meth.stmts, newMap);

      // Okay to delete newMap here, but don't waste the time.

      // Run through the locals and make sure each got used...
      for (let local: Local = meth.locals; local; local = local.next as Local) {
        if (!local.wasUsed) {
          error(
            local,
            "This variable was never used in this method; please eliminate it or comment it out",
          );
        }
      }
      bindVarNames(meth.next, varMapping);
      return;
    }

    case Op.TYPE_PARM: {
      const typeParm = node as TypeParm;
      bindVarNames(typeParm.type, varMapping);
      bindVarNames(typeParm.next, varMapping);
      return;
    }

    case Op.TYPE_ARG: {
      const typeArg = node as TypeArg;
      bindVarNames(typeArg.type, varMapping);
      bindVarNames(typeArg.next, varMapping);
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
      bindVarNames(pType.baseType, varMapping);
      return;
    }

    case Op.ARRAY_TYPE: {
      const aType = node as ArrayType;
      bindVarNames(aType.sizeExpr, varMapping);
      bindVarNames(aType.baseType, varMapping);

      // If the baseType is a TypeParm, then set 'fourByteRestricted'...
      setFourByteRestricted(aType.baseType);
      return;
    }

    case Op.RECORD_TYPE: {
      const rType = node as RecordType;
      bindVarNames(rType.fields, varMapping);
      return;
    }

    case Op.FUNCTION_TYPE: {
      const fType = node as FunctionType;
      bindVarNames(fType.parmTypes, varMapping);
      bindVarNames(fType.retType, varMapping);
      return;
    }

    case Op.NAMED_TYPE: {
      const nType = node as NamedType;
      bindVarNames(nType.typeArgs, varMapping);
      return;
    }

    case Op.IF_STMT: {
      const ifStmt = node as IfStmt;
      bindVarNames(ifStmt.expr, varMapping);
      bindVarNames(ifStmt.thenStmts, varMapping);
      bindVarNames(ifStmt.elseStmts, varMapping);
      bindVarNames(ifStmt.next, varMapping);
      return;
    }

    case Op.ASSIGN_STMT: {
      const assignStmt = node as AssignStmt;
      bindVarNames(assignStmt.lvalue, varMapping);
      bindVarNames(assignStmt.expr, varMapping);
      bindVarNames(assignStmt.next, varMapping);
      return;
    }

    case Op.CALL_STMT: {
      const callStmt = node as CallStmt;
      bindVarNames(callStmt.expr, varMapping);
      bindVarNames(callStmt.next, varMapping);
      return;
    }

    case Op.SEND_STMT: {
      const sendStmt = node as SendStmt;
      bindVarNames(sendStmt.expr, varMapping);
      bindVarNames(sendStmt.next, varMapping);
      return;
    }

    case Op.WHILE_STMT: {
      const whileStmt = node as WhileStmt;
      bindVarNames(whileStmt.expr, varMapping);
      bindVarNames(whileStmt.stmts, varMapping);
      bindVarNames(whileStmt.next, varMapping);
      return;
    }

    case Op.DO_STMT: {
      const doStmt = node as DoStmt;
      bindVarNames(doStmt.stmts, varMapping);
      bindVarNames(doStmt.expr, varMapping);
      bindVarNames(doStmt.next, varMapping);
      return;
    }

    case Op.BREAK_STMT: {
      const breakStmt = node as BreakStmt;
      bindVarNames(breakStmt.next, varMapping);
      return;
    }

    case Op.CONTINUE_STMT: {
      const continueStmt = node as ContinueStmt;
      bindVarNames(continueStmt.next, varMapping);
      return;
    }

    case Op.RETURN_STMT: {
      const returnStmt = node as ReturnStmt;
      bindVarNames(returnStmt.expr, varMapping);
      bindVarNames(returnStmt.next, varMapping);
      // Testing...
      return;
    }

    case Op.FOR_STMT: {
      const forStmt = node as ForStmt;
      bindVarNames(forStmt.lvalue, varMapping);
      bindVarNames(forStmt.expr1, varMapping);
      bindVarNames(forStmt.expr2, varMapping);
      bindVarNames(forStmt.expr3, varMapping);
      bindVarNames(forStmt.stmts, varMapping);
      bindVarNames(forStmt.next, varMapping);
      return;
    }

    case Op.SWITCH_STMT: {
      const switchStmt = node as SwitchStmt;
      bindVarNames(switchStmt.expr, varMapping);
      bindVarNames(switchStmt.caseList, varMapping);
      bindVarNames(switchStmt.defaultStmts, varMapping);
      bindVarNames(switchStmt.next, varMapping);
      return;
    }

    case Op.TRY_STMT: {
      const tryStmt = node as TryStmt;
      bindVarNames(tryStmt.stmts, varMapping);
      bindVarNames(tryStmt.catchList, varMapping);
      bindVarNames(tryStmt.next, varMapping);
      return;
    }

    case Op.THROW_STMT: {
      const throwStmt = node as ThrowStmt;
      bindVarNames(throwStmt.argList, varMapping);
      bindVarNames(throwStmt.next, varMapping);
      return;
    }

    case Op.FREE_STMT: {
      const freeStmt = node as FreeStmt;
      bindVarNames(freeStmt.expr, varMapping);
      bindVarNames(freeStmt.next, varMapping);
      return;
    }

    case Op.DEBUG_STMT: {
      const debugStmt = node as DebugStmt;
      bindVarNames(debugStmt.next, varMapping);
      return;
    }

    case Op.CASE: {
      const cas = node as Case;
      bindVarNames(cas.expr, varMapping);
      bindVarNames(cas.stmts, varMapping);
      bindVarNames(cas.next, varMapping);
      return;
    }

    case Op.CATCH: {
      const cat = node as Catch;
      // Run through our parameters and add them to the mapping...
      const newMap: Mapping<string, AstNode> = new Mapping<string, AstNode>(
        varMapping,
      );
      for (
        let parm: Parameter = cat.parmList;
        parm;
        parm = parm.next as Parameter
      ) {
        const def: AstNode = newMap.find(parm.id);
        if (def) {
          error(
            parm,
            "The name you have chosen for this parameter is already in use at this point; please choose a different name",
          );
          error2(def, "Here is something else with the same name");
        } else {
          newMap.enter(parm.id, parm);
          if (primitiveSymbolOf(parm.id)) {
            error(
              parm,
              "This happens to be the name of a built-in primitive function; please select a different name",
            );
          }
        }
      }
      bindVarNames(cat.parmList, varMapping);
      bindVarNames(cat.stmts, newMap);
      // Okay to delete newMap here, but don't waste the time.
      bindVarNames(cat.next, varMapping);
      return;
    }

    case Op.GLOBAL: {
      const global = node as Global;
      bindVarNames(global.type, varMapping);
      bindVarNames(global.initExpr, varMapping);
      bindVarNames(global.next, varMapping);
      return;
    }

    case Op.LOCAL: {
      const local = node as Local;
      bindVarNames(local.type, varMapping);
      // If the type is a TypeParm, then set 'fourByteRestricted'...
      setFourByteRestricted(local.type);

      // Look at the initializing expression first, since it must not contain
      // any uses of the variable being defined...
      bindVarNames(local.initExpr, varMapping);

      // Now add this variable to the mapping...
      const def: AstNode = varMapping.find(local.id);
      if (def) {
        error(
          local,
          "The name you have chosen for this variable is already in use at this point; please choose a different name",
        );
        error2(def, "Here is something else with the same name");
      } else {
        varMapping.enter(local.id, local);
        if (primitiveSymbolOf(local.id)) {
          error(
            local,
            "This happens to be the name of a built-in primitive function; please select a different name",
          );
        }
      }
      bindVarNames(local.next, varMapping);
      return;
    }

    case Op.PARAMETER: {
      const parm = node as Parameter;
      bindVarNames(parm.type, varMapping);

      // If the type is a TypeParm, then set 'fourByteRestricted'...
      setFourByteRestricted(parm.type);
      bindVarNames(parm.next, varMapping);
      return;
    }

    case Op.CLASS_FIELD: {
      const classField = node as ClassField;
      bindVarNames(classField.type, varMapping);

      // If the type is a TypeParm, then set 'fourByteRestricted'...
      setFourByteRestricted(classField.type);
      bindVarNames(classField.next, varMapping);
      return;
    }

    case Op.RECORD_FIELD: {
      const recordField = node as RecordField;
      bindVarNames(recordField.type, varMapping);

      // If the type is a TypeParm, then set 'fourByteRestricted'...
      setFourByteRestricted(recordField.type);
      bindVarNames(recordField.next, varMapping);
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
      bindVarNames(callExpr.argList, varMapping);

      // In "foo(...)" find the definition of "foo" and set "myDef" to it...
      const def: AstNode = varMapping.find(callExpr.id);
      if (def === NULL) {
        // Ignore "undefined name" error here, since it could be a primitive...
        // error (callExpr, "There is no function with this name (nor is there a variable with this name known at this point)");
      } else {
        if (
          def.op === Op.LOCAL ||
          def.op === Op.GLOBAL ||
          def.op === Op.PARAMETER ||
          def.op === Op.CLASS_FIELD ||
          def.op === Op.FUNCTION_PROTO
        ) {
          callExpr.myDef = def;
          if (def.op === Op.LOCAL) {
            (def as Local).wasUsed = 1;
          }
        } else {
          error(
            callExpr,
            "You are attempting to invoke something that is not a function (or local, global, parameter, or class field)",
          );
          error2(
            def,
            "Here is the definition of the item you are trying to invoke",
          );
        }
      }
      return;
    }

    case Op.SEND_EXPR: {
      const sendExpr = node as SendExpr;
      bindVarNames(sendExpr.receiver, varMapping);
      bindVarNames(sendExpr.argList, varMapping);
      return;
    }

    case Op.SELF_EXPR:
      return;

    case Op.SUPER_EXPR:
      return;

    case Op.FIELD_ACCESS: {
      const fieldAccess = node as FieldAccess;
      bindVarNames(fieldAccess.expr, varMapping);
      return;
    }

    case Op.ARRAY_ACCESS: {
      const arrayAccess = node as ArrayAccess;
      bindVarNames(arrayAccess.arrayExpr, varMapping);
      bindVarNames(arrayAccess.indexExpr, varMapping);
      return;
    }

    case Op.CONSTRUCTOR: {
      const constructor = node as Constructor;
      bindVarNames(constructor.type, varMapping);
      bindVarNames(constructor.countValueList, varMapping);
      bindVarNames(constructor.fieldInits, varMapping);
      return;
    }

    case Op.CLOSURE_EXPR: {
      const closureExpr = node as ClosureExpr;
      // Skip this, since we'll walk the function when we do header->closures...
      // bindVarNames (closureExpr->function, varMapping);
      return;
    }

    case Op.VARIABLE_EXPR: {
      const varExpr = node as VariableExpr;

      // Look this variable up and set its "myDef" to point to the definition...
      const def: AstNode = varMapping.find(varExpr.id);
      if (def === NULL) {
        error(varExpr, "This variable name is undefined at this point");
      } else {
        if (
          def.op === Op.LOCAL ||
          def.op === Op.GLOBAL ||
          def.op === Op.PARAMETER ||
          def.op === Op.CLASS_FIELD ||
          def.op === Op.FUNCTION_PROTO ||
          def.op === Op.CONST_DECL
        ) {
          varExpr.myDef = def;
          if (def.op === Op.LOCAL) {
            (def as Local).wasUsed = 1;
          }
        } else {
          error(
            varExpr,
            "This variable names something that is not a local, global, parameter, class field, function, or constant",
          );
          error2(def, "Here is the item being named");
        }
      }
      return;
    }

    case Op.AS_PTR_TO_EXPR: {
      const asPtrToExpr = node as AsPtrToExpr;
      bindVarNames(asPtrToExpr.expr, varMapping);
      bindVarNames(asPtrToExpr.type, varMapping);
      return;
    }

    case Op.AS_INTEGER_EXPR: {
      const asIntegerExpr = node as AsIntegerExpr;
      bindVarNames(asIntegerExpr.expr, varMapping);
      return;
    }

    case Op.ARRAY_SIZE_EXPR: {
      const arraySizeExpr = node as ArraySizeExpr;
      bindVarNames(arraySizeExpr.expr, varMapping);
      return;
    }

    case Op.IS_INSTANCE_OF_EXPR: {
      const isInstanceOfExpr = node as IsInstanceOfExpr;
      bindVarNames(isInstanceOfExpr.expr, varMapping);
      bindVarNames(isInstanceOfExpr.type, varMapping);
      return;
    }

    case Op.IS_KIND_OF_EXPR: {
      const isKindOfExpr = node as IsKindOfExpr;
      bindVarNames(isKindOfExpr.expr, varMapping);
      bindVarNames(isKindOfExpr.type, varMapping);
      return;
    }

    case Op.SIZE_OF_EXPR: {
      const sizeOfExpr = node as SizeOfExpr;
      bindVarNames(sizeOfExpr.type, varMapping);
      return;
    }

    case Op.ARGUMENT: {
      const arg = node as Argument;
      bindVarNames(arg.expr, varMapping);
      bindVarNames(arg.next, varMapping);
      return;
    }

    case Op.COUNT_VALUE: {
      const countValue = node as CountValue;
      bindVarNames(countValue.count, varMapping);
      bindVarNames(countValue.value, varMapping);
      bindVarNames(countValue.next, varMapping);
      return;
    }

    case Op.FIELD_INIT: {
      const fieldInit = node as FieldInit;
      bindVarNames(fieldInit.expr, varMapping);
      bindVarNames(fieldInit.next, varMapping);
      return;
    }

    default:
      programLogicError("Unkown op in bindVarNames");
  }
}

// setFourByteRestricted (type)
//
// This routine is passed a type.  If that type is a type parameter,
// it will set the "fourByteRestricted" field in the type parameter.
//
export function setFourByteRestricted(t: Type): void {
  let nType: NamedType = t as NamedType;

  if (nType.op === Op.NAMED_TYPE) {
    const typeParm = nType.myDef as TypeParm;
    if (typeParm && typeParm.op === Op.TYPE_PARM) {
      typeParm.fourByteRestricted = 1;
    }
  }
}
