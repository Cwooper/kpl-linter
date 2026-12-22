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
import {
  stringCharToInt,
  stringIIsZero,
  stringINotZero,
  stringIntToDouble,
  stringPtrToBool,
  stringUnaryStar,
} from "./strings";
import { g } from "./state";
import { NULL, Op } from "./symbols";
import {
  AstNode,
  ClassDef,
  Type,
  ArrayType,
  AssignStmt,
  Expression,
  IntConst,
  BoolConst,
  CallExpr,
  SendExpr,
  VariableExpr,
  DynamicCheck,
  Argument,
} from "./ast";
import { checkTypes } from "./checkTypes";
import { sizeInBytesOfWhole } from "./offsets";
import {
  isCharType,
  isIntType,
  isDoubleType,
  isBoolType,
  isTypeOfNullType,
  isPtrType,
  getArrayType,
  isObjectType,
  getClassDef,
} from "./typeQueries";
import { typesEqual, isSubType, assignable } from "./typeRelations";

// checkAssignment (expr, expectedType, errorMsg, assignStmt) --> modifiedExpr
//
// This routine is passed an expression and an expected type.  It checks to make
// sure that this expression is "assignment compatible" with this type.  If not,
// it prints the given error message.
//
// If we need to insert an implicit coercion to make this expression into the
// correct type, this is done and the modified expression is returned.
//
// Here are the implicit coercions and the functions to be inserted:
//
//    int -> double         INT_TO_DOUBLE
//    char -> int           CHAR_TO_INT
//    ptr -> bool           PTR_TO_BOOL
//    nullType -> bool      false-constant
//    nullType -> ptr       nop
// ---int -> ptr            nop (unsafe)       -- No longer allowed
// ---ptr -> int            nop (unsafe)       -- No longer allowed
//
// If we are checking an Assignment statement, then "assignStmt" will point
// to the node we are checking.  When this routine is used for something besides an
// assignment statement, "assignStmt" will be null.
//
export function checkAssignment(
  expr: Expression,
  expectedType: Type,
  errorMsg: string,
  assignStmt: AssignStmt,
): Expression {
  let i: number;

  let aType1: ArrayType;
  let aType2: ArrayType;

  const t: Type = checkTypes(expr);
  if (t === NULL) return expr;

  // Perform the implicit the int->double coercion, if necessary...
  if (isIntType(t) && isDoubleType(expectedType)) {
    return insertIntToDouble(expr);
  }

  // Perform the implicit the char->int coercion, if necessary...
  if (isCharType(t) && isIntType(expectedType)) {
    return insertCharToInt(expr);
  }

  // Perform the implicit the ptr->bool coercion, if necessary...
  if (isPtrType(t) && isBoolType(expectedType)) {
    return insertPtrToBool(expr);
  }

  // Perform the implicit the NullType->bool coercion, if necessary...
  if (isTypeOfNullType(t) && isBoolType(expectedType)) {
    const falseConst = new BoolConst(0); // Replace with "false"
    falseConst.positionAt(expr);
    return falseConst;
  }

  // For the implicit the NullType->ptr coercion, do nothing;
  // It will pass the assignable test below and we should insert nothing...
  //        return expr;             // nop coercion

  //  // Perform the implicit the int->ptr coercion...  No longer allowed.
  //      error (expr, "Using an int when a ptr is expected is an unsafe operation; you must compile with the 'unsafe' option if you wish to do this");
  //    return expr;             // nop coercion

  //  // Perform the implicit the ptr->int coercion...  No longer allowed.
  //      error (expr, "Using a ptr when an int is expected is an unsafe operation; you must compile with the 'unsafe' option if you wish to do this");
  //    return expr;             // nop coercion

  // OBJECT ASSIGNMENT:
  //         *objPtr = *objPtr
  //         *objPtr = ...
  //         ...     = *objPtr
  if (
    assignStmt &&
    isObjectType(t) &&
    isObjectType(expectedType) &&
    (isDeref(expr) || isDeref(assignStmt.lvalue))
  ) {
    // Case 1: OBJECT ASSIGNMENT: *objPtr = *objPtr...
    if (isDeref(expr) && isDeref(assignStmt.lvalue)) {
      if (!isSubType(expectedType, t) && !isSubType(t, expectedType)) {
        error(
          assignStmt.lvalue,
          "In this object assignment, there is no subtype relation between the left-hand side type and the right-hand side type; this object copy cannot succeed at runtime",
        );
        errorWithType("The type of the left-hand side is", expectedType);
        errorWithType("The type of the right-hand side is", t);
        return expr;
      }
      // We can just check class name, e.g., List ?= List.  Since we have already
      // checked that a subtype relation holds, we can't have something
      // like "List[Person] ?= List[Student]...
      assignStmt.dynamicCheck = 1;
      return expr;

      // Case 2: OBJECT ASSIGNMENT: *objPtr = x...
    } else if (isDeref(assignStmt.lvalue)) {
      if (!isSubType(t, expectedType)) {
        error(
          assignStmt.lvalue,
          "In this object assignment, there is a type error; the pointer on the left-hand side cannot possibly point to an object of the same class as on the right-hand side",
        );
        errorWithType("The type of the left-hand side is", expectedType);
        errorWithType("The type of the right-hand side is", t);
        return expr;
      }
      // We can just check class name, e.g., List ?= List.  Since we have already
      // checked that a subtype relation holds, we can't have something
      // like "List[Person] ?= List[Student]...
      const classDef: ClassDef = getClassDef(t);
      if (classDef === NULL) {
        error(expr, errorMsg);
        error2(
          expr,
          "This object assignment calls for a dynamic class-check, but the type of this expression is not a class",
        );
        errorWithType("The type of the expression is", t);
        errorWithType("The expected type is", expectedType);
        return expr;
      }
      assignStmt.dynamicCheck = 2;
      assignStmt.classDef = classDef;
      return expr;

      // Case 3: OBJECT ASSIGNMENT: x = *objPtr...
    } else {
      if (!isSubType(expectedType, t)) {
        error(
          assignStmt.lvalue,
          "In this object assignment, there is a type error; the pointer on the right-hand side cannot possibly point to an object of the same class as on the left-hand side",
        );
        errorWithType("The type of the left-hand side is", expectedType);
        errorWithType("The type of the right-hand side is", t);
        return expr;
      }
      // We can just check class name, e.g., List ?= List.  Since we have already
      // checked that a subtype relation holds, we can't have something
      // like "List[Person] ?= List[Student]...
      const classDef: ClassDef = getClassDef(expectedType);
      if (classDef === NULL) {
        error(expr, errorMsg);
        error2(
          expr,
          "This object assignment calls for a dynamic class-check, but the type of this expression is not a class",
        );
        errorWithType("The type of the expression is", t);
        errorWithType("The expected type is", expectedType);
        return expr;
      }
      assignStmt.dynamicCheck = 3;
      assignStmt.classDef = classDef;
      return expr;
    }

    // ARRAY ASSIGNMENT: array = array
  } else if (
    assignStmt &&
    (aType1 = getArrayType(expectedType)) &&
    (aType2 = getArrayType(t))
  ) {
    // Make sure the base types are type-equal...
    if (!typesEqual(aType1.baseType, aType2.baseType)) {
      error(
        assignStmt.lvalue,
        "In this array assignment statement, the types of the array elements must be the same",
      );
      errorWithType("The type of the left-hand side is", aType1);
      errorWithType("The type of the right-hand side is", aType2);
      return expr;
    }

    // Here are the possible cases...
    //    arr[10] = arr[10]
    //    arr[10] = arr[*]
    //    arr[*] = arr[10]
    //    arr[*] = arr[*]

    // Case 4: ARRAY ASSIGNMENT: arr[10] = arr[10]...
    if (aType1.sizeInBytes >= 0 && aType2.sizeInBytes >= 0) {
      // Check that the sizes are equal...
      if (aType1.sizeInBytes !== aType2.sizeInBytes) {
        error(
          assignStmt.lvalue,
          "In this array assignment statement, the sizes of the array are not the same",
        );
        errorWithType("The type of the left-hand side is", aType1);
        errorWithType("The type of the right-hand side is", aType2);
        return expr;
      }
      if (aType1.sizeExpr.op === Op.INT_CONST) {
        i = (aType1.sizeExpr as IntConst).ivalue;
      } else {
        programLogicError(
          "Array size must be known if sizeInBytes is known (1)",
        );
      }
      assignStmt.dynamicCheck = 4;
      assignStmt.arraySize = i;
      return expr;

      // Case 5: ARRAY ASSIGNMENT: arr[10] = arr[*]...
    } else if (aType1.sizeInBytes >= 0) {
      if (aType1.sizeExpr.op === Op.INT_CONST) {
        i = (aType1.sizeExpr as IntConst).ivalue;
      } else {
        programLogicError(
          "Array size must be known if sizeInBytes is known (2)",
        );
      }
      assignStmt.dynamicCheck = 5;
      assignStmt.arraySize = i;
      return expr;

      // Case 6: ARRAY ASSIGNMENT: arr[*] = arr[10]...
    } else if (aType2.sizeInBytes >= 0) {
      if (aType2.sizeExpr.op === Op.INT_CONST) {
        i = (aType2.sizeExpr as IntConst).ivalue;
        assignStmt.sizeInBytes = aType2.sizeInBytes;
      } else {
        programLogicError(
          "Array size must be known if sizeInBytes is known (3)",
        );
      }
      assignStmt.dynamicCheck = 6;
      assignStmt.arraySize = i;
      return expr;

      // Case 7: ARRAY ASSIGNMENT: arr[*] = arr[*]...
    } else {
      i = aType1.sizeOfElements;
      assignStmt.dynamicCheck = 7;
      assignStmt.arraySize = i; // Store the size of each element
      return expr;
    }
  } else {
    // This is not an Assignment Statement...

    // Case 8: OBJECT COPY: ... := *objPtr
    if (isDeref(expr) && isObjectType(t)) {
      // Make sure that we are expecting a class type.
      const classDef: ClassDef = getClassDef(expectedType);
      if (classDef === NULL) {
        error(expr, errorMsg);
        error2(
          expr,
          "Dereferencing a ptr to an object calls for dynamic class-check, but the expected type is not a class",
        );
        errorWithType("The type of the expression is", t);
        errorWithType("The expected type is", expectedType);
        return expr;
      }
      if (!isSubType(expectedType, t)) {
        error(expr, errorMsg);
        errorWithType(
          "This expression cannot point to the expected class of object; at runtime the class of the object will be... (or one of its subclasses)",
          t,
        );
        errorWithType("The expected class is", expectedType);
        return expr;
      }
      // We can just check class name, e.g., List ?= List.  Since we have already
      // checked that a subtype relation holds, we can't have something
      // like "List[Person] ?= List[Student]...
      // Note: the expected type may contain TypeParms, e.g., "ListImpl2[T1]"...
      // Need to insert something...
      if (expr.op !== Op.DYNAMIC_CHECK) {
        const dynamicCheck = new DynamicCheck();
        dynamicCheck.positionAt(expr);
        dynamicCheck.expr = expr;
        dynamicCheck.kind = 8;
        dynamicCheck.expectedClassDef = classDef;
        return dynamicCheck;
      } else {
        return expr;
      }

      // ARRAY COPY: ... := array
    } else if (
      (aType1 = getArrayType(expectedType)) &&
      (aType2 = getArrayType(t))
    ) {
      // Make sure the base types are type-equal...
      if (!typesEqual(aType1.baseType, aType2.baseType)) {
        error(expr, errorMsg);
        error2(
          expr,
          "When copying an array, the types of the array elements must be the same",
        );
        errorWithType("The type of the expression is", aType1);
        errorWithType("The expected type is", aType2);
        return expr;
      }

      // Here are the possible cases...
      //    arr[10] = arr[10]
      //    arr[10] = arr[*]
      //    arr[*] = arr[10]
      //    arr[*] = arr[*]

      // Case 9: ARRAY COPY: arr[10] = arr[10]...
      if (aType1.sizeInBytes >= 0 && aType2.sizeInBytes >= 0) {
        // Check that the sizes are equal...
        if (aType1.sizeInBytes !== aType2.sizeInBytes) {
          error(expr, errorMsg);
          error2(
            expr,
            "When copying an array, the array sizes must be the same",
          );
          errorWithType("The type of the expression is", aType2);
          errorWithType("The expected type is", aType1);
          return expr;
        }
        if (aType1.sizeExpr.op === Op.INT_CONST) {
          i = (aType1.sizeExpr as IntConst).ivalue;
        } else {
          programLogicError(
            "Array size must be known if sizeInBytes is known (3)",
          );
        }
        // Need to add something into the AST...
        if (expr.op !== Op.DYNAMIC_CHECK) {
          const dynamicCheck = new DynamicCheck();
          dynamicCheck.positionAt(expr);
          dynamicCheck.expr = expr;
          dynamicCheck.kind = 9;
          dynamicCheck.arraySizeInBytes = aType1.sizeInBytes;
          dynamicCheck.expectedArraySize = i;
          return dynamicCheck;
        } else {
          return expr;
        }

        // Case 10: ARRAY COPY: arr[10] = arr[*]
      } else if (aType1.sizeInBytes >= 0) {
        if (aType1.sizeExpr.op === Op.INT_CONST) {
          i = (aType1.sizeExpr as IntConst).ivalue;
        } else {
          programLogicError(
            "Array size must be known if sizeInBytes is known (4)",
          );
        }
        // Need to add something into the AST...
        if (expr.op !== Op.DYNAMIC_CHECK) {
          const dynamicCheck = new DynamicCheck();
          dynamicCheck.positionAt(expr);
          dynamicCheck.expr = expr;
          dynamicCheck.kind = 10;
          dynamicCheck.expectedArraySize = i;
          dynamicCheck.arraySizeInBytes = aType1.sizeInBytes;
          return dynamicCheck;
        } else {
          return expr;
        }

        // Case 11: ARRAY COPY: arr[*] = arr[10]
      } else if (aType2.sizeInBytes >= 0) {
        // This case should never be possible (unless other errors), since
        // expectedType comes from, e.g., parm type, and such a type cannot
        // be a dynamic array.
        error(expr, errorMsg);
        error2(
          expr,
          "In array copy, the target type must not be a dynamic array (1)",
        );
        errorWithType("The type of the expression is", aType2);
        errorWithType("The expected type is", aType1);
        return expr;

        // Case 12: ARRAY COPY: arr[*] = arr[*]
      } else {
        // This case should never be possible (unless other errors), since
        // expectedType comes from, e.g., parm type, and such a type cannot
        // be a dynamic array.
        error(expr, errorMsg);
        error2(
          expr,
          "In array copy, the target type must not be a dynamic array (2)",
        );
        errorWithType("The type of the expression is", aType2);
        errorWithType("The expected type is", aType1);
        return expr;
      }
    }
  }

  // Check the type...
  if (!assignable(expectedType, t)) {
    error(expr, errorMsg);
    errorWithType("The type of the expression is", t);
    errorWithType("The expected type is", expectedType);
    return expr;
  }

  i = sizeInBytesOfWhole(t, expr, 1);
  if (i <= 0) {
    error(expr, errorMsg);
    errorWithType(
      "I cannot determine the size of the type of this expr, which is",
      t,
    );
  }

  const j: number = sizeInBytesOfWhole(expectedType, expr, 1);
  if (j <= 0) {
    error(expr, errorMsg);
    errorWithType(
      "I cannot determine the size of the expected type, which is",
      expectedType,
    );
  }

  if (i > 0 && j > 0 && i !== j) {
    programLogicError("Two types are assignable, but have different sizes");
  }

  return expr;
}

// insertIntToDouble (expr) --> expr
//
// This routine wraps an "intToDouble" node around the argument and returns it.
//
export function insertIntToDouble(expr: Expression): Expression {
  const arg = new Argument();
  arg.positionAt(expr);
  arg.expr = expr;

  const callExpr = new CallExpr();
  callExpr.positionAt(expr);
  callExpr.id = stringIntToDouble;
  callExpr.argList = arg;
  callExpr.primitiveSymbol = Op.PRIMITIVE_INT_TO_DOUBLE;
  // updateMaxArgBytes (8); // allocate frame space, in case we insert a real call
  return callExpr;
}

// insertIntIsZero (expr) --> expr
//
// This routine wraps an "intIsZero" node around the argument and returns it.
//
export function insertIntIsZero(expr: Expression): Expression {
  const arg = new Argument();
  arg.positionAt(expr);
  arg.expr = expr;

  const callExpr = new CallExpr();
  callExpr.positionAt(expr);
  callExpr.id = stringIIsZero;
  callExpr.argList = arg;
  callExpr.primitiveSymbol = Op.PRIMITIVE_I_IS_ZERO;
  // updateMaxArgBytes (4); // allocate frame space, in case we insert a real call
  return callExpr;
}

// insertIntNotZero (expr) --> expr
//
// This routine wraps an "intNotZero" node around the argument and returns it.
//
export function insertIntNotZero(expr: Expression): Expression {
  const arg = new Argument();
  arg.positionAt(expr);
  arg.expr = expr;

  const callExpr = new CallExpr();
  callExpr.positionAt(expr);
  callExpr.id = stringINotZero;
  callExpr.argList = arg;
  callExpr.primitiveSymbol = Op.PRIMITIVE_I_NOT_ZERO;
  // updateMaxArgBytes (4); // allocate frame space, in case we insert a real call
  return callExpr;
}

// insertCharToInt (expr) --> expr
//
// This routine wraps an "charToInt" node around the argument and returns it.
//
export function insertCharToInt(expr: Expression): Expression {
  const arg = new Argument();
  arg.positionAt(expr);
  arg.expr = expr;

  const callExpr = new CallExpr();
  callExpr.positionAt(expr);
  callExpr.id = stringCharToInt;
  callExpr.argList = arg;
  callExpr.primitiveSymbol = Op.PRIMITIVE_CHAR_TO_INT;
  // updateMaxArgBytes (4); // allocate frame space, in case we insert a real call
  return callExpr;
}

// insertPtrToBool (expr) --> expr
//
// This routine wraps an "ptrToBool" node around the argument and returns it.
//
export function insertPtrToBool(expr: Expression): Expression {
  const arg = new Argument();
  arg.positionAt(expr);
  arg.expr = expr;

  const callExpr = new CallExpr();
  callExpr.positionAt(expr);
  callExpr.id = stringPtrToBool;
  callExpr.argList = arg;
  callExpr.primitiveSymbol = Op.PRIMITIVE_PTR_TO_BOOL;
  // updateMaxArgBytes (4); // allocate frame space, in case we insert a real call
  return callExpr;
}

// insertDeref (expr) --> expr
//
// This routine wraps an "deref" node around the argument and returns it.
//
export function insertDeref(expr: Expression): Expression {
  const sendExpr = new SendExpr();
  sendExpr.positionAt(expr);
  sendExpr.selector = stringUnaryStar;
  sendExpr.kind = Op.PREFIX;
  sendExpr.receiver = expr;
  sendExpr.primitiveSymbol = Op.PRIMITIVE_DEREF;
  return sendExpr;
}

// isDeref (node)
//
// This routine returns true if the given node is a DEREF node.  If there is
// any problem, it returns false.
//
export function isDeref(p: AstNode): boolean {
  if (p === NULL) return false;
  if (p.op !== Op.SEND_EXPR) return false;
  return (p as SendExpr).primitiveSymbol === Op.PRIMITIVE_DEREF;
}

// insertFalse (expr) --> expr
//
// This routine returns a false constant.
//
export function insertFalse(expr: Expression): Expression {
  const boolConst = new BoolConst(0);
  boolConst.positionAt(expr);
  return boolConst;
}

// insertTrue (expr) --> expr
//
// This routine returns a true constant.
//
export function insertTrue(expr: Expression): Expression {
  const boolConst = new BoolConst(1);
  boolConst.positionAt(expr);
  return boolConst;
}

// insertZero (expr) --> expr
//
// This routine returns a zero constant.
//
export function insertZero(expr: Expression): Expression {
  const intConst = new IntConst();
  intConst.positionAt(expr);
  intConst.ivalue = 0;
  return intConst;
}

// argCount (argList)
//
// This routine returns the number of arguments in the given list.
//
export function argCount(argList: Argument): number {
  let n: number = 0;
  while (argList) {
    n++;
    argList = argList.next;
  }
  return n;
}

// isLValue (expr) --> bool
//
// This routine returns true if the given expression may be used as an L-Value.
// It does not check the expression or print error messages; it is assumed that
// we will call "checkTypes" on the expression elsewhere.
//
// If there are any problems, we assume this is an L-Value, in an attempt to
// reduce other error messages.
//
// An LValue is...
//       LValue --> Expr [ Expr ]
//              --> Expr . ID
//              --> * Expr           Where the expr has type ptr
//              --> ID               Where id is either a local, global,
//                                     parameter or classField
//
export function isLValue(expr: Expression): boolean {
  if (expr === NULL) return true; // If error, assume it is an LValue
  if (expr.op === Op.VARIABLE_EXPR) {
    const varExpr = expr as VariableExpr;
    const def: AstNode = varExpr.myDef;
    if (def === NULL) return true; // If error, assume it is an LValue
    if (
      def.op === Op.LOCAL ||
      def.op === Op.GLOBAL ||
      def.op === Op.PARAMETER ||
      def.op === Op.CLASS_FIELD
    ) {
      return true;
    }
    return false;
  }
  if (isDeref(expr)) {
    const sendExpr = expr as SendExpr;
    const t: Type = checkTypes(sendExpr.receiver); // This will give redundant error messages...
    if (isPtrType(t)) return true;
    return false;
  }
  if (expr.op === Op.ARRAY_ACCESS) return true;
  if (expr.op === Op.FIELD_ACCESS) return true;
  return false;
}
