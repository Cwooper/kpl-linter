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

import { error, errorWithType, programLogicError } from "./reporting";
import { NULL, Op } from "./symbols";
import {
  AstNode,
  Interface,
  ClassDef,
  TypeDef,
  TypeParm,
  TypeArg,
  Type,
  PtrType,
  ArrayType,
  FunctionType,
  NamedType,
} from "./ast";

/**
 * This and the "is" functions after it are also true if the type is missing
 * because of an error, to avoid a second error.  Of a type parameter they test
 * the constraint; the only subtype of such a basic type is itself.
 */
export function isCharType(type: Type): boolean {
  if (type === NULL || type.op === Op.CHAR_TYPE) return true;
  type = resolveNamedType(type);
  if (type === NULL || type.op === Op.CHAR_TYPE) return true;
  return false;
}

export function isIntType(type: Type): boolean {
  if (type === NULL || type.op === Op.INT_TYPE) return true;
  type = resolveNamedType(type);
  if (type === NULL || type.op === Op.INT_TYPE) return true;
  return false;
}

export function isDoubleType(type: Type): boolean {
  if (type === NULL || type.op === Op.DOUBLE_TYPE) return true;
  type = resolveNamedType(type);
  if (type === NULL || type.op === Op.DOUBLE_TYPE) return true;
  return false;
}

export function isBoolType(type: Type): boolean {
  if (type === NULL || type.op === Op.BOOL_TYPE) return true;
  type = resolveNamedType(type);
  if (type === NULL || type.op === Op.BOOL_TYPE) return true;
  return false;
}

export function isVoidType(type: Type): boolean {
  if (type === NULL || type.op === Op.VOID_TYPE) return true;
  type = resolveNamedType(type);
  if (type === NULL || type.op === Op.VOID_TYPE) return true;
  return false;
}

export function isTypeOfNullType(type: Type): boolean {
  if (type === NULL || type.op === Op.TYPE_OF_NULL_TYPE) return true;
  type = resolveNamedType(type);
  if (type === NULL || type.op === Op.TYPE_OF_NULL_TYPE) return true;
  return false;
}

// Of a type parameter this tests the constraint, so the actual type may be some
// other type.
export function isAnyType(type: Type): boolean {
  programLogicError("NOTE: isAnyType is never invoked");

  if (type === NULL || type.op === Op.ANY_TYPE) return true;
  type = resolveNamedType(type);
  if (type === NULL || type.op === Op.ANY_TYPE) return true;
  return false;
}

/**
 * False if the type is missing because of an error.  Also true of a type
 * parameter whose constraint is a pointer; the actual type is then a pointer
 * too, or that of "null".
 */
export function isPtrType(type: Type): boolean {
  if (getPtrType(type) === NULL) return false;
  return true;
}

export function isPtrToVoidType(type: Type): boolean {
  const pType: PtrType = getPtrType(type);
  if (pType === NULL) return false;
  return isVoidType(pType.baseType);
}

/** NULL if it is not a pointer.  For a type parameter, its constraint. */
export function getPtrType(type: Type): PtrType {
  if (type === NULL || type.op === Op.PTR_TYPE) return type as PtrType;
  type = resolveNamedType(type);
  if (type === NULL || type.op !== Op.PTR_TYPE) return NULL;
  return type as PtrType;
}

export function isRecordType(type: Type): boolean {
  if (type === NULL || type.op === Op.RECORD_TYPE) return true;
  type = resolveNamedType(type);
  if (type === NULL || type.op === Op.RECORD_TYPE) return true;
  return false;
}

/** False if the type is missing because of an error. */
export function isArrayType(type: Type): boolean {
  if (getArrayType(type) === NULL) return false;
  return true;
}

/** NULL if it is not an array.  For a type parameter, its constraint. */
export function getArrayType(type: Type): ArrayType {
  if (type === NULL || type.op === Op.ARRAY_TYPE) return type as ArrayType;
  type = resolveNamedType(type);
  if (type === NULL || type.op !== Op.ARRAY_TYPE) return NULL;
  return type as ArrayType;
}

/**
 * The function type if this is a pointer to a function, else NULL.  For a type
 * parameter, its constraint.
 */
export function getFunctionType(type: Type): FunctionType {
  const pType: PtrType = getPtrType(type);
  if (pType === NULL) return NULL;
  let t: Type = pType.baseType;
  if (t === NULL || t.op === Op.FUNCTION_TYPE) return t as FunctionType;
  t = resolveNamedType(t);
  if (t === NULL || t.op !== Op.FUNCTION_TYPE) return NULL;
  return t as FunctionType;
}

/** A type parameter is not exact, even if its constraint is a class. */
export function isExactClass(type: Type): boolean {
  programLogicError(
    "This routine tested, no longer used. Was used for isInstanceOf"
  );

  type = resolveNamedType2(type);
  if (type === NULL || type.op !== Op.NAMED_TYPE) return false;
  const nType = type as NamedType;
  if (nType.myDef === NULL) return false;
  if (nType.myDef.op === Op.CLASS_DEF) return true;
  return false;
}

/**
 * Whether it is a class or interface, or a type parameter constrained to one.
 * False if the type is missing because of an error.
 */
export function isObjectType(type: Type): boolean {
  type = resolveNamedType(type);
  if (type === NULL || type.op !== Op.NAMED_TYPE) return false;
  const nType = type as NamedType;
  if (nType.myDef === NULL) return false;
  if (nType.myDef.op === Op.CLASS_DEF) return true;
  if (nType.myDef.op === Op.INTERFACE) return true;
  return false;
}

/**
 * NULL if it is not a class; a type parameter is not, whatever its constraint.
 */
export function getClassDef(type: Type): ClassDef {
  type = resolveNamedType2(type);
  if (type === NULL || type.op !== Op.NAMED_TYPE) return NULL;
  const nType = type as NamedType;
  if (nType.myDef === NULL) return NULL;
  if (nType.myDef.op === Op.CLASS_DEF) return nType.myDef as ClassDef;
  return NULL;
}

/**
 * NULL if it is not an interface; a type parameter is not, whatever its
 * constraint.
 */
export function getInterface(type: Type): Interface {
  type = resolveNamedType2(type);
  if (type === NULL || type.op !== Op.NAMED_TYPE) return NULL;
  const nType = type as NamedType;
  if (nType.myDef === NULL) return NULL;
  if (nType.myDef.op === Op.INTERFACE) return nType.myDef as Interface;
  return NULL;
}

/**
 * The type behind a typedef name, and the constraint of a type parameter.  The
 * name of a class or interface stays as it is.  NULL after an error.
 */
export function resolveNamedType(type: Type): Type {
  if (type === NULL) return NULL;
  if (type.op !== Op.NAMED_TYPE) return type;
  const def: AstNode = (type as NamedType).myDef;
  if (def === NULL) return NULL;

  switch (def.op) {
    case Op.INTERFACE:
    case Op.CLASS_DEF:
      return type;

    case Op.TYPE_PARM:
      return resolveNamedType((def as TypeParm).type);

    case Op.TYPE_DEF:
      return resolveNamedType((def as TypeDef).type);

    default:
      programLogicError("Unexpected myDef->op in resolveNamedType");
  }
}

/** Like "resolveNamedType", but a type parameter stays as it is. */
export function resolveNamedType2(type: Type): Type {
  if (type === NULL) return NULL;
  if (type.op !== Op.NAMED_TYPE) return type;
  const def: AstNode = (type as NamedType).myDef;
  if (def === NULL) return NULL;

  switch (def.op) {
    case Op.INTERFACE:
    case Op.CLASS_DEF:
    case Op.TYPE_PARM:
      return type;

    case Op.TYPE_DEF:
      return resolveNamedType2((def as TypeDef).type);

    default:
      programLogicError("Unexpected myDef->op in resolveNamedType2");
  }
}

/**
 * Reports "errorMsg" unless this is a class, with no type parameters in its
 * arguments.  It is used for "new" and "isInstanceOf".
 *
 *     int              -- error
 *     Person           -- OK
 *     Taxable          -- error (an interface)
 *     List [Person]    -- OK
 *     List [Taxable]   -- OK
 *     Coll [Person]    -- error (an interface)
 *     List [T1]        -- error (T1 is a type parameter)
 *     T1               -- error
 */
export function checkConcreteClass(
  type: Type,
  errorNode: AstNode,
  errorMsg: string
): void {
  if (type === NULL) return;
  if (type.op !== Op.NAMED_TYPE) {
    error(errorNode, errorMsg);
    errorWithType("This type is causing the problem", type);
    return;
  }

  const namedType = type as NamedType;
  const def: AstNode = namedType.myDef;
  if (def === NULL) return;

  switch (def.op) {
    case Op.CLASS_DEF:
      for (
        let typeArg: TypeArg = namedType.typeArgs;
        typeArg;
        typeArg = typeArg.next
      ) {
        checkConcreteType(typeArg.type, errorNode, errorMsg);
      }
      return;

    case Op.INTERFACE:
      error(errorNode, errorMsg);
      errorWithType("This interface is causing the problem", type);
      return;

    case Op.TYPE_PARM:
      error(errorNode, errorMsg);
      errorWithType("This type parameter is causing the problem", type);
      return;

    case Op.TYPE_DEF:
      checkConcreteClass((def as TypeDef).type, errorNode, errorMsg);
      return;

    default:
      programLogicError("Unexpected myDef->op in checkConcreteClass");
  }
}

/**
 * Reports "errorMsg" unless this is a class or interface without type
 * arguments. It is used for "isKindOf".
 */
export function checkConcreteClassOrInterface(
  type: Type,
  errorNode: AstNode,
  errorMsg: string
): void {
  if (type === NULL) return;
  if (type.op !== Op.NAMED_TYPE) {
    error(errorNode, errorMsg);
    errorWithType("This type is causing the problem", type);
    return;
  }

  const namedType = type as NamedType;
  const def: AstNode = namedType.myDef;
  if (def === NULL) return;

  switch (def.op) {
    case Op.CLASS_DEF:
      for (
        let typeArg: TypeArg = namedType.typeArgs;
        typeArg;
        typeArg = typeArg.next
      ) {
        checkConcreteType(typeArg.type, errorNode, errorMsg);
        error(errorNode, errorMsg);
        errorWithType(
          "IMPLEMENTATION RESTRICTION: The type in IS-KIND-OF must not be parameterized",
          type
        );
      }
      return;

    case Op.INTERFACE:
      for (
        let typeArg: TypeArg = namedType.typeArgs;
        typeArg;
        typeArg = typeArg.next
      ) {
        checkConcreteType(typeArg.type, errorNode, errorMsg);
        error(errorNode, errorMsg);
        errorWithType(
          "IMPLEMENTATION RESTRICTION: The type in IS-KIND-OF must not be parameterized",
          type
        );
      }
      return;

    case Op.TYPE_PARM:
      error(errorNode, errorMsg);
      errorWithType("This type parameter is causing the problem", type);
      return;

    case Op.TYPE_DEF:
      checkConcreteClassOrInterface((def as TypeDef).type, errorNode, errorMsg);
      return;

    default:
      programLogicError(
        "Unexpected myDef->op in checkConcreteClassOrInterface"
      );
  }
}

/**
 * Reports "errorMsg" if there is a type parameter in this type, as in "T1",
 * "List [T1]", or "Coll [T1]".
 */
export function checkConcreteType(
  type: Type,
  errorNode: AstNode,
  errorMsg: string
): void {
  if (type === NULL) return;
  if (type.op !== Op.NAMED_TYPE) return;

  const namedType = type as NamedType;
  const def: AstNode = namedType.myDef;
  if (def === NULL) return;

  switch (def.op) {
    case Op.CLASS_DEF:
      for (
        let typeArg: TypeArg = namedType.typeArgs;
        typeArg;
        typeArg = typeArg.next
      ) {
        checkConcreteType(typeArg.type, errorNode, errorMsg);
      }
      return;

    case Op.INTERFACE:
      for (
        let typeArg: TypeArg = namedType.typeArgs;
        typeArg;
        typeArg = typeArg.next
      ) {
        checkConcreteType(typeArg.type, errorNode, errorMsg);
      }
      return;

    case Op.TYPE_PARM:
      error(errorNode, errorMsg);
      errorWithType("This type parameter is causing the problem", type);
      return;

    case Op.TYPE_DEF:
      checkConcreteType((def as TypeDef).type, errorNode, errorMsg);
      return;

    default:
      programLogicError("Unexpected myDef->op in checkConcreteType");
  }
}
