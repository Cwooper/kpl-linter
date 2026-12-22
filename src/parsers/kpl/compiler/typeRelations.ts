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
import { Mapping } from "./mapping";
import { g } from "./state";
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
  RecordType,
  FunctionType,
  NamedType,
  RecordField,
  IntConst,
} from "./ast";
import { copyTypeWithSubst, buildSubstitution } from "./substitute";
import { isVoidType } from "./typeQueries";

/**
 * Also true if a type is missing because of an error, to avoid a second error.
 *
 * Types can be recursive, so a comparison may never end:
 *
 *     type REC1 = record
 *                   next: ptr to REC1
 *                 endRecord
 *     type REC2 = record
 *                   next: ptr to REC2
 *                 endRecord
 *
 * This and the functions below give up, with an error, when "recursionCounter"
 * gets too high.
 */
export function typesEqual(t1: Type, t2: Type): boolean {
  if (t1 === t2) return true;

  if (t1 === NULL || t2 === NULL) return true;

  if (t1.op === Op.NAMED_TYPE) {
    const typeDef = (t1 as NamedType).myDef as TypeDef;
    if (typeDef) {
      if (typeDef.op === Op.TYPE_DEF) {
        return typesEqual(typeDef.type, t2);
      }
    } else {
      return true;
    }
  }
  if (t2.op === Op.NAMED_TYPE) {
    const typeDef = (t2 as NamedType).myDef as TypeDef;
    if (typeDef) {
      if (typeDef.op === Op.TYPE_DEF) {
        return typesEqual(t1, typeDef.type);
      }
    } else {
      return true;
    }
  }

  switch (t1.op) {
    case Op.ANY_TYPE:
      return t2.op === Op.ANY_TYPE;

    case Op.CHAR_TYPE:
      return t2.op === Op.CHAR_TYPE;

    case Op.INT_TYPE:
      return t2.op === Op.INT_TYPE;

    case Op.DOUBLE_TYPE:
      return t2.op === Op.DOUBLE_TYPE;

    case Op.BOOL_TYPE:
      return t2.op === Op.BOOL_TYPE;

    case Op.VOID_TYPE:
      return t2.op === Op.VOID_TYPE;

    case Op.TYPE_OF_NULL_TYPE:
      return t2.op === Op.TYPE_OF_NULL_TYPE;

    case Op.PTR_TYPE: {
      if (t2.op !== Op.PTR_TYPE) return false;
      if (
        (t1 as PtrType).baseType &&
        (t1 as PtrType).baseType.op === Op.VOID_TYPE
      )
        return true;
      if (
        (t2 as PtrType).baseType &&
        (t2 as PtrType).baseType.op === Op.VOID_TYPE
      )
        return true;
      if (g.recursionCounter++ > 100) {
        error(t1, "This type appears to be recursively defined");
        error2(t2, "This type appears to be recursively defined");
        g.recursionCounter--;
        return true;
      }
      const equal: boolean = typesEqual(
        (t1 as PtrType).baseType,
        (t2 as PtrType).baseType
      );
      g.recursionCounter--;
      return equal;
    }

    case Op.FUNCTION_TYPE: {
      if (t2.op !== Op.FUNCTION_TYPE) return false;
      const fType1 = t1 as FunctionType;
      const fType2 = t2 as FunctionType;
      let typeArg1: TypeArg = fType1.parmTypes;
      let typeArg2: TypeArg = fType2.parmTypes;
      for (;;) {
        if (typeArg1 === NULL && typeArg2 === NULL) break;
        if (typeArg1 === NULL || typeArg2 === NULL) return false;
        if (g.recursionCounter++ > 100) {
          error(t1, "This type appears to be recursively defined");
          error2(t2, "This type appears to be recursively defined");
          g.recursionCounter--;
          return true;
        }
        const equal: boolean = typesEqual(typeArg2.type, typeArg1.type);
        g.recursionCounter--;
        if (!equal) return false;
        typeArg1 = typeArg1.next;
        typeArg2 = typeArg2.next;
      }
      if (fType1.retType === NULL) {
        return fType2.retType === NULL;
      } else if (fType2.retType === NULL) {
        return false;
      }
      if (g.recursionCounter++ > 100) {
        error(t1, "This type appears to be recursively defined  (24)");
        error2(t2, "This type appears to be recursively defined");
        g.recursionCounter--;
        return true;
      }
      const equal: boolean = typesEqual(fType1.retType, fType2.retType);
      g.recursionCounter--;
      return equal;
    }

    case Op.ARRAY_TYPE: {
      if (t2.op !== Op.ARRAY_TYPE) return false;
      if (g.recursionCounter++ > 100) {
        error(t1, "This type appears to be recursively defined");
        error2(t2, "This type appears to be recursively defined");
        g.recursionCounter--;
        return true;
      }
      const equal: boolean = typesEqual(
        (t1 as ArrayType).baseType,
        (t2 as ArrayType).baseType
      );
      g.recursionCounter--;
      if (!equal) return false;
      const intCon1 = (t1 as ArrayType).sizeExpr as IntConst;
      const intCon2 = (t2 as ArrayType).sizeExpr as IntConst;
      if (intCon1 === NULL && intCon2 === NULL) return true;
      if (intCon1 === NULL || intCon2 === NULL) return false;
      // The size may be an expression that has no value yet.
      if (intCon1.op !== Op.INT_CONST) {
        error(
          intCon1,
          "The size of the array cannot be determined at this time"
        );
        errorWithType("when comparing for equality, this type", t1);
        errorWithType("and this type", t2);
        return true;
      }
      if (intCon2.op !== Op.INT_CONST) {
        error(
          intCon2,
          "The size of the array cannot be determined at this time"
        );
        errorWithType("when comparing for equality, this type", t1);
        errorWithType("and this type", t2);
        return true;
      }
      return intCon1.ivalue === intCon2.ivalue;
    }

    case Op.RECORD_TYPE: {
      if (t2.op !== Op.RECORD_TYPE) return false;
      const rec1 = t1 as RecordType;
      const rec2 = t2 as RecordType;
      let rf1: RecordField = rec1.fields;
      let rf2: RecordField = rec2.fields;
      for (;;) {
        if (rf1 === NULL && rf2 === NULL) return true;
        if (rf1 === NULL || rf2 === NULL) return false;
        if (rf1.id !== rf2.id) return false;
        if (g.recursionCounter++ > 100) {
          error(t1, "This type appears to be recursively defined");
          error2(t2, "This type appears to be recursively defined");
          g.recursionCounter--;
          return true;
        }
        const equal: boolean = typesEqual(rf1.type, rf2.type);
        g.recursionCounter--;
        if (!equal) return false;
        rf1 = rf1.next as RecordField;
        rf2 = rf2.next as RecordField;
      }
      return true;
    }

    case Op.NAMED_TYPE: {
      if (t2.op !== Op.NAMED_TYPE) return false;
      const namedType1 = t1 as NamedType;
      const namedType2 = t2 as NamedType;
      // As in the C++, this compares the names and not the definitions.
      if (namedType1.id === namedType2.id) {
        // e.g., "List[int, int]" and "List[char]", or "T" and "T"
        let typeArg1: TypeArg = namedType1.typeArgs;
        let typeArg2: TypeArg = namedType2.typeArgs;
        for (;;) {
          // "checkTypes" reports a wrong number of type arguments.
          if (typeArg1 === NULL) return true;
          if (typeArg2 === NULL) return true;
          if (g.recursionCounter++ > 100) {
            error(t1, "This type appears to be recursively defined");
            error2(t2, "This type appears to be recursively defined");
            g.recursionCounter--;
            return true;
          }
          const equal: boolean = typesEqual(typeArg2.type, typeArg1.type);
          g.recursionCounter--;
          if (!equal) return false;
          typeArg1 = typeArg1.next;
          typeArg2 = typeArg2.next;
        }
        return true;
      } else {
        return false;
      }
    }

    default:
      programLogicError("Unknown op in typesEqual");
  }
}

/**
 * Whether t1 is a subtype of t2.  Also true if a type is missing because of an
 * error, to avoid a second error.
 *
 * "failed" is not in the C++: the interfaces from which there is no way to t2,
 * and the "recursionCounter" when that was found.  An interface can be reached
 * in many ways, and their number can double with each level.
 */
export function isSubType(
  t1: Type,
  t2: Type,
  failed: Map<AstNode, number> = new Map()
): boolean {
  if (t1 === t2) return true;

  if (t1 === NULL || t2 === NULL) return true;

  if (t1.op === Op.NAMED_TYPE) {
    const typeDef = (t1 as NamedType).myDef as TypeDef;
    if (typeDef) {
      if (typeDef.op === Op.TYPE_DEF) {
        return isSubType(typeDef.type, t2, failed);
      }
    } else {
      return true;
    }
  }
  if (t2.op === Op.NAMED_TYPE) {
    const typeDef = (t2 as NamedType).myDef as TypeDef;
    if (typeDef) {
      if (typeDef.op === Op.TYPE_DEF) {
        return isSubType(t1, typeDef.type, failed);
      }
    } else {
      return true;
    }
  }

  if (t1 === t2) return true;

  if (t2.op === Op.ANY_TYPE) return true;

  switch (t1.op) {
    case Op.ANY_TYPE:
      return false;

    case Op.CHAR_TYPE:
      return t2.op === Op.CHAR_TYPE;

    case Op.INT_TYPE:
      return t2.op === Op.INT_TYPE;

    case Op.DOUBLE_TYPE:
      return t2.op === Op.DOUBLE_TYPE;

    case Op.BOOL_TYPE:
      return t2.op === Op.BOOL_TYPE;

    case Op.VOID_TYPE:
      return t2.op === Op.VOID_TYPE;

    case Op.TYPE_OF_NULL_TYPE:
      return t2.op === Op.PTR_TYPE || t2.op === Op.TYPE_OF_NULL_TYPE;

    case Op.PTR_TYPE: {
      if (t2.op !== Op.PTR_TYPE) return false;
      if (!g.safe && isVoidType((t1 as PtrType).baseType)) return true;
      if (!g.safe && isVoidType((t2 as PtrType).baseType)) return true;
      if (g.recursionCounter++ > 100) {
        error(t1, "This type appears to be recursively defined");
        error2(t2, "This type appears to be recursively defined");
        g.recursionCounter--;
        return true;
      }
      const sub: boolean = isSubType(
        (t1 as PtrType).baseType,
        (t2 as PtrType).baseType
      );
      g.recursionCounter--;
      return sub;
    }

    case Op.RECORD_TYPE: {
      if (t2.op !== Op.RECORD_TYPE) return false;
      // There is no subtyping between records: they must match exactly.
      const rec1 = t1 as RecordType;
      const rec2 = t2 as RecordType;
      let rf1: RecordField = rec1.fields;
      let rf2: RecordField = rec2.fields;
      for (;;) {
        if (rf1 === NULL && rf2 === NULL) return true;
        if (rf1 === NULL || rf2 === NULL) return false;
        if (rf1.id !== rf2.id) return false;
        if (!typesEqual(rf1.type, rf2.type)) return false;
        rf1 = rf1.next as RecordField;
        rf2 = rf2.next as RecordField;
      }
      return true;
    }

    case Op.ARRAY_TYPE: {
      if (t2.op !== Op.ARRAY_TYPE) return false;
      if (g.recursionCounter++ > 100) {
        error(t1, "This type appears to be recursively defined");
        error2(t2, "This type appears to be recursively defined");
        g.recursionCounter--;
        return true;
      }
      const sub: boolean = typesEqual(
        (t1 as ArrayType).baseType,
        (t2 as ArrayType).baseType
      );
      g.recursionCounter--;
      return sub;
    }

    case Op.FUNCTION_TYPE: {
      if (t2.op !== Op.FUNCTION_TYPE) return false;
      const fType1 = t1 as FunctionType;
      const fType2 = t2 as FunctionType;
      let typeArg1: TypeArg = fType1.parmTypes;
      let typeArg2: TypeArg = fType2.parmTypes;
      for (;;) {
        if (typeArg1 === NULL && typeArg2 === NULL) break;
        // As in the C++, a different number of parameters is not an error.
        if (typeArg1 === NULL || typeArg2 === NULL) return true;
        if (g.recursionCounter++ > 100) {
          error(t1, "This type appears to be recursively defined");
          error2(t2, "This type appears to be recursively defined");
          g.recursionCounter--;
          return true;
        }
        const sub: boolean = assignable(typeArg1.type, typeArg2.type);
        g.recursionCounter--;
        if (!sub) return false;
        typeArg1 = typeArg1.next;
        typeArg2 = typeArg2.next;
      }

      if (fType1.retType === NULL) {
        programLogicError("FunctionType.retType will never be NULL (1)");
      }
      if (fType2.retType === NULL) {
        programLogicError("FunctionType.retType will never be NULL (2)");
      }
      if (isVoidType(fType1.retType) && isVoidType(fType2.retType)) return true;
      if (isVoidType(fType1.retType)) return false;
      if (isVoidType(fType2.retType)) return false;
      if (g.recursionCounter++ > 100) {
        error(t1, "This type appears to be recursively defined");
        error2(t2, "This type appears to be recursively defined");
        g.recursionCounter--;
        return true;
      }
      const sub: boolean = assignable(fType2.retType, fType1.retType);
      g.recursionCounter--;
      return sub;
    }

    case Op.NAMED_TYPE: {
      const namedType1 = t1 as NamedType;
      const def1: AstNode = namedType1.myDef;
      if (def1 === NULL) return true;

      if (def1.op === Op.TYPE_PARM) {
        if (g.recursionCounter++ > 100) {
          error(t1, "This type appears to be recursively defined");
          error2(t2, "This type appears to be recursively defined");
          g.recursionCounter--;
          return true;
        }
        const sub: boolean = isSubType((def1 as TypeParm).type, t2, failed);
        g.recursionCounter--;
        if (sub) return true;
      }

      if (t2.op !== Op.NAMED_TYPE) return false;

      const namedType2 = t2 as NamedType;
      const def2: AstNode = namedType2.myDef;
      if (def2 === NULL) return true;

      if (def1.op === Op.TYPE_PARM && def2 === def1) return true;

      if (def2.op === Op.TYPE_PARM) return false;

      // The C++ has no case for a type parameter whose constraint is not a
      // subtype, and stops with the next error.
      if (def1.op === Op.TYPE_PARM && g.keepGoing) return false;

      // e.g., "Person" and "Student", or "List[int]" and "Set[anyType]"
      if (def1.op !== Op.CLASS_DEF && def1.op !== Op.INTERFACE) {
        programLogicError(
          "In isSubType: This must be a CLASS_DEF or INTERFACE"
        );
      }
      if (def2.op !== Op.CLASS_DEF && def2.op !== Op.INTERFACE) {
        programLogicError(
          "In isSubType: This must be a CLASS_DEF or INTERFACE"
        );
      }

      if (namedType1.id === namedType2.id) {
        // There is none between "List[int]" and "List[anyType]" either.
        let typeArg1: TypeArg = namedType1.typeArgs;
        let typeArg2: TypeArg = namedType2.typeArgs;
        for (;;) {
          if (typeArg1 === NULL && typeArg2 === NULL) return true;
          if (typeArg1 === NULL || typeArg2 === NULL) return false;
          if (!typesEqual(typeArg1.type, typeArg2.type)) return false;
          typeArg1 = typeArg1.next;
          typeArg2 = typeArg2.next;
        }
        programLogicError("The above infinite loop terminates with returns");
      } else {
        if (namedType1.myDef.op === Op.CLASS_DEF) {
          const classDef1 = namedType1.myDef as ClassDef;

          // If t1 is "List[int]" and the class is "List[T]", this replaces T by
          // int in the supers.
          const subst: Mapping<TypeParm, Type> = buildSubstitution(
            classDef1.typeParms,
            namedType1.typeArgs
          );

          if (classDef1.superclass) {
            if (g.recursionCounter++ > 100) {
              error(t1, "This type appears to be recursively defined");
              error2(t2, "This type appears to be recursively defined");
              g.recursionCounter--;
              return true;
            }
            const sub: boolean = isSubType(
              copyTypeWithSubst(classDef1.superclass, subst),
              t2,
              failed
            );
            g.recursionCounter--;
            if (sub) return true;
          }

          // Else it may be a subtype through an interface.
          for (
            let typeArg1: TypeArg = classDef1.implements;
            typeArg1;
            typeArg1 = typeArg1.next
          ) {
            if (g.recursionCounter++ > 100) {
              error(t1, "This type appears to be recursively defined");
              error2(t2, "This type appears to be recursively defined");
              g.recursionCounter--;
              return true;
            }
            const sub: boolean = isSubType(
              copyTypeWithSubst(typeArg1.type, subst),
              t2,
              failed
            );
            g.recursionCounter--;
            if (sub) return true;
          }
          return false;
        } else if (namedType1.myDef.op === Op.INTERFACE) {
          const interface1 = namedType1.myDef as Interface;

          const subst: Mapping<TypeParm, Type> = buildSubstitution(
            interface1.typeParms,
            namedType1.typeArgs
          );

          // With type arguments the result can be another one.  Deeper than
          // before, this could report that it is too deep.
          if (
            subst === NULL &&
            g.recursionCounter <= (failed.get(interface1) ?? -1)
          ) {
            return false;
          }
          const reportCount = g.reports.length;

          for (
            let typeArg1: TypeArg = interface1.extends;
            typeArg1;
            typeArg1 = typeArg1.next
          ) {
            if (g.recursionCounter++ > 100) {
              error(t1, "This type appears to be recursively defined");
              error2(t2, "This type appears to be recursively defined");
              g.recursionCounter--;
              return true;
            }
            const sub: boolean = isSubType(
              copyTypeWithSubst(typeArg1.type, subst),
              t2,
              failed
            );
            g.recursionCounter--;
            if (sub) return true;
          }
          if (subst === NULL && g.reports.length === reportCount) {
            failed.set(interface1, g.recursionCounter);
          }
          return false;
        } else {
          programLogicError(
            "Tested above that t1 was either Class or Interface"
          );
        }
      }
      return true;
    }

    default:
      programLogicError("Unknown op in isSubType");
  }
}

/**
 * Whether a t2 can be stored in a t1.  Also true if a type is missing because
 * of an error, to avoid a second error.
 */
export function assignable(t1: Type, t2: Type): boolean {
  if (t1 === NULL || t2 === NULL) return true;

  if (t1.op === Op.NAMED_TYPE) {
    const typeDef = (t1 as NamedType).myDef as TypeDef;
    if (typeDef) {
      if (typeDef.op === Op.TYPE_DEF) {
        return assignable(typeDef.type, t2);
      }
    } else {
      return true;
    }
  }
  if (t2.op === Op.NAMED_TYPE) {
    const typeDef = (t2 as NamedType).myDef as TypeDef;
    if (typeDef) {
      if (typeDef.op === Op.TYPE_DEF) {
        return assignable(t1, typeDef.type);
      }
    } else {
      return true;
    }
  }

  if (t2.op === Op.ANY_TYPE) return false;

  switch (t1.op) {
    case Op.ANY_TYPE:
      return false;

    case Op.CHAR_TYPE:
      return t2.op === Op.CHAR_TYPE;

    case Op.INT_TYPE:
      return t2.op === Op.INT_TYPE;

    case Op.DOUBLE_TYPE:
      return t2.op === Op.DOUBLE_TYPE;

    case Op.BOOL_TYPE:
      return t2.op === Op.BOOL_TYPE;

    case Op.VOID_TYPE:
      return t2.op === Op.VOID_TYPE;

    case Op.TYPE_OF_NULL_TYPE:
      return t2.op === Op.TYPE_OF_NULL_TYPE;

    case Op.PTR_TYPE: {
      if (t2.op === Op.TYPE_OF_NULL_TYPE) return true;
      if (t2.op !== Op.PTR_TYPE) return false;
      if (!g.safe && isVoidType((t1 as PtrType).baseType)) return true;
      if (!g.safe && isVoidType((t2 as PtrType).baseType)) return true;
      if (g.recursionCounter++ > 100) {
        error(t1, "This type appears to be recursively defined");
        error2(t2, "This type appears to be recursively defined");
        g.recursionCounter--;
        return true;
      }
      const sub: boolean = isSubType(
        (t2 as PtrType).baseType,
        (t1 as PtrType).baseType
      );
      g.recursionCounter--;
      return sub;
    }

    case Op.RECORD_TYPE: {
      if (t2.op !== Op.RECORD_TYPE) return false;
      const rec1 = t1 as RecordType;
      const rec2 = t2 as RecordType;
      let rf1: RecordField = rec1.fields;
      let rf2: RecordField = rec2.fields;
      for (;;) {
        if (rf1 === NULL && rf2 === NULL) return true;
        if (rf1 === NULL || rf2 === NULL) return false;
        if (rf1.id !== rf2.id) return false;
        if (!typesEqual(rf1.type, rf2.type)) return false;
        rf1 = rf1.next as RecordField;
        rf2 = rf2.next as RecordField;
      }
      return true;
    }

    case Op.ARRAY_TYPE: {
      if (t2.op !== Op.ARRAY_TYPE) return false;
      if (g.recursionCounter++ > 100) {
        error(t1, "This type appears to be recursively defined");
        error2(t2, "This type appears to be recursively defined");
        g.recursionCounter--;
        return true;
      }

      const equal: boolean = typesEqual(
        (t1 as ArrayType).baseType,
        (t2 as ArrayType).baseType
      );
      g.recursionCounter--;
      if (!equal) return false;
      const intCon1 = (t1 as ArrayType).sizeExpr as IntConst;
      const intCon2 = (t2 as ArrayType).sizeExpr as IntConst;
      if (intCon1 === NULL || intCon2 === NULL) return false;
      // The size may be an expression that has no value yet.
      if (intCon1.op !== Op.INT_CONST) {
        error(
          intCon1,
          "The size of the array cannot be determined at this time"
        );
        errorWithType("when testing for assignability, this type", t1);
        errorWithType("and this type", t2);
        return true;
      }
      if (intCon2.op !== Op.INT_CONST) {
        error(
          intCon2,
          "The size of the array cannot be determined at this time"
        );
        errorWithType("when testing for assignability, this type", t1);
        errorWithType("and this type", t2);
        return true;
      }
      return intCon1.ivalue === intCon2.ivalue;
    }

    case Op.FUNCTION_TYPE:
      return false;

    case Op.NAMED_TYPE: {
      const namedType1 = t1 as NamedType;
      const def1: AstNode = namedType1.myDef;
      if (def1 === NULL) return true;

      if (t2.op !== Op.NAMED_TYPE) return false;
      const namedType2 = t2 as NamedType;
      const def2: AstNode = namedType2.myDef;
      if (def2 === NULL) return true;

      if (def1.op === Op.TYPE_PARM) return def2 === def1;
      if (def2.op === Op.TYPE_PARM) return false;

      if (def1.op === Op.INTERFACE) return false;
      if (def2.op === Op.INTERFACE) return false;

      // e.g., "Person" and "Person", or "List[anyType]" and "List[int]"
      if (namedType1.id !== namedType2.id) return false;

      if (def2 !== def1) return false;

      if (def1.op !== Op.CLASS_DEF) {
        programLogicError(
          "In assignable: This must be a CLASS_DEF, but is not"
        );
      }

      let typeArg1: TypeArg = namedType1.typeArgs;
      let typeArg2: TypeArg = namedType2.typeArgs;
      for (;;) {
        if (typeArg1 === NULL && typeArg2 === NULL) return true;
        if (typeArg1 === NULL || typeArg2 === NULL) return false;
        if (!typesEqual(typeArg1.type, typeArg2.type)) return false;
        typeArg1 = typeArg1.next;
        typeArg2 = typeArg2.next;
      }
      programLogicError("The above infinite loop terminates with returns");
    }

    default:
      programLogicError("Unknown op in assignable");
  }
}
