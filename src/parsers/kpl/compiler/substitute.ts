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

import { Mapping } from "./mapping";
import { NULL, Op } from "./symbols";
import {
  TypeParm,
  TypeArg,
  Type,
  PtrType,
  ArrayType,
  RecordType,
  FunctionType,
  NamedType,
  Parameter,
  RecordField,
} from "./ast";

// copyTypeWithSubst (type, subst)
//
// This routine is passed a Type and a substitution.  A substitution is
// a mapping from type parameters names to types.  This routine constructs
// and returns a new type, after performing the substitution.
//
// This routine tries to share as much of the source structure as possible,
// so pieces of types may be shared.  Types are DAGS, not trees.
//
// Note: In the case of ArrayTypes which get copied, we will always share
// the 'sizeExpr'.  This expression may contain type parameters, as in:
//      array [4 * sizeOf T] of int
// These type parameters will not get substituted.  The motivation for not
// coying is that copied types are only used in type checking, and never
// in code generation.  The sizeExpr is never used in type checking.
//
// To test this code, consult the disabled testing code in the routine
// "bindTypeNames()", in the CLASS_DEF case.
//
// Tested.
//
export function copyTypeWithSubst(
  type: Type,
  subst: Mapping<TypeParm, Type>,
): Type {
  if (type === NULL) return NULL;

  if (subst === NULL) return type;

  if (type.op === Op.NAMED_TYPE) {
    const nType = type as NamedType;
    if (nType.myDef === NULL) return type; // If prev. errors...
    if (nType.myDef.op === Op.TYPE_PARM) {
      const newType: Type = subst.find(nType.myDef as TypeParm);
      if (newType === NULL) {
        return type;
      }
      return newType;
    } else {
      // Build a new arglist, performing the substitution.
      const newArgList: TypeArg = copyArgListWithSubst(nType.typeArgs, subst);

      // If the new type will look the same, then return the old type.
      if (newArgList === nType.typeArgs) {
        return type;
      }

      // Build a new NamedType object and return it.
      const newNType = new NamedType();
      newNType.positionAt(nType);
      newNType.id = nType.id;
      newNType.myDef = nType.myDef;
      newNType.typeArgs = newArgList;
      return newNType;
    }
  } else if (type.op === Op.RECORD_TYPE) {
    const rType = type as RecordType;
    // Build a new Fieldlist, performing the substitution.
    const newFieldList: RecordField = copyRecordFieldsWithSubst(
      rType.fields,
      subst,
    );

    // If the new type will look the same, then return the old type.
    if (newFieldList === rType.fields) {
      return type;
    }

    // Build a new RecordType object and return it.
    const newRType = new RecordType();
    newRType.positionAt(rType);
    newRType.fields = newFieldList;
    return newRType;
  } else if (type.op === Op.PTR_TYPE) {
    const pType = type as PtrType;
    const newBase: Type = copyTypeWithSubst(pType.baseType, subst);
    // If the new type will look the same, then return the old type.
    if (newBase === pType.baseType) {
      return type;
    }
    const newPType = new PtrType();
    newPType.positionAt(pType);
    newPType.baseType = newBase;
    return newPType;
  } else if (type.op === Op.ARRAY_TYPE) {
    const aType = type as ArrayType;
    const newBase: Type = copyTypeWithSubst(aType.baseType, subst);
    // If the new type will look the same, then return the old type.
    if (newBase === aType.baseType) {
      return type;
    }
    // Build a new ArrayType object and return it.
    const newAType = new ArrayType();
    newAType.positionAt(aType);
    // We will not copy the sizeExpr, although it could (in theory) contain
    // instances of type variables....  Perhaps it should be copied, too...
    newAType.sizeExpr = aType.sizeExpr;
    // These two lines added to fix bug...
    newAType.sizeOfElements = aType.sizeOfElements;
    newAType.sizeInBytes = aType.sizeInBytes;
    newAType.baseType = newBase;
    return newAType;
  } else if (type.op === Op.FUNCTION_TYPE) {
    const fType = type as FunctionType;
    // Build a new Arglist, performing the substitution.
    const newArgList: TypeArg = copyArgListWithSubst(fType.parmTypes, subst);
    // Build a new Return type, performing the substitution.
    const newRetType: Type = copyTypeWithSubst(fType.retType, subst);

    // If the new type will look the same, then return the old type.
    if (newArgList === fType.parmTypes && newRetType === fType.retType) {
      return type;
    }

    // Build a new FunctionType object and return it.
    const newFType = new FunctionType();
    newFType.positionAt(fType);
    newFType.parmTypes = newArgList;
    newFType.retType = newRetType;
    return newFType;
  } else {
    // It must be CHAR_TYPE, INT_TYPE, DOUBLE_TYPE, BOOL_TYPE,
    //            VOID_TYPE, TYPE_OF_NULL, or ANY_TYPE...
    return type;
  }
}

// copyArgListWithSubst (argList, subst)
//
// Build a new arg list by copying the old list, performing the
// substitution.  Try to share parts of the old list, if there is
// no change.
//
// Tested.
//
export function copyArgListWithSubst(
  argList: TypeArg,
  subst: Mapping<TypeParm, Type>,
): TypeArg {
  if (argList === NULL) return NULL;

  const newTail: TypeArg = copyArgListWithSubst(argList.next, subst);
  const newType: Type = copyTypeWithSubst(argList.type, subst);

  // If the new TypeArg would be the same, just return the old TypeArg object.
  if (newType === argList.type && newTail === argList.next) {
    return argList;
  }

  // Else, build a new TypeArg object.
  const newTypeArg = new TypeArg();
  newTypeArg.positionAt(argList);
  newTypeArg.type = newType;
  newTypeArg.next = newTail;

  return newTypeArg;
}

// copyRecordFieldsWithSubst (argList, subst)
//
// Build a new field list by copying the old list, performing the
// substitution.  Try to share parts of the old list, if there is
// no change.
//
// Tested.
//
export function copyRecordFieldsWithSubst(
  fieldList: RecordField,
  subst: Mapping<TypeParm, Type>,
): RecordField {
  if (fieldList === NULL) return NULL;

  const newTail: RecordField = copyRecordFieldsWithSubst(
    fieldList.next as RecordField,
    subst,
  );
  const newType: Type = copyTypeWithSubst(fieldList.type, subst);

  // If the new RecordField would be the same, just return the old RecordField object.
  if (newType === fieldList.type && newTail === fieldList.next) {
    return fieldList;
  }

  // Else, build a new RecordField object.
  const newRecordField = new RecordField();
  newRecordField.positionAt(fieldList);
  newRecordField.id = fieldList.id;
  newRecordField.type = newType;
  newRecordField.next = newTail;

  return newRecordField;
}

// copyParmListWithSubst (parmList, subst)
//
// Build a new Parameter list by copying the old Parameter list, performing the
// substitution.  Try to share parts of the old list, if there is no change.
//
export function copyParmListWithSubst(
  parmList: Parameter,
  subst: Mapping<TypeParm, Type>,
): Parameter {
  if (parmList === NULL) return NULL;

  const newTail: Parameter = copyParmListWithSubst(
    parmList.next as Parameter,
    subst,
  );
  const newType: Type = copyTypeWithSubst(parmList.type, subst);

  // If the new Parm would be the same, just return the old Parm object.
  if (newType === parmList.type && newTail === parmList.next) {
    return parmList;
  }

  // Else, build a new Parameter object.
  const newParm = new Parameter();
  newParm.positionAt(parmList);
  newParm.id = parmList.id;
  newParm.type = newType;
  newParm.next = newTail;
  return newParm;
}

// buildSubstitution (listOfTypeParms, listOfTypeArgs) -> mapping
//
// This routine is passed a list of TypeParms and a list of TypeArgs.
//
// It returns a substitution, which is a mapping from typeParms to types.
//
// Either of the args may be NULL, in which case it returns the NULL
// substitution.  If the lists are not the same length, it just does what it
// can without printing any error messages.
//
export function buildSubstitution(
  typeParm: TypeParm,
  typeArg: TypeArg,
): Mapping<TypeParm, Type> {
  if (typeParm === NULL) return NULL;
  if (typeArg === NULL) return NULL;
  const mapping: Mapping<TypeParm, Type> = new Mapping<TypeParm, Type>(NULL);
  for (;;) {
    // We'll check that we have correct # of args later...
    if (typeParm === NULL) return mapping;
    if (typeArg === NULL) return mapping;
    mapping.enter(typeParm, typeArg.type);
    typeParm = typeParm.next;
    typeArg = typeArg.next;
  }
  return mapping;
}
