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

// isCharType (type)
//
// This routine returns true if the given type is "char" or if there is
// a problem.
//
// NOTE: The argument "type" may be a TypeParm, in which case we are asking
// whether the CONSTRAINT type is "char"; the actual type may be a
// subtype of this.  However, the only subtype of "char" is itself.
//
export function isCharType(type: Type): boolean {
  if (type === NULL || type.op === Op.CHAR_TYPE) return true;
  type = resolveNamedType(type);
  if (type === NULL || type.op === Op.CHAR_TYPE) return true;
  return false;
}

// isIntType (type)
//
// This routine returns true if the given type is "int" or if there is
// a problem.
//
// NOTE: The argument "type" may be a TypeParm, in which case we are asking
// whether the CONSTRAINT type is "int"; the actual type may be a
// subtype of this.  However, the only subtype of "int" is itself.
//
export function isIntType(type: Type): boolean {
  if (type === NULL || type.op === Op.INT_TYPE) return true;
  type = resolveNamedType(type);
  if (type === NULL || type.op === Op.INT_TYPE) return true;
  return false;
}

// isDoubleType (type)
//
// This routine returns true if the given type is "double" or if there is
// a problem.
//
// NOTE: The argument "type" may be a TypeParm, in which case we are asking
// whether the CONSTRAINT type is "double"; the actual type may be a
// subtype of this.  However, the only subtype of "double" is itself.
//
export function isDoubleType(type: Type): boolean {
  if (type === NULL || type.op === Op.DOUBLE_TYPE) return true;
  type = resolveNamedType(type);
  if (type === NULL || type.op === Op.DOUBLE_TYPE) return true;
  return false;
}

// isBoolType (type)
//
// This routine returns true if the given type is "bool" or if there is
// a problem.
//
// NOTE: The argument "type" may be a TypeParm, in which case we are asking
// whether the CONSTRAINT type is "bool"; the actual type may be a
// subtype of this.  However, the only subtype of "bool" is itself.
//
export function isBoolType(type: Type): boolean {
  if (type === NULL || type.op === Op.BOOL_TYPE) return true;
  type = resolveNamedType(type);
  if (type === NULL || type.op === Op.BOOL_TYPE) return true;
  return false;
}

// isVoidType (type)
//
// This routine returns true if the given type is void or if there is
// a problem.
//
// NOTE: The argument "type" may be a TypeParm, in which case we are asking
// whether the CONSTRAINT type is "void"; the actual type may be a
// subtype of this.  However, the only subtype of "void" is itself.
//
export function isVoidType(type: Type): boolean {
  if (type === NULL || type.op === Op.VOID_TYPE) return true;
  type = resolveNamedType(type);
  if (type === NULL || type.op === Op.VOID_TYPE) return true;
  return false;
}

// isTypeOfNullType (type)
//
// This routine returns true if the given type is "NULL_TYPE" or if there is
// a problem.
//
// NOTE: The argument "type" may be a TypeParm, in which case we are asking
// whether the CONSTRAINT type is "typeOfNull"; the actual type may be a
// subtype of this.  However, the only subtype of "typeOfNull" is itself.
//
export function isTypeOfNullType(type: Type): boolean {
  if (type === NULL || type.op === Op.TYPE_OF_NULL_TYPE) return true;
  type = resolveNamedType(type);
  if (type === NULL || type.op === Op.TYPE_OF_NULL_TYPE) return true;
  return false;
}

// isAnyType (type)
//
// This routine returns true if the given type is "ANY_TYPE" or if there is
// a problem.
//
// NOTE: The argument "type" may be a TypeParm, in which case we are asking
// whether the CONSTRAINT type is "anyType"; the actual type may be a
// subtype of this!
//
export function isAnyType(type: Type): boolean {
  programLogicError("NOTE: isAnyType is never invoked");

  if (type === NULL || type.op === Op.ANY_TYPE) return true;
  type = resolveNamedType(type);
  if (type === NULL || type.op === Op.ANY_TYPE) return true;
  return false;
}

// isPtrType (type)
//
// This routine returns true if the given type is a "PTR_TYPE" or if there is
// a problem.
//
// NOTE: The argument "type" may be a TypeParm, in which case we are asking
// whether the CONSTRAINT type is a ptr type; Since the actual type must be a
// subtype of this, we know the actual type must be a ptr type (or typeOfNull).
//
export function isPtrType(type: Type): boolean {
  if (getPtrType(type) === NULL) return false;
  return true;
}

// isPtrToVoidType (type)
//
// This routine returns true if the given type is "ptr to void" or if there is
// a problem.
//
export function isPtrToVoidType(type: Type): boolean {
  const pType: PtrType = getPtrType(type);
  if (pType === NULL) return false;
  return isVoidType(pType.baseType);
}

// getPtrType (type) --> PtrType
//
// If this type is a ptr type, then we return the PTR_TYPE node.  If not, we return
// NULL.
//
// NOTE: The arg may be a TypeParm, in which case we are returning the PTR_TYPE
// describing the CONSTRAINT type; the actual type could be any subtype of this!
//
// Returns NULL if any problems.
//
export function getPtrType(type: Type): PtrType {
  if (type === NULL || type.op === Op.PTR_TYPE) return type as PtrType;
  type = resolveNamedType(type);
  if (type === NULL || type.op !== Op.PTR_TYPE) return NULL;
  return type as PtrType;
}

// isRecordType (type)
//
// This routine returns true if the given type is a "RECORD_TYPE" or if there is
// a problem.
//
// NOTE: The argument "type" may be a TypeParm, in which case we are asking
// whether the CONSTRAINT type is "record"; the actual type may be a
// subtype of this.  However, the only subtype of "record" is itself.
//
export function isRecordType(type: Type): boolean {
  if (type === NULL || type.op === Op.RECORD_TYPE) return true;
  type = resolveNamedType(type);
  if (type === NULL || type.op === Op.RECORD_TYPE) return true;
  return false;
}

// isArrayType (type)
//
// This routine returns true if the given type is a "ARRAY_TPYE" or if there is
// a problem.
//
export function isArrayType(type: Type): boolean {
  if (getArrayType(type) === NULL) return false;
  return true;
}

// getArrayType (type) --> ArrayType
//
// If this type is a array type, then we return the ARRAY_TYPE node.  If not, we
// return NULL.
//
// NOTE: The arg may be a TypeParm, in which case we are returning the ARRAY_TYPE
// describing the CONSTRAINT type; the actual type may be a subtype of this.
//
// Returns NULL if any problems.
//
export function getArrayType(type: Type): ArrayType {
  if (type === NULL || type.op === Op.ARRAY_TYPE) return type as ArrayType;
  type = resolveNamedType(type);
  if (type === NULL || type.op !== Op.ARRAY_TYPE) return NULL;
  return type as ArrayType;
}

// getFunctionType (type) --> FunctionType
//
// If this type is 'ptr to function', then we return the FUNCTION_TYPE node.
// If not, we return NULL.
//
// NOTE: The arg may be a TypeParm, in which case we are returning the FUNCTION_TYPE
// describing the CONSTRAINT type; the actual type will be any subtype of this!
//
// Returns NULL if any problems.
//
export function getFunctionType(type: Type): FunctionType {
  const pType: PtrType = getPtrType(type);
  if (pType === NULL) return NULL;
  let t: Type = pType.baseType;
  if (t === NULL || t.op === Op.FUNCTION_TYPE) return t as FunctionType;
  t = resolveNamedType(t);
  if (t === NULL || t.op !== Op.FUNCTION_TYPE) return NULL;
  return t as FunctionType;
}

// isExactClass (type) --> bool
//
// If this type is a class, return TRUE.
// Returns FALSE if any problems.
//
// Note: calls resolveNamedType2; constraint types are not exact.
//
export function isExactClass(type: Type): boolean {
  programLogicError(
    "This routine tested, no longer used. Was used for isInstanceOf",
  );

  type = resolveNamedType2(type);
  if (type === NULL || type.op !== Op.NAMED_TYPE) return false;
  const nType = type as NamedType;
  if (nType.myDef === NULL) return false;
  if (nType.myDef.op === Op.CLASS_DEF) return true;
  return false;
}

// isObjectType (type) --> bool
//
// If this type is a class or interface, return TRUE.
// Returns FALSE if any problems.
//
export function isObjectType(type: Type): boolean {
  type = resolveNamedType(type);
  if (type === NULL || type.op !== Op.NAMED_TYPE) return false;
  const nType = type as NamedType;
  if (nType.myDef === NULL) return false;
  if (nType.myDef.op === Op.CLASS_DEF) return true;
  if (nType.myDef.op === Op.INTERFACE) return true;
  return false;
}

// getClassDef (type) --> ClassDef
//
// If this type names a specific class, then return the ClassDef it names.
// Otherwise, return NULL.
//
// If this type names a type parameter, e.g.,
//      t: Person
// then return NULL, since we are looking for a specific class,
// not a constraint.
//
export function getClassDef(type: Type): ClassDef {
  type = resolveNamedType2(type);
  if (type === NULL || type.op !== Op.NAMED_TYPE) return NULL;
  const nType = type as NamedType;
  if (nType.myDef === NULL) return NULL;
  if (nType.myDef.op === Op.CLASS_DEF) return nType.myDef as ClassDef;
  return NULL;
}

// getInterface (type) --> Interface
//
// If this type names a specific class, then return the Interface it names.
// Otherwise, return NULL.
//
// If this type names a type parameter, e.g.,
//      t: Person
// then return NULL, since we are looking for a specific interface,
// not a constraint.
//
export function getInterface(type: Type): Interface {
  type = resolveNamedType2(type);
  if (type === NULL || type.op !== Op.NAMED_TYPE) return NULL;
  const nType = type as NamedType;
  if (nType.myDef === NULL) return NULL;
  if (nType.myDef.op === Op.INTERFACE) return nType.myDef as Interface;
  return NULL;
}

// resolveNamedType (type) --> type
//
// If this type is a NamedType, this routine tries to determine the underlying type.
//   If it names a Typedef (e.g., "type T = ptr to int") we return the underlying type.
//   If it names a TypeParm, then we return the constraint type.
//   If it names a ClassDef or Interface, we return a ptr to the NamedType.
//   If it is another type (IntType, PtrType, etc.), it returns that.
//
// If there are problems, it returns NULL.
//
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

// resolveNamedType2 (type) --> type
//
// If this type is a NamedType, this routine tries to determine the underlying type.
//   If it names a Typedef (e.g., "type T = ptr to int") we return the underlying type.
//   If it names a TypeParm, return the NamedType.
//   If it names a ClassDef or Interface, return the NamedType.
//   If it is another type (IntType, PtrType, etc.), it returns that.
//
// If there are problems, it returns NULL.
//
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

// checkConcreteClass (type, errorNode, errorMsg)
//
// This routine checks to make sure that "type" does not contain
// any Type Parameters.
//
// It also ensures that "type" is a class (not an interface).
// However, it may be an instantiated class:
//
// It is used in the following contexts:
//        new <type>
//        EXPR isInstanceOf TYPE
//
// Here are some examples of what is allowed:
//                int              -- Error
//                Person           -- Okay (where Person is a class)
//                Taxable          -- Error (where Taxable is an interface)
//                List [Person]    -- Okay (where List is a class)
//                List [Taxable]   -- Okay
//                Coll [Person]    -- Error (where Coll is an interface)
//                List [T1]        -- Error
//                T1               -- Error (where T1 is a TypeParm)
//
// If the type has a problem, then the "errorMsg" is printed out.
//
export function checkConcreteClass(
  type: Type,
  errorNode: AstNode,
  errorMsg: string,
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
      // Check the type arguments if any...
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

// checkConcreteClassOrInterface (type, errorNode, errorMsg)
//
// This routine checks to make sure that "type" does not contain
// any Type Parameters.
//
// It also ensures that "type" is a class or an interface.
//
// It is used to check:
//        ... isKindOf <type>
//
// Here are some examples of what is allowed:
//                int              -- Error
//                Person           -- Okay (where Person is a class)
//                Taxable          -- Okay (where Taxable is an interface)
//                List [Person]    -- Okay (where List is a class)
//                List [Taxable]   -- Okay
//                Coll [Person]    -- Okay (where Coll is an interface)
//                List [T1]        -- Error
//                T1               -- Error (where T1 is a TypeParm)
//
// If the type has a problem, then the "errorMsg" is printed out.
//
export function checkConcreteClassOrInterface(
  type: Type,
  errorNode: AstNode,
  errorMsg: string,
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
      // Check the type arguments if any...
      for (
        let typeArg: TypeArg = namedType.typeArgs;
        typeArg;
        typeArg = typeArg.next
      ) {
        checkConcreteType(typeArg.type, errorNode, errorMsg);
        // IMPLEMENTATION RESTRICTION: The type must not be parameterized:
        error(errorNode, errorMsg);
        errorWithType(
          "IMPLEMENTATION RESTRICTION: The type in IS-KIND-OF must not be parameterized",
          type,
        );
      }
      return;

    case Op.INTERFACE:
      // Check the type arguments if any...
      for (
        let typeArg: TypeArg = namedType.typeArgs;
        typeArg;
        typeArg = typeArg.next
      ) {
        checkConcreteType(typeArg.type, errorNode, errorMsg);
        // IMPLEMENTATION RESTRICTION: The type must not be parameterized:
        error(errorNode, errorMsg);
        errorWithType(
          "IMPLEMENTATION RESTRICTION: The type in IS-KIND-OF must not be parameterized",
          type,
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
        "Unexpected myDef->op in checkConcreteClassOrInterface",
      );
  }
}

// checkConcreteType (type, errorNode, errorMsg)
//
// This routine checks to make sure that "type" does not contain
// any Type Parameters.
//
// Here are some examples of what is allowed:
//                int              -- Okay
//                Person           -- Okay (where Person is a class)
//                Taxable          -- Okay (where Taxable is an interface)
//                List [Person]    -- Okay (where List is a class)
//                List [Taxable]   -- Okay
//                Coll [Person]    -- Okay (where Coll is an interface)
//                T1               -- Error (where T1 is a TypeParm)
//                List [T1]        -- Error
//                Coll [T1]        -- Error
//
// If the type has a problem, then the "errorMsg" is printed out.
//
export function checkConcreteType(
  type: Type,
  errorNode: AstNode,
  errorMsg: string,
): void {
  if (type === NULL) return;
  if (type.op !== Op.NAMED_TYPE) return;

  const namedType = type as NamedType;
  const def: AstNode = namedType.myDef;
  if (def === NULL) return;

  switch (def.op) {
    case Op.CLASS_DEF:
      // Check the type arguments if any...
      for (
        let typeArg: TypeArg = namedType.typeArgs;
        typeArg;
        typeArg = typeArg.next
      ) {
        checkConcreteType(typeArg.type, errorNode, errorMsg);
      }
      return;

    case Op.INTERFACE:
      // Check the type arguments if any...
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
