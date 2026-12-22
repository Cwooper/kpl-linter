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

/**
 * The type with its type parameters replaced according to "subst".  Whatever
 * does not change is shared with the old type, so types are DAGs, not trees.
 */
export function copyTypeWithSubst(
  type: Type,
  subst: Mapping<TypeParm, Type>
): Type {
  if (type === NULL) return NULL;

  if (subst === NULL) return type;

  if (type.op === Op.NAMED_TYPE) {
    const nType = type as NamedType;
    if (nType.myDef === NULL) return type; // After an error.
    if (nType.myDef.op === Op.TYPE_PARM) {
      const newType: Type = subst.find(nType.myDef as TypeParm);
      if (newType === NULL) {
        return type;
      }
      return newType;
    } else {
      const newArgList: TypeArg = copyArgListWithSubst(nType.typeArgs, subst);

      if (newArgList === nType.typeArgs) {
        return type;
      }

      const newNType = new NamedType();
      newNType.positionAt(nType);
      newNType.id = nType.id;
      newNType.myDef = nType.myDef;
      newNType.typeArgs = newArgList;
      return newNType;
    }
  } else if (type.op === Op.RECORD_TYPE) {
    const rType = type as RecordType;
    const newFieldList: RecordField = copyRecordFieldsWithSubst(
      rType.fields,
      subst
    );

    if (newFieldList === rType.fields) {
      return type;
    }

    // As in the C++ the copy has no size, so to assign the whole of it is an
    // error.
    const newRType = new RecordType();
    newRType.positionAt(rType);
    newRType.fields = newFieldList;
    return newRType;
  } else if (type.op === Op.PTR_TYPE) {
    const pType = type as PtrType;
    const newBase: Type = copyTypeWithSubst(pType.baseType, subst);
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
    if (newBase === aType.baseType) {
      return type;
    }
    const newAType = new ArrayType();
    newAType.positionAt(aType);
    // Type parameters in the size, as in "array [4 * sizeOf T] of int", are not
    // replaced.  A copied type is only used to check types, which needs only
    // the size that was already computed.
    newAType.sizeExpr = aType.sizeExpr;
    newAType.sizeOfElements = aType.sizeOfElements;
    newAType.sizeInBytes = aType.sizeInBytes;
    newAType.baseType = newBase;
    return newAType;
  } else if (type.op === Op.FUNCTION_TYPE) {
    const fType = type as FunctionType;
    const newArgList: TypeArg = copyArgListWithSubst(fType.parmTypes, subst);
    const newRetType: Type = copyTypeWithSubst(fType.retType, subst);

    if (newArgList === fType.parmTypes && newRetType === fType.retType) {
      return type;
    }

    const newFType = new FunctionType();
    newFType.positionAt(fType);
    newFType.parmTypes = newArgList;
    newFType.retType = newRetType;
    return newFType;
  } else {
    // It must be CHAR_TYPE, INT_TYPE, DOUBLE_TYPE, BOOL_TYPE, VOID_TYPE,
    // TYPE_OF_NULL_TYPE, or ANY_TYPE.
    return type;
  }
}

export function copyArgListWithSubst(
  argList: TypeArg,
  subst: Mapping<TypeParm, Type>
): TypeArg {
  return copyListWithSubst(argList, subst, () => new TypeArg());
}

export function copyRecordFieldsWithSubst(
  fieldList: RecordField,
  subst: Mapping<TypeParm, Type>
): RecordField {
  return copyListWithSubst(fieldList, subst, (field) => {
    const newRecordField = new RecordField();
    newRecordField.id = field.id;
    return newRecordField;
  });
}

export function copyParmListWithSubst(
  parmList: Parameter,
  subst: Mapping<TypeParm, Type>
): Parameter {
  return copyListWithSubst(parmList, subst, (parm) => {
    const newParm = new Parameter();
    newParm.id = parm.id;
    return newParm;
  });
}

/** Shares the end of the list, from after the last type that changes. */
function copyListWithSubst<T extends TypeArg | RecordField | Parameter>(
  list: T,
  subst: Mapping<TypeParm, Type>,
  copyOf: (node: T) => T
): T {
  const nodes: T[] = [];
  for (let node = list; node; node = node.next as T) {
    nodes.push(node);
  }
  let newList: T = NULL;
  for (const node of nodes.reverse()) {
    const newType: Type = copyTypeWithSubst(node.type, subst);
    if (newType === node.type && newList === node.next) {
      newList = node;
    } else {
      const newNode = copyOf(node);
      newNode.positionAt(node);
      newNode.type = newType;
      newNode.next = newList;
      newList = newNode;
    }
  }
  return newList;
}

/**
 * Maps each type parameter to its argument.  NULL, which means no substitution,
 * if either list is empty; lists of different lengths are not an error here.
 */
export function buildSubstitution(
  typeParm: TypeParm,
  typeArg: TypeArg
): Mapping<TypeParm, Type> {
  if (typeParm === NULL) return NULL;
  if (typeArg === NULL) return NULL;
  const mapping: Mapping<TypeParm, Type> = new Mapping<TypeParm, Type>(NULL);
  for (;;) {
    if (typeParm === NULL) return mapping;
    if (typeArg === NULL) return mapping;
    mapping.enter(typeParm, typeArg.type);
    typeParm = typeParm.next;
    typeArg = typeArg.next;
  }
  return mapping;
}
