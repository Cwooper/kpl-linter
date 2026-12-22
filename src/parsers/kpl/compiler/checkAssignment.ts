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

/**
 * Checks an expression where a value of "expectedType" is needed, and reports
 * "errorMsg" if its type does not fit.  Returns the expression, with a
 * conversion or a check at run time around it where one is needed.  These are
 * converted:
 *
 *     int to double, char to int, ptr to bool, null to bool, null to ptr
 *
 * "assignStmt" is NULL if this is not for an assignment.
 */
export function checkAssignment(
  expr: Expression,
  expectedType: Type,
  errorMsg: string,
  assignStmt: AssignStmt
): Expression {
  let i: number;

  let aType1: ArrayType;
  let aType2: ArrayType;

  const t: Type = checkTypes(expr);
  if (t === NULL) return expr;

  if (isIntType(t) && isDoubleType(expectedType)) {
    return insertIntToDouble(expr);
  }

  if (isCharType(t) && isIntType(expectedType)) {
    return insertCharToInt(expr);
  }

  if (isPtrType(t) && isBoolType(expectedType)) {
    return insertPtrToBool(expr);
  }

  if (isTypeOfNullType(t) && isBoolType(expectedType)) {
    const falseConst = new BoolConst(0);
    falseConst.positionAt(expr);
    return falseConst;
  }

  // The type of "null" passes the "assignable" test below.

  // The cases below are numbered by the check that they need at run time; see
  // "dynamicCheck" in AssignStmt and "kind" in DynamicCheck.
  if (
    assignStmt &&
    isObjectType(t) &&
    isObjectType(expectedType) &&
    (isDeref(expr) || isDeref(assignStmt.lvalue))
  ) {
    // *objPtr = *objPtr
    if (isDeref(expr) && isDeref(assignStmt.lvalue)) {
      if (!isSubType(expectedType, t) && !isSubType(t, expectedType)) {
        error(
          assignStmt.lvalue,
          "In this object assignment, there is no subtype relation between the left-hand side type and the right-hand side type; this object copy cannot succeed at runtime"
        );
        errorWithType("The type of the left-hand side is", expectedType);
        errorWithType("The type of the right-hand side is", t);
        return expr;
      }
      // The names of the classes are enough for the check.  One type is a
      // subtype of the other, so it cannot be "List[Person]" and
      // "List[Student]".
      assignStmt.dynamicCheck = 1;
      return expr;

      // *objPtr = x
    } else if (isDeref(assignStmt.lvalue)) {
      if (!isSubType(t, expectedType)) {
        error(
          assignStmt.lvalue,
          "In this object assignment, there is a type error; the pointer on the left-hand side cannot possibly point to an object of the same class as on the right-hand side"
        );
        errorWithType("The type of the left-hand side is", expectedType);
        errorWithType("The type of the right-hand side is", t);
        return expr;
      }
      const classDef: ClassDef = getClassDef(t);
      if (classDef === NULL) {
        error(expr, errorMsg);
        error2(
          expr,
          "This object assignment calls for a dynamic class-check, but the type of this expression is not a class"
        );
        errorWithType("The type of the expression is", t);
        errorWithType("The expected type is", expectedType);
        return expr;
      }
      assignStmt.dynamicCheck = 2;
      assignStmt.classDef = classDef;
      return expr;

      // x = *objPtr
    } else {
      if (!isSubType(expectedType, t)) {
        error(
          assignStmt.lvalue,
          "In this object assignment, there is a type error; the pointer on the right-hand side cannot possibly point to an object of the same class as on the left-hand side"
        );
        errorWithType("The type of the left-hand side is", expectedType);
        errorWithType("The type of the right-hand side is", t);
        return expr;
      }
      const classDef: ClassDef = getClassDef(expectedType);
      if (classDef === NULL) {
        error(expr, errorMsg);
        error2(
          expr,
          "This object assignment calls for a dynamic class-check, but the type of this expression is not a class"
        );
        errorWithType("The type of the expression is", t);
        errorWithType("The expected type is", expectedType);
        return expr;
      }
      assignStmt.dynamicCheck = 3;
      assignStmt.classDef = classDef;
      return expr;
    }
  } else if (
    assignStmt &&
    (aType1 = getArrayType(expectedType)) &&
    (aType2 = getArrayType(t))
  ) {
    if (!typesEqual(aType1.baseType, aType2.baseType)) {
      error(
        assignStmt.lvalue,
        "In this array assignment statement, the types of the array elements must be the same"
      );
      errorWithType("The type of the left-hand side is", aType1);
      errorWithType("The type of the right-hand side is", aType2);
      return expr;
    }

    // arr[10] = arr[10]
    if (aType1.sizeInBytes >= 0 && aType2.sizeInBytes >= 0) {
      if (aType1.sizeInBytes !== aType2.sizeInBytes) {
        error(
          assignStmt.lvalue,
          "In this array assignment statement, the sizes of the array are not the same"
        );
        errorWithType("The type of the left-hand side is", aType1);
        errorWithType("The type of the right-hand side is", aType2);
        return expr;
      }
      if (aType1.sizeExpr.op === Op.INT_CONST) {
        i = (aType1.sizeExpr as IntConst).ivalue;
      } else {
        programLogicError(
          "Array size must be known if sizeInBytes is known (1)"
        );
      }
      assignStmt.dynamicCheck = 4;
      assignStmt.arraySize = i;
      return expr;

      // arr[10] = arr[*]
    } else if (aType1.sizeInBytes >= 0) {
      if (aType1.sizeExpr.op === Op.INT_CONST) {
        i = (aType1.sizeExpr as IntConst).ivalue;
      } else {
        programLogicError(
          "Array size must be known if sizeInBytes is known (2)"
        );
      }
      assignStmt.dynamicCheck = 5;
      assignStmt.arraySize = i;
      return expr;

      // arr[*] = arr[10]
    } else if (aType2.sizeInBytes >= 0) {
      if (aType2.sizeExpr.op === Op.INT_CONST) {
        i = (aType2.sizeExpr as IntConst).ivalue;
        assignStmt.sizeInBytes = aType2.sizeInBytes;
      } else {
        programLogicError(
          "Array size must be known if sizeInBytes is known (3)"
        );
      }
      assignStmt.dynamicCheck = 6;
      assignStmt.arraySize = i;
      return expr;

      // arr[*] = arr[*]
    } else {
      i = aType1.sizeOfElements;
      assignStmt.dynamicCheck = 7;
      assignStmt.arraySize = i; // the size of each element
      return expr;
    }
  } else {
    // ... := *objPtr
    if (isDeref(expr) && isObjectType(t)) {
      const classDef: ClassDef = getClassDef(expectedType);
      if (classDef === NULL) {
        error(expr, errorMsg);
        error2(
          expr,
          "Dereferencing a ptr to an object calls for dynamic class-check, but the expected type is not a class"
        );
        errorWithType("The type of the expression is", t);
        errorWithType("The expected type is", expectedType);
        return expr;
      }
      if (!isSubType(expectedType, t)) {
        error(expr, errorMsg);
        errorWithType(
          "This expression cannot point to the expected class of object; at runtime the class of the object will be... (or one of its subclasses)",
          t
        );
        errorWithType("The expected class is", expectedType);
        return expr;
      }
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
    } else if (
      (aType1 = getArrayType(expectedType)) &&
      (aType2 = getArrayType(t))
    ) {
      if (!typesEqual(aType1.baseType, aType2.baseType)) {
        error(expr, errorMsg);
        error2(
          expr,
          "When copying an array, the types of the array elements must be the same"
        );
        errorWithType("The type of the expression is", aType1);
        errorWithType("The expected type is", aType2);
        return expr;
      }

      // ... := arr[10] where arr[10] is expected
      if (aType1.sizeInBytes >= 0 && aType2.sizeInBytes >= 0) {
        if (aType1.sizeInBytes !== aType2.sizeInBytes) {
          error(expr, errorMsg);
          error2(
            expr,
            "When copying an array, the array sizes must be the same"
          );
          errorWithType("The type of the expression is", aType2);
          errorWithType("The expected type is", aType1);
          return expr;
        }
        if (aType1.sizeExpr.op === Op.INT_CONST) {
          i = (aType1.sizeExpr as IntConst).ivalue;
        } else {
          programLogicError(
            "Array size must be known if sizeInBytes is known (3)"
          );
        }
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

        // ... := arr[*] where arr[10] is expected
      } else if (aType1.sizeInBytes >= 0) {
        if (aType1.sizeExpr.op === Op.INT_CONST) {
          i = (aType1.sizeExpr as IntConst).ivalue;
        } else {
          programLogicError(
            "Array size must be known if sizeInBytes is known (4)"
          );
        }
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

        // ... := arr[10] where arr[*] is expected.  The type of a parameter, for
        // example, cannot be a dynamic array, so this and the next case happen
        // only after other errors.
      } else if (aType2.sizeInBytes >= 0) {
        error(expr, errorMsg);
        error2(
          expr,
          "In array copy, the target type must not be a dynamic array (1)"
        );
        errorWithType("The type of the expression is", aType2);
        errorWithType("The expected type is", aType1);
        return expr;

        // ... := arr[*] where arr[*] is expected
      } else {
        error(expr, errorMsg);
        error2(
          expr,
          "In array copy, the target type must not be a dynamic array (2)"
        );
        errorWithType("The type of the expression is", aType2);
        errorWithType("The expected type is", aType1);
        return expr;
      }
    }
  }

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
      t
    );
  }

  const j: number = sizeInBytesOfWhole(expectedType, expr, 1);
  if (j <= 0) {
    error(expr, errorMsg);
    errorWithType(
      "I cannot determine the size of the expected type, which is",
      expectedType
    );
  }

  if (i > 0 && j > 0 && i !== j) {
    programLogicError("Two types are assignable, but have different sizes");
  }

  return expr;
}

export function insertIntToDouble(expr: Expression): Expression {
  const arg = new Argument();
  arg.positionAt(expr);
  arg.expr = expr;

  const callExpr = new CallExpr();
  callExpr.positionAt(expr);
  callExpr.id = stringIntToDouble;
  callExpr.argList = arg;
  callExpr.primitiveSymbol = Op.PRIMITIVE_INT_TO_DOUBLE;
  return callExpr;
}

export function insertIntIsZero(expr: Expression): Expression {
  const arg = new Argument();
  arg.positionAt(expr);
  arg.expr = expr;

  const callExpr = new CallExpr();
  callExpr.positionAt(expr);
  callExpr.id = stringIIsZero;
  callExpr.argList = arg;
  callExpr.primitiveSymbol = Op.PRIMITIVE_I_IS_ZERO;
  return callExpr;
}

export function insertIntNotZero(expr: Expression): Expression {
  const arg = new Argument();
  arg.positionAt(expr);
  arg.expr = expr;

  const callExpr = new CallExpr();
  callExpr.positionAt(expr);
  callExpr.id = stringINotZero;
  callExpr.argList = arg;
  callExpr.primitiveSymbol = Op.PRIMITIVE_I_NOT_ZERO;
  return callExpr;
}

export function insertCharToInt(expr: Expression): Expression {
  const arg = new Argument();
  arg.positionAt(expr);
  arg.expr = expr;

  const callExpr = new CallExpr();
  callExpr.positionAt(expr);
  callExpr.id = stringCharToInt;
  callExpr.argList = arg;
  callExpr.primitiveSymbol = Op.PRIMITIVE_CHAR_TO_INT;
  return callExpr;
}

export function insertPtrToBool(expr: Expression): Expression {
  const arg = new Argument();
  arg.positionAt(expr);
  arg.expr = expr;

  const callExpr = new CallExpr();
  callExpr.positionAt(expr);
  callExpr.id = stringPtrToBool;
  callExpr.argList = arg;
  callExpr.primitiveSymbol = Op.PRIMITIVE_PTR_TO_BOOL;
  return callExpr;
}

export function insertDeref(expr: Expression): Expression {
  const sendExpr = new SendExpr();
  sendExpr.positionAt(expr);
  sendExpr.selector = stringUnaryStar;
  sendExpr.kind = Op.PREFIX;
  sendExpr.receiver = expr;
  sendExpr.primitiveSymbol = Op.PRIMITIVE_DEREF;
  return sendExpr;
}

/** False if the node is missing because of an error. */
export function isDeref(p: AstNode): boolean {
  if (p === NULL) return false;
  if (p.op !== Op.SEND_EXPR) return false;
  return (p as SendExpr).primitiveSymbol === Op.PRIMITIVE_DEREF;
}

export function insertFalse(expr: Expression): Expression {
  const boolConst = new BoolConst(0);
  boolConst.positionAt(expr);
  return boolConst;
}

export function insertTrue(expr: Expression): Expression {
  const boolConst = new BoolConst(1);
  boolConst.positionAt(expr);
  return boolConst;
}

export function insertZero(expr: Expression): Expression {
  const intConst = new IntConst();
  intConst.positionAt(expr);
  intConst.ivalue = 0;
  return intConst;
}

export function argCount(argList: Argument): number {
  let n: number = 0;
  while (argList) {
    n++;
    argList = argList.next;
  }
  return n;
}

/**
 *     LValue --> Expr [ Expr ]
 *            --> Expr . ID
 *            --> * Expr      (where Expr is a pointer)
 *            --> ID          (a local, global, parameter, or field)
 *
 * Does not check the expression itself.  True if something is missing because
 * of an error, to avoid a second error.
 */
export function isLValue(expr: Expression): boolean {
  if (expr === NULL) return true;
  if (expr.op === Op.VARIABLE_EXPR) {
    const varExpr = expr as VariableExpr;
    const def: AstNode = varExpr.myDef;
    if (def === NULL) return true;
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
    // As in the C++, this reports any errors in it again.
    const t: Type = checkTypes(sendExpr.receiver);
    if (isPtrType(t)) return true;
    return false;
  }
  if (expr.op === Op.ARRAY_ACCESS) return true;
  if (expr.op === Op.FIELD_ACCESS) return true;
  return false;
}
