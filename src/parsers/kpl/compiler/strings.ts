// Ported from main.h of the KPL Compiler.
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

import { Op } from "./symbols";

// In the C++ every name is an interned "String" record.  Strings compare by
// value here, so all that is left of the string table is the names the
// compiler itself refers to, and the two facts a record carried: its token
// type (see "tokenTypeOf" in lexer.ts) and its primitive symbol.

export const stringUnaryBang = "_prefix_!";
export const stringUnaryStar = "_prefix_*";
export const stringUnaryAmp = "_prefix_&";
export const stringUnaryMinus = "_prefix_-";

export const stringPlus = "+";
export const stringMinus = "-";
export const stringStar = "*";
export const stringSlash = "/";
export const stringPercent = "%";
export const stringBar = "|";
export const stringCaret = "^";
export const stringAmp = "&";
export const stringBarBar = "||";
export const stringAmpAmp = "&&";
export const stringEqualEqual = "==";
export const stringNotEqual = "!=";
export const stringLess = "<";
export const stringLessEqual = "<=";
export const stringGreater = ">";
export const stringGreaterEqual = ">=";
export const stringLessLess = "<<";
export const stringGreaterGreater = ">>";
export const stringGreaterGreaterGreater = ">>>";

export const stringIntToDouble = "intToDouble";
export const stringDoubleToInt = "doubleToInt";
export const stringIntToChar = "intToChar";
export const stringCharToInt = "charToInt";
export const stringPtrToBool = "ptrToBool";
export const stringPosInf = "posInf";
export const stringNegInf = "negInf";
export const stringNegZero = "negZero";
export const stringIIsZero = "iIsZero"; // hidden function
export const stringINotZero = "iNotZero"; // hidden function
export const stringObject = "Object";
export const stringMain = "main";

const PRIMITIVES = new Map<string, Op>([
  [stringUnaryBang, Op.UNARY_BANG],
  [stringUnaryStar, Op.UNARY_STAR],
  [stringUnaryAmp, Op.UNARY_AMP],
  [stringUnaryMinus, Op.UNARY_MINUS],
  [stringPlus, Op.PLUS],
  [stringMinus, Op.MINUS],
  [stringStar, Op.STAR],
  [stringSlash, Op.SLASH],
  [stringPercent, Op.PERCENT],
  [stringBar, Op.BAR],
  [stringCaret, Op.CARET],
  [stringAmp, Op.AMP],
  [stringBarBar, Op.BAR_BAR],
  [stringAmpAmp, Op.AMP_AMP],
  [stringEqualEqual, Op.EQUAL_EQUAL],
  [stringNotEqual, Op.NOT_EQUAL],
  [stringLess, Op.LESS],
  [stringLessEqual, Op.LESS_EQUAL],
  [stringGreater, Op.GREATER],
  [stringGreaterEqual, Op.GREATER_EQUAL],
  [stringLessLess, Op.LESS_LESS],
  [stringGreaterGreater, Op.GREATER_GREATER],
  [stringGreaterGreaterGreater, Op.GREATER_GREATER_GREATER],
  [stringIntToDouble, Op.INT_TO_DOUBLE],
  [stringDoubleToInt, Op.DOUBLE_TO_INT],
  [stringIntToChar, Op.INT_TO_CHAR],
  [stringCharToInt, Op.CHAR_TO_INT],
  [stringPtrToBool, Op.PTR_TO_BOOL],
  [stringPosInf, Op.POS_INF],
  [stringNegInf, Op.NEG_INF],
  [stringNegZero, Op.NEG_ZERO],
  [stringIIsZero, Op.I_IS_ZERO],
  [stringINotZero, Op.I_NOT_ZERO],
]);

/** Which built-in function or operator this name is, or NONE. */
export function primitiveSymbolOf(name: string): Op {
  return PRIMITIVES.get(name) ?? Op.NONE;
}
