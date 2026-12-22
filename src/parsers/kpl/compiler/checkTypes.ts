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

import { error, error2, errorWithType, programLogicError } from "./reporting";
import { primitiveSymbolOf, stringMain } from "./strings";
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
  VarDecl,
  Global,
  Local,
  Parameter,
  ClassField,
  RecordField,
  Expression,
  IntConst,
  DoubleConst,
  StringConst,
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
import {
  checkAssignment,
  insertCharToInt,
  insertPtrToBool,
  insertDeref,
  argCount,
  isLValue,
} from "./checkAssignment";
import {
  checkForPrimitive,
  checkForPrimitive2,
  checkForPrimitive3,
  checkForPrimitive4,
  checkForPrimitive5,
} from "./checkPrimitives";
import { evalExprsIn } from "./evalExprs";
import { addSuperTo } from "./inherit";
import { setParmSizeInFunctionType, sizeInBytesOfWhole } from "./offsets";
import { copyTypeWithSubst, buildSubstitution } from "./substitute";
import {
  isCharType,
  isIntType,
  isDoubleType,
  isBoolType,
  isVoidType,
  isTypeOfNullType,
  isPtrType,
  isPtrToVoidType,
  getPtrType,
  getArrayType,
  getFunctionType,
  isObjectType,
  getClassDef,
  getInterface,
  resolveNamedType,
  resolveNamedType2,
  checkConcreteClass,
  checkConcreteClassOrInterface,
} from "./typeQueries";
import { typesEqual, isSubType, assignable } from "./typeRelations";

// checkTypes (node) --> type
//
// This routine walks the entire Abstract Syntax Tree, visiting every node.
// For each expression, it computes the type of the expression and returns it.
// For other sorts of nodes, it simply returns NULL.
//
// If errors occur, it returns NULL.
//
// It catches the following errors:
//        ...
//
// This routine also checks that each Function matches its FunctionProto, making
// sure that the parameters have the same names and types.
//         The parm names on a Function do not match those in the FunctionProto
//         There are a different number of parms in Function and FunctionProto
//         The parm/return types do not match in Function and FunctionProto
//
// This routine also identifies primitive operations.
//
export function checkTypes(node: AstNode): Type {
  let t: Type = NULL;

  let resultType: Type;

  let newSelector: string;

  let recvrIsSuper: number;

  let j: number;

  if (node === NULL) return NULL;

  switch (node.op) {
    case Op.HEADER: {
      // in checkTypes
      const header = node as Header;
      t = checkTypes(header.uses);
      t = checkTypes(header.consts);
      t = checkTypes(header.errors);
      t = checkTypes(header.globals);
      t = checkTypes(header.typeDefs);
      t = checkTypes(header.functionProtos);
      t = checkTypes(header.closures); // do clos before funs, so debug printing works
      t = checkTypes(header.functions);
      t = checkTypes(header.interfaces);
      t = checkTypes(header.classes);
      return NULL;
    }

    //    case CODE:                               // in checkTypes

    case Op.USES: {
      // in checkTypes
      const uses = node as Uses;
      t = checkTypes(uses.renamings);
      t = checkTypes(uses.next);
      return NULL;
    }

    case Op.RENAMING: {
      // in checkTypes
      const renaming = node as Renaming;
      t = checkTypes(renaming.next);
      return NULL;
    }

    case Op.INTERFACE: {
      // in checkTypes
      const inter = node as Interface;
      t = checkTypes(inter.typeParms);
      t = checkTypes(inter.extends);
      t = checkTypes(inter.methodProtos);
      t = checkTypes(inter.next);
      return NULL;
    }

    case Op.CLASS_DEF: {
      // in checkTypes
      const cl = node as ClassDef;
      g.currentClass = cl;
      // Create a subtree to represent the type of "self"...
      const nType = new NamedType();
      nType.positionAt(cl);
      nType.id = cl.id;
      nType.myDef = cl;
      let typeArgList: TypeArg = NULL;
      // Build a list of parameters...
      for (
        let typeParm: TypeParm = cl.typeParms;
        typeParm;
        typeParm = typeParm.next
      ) {
        const typeArg = new TypeArg();
        typeArg.positionAt(cl);
        const namedType2 = new NamedType();
        namedType2.positionAt(cl);
        namedType2.id = typeParm.id;
        namedType2.myDef = typeParm;
        typeArg.type = namedType2;
        typeArg.next = typeArgList;
        typeArgList = typeArg;
      }
      // Reverse the list...
      let typeArg: TypeArg = typeArgList;
      while (typeArg) {
        const nextTypeArg: TypeArg = typeArg.next;
        typeArg.next = nType.typeArgs;
        nType.typeArgs = typeArg;
        typeArg = nextTypeArg;
      }
      const pType = new PtrType();
      pType.positionAt(cl);
      pType.baseType = nType;
      cl.typeOfSelf = pType;
      t = checkTypes(cl.typeParms);
      t = checkTypes(cl.implements);
      t = checkTypes(cl.superclass);
      t = checkTypes(cl.fields);
      t = checkTypes(cl.methodProtos);
      t = checkTypes(cl.methods);
      t = checkTypes(cl.next);
      g.currentClass = NULL;
      return NULL;
    }

    //    case BEHAVIOR:                               // in checkTypes

    case Op.TYPE_DEF: {
      // in checkTypes
      const typeDef = node as TypeDef;
      t = checkTypes(typeDef.type);
      // The following check is not really necessary; it is more of a warning...
      //   error (typeDef, "You may not give classes or interfaces a second name");
      t = checkTypes(typeDef.next);
      return NULL;
    }

    case Op.CONST_DECL: {
      // in checkTypes
      const constDecl = node as ConstDecl;
      t = checkTypes(constDecl.expr);
      if (constDecl.expr) {
        if (
          constDecl.expr.op !== Op.CHAR_CONST &&
          constDecl.expr.op !== Op.INT_CONST &&
          constDecl.expr.op !== Op.DOUBLE_CONST &&
          constDecl.expr.op !== Op.BOOL_CONST &&
          constDecl.expr.op !== Op.NULL_CONST &&
          constDecl.expr.op !== Op.STRING_CONST
        ) {
          error(
            node,
            "Unable to determine the value of this constant at compile-time",
          );
        }
      }
      t = checkTypes(constDecl.next);
      return NULL;
    }

    case Op.ERROR_DECL: {
      // in checkTypes
      const errorDecl = node as ErrorDecl;
      t = checkTypes(errorDecl.parmList);
      t = checkTypes(errorDecl.next);
      return NULL;
    }

    case Op.FUNCTION_PROTO: {
      // in checkTypes
      const functionProto = node as FunctionProto;

      // Check that the main function is not external and not private...
      if (functionProto.id === stringMain) {
        if (functionProto.isPrivate) {
          error(
            functionProto,
            "There is no prototype for the 'main' function in the header file",
          );
        }
        if (functionProto.isExternal) {
          error(functionProto, "The 'main' function must not be 'external'");
        }
      }

      t = checkTypes(functionProto.parmList);
      t = checkTypes(functionProto.retType);
      functionProto.retSize = sizeInBytesOfWhole(
        functionProto.retType,
        functionProto.retType,
        0,
      ); // wantPrinting = 0
      t = checkTypes(functionProto.next);
      return NULL;
    }

    case Op.FUNCTION: {
      // in checkTypes
      const fun = node as FunctionDef;

      // If this is a "main" function...
      if (fun.id === stringMain) {
        if (fun.parmList !== NULL) {
          error(fun, "The 'main' function must not have any parameters");
        }
        if (!isVoidType(fun.retType)) {
          error(fun, "The 'main' function must not return a result");
        }
        //   error (fun, "There is no prototype for the 'main' function in the header file");
      }

      // Run through the prototype and make sure that the parameter names and types
      // match exactly...
      const functionProto: FunctionProto = fun.myProto;
      if (functionProto !== NULL) {
        // Make sure each parameter type matches...
        let protoParm: Parameter = functionProto.parmList;
        let funParm: Parameter = fun.parmList;
        for (;;) {
          if (protoParm === NULL && funParm === NULL) break;
          if (protoParm === NULL || funParm === NULL) {
            error(
              fun,
              "This function does not have the same number of parameters as the corresponding prototype",
            );
            error2(functionProto, "Here is the prototype");
            break;
          }
          if (!typesEqual(protoParm.type, funParm.type)) {
            error(
              funParm,
              "The type of this parameter does not match the type of the corresponding parameter in the prototype",
            );
            error2(fun, "Here is the function");
            errorWithType(
              "The parameter type in the function is",
              funParm.type,
            );
            errorWithType(
              "The parameter type in the function prototype is",
              protoParm.type,
            );
          }
          // Make sure that the parameters have the same names...
          if (protoParm.id !== funParm.id) {
            error(
              funParm,
              "The name of this parameter does not match the name of the corresponding parameter in the function prototype",
            );
            error2(fun, "Here is the function");
            error2(
              protoParm,
              "Here is the name used in the function prototype",
            );
          }
          protoParm = protoParm.next as Parameter;
          funParm = funParm.next as Parameter;
        }

        // Make sure the return types match...
        if (!typesEqual(fun.retType, functionProto.retType)) {
          error(
            fun,
            "The return type of this function does not match the corresponding prototype",
          );
          errorWithType("The return type in the function is", fun.retType);
          errorWithType(
            "The return type in the function prototype is",
            functionProto.retType,
          );
        }
      }

      t = checkTypes(fun.parmList);
      t = checkTypes(fun.retType);
      t = checkTypes(fun.locals);
      t = checkTypes(fun.stmts);

      t = checkTypes(fun.next);

      return NULL;
    }

    case Op.METHOD_PROTO: {
      // in checkTypes
      const methodProto = node as MethodProto;

      // Check to see if this selector could override a built-in operator.
      // For example, overriding "+" makes "ptrToObj + xxx" ambiguous.  However,
      // some methods are okay.  For example, we can have a method for "*" since
      // "ptrToObj * x" would otherwise be illegal...
      if (methodProto.kind === Op.PREFIX) {
        switch (primitiveSymbolOf(methodProto.selector)) {
          case Op.UNARY_STAR:
            error(
              methodProto,
              "Defining a prefix method with this selector causes confusion with the built-in dereference operator, in '* ptrToObj'",
            );
            break;
          case Op.UNARY_BANG:
            error(
              methodProto,
              "Defining a prefix method with this selector causes confusion with a built-in operator in the boolean expression '! ptrToObj'",
            );
            break;
          case Op.UNARY_AMP:
            error(
              methodProto,
              "Defining a prefix method with this selector causes confusion with the built-in address-of operator",
            );
            break;
        }
      }
      if (methodProto.kind === Op.INFIX) {
        switch (primitiveSymbolOf(methodProto.selector)) {
          case Op.MINUS:
            error(
              methodProto,
              "Defining an infix method with this selector causes confusion with built-in pointer subtraction in 'ptrToObj - x'",
            );
            break;
          case Op.PLUS:
            error(
              methodProto,
              "Defining an infix method with this selector causes confusion with built-in pointer addition in 'ptrToObj + x'",
            );
            break;
          case Op.BAR_BAR:
            error(
              methodProto,
              "Defining an infix method with this selector causes confusion with a built-in operator in the boolean expression 'ptrToObj || x'",
            );
            break;
          case Op.AMP_AMP:
            error(
              methodProto,
              "Defining an infix method with this selector causes confusion with a built-in operator in the boolean expression 'ptrToObj && x'",
            );
            break;
          case Op.EQUAL_EQUAL:
            error(
              methodProto,
              "Defining an infix method with this selector causes confusion with the built-in EQUALS operator",
            );
            break;
          case Op.NOT_EQUAL:
            error(
              methodProto,
              "Defining an infix method with this selector causes confusion with the built-in NOT-EQUALS operator",
            );
            break;
        }
      }
      t = checkTypes(methodProto.parmList);
      t = checkTypes(methodProto.retType);
      methodProto.retSize = sizeInBytesOfWhole(
        methodProto.retType,
        methodProto.retType,
        0,
      ); // wantPrinting = 0
      t = checkTypes(methodProto.next);
      return NULL;
    }

    case Op.METHOD: {
      // in checkTypes
      const meth = node as Method;

      t = checkTypes(meth.parmList);
      t = checkTypes(meth.retType);
      t = checkTypes(meth.locals);
      t = checkTypes(meth.stmts);

      t = checkTypes(meth.next);

      return NULL;
    }

    case Op.TYPE_PARM: {
      // in checkTypes
      const typeParm = node as TypeParm;
      // Make sure that the constraint type is not a basic type...
      if (
        isCharType(typeParm.type) ||
        isIntType(typeParm.type) ||
        isBoolType(typeParm.type) ||
        isDoubleType(typeParm.type) ||
        isVoidType(typeParm.type) ||
        isTypeOfNullType(typeParm.type)
      ) {
        error(
          typeParm,
          "The constraint on this type parameter is a basic type; this is meaningless, since this parameter can only be instantiated by that type itself",
        );
        errorWithType("The constraint is", typeParm.type);
      }
      t = checkTypes(typeParm.type);
      t = checkTypes(typeParm.next);
      return NULL;
    }

    case Op.TYPE_ARG: {
      // in checkTypes
      const typeArg = node as TypeArg;
      t = checkTypes(typeArg.type);
      t = checkTypes(typeArg.next);
      return NULL;
    }

    case Op.CHAR_TYPE: // in checkTypes
      return NULL;

    case Op.INT_TYPE: // in checkTypes
      return NULL;

    case Op.DOUBLE_TYPE: // in checkTypes
      return NULL;

    case Op.BOOL_TYPE: // in checkTypes
      return NULL;

    case Op.VOID_TYPE: // in checkTypes
      return NULL;

    case Op.TYPE_OF_NULL_TYPE: // in checkTypes
      return NULL;

    case Op.ANY_TYPE: // in checkTypes
      return NULL;

    case Op.PTR_TYPE: {
      // in checkTypes
      const pType = node as PtrType;
      t = checkTypes(pType.baseType);
      if (pType.baseType && pType.baseType.op === Op.VOID_TYPE && g.safe) {
        error(
          pType,
          "Using 'ptr to void' is unsafe; you must compile with the 'unsafe' option if you wish to do this",
        );
      }
      return NULL;
    }

    case Op.ARRAY_TYPE: {
      // in checkTypes
      const aType = node as ArrayType;
      t = checkTypes(aType.sizeExpr);
      if (t && !isIntType(t)) {
        error(aType, "The array size expression must have type 'int'");
      }
      if (aType.sizeExpr && aType.sizeExpr.op !== Op.INT_CONST) {
        error(
          aType,
          "The array size expression must be an integer value determinable at compile-time",
        );
      }
      t = checkTypes(aType.baseType);
      return NULL;
    }

    case Op.RECORD_TYPE: {
      // in checkTypes
      const rType = node as RecordType;
      t = checkTypes(rType.fields);
      return NULL;
    }

    case Op.FUNCTION_TYPE: {
      // in checkTypes
      const fType = node as FunctionType;
      t = checkTypes(fType.parmTypes);
      t = checkTypes(fType.retType);
      setParmSizeInFunctionType(fType);
      return NULL;
    }

    case Op.NAMED_TYPE: {
      // in checkTypes
      const nType = node as NamedType;
      t = checkTypes(nType.typeArgs);
      if (nType.myDef !== NULL) {
        switch (nType.myDef.op) {
          case Op.TYPE_PARM:
            if (nType.typeArgs) {
              error(
                node,
                "This is the name of a type parameter of this class or interface; this type must not be followed with '[TypeArgs]'",
              );
            }
            break;

          case Op.INTERFACE: {
            const inter = nType.myDef as Interface;
            checkTypeInstantiation(
              nType.typeArgs,
              inter.typeParms,
              inter,
              nType,
            );
            break;
          }

          case Op.CLASS_DEF: {
            const cl = nType.myDef as ClassDef;
            checkTypeInstantiation(nType.typeArgs, cl.typeParms, cl, nType);
            break;
          }

          case Op.TYPE_DEF:
            if (nType.typeArgs) {
              error(
                node,
                "This is the name of a defined type; this type must not be followed with '[TypeArgs]'",
              );
              error2(nType.myDef, "Here is the type definition");
            }
            break;

          default:
            programLogicError("NamedType->myDef is an unexpected value");
        }
      }
      return NULL;
    }

    case Op.IF_STMT: {
      // in checkTypes
      const ifStmt = node as IfStmt;
      // t = checkTypes (ifStmt->expr);    // This is done in checkAssignment
      // Make sure the conditional expression has type boolean...
      ifStmt.expr = checkAssignment(
        ifStmt.expr,
        g.basicBoolType,
        "The conditional expression in this IF statement does not have type 'bool'",
        NULL,
      );
      t = checkTypes(ifStmt.thenStmts);
      t = checkTypes(ifStmt.elseStmts);
      t = checkTypes(ifStmt.next);
      return NULL;
    }

    case Op.ASSIGN_STMT: {
      // in checkTypes
      const assignStmt = node as AssignStmt;
      const t2: Type = checkTypes(assignStmt.lvalue);
      if (!isLValue(assignStmt.lvalue)) {
        error(
          assignStmt.lvalue,
          "The lefthand side of this assignment is not an l-value; it is not something that can be assigned to",
        );
      }
      assignStmt.sizeInBytes = sizeInBytesOfWhole(t2, node, 0); // wantPrinting = 0
      // t = checkTypes (assignStmt->expr);    // This is done in checkAssignment
      // Make sure the RHS expression has the right type...
      assignStmt.expr = checkAssignment(
        assignStmt.expr,
        t2,
        "The expression on the righthand side of this assignment does not have the correct type",
        assignStmt,
      );
      t = checkTypes(assignStmt.next);
      return NULL;
    }

    case Op.CALL_STMT: {
      // in checkTypes
      const callStmt = node as CallStmt;
      t = checkTypes(callStmt.expr);
      if (!isVoidType(t)) {
        error(
          node,
          "This function returns a value; you must either assign this value to some variable or change the function to return nothing",
        );
        errorWithType("Here is the type returned", t);
      }
      t = checkTypes(callStmt.next);
      return NULL;
    }

    case Op.SEND_STMT: {
      // in checkTypes
      const sendStmt = node as SendStmt;
      t = checkTypes(sendStmt.expr);
      if (!isVoidType(t)) {
        error(
          node,
          "This send-statement returns a value; you must either assign this value to some variable or change the method to return nothing",
        );
        errorWithType("Here is the type returned", t);
      }
      t = checkTypes(sendStmt.next);
      return NULL;
    }

    case Op.WHILE_STMT: {
      // in checkTypes
      const whileStmt = node as WhileStmt;
      // t = checkTypes (whileStmt->expr);  // Done in checkAssignment below...
      // Make sure the conditional expression has type boolean...
      whileStmt.expr = checkAssignment(
        whileStmt.expr,
        g.basicBoolType,
        "The conditional expression in this WHILE statement does not have type 'bool'",
        NULL,
      );
      t = checkTypes(whileStmt.stmts);
      t = checkTypes(whileStmt.next);
      return NULL;
    }

    case Op.DO_STMT: {
      // in checkTypes
      const doStmt = node as DoStmt;
      t = checkTypes(doStmt.stmts);
      // t = checkTypes (doStmt->expr);  // Done in checkAssignment below...
      // Make sure the conditional expression has type boolean...
      doStmt.expr = checkAssignment(
        doStmt.expr,
        g.basicBoolType,
        "The conditional expression in 'DO stmts UNTIL expr' does not have type 'bool'",
        NULL,
      );
      t = checkTypes(doStmt.next);
      return NULL;
    }

    case Op.BREAK_STMT: {
      // in checkTypes
      const breakStmt = node as BreakStmt;
      t = checkTypes(breakStmt.next);
      return NULL;
    }

    case Op.CONTINUE_STMT: {
      // in checkTypes
      const continueStmt = node as ContinueStmt;
      t = checkTypes(continueStmt.next);
      return NULL;
    }

    case Op.RETURN_STMT: {
      // in checkTypes
      const returnStmt = node as ReturnStmt;
      // t = checkTypes (returnStmt->expr);   // Checked below in checkAssignment...
      if (returnStmt.enclosingMethOrFunction) {
        if (returnStmt.enclosingMethOrFunction.op === Op.METHOD) {
          const meth = returnStmt.enclosingMethOrFunction as Method;
          resultType = meth.retType;
        } else if (returnStmt.enclosingMethOrFunction.op === Op.FUNCTION) {
          const fun = returnStmt.enclosingMethOrFunction as FunctionDef;
          resultType = fun.retType;
        } else {
          programLogicError("NULL retType; we should have void instead");
        }
        if (isVoidType(resultType)) {
          if (returnStmt.expr) {
            // If problems, resultType will be NULL; isVoid will return true...
            error(
              returnStmt.expr,
              "This method/function does not return a value, yet one is provided in this RETURN statement",
            );
          }
        } else {
          if (returnStmt.expr) {
            // Make sure the return expression is compatible with the resultType...
            returnStmt.expr = checkAssignment(
              returnStmt.expr,
              resultType,
              "The value in this RETURN statement does not have the type being returned by this method/function",
              NULL,
            );
            returnStmt.retSize = sizeInBytesOfWhole(resultType, returnStmt, 0);
          } else {
            programLogicError("Checked during parsing");
            error(
              returnStmt.expr,
              "This method/function returns a value, yet none is provided in this RETURN statement",
            );
          }
        }
      }
      t = checkTypes(returnStmt.next);
      return NULL;
    }

    case Op.FOR_STMT: {
      // in checkTypes
      const forStmt = node as ForStmt;
      const t2: Type = checkTypes(forStmt.lvalue);
      if (isPtrType(t2)) {
        if (g.safe) {
          error(
            forStmt.lvalue,
            "Using a ptr as an index in a FOR statement is an unsafe operation; you must compile with the 'unsafe' option if you wish to do this",
          );
        }
      } else if (!isIntType(t2)) {
        error(
          forStmt.lvalue,
          "The index of this FOR statement must have type 'int'",
        );
      }
      if (!isLValue(forStmt.lvalue)) {
        error(
          forStmt.lvalue,
          "The index of this FOR statement is not an l-value; it is not something that can be assigned to",
        );
      }
      if (!isPtrType(t2) || !isPtrType(checkTypes(forStmt.expr1))) {
        forStmt.expr1 = checkAssignment(
          forStmt.expr1,
          g.basicIntType,
          "The starting value in this FOR statement does not have the correct type",
          NULL,
        );
      }
      if (!isPtrType(t2) || !isPtrType(checkTypes(forStmt.expr2))) {
        forStmt.expr2 = checkAssignment(
          forStmt.expr2,
          g.basicIntType,
          "The stopping value in this FOR statement does not have the correct type",
          NULL,
        );
      }
      // t = checkTypes (forStmt->expr3);  // Checked below in checkAssignment
      forStmt.expr3 = checkAssignment(
        forStmt.expr3,
        g.basicIntType,
        "The increment value in this FOR statement does not have the correct type",
        NULL,
      );
      const intConst = forStmt.expr3 as IntConst;
      if (intConst && intConst.op === Op.INT_CONST && intConst.ivalue < 1) {
        error(
          forStmt.expr3,
          "The step expression in this FOR loop is negative",
        );
      }
      t = checkTypes(forStmt.stmts);
      t = checkTypes(forStmt.next);
      return NULL;
    }

    case Op.SWITCH_STMT: {
      // in checkTypes
      const switchStmt = node as SwitchStmt;
      switchStmt.expr = checkAssignment(
        switchStmt.expr,
        g.basicIntType,
        "The expression in this SWITCH statement must have type 'int'",
        NULL,
      );
      // Run through the case clauses and process them...
      let numberOfCases: number = 0;
      for (let cas: Case = switchStmt.caseList; cas !== NULL; cas = cas.next) {
        numberOfCases = numberOfCases + 1;
        cas.expr = checkAssignment(
          cas.expr,
          g.basicIntType,
          "The expression following CASE must have type 'int'",
          NULL,
        );
        cas.expr = evalExprsIn(cas.expr) as Expression;
        if (cas.expr.op !== Op.INT_CONST) {
          error(
            cas.expr,
            "The value following CASE must be an integer whose value can be determined at compile-time",
          );
        } else {
          cas.ivalue = (cas.expr as IntConst).ivalue;
          if (cas.ivalue > switchStmt.highValue) {
            switchStmt.highValue = cas.ivalue;
          }
          if (cas.ivalue < switchStmt.lowValue) {
            switchStmt.lowValue = cas.ivalue;
          }
        }
        t = checkTypes(cas.stmts);
      }

      // Next, check to make sure we have no duplicate values.
      const caseByValue = new Map<number, Case>();
      for (let cas: Case = switchStmt.caseList; cas; cas = cas.next) {
        const other = caseByValue.get(cas.ivalue);
        if (other) {
          error(
            other,
            "This CASE clause has the same value as some other CASE in this SWITCH",
          );
          error2(cas, "Here is another CASE clause with the same value");
        } else {
          caseByValue.set(cas.ivalue, cas);
        }
      }

      t = checkTypes(switchStmt.defaultStmts);
      t = checkTypes(switchStmt.next);
      return NULL;
    }

    case Op.TRY_STMT: {
      // in checkTypes
      const tryStmt = node as TryStmt;
      t = checkTypes(tryStmt.stmts);
      t = checkTypes(tryStmt.catchList);
      // Run thru the catch clauses and make sure each is different...
      const tempMap: Mapping<string, AstNode> = new Mapping<string, AstNode>(
        NULL,
      );
      for (let cat: Catch = tryStmt.catchList; cat; cat = cat.next) {
        const def: AstNode = tempMap.find(cat.id);
        if (def) {
          error(
            cat,
            "This CATCH clause catches the same error as some other CATCH in this TRY statement",
          );
          error2(def, "Here is another CATCH clause for the same error");
        } else {
          tempMap.enter(cat.id, cat);
        }
      }
      if (tryStmt.catchList === NULL) {
        error(
          tryStmt,
          "This TRY statement has no CATCH clauses; either eliminate 'try' and 'endTry' or add some CATCH clauses",
        );
      }
      t = checkTypes(tryStmt.next);
      return NULL;
    }

    case Op.THROW_STMT: {
      // in checkTypes
      const throwStmt = node as ThrowStmt;
      // t = checkTypes (throwStmt->argList);  // Done within checkArgList...
      if (throwStmt.myDef) {
        checkArgList(
          throwStmt.argList,
          throwStmt.myDef.parmList,
          throwStmt.myDef,
          throwStmt,
        );
      }
      t = checkTypes(throwStmt.next);
      return NULL;
    }

    case Op.FREE_STMT: {
      // in checkTypes
      const freeStmt = node as FreeStmt;
      t = checkTypes(freeStmt.expr);
      if (!isPtrType(t)) {
        error(
          freeStmt.expr,
          "The expression in this FREE statement is not a pointer",
        );
      }
      if (g.safe) {
        error(
          node,
          "Using the FREE statement is an unsafe operation; you must compile with the 'unsafe' option if you wish to do this",
        );
      }
      t = checkTypes(freeStmt.next);
      return NULL;
    }

    case Op.DEBUG_STMT: {
      // in checkTypes
      const debugStmt = node as DebugStmt;
      t = checkTypes(debugStmt.next);
      return NULL;
    }

    case Op.CASE: // in checkTypes
      programLogicError("This is handled in SWITCH_STMT");
      return NULL;

    case Op.CATCH: {
      // in checkTypes
      const cat = node as Catch;
      t = checkTypes(cat.parmList);
      // Take a look at the errorDecl...
      if (cat.myDef) {
        // Make sure each parm type matches according to contra-variance...
        let protoParm: Parameter = cat.myDef.parmList;
        let subParm: Parameter = cat.parmList;
        for (;;) {
          if (protoParm === NULL && subParm === NULL) break;
          if (protoParm === NULL || subParm === NULL) {
            error(
              cat,
              "This catch does not have the same number of parameters as the corresponding error declaration",
            );
            error2(cat.myDef, "Here is the error declaration");
            break;
          }
          if (!assignable(subParm.type, protoParm.type)) {
            error(
              subParm,
              "The type of this parameter fails to match the type of the corresponding parameter in the error declaration (perhaps it is not general enough)",
            );
            error2(cat.myDef, "Here is the error declaration");
            errorWithType(
              "The type of this parameter in the error declaration is",
              protoParm.type,
            );
            errorWithType(
              "The type of this parameter in the catch clause is",
              subParm.type,
            );
          }
          protoParm = protoParm.next as Parameter;
          subParm = subParm.next as Parameter;
        }
      }
      t = checkTypes(cat.stmts);
      // At this point the "offset"s have been assigned sequentially; these
      // args will be pushed using these offsets during a throw.  Go through
      // the parms and copy all offsets into the "throwSideOffset"s.
      for (
        let parm: Parameter = cat.parmList;
        parm;
        parm = parm.next as Parameter
      ) {
        parm.throwSideOffset = parm.offset;
      }

      t = checkTypes(cat.next);
      return NULL;
    }

    case Op.GLOBAL: {
      // in checkTypes
      const global = node as Global;
      const t2: Type = checkTypes(global.type);
      // t = checkTypes (global->initExpr);    // done in checkAssignment
      // First, check the expression to make sure it is static...
      // Make sure the initializing expression (if any) has the correct type...
      if (global.initExpr) {
        global.initExpr = checkAssignment(
          global.initExpr,
          global.type,
          "The initializing expression does not have the correct type",
          NULL,
        );
      }
      global.initExpr = evalExprsIn(global.initExpr) as Expression;
      checkStaticData(global.initExpr, global);
      t = checkTypes(global.next);
      return t2;
    }

    case Op.LOCAL: {
      // in checkTypes
      const local = node as Local;
      t = checkTypes(local.type);
      local.sizeInBytes = sizeInBytesOfWhole(local.type, local, 1);
      // t2 = checkTypes (local->initExpr);    // done in checkAssignment
      // Make sure the initializing expression (if any) has the correct type...
      if (local.initExpr) {
        local.initExpr = checkAssignment(
          local.initExpr,
          local.type,
          "The initializing expression does not have the correct type",
          NULL,
        );
      }
      t = checkTypes(local.next);
      return NULL;
    }

    case Op.PARAMETER: {
      // in checkTypes
      const parm = node as Parameter;
      t = checkTypes(parm.type);
      parm.sizeInBytes = sizeInBytesOfWhole(parm.type, parm, 1);
      t = checkTypes(parm.next);
      return NULL;
    }

    case Op.CLASS_FIELD: {
      // in checkTypes
      const classField = node as ClassField;
      t = checkTypes(classField.type);
      t = checkTypes(classField.next);
      return NULL;
    }

    case Op.RECORD_FIELD: {
      // in checkTypes
      const recordField = node as RecordField;
      t = checkTypes(recordField.type);
      t = checkTypes(recordField.next);
      return NULL;
    }

    case Op.INT_CONST: // in checkTypes
      return g.basicIntType;

    case Op.DOUBLE_CONST: {
      // in checkTypes
      const doubleConst = node as DoubleConst;
      return g.basicDoubleType;
    }

    case Op.CHAR_CONST: // in checkTypes
      return g.basicCharType;

    case Op.STRING_CONST: // in checkTypes
      return g.basicCharArrayPtrType;

    case Op.BOOL_CONST: // in checkTypes
      return g.basicBoolType;

    case Op.NULL_CONST: // in checkTypes
      return g.basicTypeOfNullType;

    case Op.CALL_EXPR: {
      // in checkTypes
      const callExpr = node as CallExpr;

      // Identify primitive functions, and check their types...
      switch (primitiveSymbolOf(callExpr.id)) {
        // Check for primitive functions...

        case Op.INT_TO_DOUBLE: // in checkTypes for CALL_EXPR...
          if (argCount(callExpr.argList) === 1) {
            callExpr.argList.expr = checkAssignment(
              callExpr.argList.expr,
              g.basicIntType,
              "Primitive INT_TO_DOUBLE expects its argument to be of type int",
              NULL,
            );
            callExpr.primitiveSymbol = Op.PRIMITIVE_INT_TO_DOUBLE;
          } else {
            error(
              callExpr,
              "Primitive INT_TO_DOUBLE expects exactly one argument",
            );
          }
          // updateMaxArgBytes (8); // allocate frame space, in case we insert a real call
          return g.basicDoubleType;

        case Op.DOUBLE_TO_INT: // in checkTypes for CALL_EXPR...
          if (argCount(callExpr.argList) === 1) {
            callExpr.argList.expr = checkAssignment(
              callExpr.argList.expr,
              g.basicDoubleType,
              "Primitive DOUBLE_TO_INT expects its argument to be of type double",
              NULL,
            );
            callExpr.primitiveSymbol = Op.PRIMITIVE_DOUBLE_TO_INT;
          } else {
            error(
              callExpr,
              "Primitive DOUBLE_TO_INT expects exactly one argument",
            );
          }
          // updateMaxArgBytes (8); // allocate frame space, in case we insert a real call
          return g.basicIntType;

        case Op.INT_TO_CHAR: // in checkTypes for CALL_EXPR...
          if (argCount(callExpr.argList) === 1) {
            callExpr.argList.expr = checkAssignment(
              callExpr.argList.expr,
              g.basicIntType,
              "Primitive INT_TO_CHAR expects its argument to be of type int",
              NULL,
            );
            callExpr.primitiveSymbol = Op.PRIMITIVE_INT_TO_CHAR;
          } else {
            error(
              callExpr,
              "Primitive INT_TO_CHAR expects exactly one argument",
            );
          }
          // updateMaxArgBytes (4); // allocate frame space, in case we insert a real call
          return g.basicCharType;

        case Op.CHAR_TO_INT: // in checkTypes for CALL_EXPR...
          if (argCount(callExpr.argList) === 1) {
            callExpr.argList.expr = checkAssignment(
              callExpr.argList.expr,
              g.basicCharType,
              "Primitive CHAR_TO_INT expects its argument to be of type char",
              NULL,
            );
            callExpr.primitiveSymbol = Op.PRIMITIVE_CHAR_TO_INT;
          } else {
            error(
              callExpr,
              "Primitive CHAR_TO_INT expects exactly one argument",
            );
          }
          // updateMaxArgBytes (4); // allocate frame space, in case we insert a real call
          return g.basicIntType;

        case Op.PTR_TO_BOOL: // in checkTypes for CALL_EXPR...
          if (argCount(callExpr.argList) === 1) {
            callExpr.argList.expr = checkAssignment(
              callExpr.argList.expr,
              g.basicAnyPtrType,
              "Primitive PTR_TO_BOOL expects its argument to be of type ptr",
              NULL,
            );
            callExpr.primitiveSymbol = Op.PRIMITIVE_PTR_TO_BOOL;
          } else {
            error(
              callExpr,
              "Primitive PTR_TO_BOOL expects exactly one argument",
            );
          }
          // updateMaxArgBytes (4); // allocate frame space, in case we insert a real call
          return g.basicBoolType;

        case Op.POS_INF: // in checkTypes for CALL_EXPR...
          programLogicError("POS_INF was eliminated in evalExprs");
        //   error (callExpr, "Primitive POS_INF expects no arguments");
        // updateMaxArgBytes (8); // allocate frame space, in case we insert a real call

        case Op.NEG_INF: // in checkTypes for CALL_EXPR...
          programLogicError("NEG_INF was eliminated in evalExprs");
        //   error (callExpr, "Primitive NEG_INF expects no arguments");
        // updateMaxArgBytes (8); // allocate frame space, in case we insert a real call

        case Op.NEG_ZERO: // in checkTypes for CALL_EXPR...
          programLogicError("NEG_ZERO was eliminated in evalExprs");
        //   error (callExpr, "Primitive NEG_ZERO expects no arguments");
        // updateMaxArgBytes (8); // allocate frame space, in case we insert a real call

        case Op.I_IS_ZERO: // in checkTypes for CALL_EXPR...
          if (argCount(callExpr.argList) === 1) {
            callExpr.argList.expr = checkAssignment(
              callExpr.argList.expr,
              g.basicIntType,
              "Primitive I_IS_ZERO expects its argument to be of type int",
              NULL,
            );
            callExpr.primitiveSymbol = Op.PRIMITIVE_I_IS_ZERO;
          } else {
            error(callExpr, "Primitive I_IS_ZERO expects exactly one argument");
          }
          // updateMaxArgBytes (4); // allocate frame space, in case we insert a real call
          return g.basicBoolType;

        case Op.I_NOT_ZERO: // in checkTypes for CALL_EXPR...
          if (argCount(callExpr.argList) === 1) {
            callExpr.argList.expr = checkAssignment(
              callExpr.argList.expr,
              g.basicIntType,
              "Primitive I_NOT_ZERO expects its argument to be of type int",
              NULL,
            );
            callExpr.primitiveSymbol = Op.PRIMITIVE_I_NOT_ZERO;
          } else {
            error(
              callExpr,
              "Primitive I_NOT_ZERO expects exactly one argument",
            );
          }
          // updateMaxArgBytes (4); // allocate frame space, in case we insert a real call
          return g.basicBoolType;

        default:
          // Continue below, checking for user-defined functions...
          break;
      }

      if (callExpr.myDef) {
        if (
          callExpr.myDef.op === Op.LOCAL ||
          callExpr.myDef.op === Op.GLOBAL ||
          callExpr.myDef.op === Op.PARAMETER ||
          callExpr.myDef.op === Op.CLASS_FIELD
        ) {
          const varDecl: VarDecl = callExpr.myDef as Local;
          const fType: FunctionType = getFunctionType(varDecl.type);
          if (fType !== NULL) {
            // Make sure each arg type matches the corresponding parm type...
            checkArgList2(callExpr.argList, fType.parmTypes, fType, callExpr);
            // Next line untested
            callExpr.retSize = sizeInBytesOfWhole(
              fType.retType,
              fType.retType,
              0,
            ); // wantPrinting = 0
            return fType.retType;
          } else {
            error(
              callExpr,
              "The thing you are invoking here does not have type 'ptr to function'",
            );
            error2(varDecl, "Here is its definition");
            return NULL;
          }
        } else if (callExpr.myDef.op === Op.FUNCTION_PROTO) {
          const functionProto = callExpr.myDef as FunctionProto;
          // Make sure each arg type matches the corresponding parm type...
          checkArgList(
            callExpr.argList,
            functionProto.parmList,
            functionProto,
            callExpr,
          );
          //         functionProto->totalParmSize, functionProto->id->chars);
          callExpr.retSize = sizeInBytesOfWhole(
            functionProto.retType,
            functionProto.retType,
            0,
          ); // wantPrinting = 0
          return functionProto.retType;
        } else {
          programLogicError(
            "Already checked that callExpr->myDef was the right sort of thing",
          );
        }
      } else {
        error(
          callExpr,
          "There is no function with this name (nor is there a variable with this name known at this point)",
        );
        return g.basicVoidType;
      }
    }

    case Op.SEND_EXPR: {
      // in checkTypes
      const sendExpr = node as SendExpr;

      // If the recvr is "super"...
      if (sendExpr.receiver.op === Op.SUPER_EXPR) {
        recvrIsSuper = 1;

        // Else, if the recvr is "*super"...
      } else if (
        sendExpr.receiver.op === Op.SEND_EXPR &&
        primitiveSymbolOf((sendExpr.receiver as SendExpr).selector) ===
          Op.UNARY_STAR &&
        (sendExpr.receiver as SendExpr).receiver.op === Op.SUPER_EXPR
      ) {
        error(
          sendExpr.receiver,
          "Dereferencing super is not allowed; either use '* self' or use super directly, as in 'super.meth (x)' or 'super at: x put: y' or 'super ++ x'",
        );
        return NULL;
      } else {
        recvrIsSuper = 0;
      }

      // Determine the type of the receiver expression...
      if (recvrIsSuper) {
        if (g.currentClass === NULL) {
          error(
            sendExpr.receiver,
            "Super may only be used within a method, not within a function",
          );
        } else {
          t = g.currentClass.typeOfSelf;
        }
      } else {
        t = checkTypes(sendExpr.receiver);
      }
      t = resolveNamedType(t);
      if (t === NULL) return NULL;

      // This will be set if we have "*any".  If any doesn't understand prefix *,
      // then we'll print out a special error message such as "deref is invalid".
      let looksLikeDeref: number = 0;

      // See if we are dealing with a primitive message, such as "+"...
      switch (primitiveSymbolOf(sendExpr.selector)) {
        // Check for primitive messages...

        case Op.PLUS: // in checkTypes for SEND_EXPR...
          resultType = checkForPrimitive(
            sendExpr,
            t,
            Op.PRIMITIVE_I_ADD,
            Op.PRIMITIVE_D_ADD,
          );
          if (resultType) return resultType;
          // Check for the special case of ptr+int...
          if (isPtrType(t)) {
            if (argCount(sendExpr.argList) === 1) {
              const t2: Type = checkTypes(sendExpr.argList.expr);
              if (isIntType(t2)) {
                if (g.safe) {
                  error(
                    sendExpr,
                    "Adding ptrs to ints is an unsafe operation; you must compile with the 'unsafe' option if you wish to do this",
                  );
                }
                sendExpr.primitiveSymbol = Op.PRIMITIVE_I_ADD;
                return t;
              } else {
                error(
                  sendExpr,
                  "This built-in operator expects the right operand to be an int",
                );
                return t;
              }
            }
          }
          break;

        case Op.MINUS: // in checkTypes for SEND_EXPR...
          resultType = checkForPrimitive(
            sendExpr,
            t,
            Op.PRIMITIVE_I_SUB,
            Op.PRIMITIVE_D_SUB,
          );
          if (resultType) return resultType;
          // Check for the special case of ptr-int or ptr-ptr...
          if (isPtrType(t)) {
            if (argCount(sendExpr.argList) === 1) {
              const t2: Type = checkTypes(sendExpr.argList.expr);
              if (isIntType(t2)) {
                if (g.safe) {
                  error(
                    sendExpr,
                    "Subtracting an int from a ptr is an unsafe operation; you must compile with the 'unsafe' option if you wish to do this",
                  );
                }
                sendExpr.primitiveSymbol = Op.PRIMITIVE_I_SUB;
                return t;
              } else if (isPtrType(t2)) {
                if (g.safe) {
                  error(
                    sendExpr,
                    "Subtracting a ptr from a ptr is an unsafe operation; you must compile with the 'unsafe' option if you wish to do this",
                  );
                }
                sendExpr.primitiveSymbol = Op.PRIMITIVE_I_SUB;
                return g.basicIntType;
              } else {
                error(
                  sendExpr,
                  "This built-in operator expects the right operand to be an int",
                );
                return t;
              }
            }
          }
          break;

        case Op.UNARY_MINUS: // in checkTypes for SEND_EXPR...
          // Check for the special case of -char, -int, or -double...
          if (argCount(sendExpr.argList) === 0) {
            if (isIntType(t)) {
              sendExpr.primitiveSymbol = Op.PRIMITIVE_I_NEG;
              return t;
            } else if (isDoubleType(t)) {
              sendExpr.primitiveSymbol = Op.PRIMITIVE_D_NEG;
              return t;
            } else if (isCharType(t)) {
              sendExpr.receiver = insertCharToInt(sendExpr.receiver);
              sendExpr.primitiveSymbol = Op.PRIMITIVE_I_NEG;
              return g.basicIntType;
            }
          }
          break;

        case Op.UNARY_STAR: {
          // in checkTypes for SEND_EXPR...
          looksLikeDeref = 1;
          const pType: PtrType = getPtrType(t);
          if (pType) {
            sendExpr.primitiveSymbol = Op.PRIMITIVE_DEREF;
            return pType.baseType;
          }
          break;
        }

        case Op.STAR: // in checkTypes for SEND_EXPR...
          resultType = checkForPrimitive(
            sendExpr,
            t,
            Op.PRIMITIVE_I_MUL,
            Op.PRIMITIVE_D_MUL,
          );
          if (resultType) return resultType;
          break;

        case Op.SLASH: // in checkTypes for SEND_EXPR...
          resultType = checkForPrimitive(
            sendExpr,
            t,
            Op.PRIMITIVE_I_DIV,
            Op.PRIMITIVE_D_DIV,
          );
          if (resultType) return resultType;
          break;

        case Op.PERCENT: // in checkTypes for SEND_EXPR...
          resultType = checkForPrimitive2(sendExpr, t, Op.PRIMITIVE_I_REM);
          if (resultType) return resultType;
          break;

        case Op.LESS_LESS: // in checkTypes for SEND_EXPR...
          resultType = checkForPrimitive2(sendExpr, t, Op.PRIMITIVE_I_SLL);
          if (resultType) return resultType;
          break;

        case Op.GREATER_GREATER: // in checkTypes for SEND_EXPR...
          resultType = checkForPrimitive2(sendExpr, t, Op.PRIMITIVE_I_SRA);
          if (resultType) return resultType;
          break;

        case Op.GREATER_GREATER_GREATER: // in checkTypes for SEND_EXPR...
          resultType = checkForPrimitive2(sendExpr, t, Op.PRIMITIVE_I_SRL);
          if (resultType) return resultType;
          break;

        case Op.BAR: // in checkTypes for SEND_EXPR...
          resultType = checkForPrimitive2(sendExpr, t, Op.PRIMITIVE_I_OR);
          if (resultType) return resultType;
          break;

        case Op.CARET: // in checkTypes for SEND_EXPR...
          resultType = checkForPrimitive2(sendExpr, t, Op.PRIMITIVE_I_XOR);
          if (resultType) return resultType;
          break;

        case Op.UNARY_AMP: // in checkTypes for SEND_EXPR...
          if (sendExpr.receiver.op === Op.VARIABLE_EXPR) {
            const varExpr = sendExpr.receiver as VariableExpr;
            const functionProto = varExpr.myDef as FunctionProto;
            if (
              functionProto !== NULL &&
              functionProto.op === Op.FUNCTION_PROTO
            ) {
              error(
                sendExpr,
                "Taking the address of a function is not allowed; just use the function name directly and a 'ptr to function' will be understood",
              );
            }
          }
          if (isLValue(sendExpr.receiver)) {
            sendExpr.primitiveSymbol = Op.PRIMITIVE_ADDRESS_OF;
            const pType = new PtrType();
            pType.positionAt(sendExpr);
            pType.baseType = t;
            // If we are compiling with "safe"
            if (g.safe) {
              if (sendExpr.receiver.op === Op.FIELD_ACCESS) {
                error(
                  sendExpr,
                  "Taking the address of field within a record or object is an unsafe operation; you must compile with the 'unsafe' option if you wish to do this",
                );
              }
              if (sendExpr.receiver.op === Op.ARRAY_ACCESS) {
                error(
                  sendExpr,
                  "Taking the address of an element within an array is an unsafe operation; you must compile with the 'unsafe' option if you wish to do this",
                );
              }
              if (sendExpr.receiver.op === Op.VARIABLE_EXPR) {
                const varExpr = sendExpr.receiver as VariableExpr;
                const varDecl = varExpr.myDef as VarDecl;
                if (varDecl !== NULL && varDecl.op !== Op.GLOBAL) {
                  error(
                    sendExpr,
                    "Taking the address of a non-global variable is an unsafe operation; you must compile with the 'unsafe' option if you wish to do this",
                  );
                }
              }
            }
            return pType;
          }
          break;

        case Op.AMP: // in checkTypes for SEND_EXPR...
          resultType = checkForPrimitive2(sendExpr, t, Op.PRIMITIVE_I_AND);
          if (resultType) return resultType;
          break;

        case Op.UNARY_BANG: // in checkTypes for SEND_EXPR...
          // Check for the special case of !int or !bool...
          if (argCount(sendExpr.argList) === 0) {
            if (isIntType(t)) {
              sendExpr.primitiveSymbol = Op.PRIMITIVE_I_NOT;
              return g.basicIntType;
            } else if (isBoolType(t)) {
              sendExpr.primitiveSymbol = Op.PRIMITIVE_B_NOT;
              return g.basicBoolType;
            } else if (isPtrType(t)) {
              sendExpr.receiver = insertPtrToBool(sendExpr.receiver);
              sendExpr.primitiveSymbol = Op.PRIMITIVE_B_NOT;
              return g.basicBoolType;
            }
          }
          break;

        case Op.BAR_BAR: // in checkTypes for SEND_EXPR...
          resultType = checkForPrimitive4(sendExpr, t, Op.PRIMITIVE_B_OR);
          if (resultType) return resultType;
          break;

        case Op.AMP_AMP: // in checkTypes for SEND_EXPR...
          resultType = checkForPrimitive4(sendExpr, t, Op.PRIMITIVE_B_AND);
          if (resultType) return resultType;
          break;

        case Op.LESS: // in checkTypes for SEND_EXPR...
          resultType = checkForPrimitive3(
            sendExpr,
            t,
            Op.PRIMITIVE_I_LT,
            Op.PRIMITIVE_D_LT,
          );
          if (resultType) return resultType;
          break;

        case Op.LESS_EQUAL: // in checkTypes for SEND_EXPR...
          resultType = checkForPrimitive3(
            sendExpr,
            t,
            Op.PRIMITIVE_I_LE,
            Op.PRIMITIVE_D_LE,
          );
          if (resultType) return resultType;
          break;

        case Op.GREATER: // in checkTypes for SEND_EXPR...
          resultType = checkForPrimitive3(
            sendExpr,
            t,
            Op.PRIMITIVE_I_GT,
            Op.PRIMITIVE_D_GT,
          );
          if (resultType) return resultType;
          break;

        case Op.GREATER_EQUAL: // in checkTypes for SEND_EXPR...
          resultType = checkForPrimitive3(
            sendExpr,
            t,
            Op.PRIMITIVE_I_GE,
            Op.PRIMITIVE_D_GE,
          );
          if (resultType) return resultType;
          break;

        case Op.EQUAL_EQUAL: // in checkTypes for SEND_EXPR...
          resultType = checkForPrimitive5(
            sendExpr,
            t,
            Op.PRIMITIVE_I_EQ,
            Op.PRIMITIVE_D_EQ,
            Op.PRIMITIVE_B_EQ,
            Op.PRIMITIVE_OBJECT_EQ,
          );
          if (resultType) return resultType;
          break;

        case Op.NOT_EQUAL: // in checkTypes for SEND_EXPR...
          resultType = checkForPrimitive5(
            sendExpr,
            t,
            Op.PRIMITIVE_I_NE,
            Op.PRIMITIVE_D_NE,
            Op.PRIMITIVE_B_NE,
            Op.PRIMITIVE_OBJECT_NE,
          );
          if (resultType) return resultType;
          break;

        default: // in checkTypes for SEND_EXPR...
          // Continue below, checking for user-defined operators...
          break;
      }

      // If this is a ptr, insert a dereference node...
      const pType: PtrType = getPtrType(t);
      if (pType !== NULL) {
        sendExpr.receiver = insertDeref(sendExpr.receiver);
        t = pType.baseType;
      }

      const nameWithoutSuper: string = sendExpr.selector;

      // If we are sending to "super", append "_super_" to the selector...
      if (recvrIsSuper) {
        newSelector = addSuperTo(nameWithoutSuper);
      } else {
        newSelector = nameWithoutSuper;
      }

      // Make sure it is a class or interface...
      t = resolveNamedType(t);
      if (t === NULL) return NULL;
      if (t.op === Op.NAMED_TYPE) {
        const nType = t as NamedType;
        if (nType.myDef === NULL) return NULL;

        // If the reciever is a class...
        if (nType.myDef.op === Op.CLASS_DEF) {
          const cl = nType.myDef as ClassDef;

          // Build the substitution...
          if (nType.subst === NULL) {
            nType.subst = buildSubstitution(cl.typeParms, nType.typeArgs);
          }

          // Look for a MethodProto in this class's "selectorMapping"...
          const methodProto: MethodProto = cl.selectorMapping.find(newSelector);
          // If the send is to "super", we must have a local method in this class
          // by the same name and we must have an overriden version of this method...
          if (
            recvrIsSuper &&
            (cl.localMethodMapping.find(nameWithoutSuper) === NULL ||
              methodProto === NULL)
          ) {
            error(
              sendExpr,
              "This message was not overridden in this class; use 'self' not 'super'",
            );
          }

          // Check that the send expression satisfies the methodProto...
          return checkMessageSend(methodProto, sendExpr, t, nType.subst);

          // If the reciever is an interface...
        } else if (nType.myDef.op === Op.INTERFACE) {
          const inter = nType.myDef as Interface;

          // Build the substitution...
          if (nType.subst === NULL) {
            nType.subst = buildSubstitution(inter.typeParms, nType.typeArgs);
          }

          // Look for a MethodProto in this interface's "selectorMapping"...
          const methodProto: MethodProto =
            inter.selectorMapping.find(newSelector);

          // Check that the send expression satisfies the methodProto...
          return checkMessageSend(methodProto, sendExpr, t, nType.subst);
        }
      }

      // It must be an error...
      if (looksLikeDeref) {
        error(
          sendExpr,
          "The dereference operator may only be applied to ptr types (Objects may understand a prefix * method, but this is not an object)",
        );
        errorWithType("The type of the receiver is", t);
        return NULL;
      }
      error(
        sendExpr,
        "This message is not understood by this type of receiver (1)",
      );
      errorWithType("The type of the receiver is", t);
      return NULL;
    }

    case Op.SELF_EXPR: {
      // in checkTypes
      const selfExpr = node as SelfExpr;
      if (g.currentClass === NULL) {
        error(
          node,
          "Self may only be used within a method, not within a function",
        );
      } else {
        return g.currentClass.typeOfSelf;
      }
      return NULL;
    }

    case Op.SUPER_EXPR: // in checkTypes
      error(
        node,
        "Super may only be used as the target of a message send; use 'self' instead",
      );
      return NULL;

    case Op.FIELD_ACCESS: {
      // in checkTypes
      const fieldAccess = node as FieldAccess;
      t = checkTypes(fieldAccess.expr);
      // errorWithType ("FIELD ACCESS: Here is the starting type...", t);
      // If this is a ptr, insert a dereference node...
      const pType: PtrType = getPtrType(t);
      if (pType !== NULL) {
        fieldAccess.expr = insertDeref(fieldAccess.expr);
        t = pType.baseType;
      }
      t = resolveNamedType(t);
      if (t === NULL) return NULL;

      // See if this is a record.field access...
      if (t.op === Op.RECORD_TYPE) {
        const rType = t as RecordType;
        const recordField: RecordField = rType.fieldMapping.find(
          fieldAccess.id,
        );
        if (recordField === NULL) {
          error(
            node,
            "In field access 'record.field', this field is not in this record",
          );
          return NULL;
        }
        fieldAccess.offset = recordField.offset;
        return recordField.type;
      }

      // See if this is a class.field access...
      if (t.op === Op.NAMED_TYPE) {
        const nType = t as NamedType;
        const cl = nType.myDef as ClassDef;
        if (cl === NULL) return NULL;
        if (cl.op === Op.CLASS_DEF) {
          // Actual type may be a subtype, but that's okay...
          // Find the field...
          const classField = cl.classMapping.find(fieldAccess.id) as ClassField;
          if (classField === NULL || classField.op !== Op.CLASS_FIELD) {
            error(
              node,
              "In field access 'ObjectExpr.field', this field is not in this class",
            );
            errorWithType("The class of ObjectExpr is", nType);
            return NULL;
          }
          fieldAccess.offset = classField.offset;
          // Build the substitution...
          if (nType.subst === NULL) {
            nType.subst = buildSubstitution(cl.typeParms, nType.typeArgs);
          }
          // Apply the substitution to this field's type and return the result...
          return copyTypeWithSubst(classField.type, nType.subst);
        }
      }
      error(
        fieldAccess.expr,
        "In 'expr.field' the expression before the '.' is not a 'class', 'ptr to class', 'record', or 'ptr to record'",
      );
      errorWithType("The type of the expression is", t);
      return NULL;
    }

    case Op.ARRAY_ACCESS: {
      // in checkTypes
      const arrayAccess = node as ArrayAccess;
      t = checkTypes(arrayAccess.arrayExpr);
      // If this is a ptr, insert a dereference node...
      const pType: PtrType = getPtrType(t);
      if (pType !== NULL) {
        arrayAccess.arrayExpr = insertDeref(arrayAccess.arrayExpr);
        t = pType.baseType;
      }
      // t2 = checkTypes (arrayAccess->indexExpr);  // checkTypes called in checkAssgnmt
      const aType: ArrayType = getArrayType(t);
      if (aType === NULL) {
        error(
          arrayAccess.arrayExpr,
          "In array access 'a[i]', the expression 'a' is not an array",
        );
        return NULL;
      }
      arrayAccess.indexExpr = checkAssignment(
        arrayAccess.indexExpr,
        g.basicIntType,
        "In array access 'a[i]', the index expression 'i' is not an int",
        NULL,
      );
      arrayAccess.sizeOfElements = aType.sizeOfElements;
      return aType.baseType;
    }

    case Op.CONSTRUCTOR: {
      // in checkTypes
      const constructor = node as Constructor;
      t = checkConstructor(constructor);
      if (constructor.allocKind === Op.NEW) {
        return t;
      } else if (constructor.allocKind === Op.ALLOC) {
        if (t === NULL) return NULL;
        const pType = new PtrType();
        pType.positionAt(constructor);
        pType.baseType = t;
        return pType;
      } else {
        programLogicError("Unexpected constructor->allocKind in checkTypes");
      }
    }

    case Op.CLOSURE_EXPR: {
      // in checkTypes
      const closureExpr = node as ClosureExpr;
      // Skip checkTypes, since we'll walk the function when we do header->closures...
      // Look at the function and construct a new 'ptr to function...' type.
      const fun: FunctionDef = closureExpr.function;
      const fType = new FunctionType();
      fType.positionAt(node);
      // Build a list of TypeArgs...
      let typeArgList: TypeArg = NULL;
      for (
        let parm: Parameter = fun.parmList;
        parm;
        parm = parm.next as Parameter
      ) {
        const typeArg = new TypeArg();
        typeArg.positionAt(parm);
        typeArg.type = parm.type;
        typeArg.next = typeArgList;
        typeArgList = typeArg;
      }
      // Reverse the list and set fType->parms to point to it...
      let typeArg: TypeArg = typeArgList;
      while (typeArg) {
        const nextTypeArg: TypeArg = typeArg.next;
        typeArg.next = fType.parmTypes;
        fType.parmTypes = typeArg;
        typeArg = nextTypeArg;
      }
      // Fill in fType->retType...
      fType.retType = fun.retType;

      const pType = new PtrType();
      pType.positionAt(node);
      pType.baseType = fType;
      return pType;
    }

    case Op.VARIABLE_EXPR: {
      // in checkTypes
      const varExpr = node as VariableExpr;
      if (varExpr.myDef) {
        const varDecl = varExpr.myDef as VarDecl;

        // If we have a normal variable reference, then return the var's type...
        if (
          varDecl.op === Op.LOCAL ||
          varDecl.op === Op.GLOBAL ||
          varDecl.op === Op.PARAMETER ||
          varDecl.op === Op.CLASS_FIELD
        ) {
          return varDecl.type;
        } else if (varDecl.op === Op.RECORD_FIELD) {
          programLogicError("Lone record fields will be undefined variables");

          // Else if this variable names a function, build a type such as:
          //          ptr to function (int, int) returns double
        } else if (varDecl.op === Op.FUNCTION_PROTO) {
          const functionProto = varDecl as AstNode as FunctionProto;
          const fType = new FunctionType();
          fType.positionAt(node);
          // Build a list of TypeArgs...
          let typeArgList: TypeArg = NULL;
          for (
            let parm: Parameter = functionProto.parmList;
            parm;
            parm = parm.next as Parameter
          ) {
            const typeArg = new TypeArg();
            typeArg.positionAt(parm);
            typeArg.type = parm.type;
            typeArg.next = typeArgList;
            typeArgList = typeArg;
          }
          // Reverse the list and set fType->parms to point to it...
          let typeArg: TypeArg = typeArgList;
          while (typeArg) {
            const nextTypeArg: TypeArg = typeArg.next;
            typeArg.next = fType.parmTypes;
            fType.parmTypes = typeArg;
            typeArg = nextTypeArg;
          }
          // Fill in fType->retType...
          fType.retType = functionProto.retType;
          // Build a ptr-to node and return it...
          const pType = new PtrType();
          pType.positionAt(node);
          pType.baseType = fType;
          return pType;
        } else {
          //qqqqqqqqq
          // This case can occur as a result of previous errors, e.g., a constant whose
          // value cannot be determined at compile-time.
          error(
            varExpr,
            "Something is wrong with this expression; there should be another error message concerning the problem",
          );
        }
      }

      return NULL;
    }

    case Op.AS_PTR_TO_EXPR: {
      // in checkTypes
      const asPtrToExpr = node as AsPtrToExpr;
      if (g.safe) {
        error(
          node,
          "Using 'asPtrTo' is an unsafe operation; you must compile with the 'unsafe' option if you wish to do this",
        );
      }
      t = checkTypes(asPtrToExpr.expr);
      const t2: Type = checkTypes(asPtrToExpr.type);
      const pType = new PtrType();
      pType.positionAt(node);
      pType.baseType = asPtrToExpr.type;
      if (assignable(pType, t)) {
        if (!isPtrToVoidType(t)) {
          error(
            node,
            "You do not need 'asPtrTo' here; the expression already has the desired type",
          );
        }
      }
      if (!isIntType(t) && !isPtrType(t)) {
        error(node, "You may only coerce a ptr or an int into a ptr type");
        errorWithType("The type of this expression is", t);
      }
      return pType;
    }

    case Op.AS_INTEGER_EXPR: {
      // in checkTypes
      const asIntegerExpr = node as AsIntegerExpr;
      t = checkTypes(asIntegerExpr.expr);
      //   error (node, "Using 'asInteger' is an unsafe operation; you must compile with the 'unsafe' option if you wish to do this");
      t = checkTypes(asIntegerExpr.expr);
      if (!isPtrType(t)) {
        error(node, "You may only coerce a ptr into an int");
        errorWithType("The type of this expression is", t);
      }
      return g.basicIntType;
    }

    case Op.ARRAY_SIZE_EXPR: {
      // in checkTypes
      const arraySizeExpr = node as ArraySizeExpr;
      t = checkTypes(arraySizeExpr.expr);
      // If this is a ptr, insert a dereference node...
      const pType: PtrType = getPtrType(t);
      if (pType !== NULL) {
        arraySizeExpr.expr = insertDeref(arraySizeExpr.expr);
        t = pType.baseType;
      }
      if (getArrayType(t) === NULL) {
        error(
          arraySizeExpr.expr,
          "In 'Expr sizeOf', this expression is not an array",
        );
      }
      return g.basicIntType;
    }

    case Op.IS_INSTANCE_OF_EXPR: {
      // in checkTypes
      const isInstanceOfExpr = node as IsInstanceOfExpr;
      t = checkTypes(isInstanceOfExpr.expr);
      // If this is a ptr, insert a dereference node...
      const pType: PtrType = getPtrType(t);
      if (pType !== NULL) {
        isInstanceOfExpr.expr = insertDeref(isInstanceOfExpr.expr);
        t = pType.baseType;
      }

      // Make sure the type of the expression is a class or interface...
      if (!isObjectType(t)) {
        error(
          node,
          "In 'EXPR isInstanceOf TYPE', EXPR is not an object; it is impossible to check its type at runtime",
        );
        errorWithType("The type of 'expr' is", t);
      }

      // Make sure the type on the right is a legal, concrete class...
      checkTypes(isInstanceOfExpr.type);
      checkConcreteClass(
        isInstanceOfExpr.type,
        isInstanceOfExpr.type,
        "In 'EXPR isInstanceOf TYPE', the TYPE must be a concrete class",
      );

      isInstanceOfExpr.classDef = getClassDef(isInstanceOfExpr.type);
      if (isInstanceOfExpr.classDef === NULL) {
        error(
          isInstanceOfExpr.type,
          "In 'EXPR isInstanceOf TYPE', the TYPE is not a class",
        );
      } else if (isInstanceOfExpr.classDef.typeParms !== NULL) {
        error(
          isInstanceOfExpr,
          "IMPLEMENTATION RESTRICTION: The type after 'isInstanceOf' must not be parameterized",
        );
        errorWithType(
          "The type after 'isInstanceOf' is",
          isInstanceOfExpr.type,
        );
      }

      // OBSOLETE VERSION: "isExactClass" is not quite good enough...
      //   error (node, "In 'expr isInstanceOf type', the 'type' must be a class name");

      return g.basicBoolType;
    }

    case Op.IS_KIND_OF_EXPR: {
      // in checkTypes
      const isKindOfExpr = node as IsKindOfExpr;
      t = checkTypes(isKindOfExpr.expr);
      // If this is a ptr, insert a dereference node...
      const pType: PtrType = getPtrType(t);
      if (pType !== NULL) {
        isKindOfExpr.expr = insertDeref(isKindOfExpr.expr);
        t = pType.baseType;
      }

      // Make sure the type of the expression is a class or interface...
      if (!isObjectType(t)) {
        error(
          node,
          "In 'EXPR isKindOf TYPE', EXPR is not an object; it is impossible to check its type at runtime",
        );
        errorWithType("The type of 'expr' is", t);
      }

      // Make sure the type on the right is a legal, concrete class or interface...
      checkTypes(isKindOfExpr.type);
      checkConcreteClassOrInterface(
        isKindOfExpr.type,
        isKindOfExpr.type,
        "In 'EXPR isKindOf TYPE', the TYPE must be a concrete class or interface",
      );
      isKindOfExpr.classOrInterface = getClassDef(isKindOfExpr.type);
      if (isKindOfExpr.classOrInterface === NULL) {
        isKindOfExpr.classOrInterface = getInterface(isKindOfExpr.type);
      }
      if (isKindOfExpr.classOrInterface === NULL) {
        error(
          isKindOfExpr.type,
          "In 'EXPR isKindOf TYPE', the TYPE is not a class or interface",
        );
      }

      return g.basicBoolType;
    }

    case Op.SIZE_OF_EXPR: {
      // in checkTypes
      const sizeOfExpr = node as SizeOfExpr;
      t = checkTypes(sizeOfExpr.type);
      // We should have eliminated this node by now in evalExprs.  If it still exists,
      // then there must have been a problem in determining the value...
      error(
        node,
        "Unable to determine at compile-time the size of this type of data",
      );
      return NULL;
    }

    case Op.DYNAMIC_CHECK: {
      const dynamicCheck = node as DynamicCheck;
      return checkTypes(dynamicCheck.expr);
    }

    case Op.ARGUMENT: {
      // in checkTypes
      programLogicError("We will do each argument in a loop elsewhere");
      const arg = node as Argument;
      t = checkTypes(arg.expr);
      t = checkTypes(arg.next);
      return NULL;
    }

    case Op.COUNT_VALUE: {
      // in checkTypes
      programLogicError(
        "We are checking CountValues within the constructor case",
      );
      const countValue = node as CountValue;
      t = checkTypes(countValue.count);
      t = checkTypes(countValue.value);
      t = checkTypes(countValue.next);
      return NULL;
    }

    case Op.FIELD_INIT: {
      // in checkTypes
      programLogicError(
        "We are checking FieldInits within the constructor case",
      );
      const fieldInit = node as FieldInit;
      t = checkTypes(fieldInit.expr);
      t = checkTypes(fieldInit.next);
      return NULL;
    }

    default: // in checkTypes
      programLogicError("Unkown op in checkTypes");
  }
  programLogicError("All cases should contain returns in checkTypes");
}

// checkConstructor (constructor)  -->  Type
//
// This routine checks the types in a constructor and returns either
// an ARRAY_TYPE, RECORD_TYPE, or CLASS_TYPE.  If any problems occur, it
// may return NULL.
//
export function checkConstructor(constructor: Constructor): Type {
  let t: Type = checkTypes(constructor.type);
  t = resolveNamedType2(constructor.type); // This won't return a constraint
  if (t === NULL) return NULL;

  // If this is a CLASS constructor...
  const cl: ClassDef = getClassDef(t);
  if (cl !== NULL) {
    // Previously, we did not allow the type to contain any Type Parameters;
    // Now it is okay to say "alloc List[T]..." or "new List[T]..."
    //    checkConcreteClass (
    //         constructor->type,
    //         constructor,
    //         "The class in a class constructor may not involve type parameters, since the exact class must be known at compile-time");

    // At this point, "t" points to a NamedType...
    if (t.op !== Op.NAMED_TYPE) {
      programLogicError(
        "resolveNamedType2(constructor->type) returns NAMED_TYPE if this is a class",
      );
    }

    // Build the substitution, if we have something like "List[Person]"...
    const nType = t as NamedType;
    if (nType.subst === NULL) {
      nType.subst = buildSubstitution(cl.typeParms, nType.typeArgs);
    }

    // Fill in "kind", "myClass" and "sizeInBytes".
    constructor.kind = Op.CLASS;
    constructor.myClass = cl;
    constructor.sizeInBytes = cl.sizeInBytes;

    // I considered overwriting "type" with the resolved(2) type, since there
    // may have been typeDefs involved.  But this only eliminates TypeDefs
    // at the highest level.  It does nothing for "List[MyType]".

    // Check that there is no count-value list...
    if (constructor.countValueList) {
      error(
        constructor.countValueList,
        "Use count-value lists for array constructors; this is a class constructor",
      );
    }

    // Run thru all FieldInits and match them to ClassFields...
    const tempMap: Mapping<string, AstNode> = new Mapping<string, AstNode>(
      NULL,
    );
    for (
      let fieldInit: FieldInit = constructor.fieldInits;
      fieldInit;
      fieldInit = fieldInit.next
    ) {
      const def: AstNode = cl.classMapping.find(fieldInit.id);
      if (tempMap.find(fieldInit.id)) {
        error(fieldInit, "You are assigning to this field more than once");
      } else {
        tempMap.enter(fieldInit.id, fieldInit);
      }
      if (def && def.op === Op.CLASS_FIELD) {
        const classField = def as ClassField;
        fieldInit.offset = classField.offset;
        fieldInit.sizeInBytes = classField.sizeInBytes;
        fieldInit.expr = checkAssignment(
          fieldInit.expr,
          copyTypeWithSubst(classField.type, nType.subst),
          "This expression does not have the type expected by this field",
          NULL,
        );
      } else {
        error(fieldInit, "This is not a field in this class");
      }
    }

    // If the are no field inits, then okay.  Else make sure that all
    // fields have initializing expressions...
    if (constructor.fieldInits !== NULL) {
      // Run thru all ClassFields and match them to FieldInits; if they
      // initialize any fields, they have to initalize all fields...
      // (Do we really want to check this?  Perhaps it is better to allow
      // some fields to be automatically initialized to zero equivalents...)
      for (
        let classField: ClassField = cl.fields;
        classField;
        classField = classField.next as ClassField
      ) {
        if (!tempMap.find(classField.id)) {
          error(
            constructor,
            "You have failed to provide an initial value for some field in this class",
          );
          error2(classField, "Here is the missing field");
        }
      }
    }

    return t;

    // If this is a RECORD constructor...
  } else if (t.op === Op.RECORD_TYPE) {
    // Get a pointer to the RecordType node...
    const rType = t as RecordType;

    // Fill in "kind" and "sizeInBytes"...
    constructor.kind = Op.RECORD;
    constructor.sizeInBytes = rType.sizeInBytes;

    // Check that there is no count-value list...
    if (constructor.countValueList) {
      error(
        constructor.countValueList,
        "Use count-value lists for array constructors; this is a record constructor",
      );
    }

    // Run thru all FieldInits and match them to RecordFields...
    const tempMap: Mapping<string, AstNode> = new Mapping<string, AstNode>(
      NULL,
    );
    for (
      let fieldInit: FieldInit = constructor.fieldInits;
      fieldInit;
      fieldInit = fieldInit.next
    ) {
      const def: AstNode = rType.fieldMapping.find(fieldInit.id);
      if (tempMap.find(fieldInit.id)) {
        error(fieldInit, "You are assigning to this field more than once");
      } else {
        tempMap.enter(fieldInit.id, fieldInit);
      }
      if (def && def.op === Op.RECORD_FIELD) {
        const recordField = def as RecordField;
        fieldInit.offset = recordField.offset;
        fieldInit.sizeInBytes = recordField.sizeInBytes;
        fieldInit.expr = checkAssignment(
          fieldInit.expr,
          recordField.type,
          "This expression does not have the type expected by this field",
          NULL,
        );
      } else {
        error(fieldInit, "This is not a field in this record");
      }
    }

    // Run thru all RecordFields and match them to FieldInits...
    // (Do we really want to check this?  Perhaps it is better to allow
    //  some fields to be automatically initialized to zero equivalents...)
    for (
      let recordField: RecordField = rType.fields;
      recordField;
      recordField = recordField.next as RecordField
    ) {
      if (!tempMap.find(recordField.id)) {
        error(
          constructor,
          "You have failed to provide an initial value for some field in this record",
        );
        error2(recordField, "Here is the missing field");
      }
    }

    // Return the RecordType node...
    return rType;

    // If this is an ARRAY constructor...
  } else if (t.op === Op.ARRAY_TYPE) {
    // Get a pointer to the ArrayType node...
    const aType = t as ArrayType;

    // Fill in "kind" and "sizeInBytes"...
    constructor.kind = Op.ARRAY;
    constructor.sizeInBytes = -1;

    // Check that there is no field-init list...
    if (constructor.fieldInits) {
      error(
        constructor.fieldInits,
        "Use field-init lists for classes or records; this is an array constructor",
      );
    }

    // make sure we have a count-value list...
    if (constructor.countValueList === NULL) {
      error(
        constructor,
        "This is an array constructor; you must have a count-value list",
      );
    }

    // Run through the count-value list and check it...
    // Also, see if we can determine statically (at this time) the
    // actual size of the array.
    let count: number = 0;
    let gotExpr: number = 0;
    for (
      let countValue: CountValue = constructor.countValueList;
      countValue;
      countValue = countValue.next
    ) {
      if (countValue.count) {
        countValue.count = checkAssignment(
          countValue.count,
          g.basicIntType,
          "In array constructor, the count expression is not an int",
          NULL,
        );
        if (countValue.count.op === Op.INT_CONST) {
          const i: number = (countValue.count as IntConst).ivalue;
          if (i <= 0) {
            error(
              countValue.count,
              "This count expression must be greater than zero",
            );
          } else {
            count += i;
          }
        } else {
          gotExpr = 1;
          if (aType.sizeExpr) {
            error(
              countValue.count,
              "This is an array constructor for an array with a known size but I cannot evaluate this count expression at compile-time",
            );
          }
        }
      } else {
        count++;
      }
      countValue.value = checkAssignment(
        countValue.value,
        aType.baseType,
        "In array constructor, this value expression does not have the correct type",
        NULL,
      );
    }

    // If this ArrayType is not dynamic, then make sure that the
    // number of elements provided matches the type...
    if (aType.sizeExpr && aType.sizeExpr.op === Op.INT_CONST) {
      const i: number = (aType.sizeExpr as IntConst).ivalue;
      if (count !== i) {
        error(
          constructor,
          "This is an array constructor for an array with a known size but the number of initial values you have provided is incorrect",
        );
      }
    }

    // Fill in "sizeInBytes"...
    if (count > 0) {
      let i: number = 4 + count * aType.sizeOfElements;
      i += 3 - ((i + 3) % 4); // Pad, if necessary
      constructor.sizeInBytes = i;
    } else {
      constructor.sizeInBytes = -1;
    }

    // If this is a NEW Constructor, make sure we know the array size at compile-time...
    if (constructor.allocKind === Op.NEW && gotExpr) {
      error(
        constructor,
        "A NEW ARRAY constructor requires that the number of array elements be computable at compile-time",
      );
    }

    // If we saw a fixed number of elements but the given type was dynamic,
    // make a copy of the type, fill in the number of elements, and return it.
    // Also, update this constructor by changing the type.
    if (!gotExpr && aType.sizeExpr === NULL) {
      const intConst = new IntConst();
      intConst.positionAt(aType);
      intConst.ivalue = count;
      const newAType = new ArrayType();
      newAType.positionAt(aType);
      newAType.baseType = aType.baseType;
      newAType.sizeExpr = intConst;
      newAType.sizeInBytes = constructor.sizeInBytes;
      newAType.sizeOfElements = aType.sizeOfElements;
      constructor.type = newAType;
      return newAType;
    }

    // Return the ArrayType node...
    return aType;

    // Otherwise, we've got an error...
  } else {
    error(
      constructor,
      "The type in a constructor must be either a class, record, or array type",
    );
    return NULL;
  }
}

// checkStaticData (expr, errorNode)
//
// This routine checks that the expr is static and can be used as the
// initializing expression for a global.  If not, it prints an error.
//
export function checkStaticData(expr: Expression, errorNode: AstNode): void {
  if (expr === NULL) return;
  const where: AstNode = isStaticData(expr);
  if (where) {
    error(
      errorNode,
      "The initializing expression for this global variable could not be evaluated at compile-time",
    );
    error2(where, "The problem is here");
  }
}

// isStaticData (expr)  --> node
//
// This routine checks that the expr is static.  If it is, it returns NULL.
// If it is not static, it returns the node causing the non-static-ness.
//
export function isStaticData(expr: Expression): AstNode {
  switch (expr.op) {
    case Op.INT_CONST:
    case Op.DOUBLE_CONST:
    case Op.CHAR_CONST:
    case Op.BOOL_CONST:
    case Op.NULL_CONST:
      return NULL;

    case Op.CLOSURE_EXPR:
      return NULL;

    case Op.DYNAMIC_CHECK:
      return isStaticData((expr as DynamicCheck).expr);

    case Op.CONSTRUCTOR: {
      const constructor = expr as Constructor;
      if (constructor.allocKind !== Op.NEW) {
        return constructor;
      }
      if (constructor.kind === Op.ARRAY) {
        for (
          let countValue: CountValue = constructor.countValueList;
          countValue;
          countValue = countValue.next
        ) {
          if (countValue.count !== NULL) {
            if (countValue.count.op !== Op.INT_CONST) {
              return countValue.count;
            }
          }
          const node: AstNode = isStaticData(countValue.value);
          if (node !== NULL) {
            return node;
          }
        }
        return NULL;
      } else if (
        constructor.kind === Op.RECORD ||
        constructor.kind === Op.CLASS
      ) {
        for (let f: FieldInit = constructor.fieldInits; f; f = f.next) {
          const node: AstNode = isStaticData(f.expr);
          if (node !== NULL) return node;
        }
        return NULL;
      }
      return NULL;
    } //  If problem with type, then skip this error

    case Op.VARIABLE_EXPR: {
      const varExpr = expr as VariableExpr;
      const funProto = varExpr.myDef as FunctionProto;
      if (funProto === NULL || funProto.op !== Op.FUNCTION_PROTO) {
        return expr;
      }
      return NULL;
    }

    case Op.SEND_EXPR: {
      const sendExpr = expr as SendExpr;
      if (sendExpr.primitiveSymbol !== Op.PRIMITIVE_ADDRESS_OF) {
        return expr;
      }
      const varExpr = sendExpr.receiver as VariableExpr;
      if (varExpr.op !== Op.VARIABLE_EXPR) {
        return expr;
      }
      const glob = varExpr.myDef as Global;
      if (glob === NULL || glob.op !== Op.GLOBAL) {
        return expr;
      }
      return NULL;
    }
  }
  return expr;
}

// checkArgList (argList, parmList, proto, invocation)
//
// This routine checks to make sure this arg list matches the parm list in the
// prototype.  It is used for:
//    function calls
//    throw stmts
//
// It checks that every argument is assignment compatible with the corresponding
// parameter type.  It may introduce e.g., "charToInt()".
//
// The 'proto' and 'invocation' args are used for error messages only.
//
export function checkArgList(
  arg: Argument,
  parm: Parameter,
  proto: AstNode,
  invocation: AstNode,
): void {
  for (;;) {
    if (parm === NULL && arg === NULL) break;
    if (arg === NULL) {
      error(
        invocation,
        "You are missing one or more arguments in this invocation",
      );
      error2(parm, "Here is a parameter for which there is no argument");
      break;
    }
    if (parm === NULL) {
      error(
        invocation,
        "You have supplied too many arguments in this invocation",
      );
      error2(proto, "Here is the prototype");
      break;
    }
    arg.expr = checkAssignment(
      arg.expr,
      parm.type,
      "The type of this argument is not assignable to the type of the corresponding parameter",
      NULL,
    );
    arg.offset = parm.offset;
    arg.sizeInBytes = parm.sizeInBytes;
    parm = parm.next as Parameter;
    arg = arg.next;
  }
}

// checkArgList2 (argList, typeArgList, proto, invocation)
//
// This routine checks to make sure this arg list matches the parm list in the
// prototype.  It is used for:
//    function calls with FunctionTypes (i.e., closure invocations)
//
// It checks that every argument is assignment compatible with the corresponding
// parameter type.  It may introduce e.g., "charToInt()".
//
// The 'proto' and 'invocation' args are used for error messages only.
//
export function checkArgList2(
  arg: Argument,
  typeArg: TypeArg,
  proto: AstNode,
  invocation: AstNode,
): void {
  for (;;) {
    if (typeArg === NULL && arg === NULL) break;
    if (arg === NULL) {
      error(
        invocation,
        "You are missing one or more arguments in this invocation",
      );
      error2(typeArg, "Here is a parameter for which there is no argument");
      break;
    }
    if (typeArg === NULL) {
      error(
        invocation,
        "You have supplied too many arguments in this invocation",
      );
      error2(proto, "Here is the prototype");
      break;
    }
    arg.expr = checkAssignment(
      arg.expr,
      typeArg.type,
      "The type of this argument is not assignable the type of the corresponding parameter",
      NULL,
    );
    arg.offset = typeArg.offset;
    arg.sizeInBytes = typeArg.sizeInBytes;
    typeArg = typeArg.next;
    arg = arg.next;
  }
}

// checkTypeInstantiation (typeArgList, typeParmList, proto, invocation)
//
// This routine checks to make sure this arg list matches the parm list in the
// prototype.  It is used to check NamedTypes, like:
//    List [int]
//
// It checks that every argument is a subtype of the corresponding
// parameter type.
//
// The 'proto' and 'invocation' args are used for error messages only.
//
export function checkTypeInstantiation(
  typeArg: TypeArg,
  typeParm: TypeParm,
  proto: AstNode,
  invocation: AstNode,
): void {
  // Run thru the lists of typeParms and typeArgs in parallel.  Check each pair...
  for (;;) {
    if (typeParm === NULL && typeArg === NULL) break;
    if (typeArg === NULL) {
      error(
        invocation,
        "This class or interface is parameterized but you have given too few types; please add more types in 'Type [Type, Type, ...]'",
      );
      error2(typeParm, "Here is a parameter for which there is no type");
      break;
    }
    if (typeParm === NULL) {
      error(
        invocation,
        "You have supplied too many type arguments in 'Type [ Type, Type, ...]'",
      );
      error2(proto, "Here is the interface or class definition");
      break;
    }

    if (!isSubType(typeArg.type, typeParm.type)) {
      error(
        invocation,
        "One of the arguments in 'Type [Type, Type, ...]' fails to match the corresponding constraint type in the interface or class definition",
      );
      error2(typeArg, "Here is the argument that is incorrect");
      errorWithType("It should be equal to (or a subtype of)", typeParm.type);
    }

    if (typeParm.fourByteRestricted) {
      const i: number = sizeInBytesOfWhole(typeArg.type, typeArg.type, 0);
      if (i > 4 || i === -1) {
        error(
          invocation,
          "One of the arguments in 'Type [Type, Type, ...]' has a size that is not 4 bytes or smaller",
        );
        error2(typeArg, "Here is the argument that is causing the problem");
        error2(
          typeParm,
          "This type parameter was used in a variable declaration somewhere within the class; this restricts it to being instantiated only with types of size 4 bytes or smaller",
        );
      }
    }
    typeParm = typeParm.next;
    typeArg = typeArg.next;
  }
}

// checkMessageSend (methodProto, sendExpr, recvrType, subst) --> retType
//
// This routine checks that this send has arguments of appropriate types for
// the given MethodProto.  It returns the return type.
//
// The substitution is applied to the methodProto.
//
export function checkMessageSend(
  methodProto: MethodProto,
  sendExpr: SendExpr,
  recvrType: Type,
  subst: Mapping<TypeParm, Type>,
): Type {
  if (methodProto === NULL) {
    error(
      sendExpr,
      "This message is not understood by this type of receiver (2)",
    );
    errorWithType("The type of the receiver is", recvrType);
    return NULL;
  }

  // Put a ptr in the SendExpr back to the MethodProto...
  sendExpr.myProto = methodProto;

  // Run through the arguments and make sure they are assignment compatible
  // with the expected parameter types...

  // They should have the same kind...
  if (sendExpr.kind !== methodProto.kind) {
    programLogicError("Kind mismatch in checkMessageSend");
  }

  // Make sure each arg type is assignment-compatible with the parm type...
  let parm: Parameter = methodProto.parmList;
  let arg: Argument = sendExpr.argList;
  for (;;) {
    if (parm === NULL && arg === NULL) break;
    if (arg === NULL) {
      error(
        sendExpr,
        "You are missing one or more arguments in this message-send",
      );
      error2(parm, "Here is a parameter for which there is no argument");
      break;
    }
    if (parm === NULL) {
      error(
        sendExpr,
        "You have supplied too many arguments in this message-send",
      );
      error2(methodProto, "Here is the method prototype");
      break;
    }
    arg.expr = checkAssignment(
      arg.expr,
      copyTypeWithSubst(parm.type, subst),
      "The type of this argument is not assignable to the type of the corresponding parameter",
      NULL,
    );
    arg.offset = parm.offset;
    arg.sizeInBytes = parm.sizeInBytes;
    parm = parm.next as Parameter;
    arg = arg.next;
  }

  // Return the type that this message returns...
  return copyTypeWithSubst(methodProto.retType, subst);
}
