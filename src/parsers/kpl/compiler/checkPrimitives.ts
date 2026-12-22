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

import { error, errorWithType } from "./reporting";
import { g } from "./state";
import { NULL } from "./symbols";
import { Type, SendExpr } from "./ast";
import {
  insertIntToDouble,
  insertCharToInt,
  insertPtrToBool,
  insertFalse,
  insertZero,
  argCount,
} from "./checkAssignment";
import { checkTypes } from "./checkTypes";
import {
  isCharType,
  isIntType,
  isDoubleType,
  isBoolType,
  isTypeOfNullType,
  isPtrType,
  isObjectType,
} from "./typeQueries";
import { isSubType } from "./typeRelations";

/**
 * The functions here check whether a binary operator is a built-in one for
 * these operand types.  If it is, they set "primitiveSymbol" to one of the ids
 * passed, convert the operands where needed, and return the type of the
 * result.  They return NULL if the receiver is of a type for which the operator
 * is not built in.  A wrong right operand is an error, but does have a result
 * type.
 *
 * This one is for operators on int or double that return the same, such as "+".
 */
export function checkForPrimitive(
  sendExpr: SendExpr,
  recvrType: Type,
  PRIMITIVE_I_OP: number,
  PRIMITIVE_D_OP: number
): Type {
  if (argCount(sendExpr.argList) === 1) {
    const t2: Type = checkTypes(sendExpr.argList.expr);
    if (t2 === NULL) return g.basicVoidType;
    if (isIntType(recvrType)) {
      if (isIntType(t2)) {
        sendExpr.primitiveSymbol = PRIMITIVE_I_OP;
        return g.basicIntType;
      } else if (isCharType(t2)) {
        sendExpr.argList.expr = insertCharToInt(sendExpr.argList.expr);
        sendExpr.primitiveSymbol = PRIMITIVE_I_OP;
        return g.basicIntType;
      } else if (isDoubleType(t2)) {
        sendExpr.receiver = insertIntToDouble(sendExpr.receiver);
        sendExpr.primitiveSymbol = PRIMITIVE_D_OP;
        return g.basicDoubleType;
      } else {
        error(
          sendExpr,
          "This built-in operator expects the right operand to be char, int or double"
        );
        return g.basicIntType;
      }
    } else if (isDoubleType(recvrType)) {
      if (isIntType(t2)) {
        sendExpr.argList.expr = insertIntToDouble(sendExpr.argList.expr);
        sendExpr.primitiveSymbol = PRIMITIVE_D_OP;
        return g.basicDoubleType;
      } else if (isDoubleType(t2)) {
        sendExpr.primitiveSymbol = PRIMITIVE_D_OP;
        return g.basicDoubleType;
      } else {
        error(
          sendExpr,
          "This built-in operator expects the right operand to be int or double"
        );
        return g.basicDoubleType;
      }
    } else if (isCharType(recvrType)) {
      if (isIntType(t2)) {
        sendExpr.receiver = insertCharToInt(sendExpr.receiver);
        sendExpr.primitiveSymbol = PRIMITIVE_I_OP;
        return g.basicIntType;
      } else if (isCharType(t2)) {
        sendExpr.receiver = insertCharToInt(sendExpr.receiver);
        sendExpr.argList.expr = insertCharToInt(sendExpr.argList.expr);
        sendExpr.primitiveSymbol = PRIMITIVE_I_OP;
        return g.basicIntType;
      } else {
        error(
          sendExpr,
          "This built-in operator expects the right operand to be char or int"
        );
        return g.basicIntType;
      }
    }
  }
  return NULL;
}

/** For operators on int only, such as "%".  See "checkForPrimitive". */
export function checkForPrimitive2(
  sendExpr: SendExpr,
  recvrType: Type,
  PRIMITIVE_I_OP: number
): Type {
  if (argCount(sendExpr.argList) === 1) {
    const t2: Type = checkTypes(sendExpr.argList.expr);
    if (t2 === NULL) return g.basicVoidType;
    if (isIntType(recvrType)) {
      if (isIntType(t2)) {
        sendExpr.primitiveSymbol = PRIMITIVE_I_OP;
        return g.basicIntType;
      } else if (isCharType(t2)) {
        sendExpr.argList.expr = insertCharToInt(sendExpr.argList.expr);
        sendExpr.primitiveSymbol = PRIMITIVE_I_OP;
        return g.basicIntType;
      } else {
        error(
          sendExpr,
          "This built-in operator expects the right operand to be char or int"
        );
        return g.basicIntType;
      }
    } else if (isCharType(recvrType)) {
      if (isIntType(t2)) {
        sendExpr.receiver = insertCharToInt(sendExpr.receiver);
        sendExpr.primitiveSymbol = PRIMITIVE_I_OP;
        return g.basicIntType;
      } else if (isCharType(t2)) {
        sendExpr.receiver = insertCharToInt(sendExpr.receiver);
        sendExpr.argList.expr = insertCharToInt(sendExpr.argList.expr);
        sendExpr.primitiveSymbol = PRIMITIVE_I_OP;
        return g.basicIntType;
      } else {
        error(
          sendExpr,
          "This built-in operator expects the right operand to be char or int"
        );
        return g.basicIntType;
      }
    }
  }
  return NULL;
}

/** For ordering, such as "<".  See "checkForPrimitive". */
export function checkForPrimitive3(
  sendExpr: SendExpr,
  recvrType: Type,
  PRIMITIVE_I_OP: number,
  PRIMITIVE_D_OP: number
): Type {
  if (argCount(sendExpr.argList) === 1) {
    const t2: Type = checkTypes(sendExpr.argList.expr);
    if (t2 === NULL) return g.basicVoidType;
    if (isIntType(recvrType)) {
      if (isIntType(t2)) {
        sendExpr.primitiveSymbol = PRIMITIVE_I_OP;
        return g.basicBoolType;
      } else if (isCharType(t2)) {
        sendExpr.argList.expr = insertCharToInt(sendExpr.argList.expr);
        sendExpr.primitiveSymbol = PRIMITIVE_I_OP;
        return g.basicBoolType;
      } else if (isDoubleType(t2)) {
        sendExpr.receiver = insertIntToDouble(sendExpr.receiver);
        sendExpr.primitiveSymbol = PRIMITIVE_D_OP;
        return g.basicBoolType;
      } else {
        error(
          sendExpr,
          "This built-in operator expects the right operand to be char, int or double"
        );
        return g.basicBoolType;
      }
    } else if (isPtrType(recvrType)) {
      if (isPtrType(t2)) {
        if (g.safe) {
          error(
            sendExpr,
            "Comparing ptrs to ptrs is an unsafe operation; you must compile with the 'unsafe' option if you wish to do this"
          );
        }
        sendExpr.primitiveSymbol = PRIMITIVE_I_OP;
        return g.basicBoolType;
      } else {
        error(
          sendExpr,
          "This built-in operator expects the right operand to be a ptr"
        );
        return g.basicBoolType;
      }
    } else if (isDoubleType(recvrType)) {
      if (isIntType(t2)) {
        sendExpr.argList.expr = insertIntToDouble(sendExpr.argList.expr);
        sendExpr.primitiveSymbol = PRIMITIVE_D_OP;
        return g.basicBoolType;
      } else if (isDoubleType(t2)) {
        sendExpr.primitiveSymbol = PRIMITIVE_D_OP;
        return g.basicBoolType;
      } else {
        error(
          sendExpr,
          "This built-in operator expects the right operand to be int or double"
        );
        return g.basicBoolType;
      }
    } else if (isCharType(recvrType)) {
      if (isIntType(t2)) {
        sendExpr.receiver = insertCharToInt(sendExpr.receiver);
        sendExpr.primitiveSymbol = PRIMITIVE_I_OP;
        return g.basicBoolType;
      } else if (isCharType(t2)) {
        sendExpr.receiver = insertCharToInt(sendExpr.receiver);
        sendExpr.argList.expr = insertCharToInt(sendExpr.argList.expr);
        sendExpr.primitiveSymbol = PRIMITIVE_I_OP;
        return g.basicBoolType;
      } else {
        error(
          sendExpr,
          "This built-in operator expects the right operand to be char or int"
        );
        return g.basicBoolType;
      }
    }
  }
  return NULL;
}

/** For operators on bool, such as "&&".  See "checkForPrimitive". */
export function checkForPrimitive4(
  sendExpr: SendExpr,
  recvrType: Type,
  PRIMITIVE_B_OP: number
): Type {
  if (argCount(sendExpr.argList) === 1) {
    const t2: Type = checkTypes(sendExpr.argList.expr);
    if (t2 === NULL) return g.basicVoidType;
    if (isBoolType(recvrType)) {
      if (isBoolType(t2)) {
        sendExpr.primitiveSymbol = PRIMITIVE_B_OP;
        return g.basicBoolType;
      } else if (isPtrType(t2)) {
        sendExpr.argList.expr = insertPtrToBool(sendExpr.argList.expr);
        sendExpr.primitiveSymbol = PRIMITIVE_B_OP;
        return g.basicBoolType;
      } else {
        error(
          sendExpr,
          "This built-in operator expects the right operand to be bool or ptr"
        );
        return g.basicBoolType;
      }
    } else if (isPtrType(recvrType)) {
      if (isBoolType(t2)) {
        sendExpr.receiver = insertPtrToBool(sendExpr.receiver);
        sendExpr.primitiveSymbol = PRIMITIVE_B_OP;
        return g.basicBoolType;
      } else if (isPtrType(t2)) {
        sendExpr.receiver = insertPtrToBool(sendExpr.receiver);
        sendExpr.argList.expr = insertPtrToBool(sendExpr.argList.expr);
        sendExpr.primitiveSymbol = PRIMITIVE_B_OP;
        return g.basicBoolType;
      } else {
        error(
          sendExpr,
          "This built-in operator expects the right operand to be bool or ptr"
        );
        return g.basicBoolType;
      }
    }
  }
  return NULL;
}

/** For "==" and "!=".  See "checkForPrimitive". */
export function checkForPrimitive5(
  sendExpr: SendExpr,
  recvrType: Type,
  PRIMITIVE_I_OP: number,
  PRIMITIVE_D_OP: number,
  PRIMITIVE_B_OP: number,
  PRIMITIVE_OBJ_OP: number
): Type {
  if (argCount(sendExpr.argList) === 1) {
    const t2: Type = checkTypes(sendExpr.argList.expr);
    if (t2 === NULL) return g.basicVoidType;
    if (isIntType(recvrType)) {
      if (isIntType(t2)) {
        sendExpr.primitiveSymbol = PRIMITIVE_I_OP;
        return g.basicBoolType;
      } else if (isCharType(t2)) {
        sendExpr.argList.expr = insertCharToInt(sendExpr.argList.expr);
        sendExpr.primitiveSymbol = PRIMITIVE_I_OP;
        return g.basicBoolType;
      } else if (isDoubleType(t2)) {
        sendExpr.receiver = insertIntToDouble(sendExpr.receiver);
        sendExpr.primitiveSymbol = PRIMITIVE_D_OP;
        return g.basicBoolType;
      } else if (isTypeOfNullType(t2)) {
        sendExpr.argList.expr = insertZero(sendExpr.argList.expr);
        sendExpr.primitiveSymbol = PRIMITIVE_I_OP;
        return g.basicBoolType;
      } else {
        error(
          sendExpr,
          "This built-in operator expects the right operand to be char, int or double"
        );
        return g.basicBoolType;
      }
    } else if (isDoubleType(recvrType)) {
      if (isIntType(t2)) {
        sendExpr.argList.expr = insertIntToDouble(sendExpr.argList.expr);
        sendExpr.primitiveSymbol = PRIMITIVE_D_OP;
        return g.basicBoolType;
      } else if (isDoubleType(t2)) {
        sendExpr.primitiveSymbol = PRIMITIVE_D_OP;
        return g.basicBoolType;
      } else {
        error(
          sendExpr,
          "This built-in operator expects the right operand to be int or double"
        );
        return g.basicBoolType;
      }
    } else if (isCharType(recvrType)) {
      if (isIntType(t2)) {
        sendExpr.receiver = insertCharToInt(sendExpr.receiver);
        sendExpr.primitiveSymbol = PRIMITIVE_I_OP;
        return g.basicBoolType;
      } else if (isCharType(t2)) {
        sendExpr.primitiveSymbol = PRIMITIVE_B_OP;
        return g.basicBoolType;
      } else {
        error(
          sendExpr,
          "This built-in operator expects the right operand to be char or int"
        );
        return g.basicBoolType;
      }
    } else if (isBoolType(recvrType)) {
      if (isBoolType(t2)) {
        sendExpr.primitiveSymbol = PRIMITIVE_B_OP;
        return g.basicBoolType;
      } else if (isPtrType(t2)) {
        sendExpr.argList.expr = insertPtrToBool(sendExpr.argList.expr);
        sendExpr.primitiveSymbol = PRIMITIVE_B_OP;
        return g.basicBoolType;
      } else if (isTypeOfNullType(t2)) {
        sendExpr.argList.expr = insertFalse(sendExpr.argList.expr);
        sendExpr.primitiveSymbol = PRIMITIVE_B_OP;
        return g.basicBoolType;
      } else {
        error(
          sendExpr,
          "This built-in operator expects the right operand to be a bool or ptr"
        );
        return g.basicBoolType;
      }
    } else if (isPtrType(recvrType)) {
      if (isBoolType(t2)) {
        sendExpr.receiver = insertPtrToBool(sendExpr.receiver);
        sendExpr.primitiveSymbol = PRIMITIVE_B_OP;
        return g.basicBoolType;
      } else if (isPtrType(t2)) {
        sendExpr.primitiveSymbol = PRIMITIVE_I_OP;
        return g.basicBoolType;
      } else if (isTypeOfNullType(t2)) {
        sendExpr.argList.expr = insertZero(sendExpr.argList.expr);
        sendExpr.primitiveSymbol = PRIMITIVE_I_OP;
        return g.basicBoolType;
      } else {
        error(
          sendExpr,
          "This built-in operator expects the right operand to be a bool or ptr"
        );
        return g.basicBoolType;
      }
    } else if (isTypeOfNullType(recvrType)) {
      if (isBoolType(t2)) {
        sendExpr.receiver = insertFalse(sendExpr.receiver);
        sendExpr.primitiveSymbol = PRIMITIVE_B_OP;
        return g.basicBoolType;
      } else if (isPtrType(t2)) {
        sendExpr.receiver = insertZero(sendExpr.receiver);
        sendExpr.primitiveSymbol = PRIMITIVE_I_OP;
        return g.basicBoolType;
      } else if (isTypeOfNullType(t2)) {
        sendExpr.receiver = insertZero(sendExpr.receiver);
        sendExpr.argList.expr = insertZero(sendExpr.argList.expr);
        sendExpr.primitiveSymbol = PRIMITIVE_I_OP;
        return g.basicBoolType;
      } else {
        error(
          sendExpr,
          "This built-in operator expects the right operand to be a bool or ptr"
        );
        return g.basicBoolType;
      }
    } else if (isObjectType(recvrType)) {
      if (!isObjectType(t2)) {
        error(
          sendExpr,
          "This built-in operator expects the right operand to be an object"
        );
        errorWithType("The type of the right operand is", t2);
        return g.basicBoolType;
      }
      if (!isSubType(recvrType, t2) && !isSubType(t2, recvrType)) {
        error(
          sendExpr,
          "When comparing objects, the types of the two operands must be related but are not"
        );
        errorWithType("The type of the left operand is", recvrType);
        errorWithType("The type of the right operand is", t2);
        return g.basicBoolType;
      }
      sendExpr.primitiveSymbol = PRIMITIVE_OBJ_OP;
      return g.basicBoolType;
    }
  }
  return NULL;
}
