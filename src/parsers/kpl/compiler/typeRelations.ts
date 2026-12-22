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

// typesEqual (t1, t2) --> bool
//
// This routine is passed two Types.  It returns true if type t1 is
// equal to type t2.
//
// If problems are encountered, we just return true.
//
// A type may be recursively defined.  For example:
//    type REC1 = record
//                  next: ptr to REC1
//                endRecord
// In general this is OK.  But occassionally it causes problems.  For example,
// if we try to compare REC1 with a similar type, REC2, we get into a recursion
// problem.
//    type REC2 = record
//                  next: ptr to REC2
//                endRecord
// These two types are equal iff the types of each of their fields are equal.  So
// we must compare "ptr to REC1" to "ptr to REC2".  These equal iff the two base types
// are equal, so we compare "REC1" to "REC2", getting into an infinite loop.
//
// For this reason, we use a "recursionCounter" to detect when we *may* be in an
// infinite recursion, comparing two cyclic data structures.
//
export function typesEqual(t1: Type, t2: Type): boolean {
  // Quick check...
  if (t1 === t2) return true;

  // If for any reason, we've had earlier problems, just return immediately...
  if (t1 === NULL || t2 === NULL) return true;

  // If either of the types is a type-def, then use that...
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
    case Op.ANY_TYPE: // in typesEqual
      return t2.op === Op.ANY_TYPE;

    case Op.CHAR_TYPE: // in typesEqual
      return t2.op === Op.CHAR_TYPE;

    case Op.INT_TYPE: // in typesEqual
      return t2.op === Op.INT_TYPE;

    case Op.DOUBLE_TYPE: // in typesEqual
      return t2.op === Op.DOUBLE_TYPE;

    case Op.BOOL_TYPE: // in typesEqual
      return t2.op === Op.BOOL_TYPE;

    case Op.VOID_TYPE: // in typesEqual
      return t2.op === Op.VOID_TYPE;

    case Op.TYPE_OF_NULL_TYPE: // in typesEqual
      return t2.op === Op.TYPE_OF_NULL_TYPE;

    case Op.PTR_TYPE: {
      // in typesEqual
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
        (t2 as PtrType).baseType,
      );
      g.recursionCounter--;
      return equal;
    }

    case Op.FUNCTION_TYPE: {
      // in typesEqual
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
      // in typesEqual
      if (t2.op !== Op.ARRAY_TYPE) return false;
      if (g.recursionCounter++ > 100) {
        error(t1, "This type appears to be recursively defined");
        error2(t2, "This type appears to be recursively defined");
        g.recursionCounter--;
        return true;
      }
      const equal: boolean = typesEqual(
        (t1 as ArrayType).baseType,
        (t2 as ArrayType).baseType,
      );
      g.recursionCounter--;
      if (!equal) return false;
      // Next, take a look at the size expressions...
      const intCon1 = (t1 as ArrayType).sizeExpr as IntConst;
      const intCon2 = (t2 as ArrayType).sizeExpr as IntConst;
      // Either (1) both must be dynamic or (2) neither are dynamic...
      if (intCon1 === NULL && intCon2 === NULL) return true;
      if (intCon1 === NULL || intCon2 === NULL) return false;
      // We have run evalExprs already, so we *hope* that all expressions
      // have been evaluated.  However, there may be perfectly reasonable
      // size expressions (e.g., involving constants) which have not been
      // computed at the time "typesEqual" is used.
      if (intCon1.op !== Op.INT_CONST) {
        error(
          intCon1,
          "The size of the array cannot be determined at this time",
        );
        errorWithType("when comparing for equality, this type", t1);
        errorWithType("and this type", t2);
        return true;
      }
      if (intCon2.op !== Op.INT_CONST) {
        error(
          intCon2,
          "The size of the array cannot be determined at this time",
        );
        errorWithType("when comparing for equality, this type", t1);
        errorWithType("and this type", t2);
        return true;
      }
      return intCon1.ivalue === intCon2.ivalue;
    }

    case Op.RECORD_TYPE: {
      // in typesEqual
      if (t2.op !== Op.RECORD_TYPE) return false;
      // To be a subtype, the records must match exactly...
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
      // in typesEqual
      if (t2.op !== Op.NAMED_TYPE) return false;
      const namedType1 = t1 as NamedType;
      const namedType2 = t2 as NamedType;
      // Wouldn't it be better to compare their "myDef" fields, to make sure
      // the ID's refer to the same class/interface/typeParm...?
      if (namedType1.id === namedType2.id) {
        // We have something like "List[int, int]" and "List [char]" (or "T" and "T")...
        let typeArg1: TypeArg = namedType1.typeArgs;
        let typeArg2: TypeArg = namedType2.typeArgs;
        for (;;) {
          // We'll check that we have correct # of args later...
          if (typeArg1 === NULL) return true;
          if (typeArg2 === NULL) return true;
          // Check that each arg is equal...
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
        // Two classes or interfaces can only be equal to themselves; if this had
        // been the case, they would have had NamedTypes with id==id.
        return false;
      }
    }

    default: // in typesEqual
      programLogicError("Unknown op in typesEqual");
  }
}

// isSubType (t1, t2) --> bool
//
// This routine is passed two Types.  It returns true if type t1 is
// a subtype of type t2.
//
// A type may be recursively defined.  For example:
//    type REC1 = record
//                  next: ptr to REC1
//                endRecord
//
// In general this is OK.  But occassionally it causes problems.  For example,
// if we try to compare REC1 with a similar type, REC2, we get into a recursion
// problem.
//    type REC2 = record
//                  next: ptr to REC2
//                endRecord
// These two types are equal iff the types of each of their fields are equal.  So
// we must compare "ptr to REC1" to "ptr to REC2".  These are equal iff the two base
// type are equal, so we compare "REC1" to "REC2", getting into an infinite loop.
//
// For this reason, we use a "recursionCounter" to detect when we *may* be in an
// infinite recursion, comparing two cyclic data structures.
//
// If problems, this routine returns true, hoping to supress further error messages.
//
export function isSubType(t1: Type, t2: Type): boolean {
  //  // Perform the substitutions, if they are present...

  if (t1 === t2) return true;

  // If for any reason, we've had earlier problems, just return immediately...
  if (t1 === NULL || t2 === NULL) return true;

  // If either of the types is a type-def, then use that...
  if (t1.op === Op.NAMED_TYPE) {
    const typeDef = (t1 as NamedType).myDef as TypeDef;
    if (typeDef) {
      if (typeDef.op === Op.TYPE_DEF) {
        return isSubType(typeDef.type, t2);
      }
    } else {
      return true;
    }
  }
  if (t2.op === Op.NAMED_TYPE) {
    const typeDef = (t2 as NamedType).myDef as TypeDef;
    if (typeDef) {
      if (typeDef.op === Op.TYPE_DEF) {
        return isSubType(t1, typeDef.type);
      }
    } else {
      return true;
    }
  }

  if (t1 === t2) return true;

  if (t2.op === Op.ANY_TYPE) return true;

  switch (t1.op) {
    case Op.ANY_TYPE: // in isSubType
      return false;

    case Op.CHAR_TYPE: // in isSubType
      return t2.op === Op.CHAR_TYPE;

    case Op.INT_TYPE: // in isSubType
      return t2.op === Op.INT_TYPE;

    case Op.DOUBLE_TYPE: // in isSubType
      return t2.op === Op.DOUBLE_TYPE;

    case Op.BOOL_TYPE: // in isSubType
      return t2.op === Op.BOOL_TYPE;

    case Op.VOID_TYPE: // in isSubType
      return t2.op === Op.VOID_TYPE;

    case Op.TYPE_OF_NULL_TYPE: // in isSubType
      return t2.op === Op.PTR_TYPE || t2.op === Op.TYPE_OF_NULL_TYPE;

    case Op.PTR_TYPE: {
      // in isSubType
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
        (t2 as PtrType).baseType,
      );
      g.recursionCounter--;
      return sub;
    }

    case Op.RECORD_TYPE: {
      // in isSubType
      if (t2.op !== Op.RECORD_TYPE) return false;
      // To be a subtype, the records must match exactly...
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
      // in isSubType
      if (t2.op !== Op.ARRAY_TYPE) return false;
      if (g.recursionCounter++ > 100) {
        error(t1, "This type appears to be recursively defined");
        error2(t2, "This type appears to be recursively defined");
        g.recursionCounter--;
        return true;
      }
      const sub: boolean = typesEqual(
        (t1 as ArrayType).baseType,
        (t2 as ArrayType).baseType,
      );
      g.recursionCounter--;
      return sub;
    }

    case Op.FUNCTION_TYPE: {
      // in isSubType
      if (t2.op !== Op.FUNCTION_TYPE) return false;
      const fType1 = t1 as FunctionType;
      const fType2 = t2 as FunctionType;
      let typeArg1: TypeArg = fType1.parmTypes;
      let typeArg2: TypeArg = fType2.parmTypes;
      for (;;) {
        if (typeArg1 === NULL && typeArg2 === NULL) break;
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

      // Check the return type.  If either is "void", both must be "void"...
      if (fType1.retType === NULL) {
        programLogicError("FunctionType.retType will never be NULL (1)");
      }
      if (fType2.retType === NULL) {
        programLogicError("FunctionType.retType will never be NULL (2)");
      }
      if (isVoidType(fType1.retType) && isVoidType(fType2.retType)) return true;
      if (isVoidType(fType1.retType)) return false;
      if (isVoidType(fType2.retType)) return false;
      // Make sure the return types are assignable...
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

    case Op.NAMED_TYPE: // undefined, it is an error, so just return true. // Get the definition of t1.  If it happens to be // in isSubType
    {
      const namedType1 = t1 as NamedType;
      const def1: AstNode = namedType1.myDef;
      if (def1 === NULL) return true;

      // If t1 is a TypeParameter, then see if t1.constraint < T.
      if (def1.op === Op.TYPE_PARM) {
        if (g.recursionCounter++ > 100) {
          error(t1, "This type appears to be recursively defined");
          error2(t2, "This type appears to be recursively defined");
          g.recursionCounter--;
          return true;
        }
        const sub: boolean = isSubType((def1 as TypeParm).type, t2);
        g.recursionCounter--;
        if (sub) return true;
      }

      // Make sure t2 is also a NamedType...
      if (t2.op !== Op.NAMED_TYPE) return false;

      // Get the definition of t2.  If it happens to be
      // undefined, it is an error, so just return true.
      const namedType2 = t2 as NamedType;
      const def2: AstNode = namedType2.myDef;
      if (def2 === NULL) return true;

      // If both types refer to the same TypeParameter, return true;
      if (def1.op === Op.TYPE_PARM && def2 === def1) return true;

      // If t2 is a TypeParameter, then return false.
      if (def2.op === Op.TYPE_PARM) return false;

      // We have something like "Person < Student" or "List[int] < Set[anyType]"...

      // NamedTypes may be: TypeDefs, TypeParms, Interfaces, Classes, or undefined.
      // By this time, we have checked for everything except classes and interfaces,
      // so check that they both name a class or interface.
      if (def1.op !== Op.CLASS_DEF && def1.op !== Op.INTERFACE) {
        programLogicError(
          "In isSubType: This must be a CLASS_DEF or INTERFACE",
        );
      }
      if (def2.op !== Op.CLASS_DEF && def2.op !== Op.INTERFACE) {
        programLogicError(
          "In isSubType: This must be a CLASS_DEF or INTERFACE",
        );
      }

      // If the class names are the same...
      if (namedType1.id === namedType2.id) {
        // Make sure there are the same number  and make sure they are pairwise equal...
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
        // Else, the two IDs are different...

        // If t1 is a CLASS...
        if (namedType1.myDef.op === Op.CLASS_DEF) {
          const classDef1 = namedType1.myDef as ClassDef;

          // We've got "List[int]" and "Collection[...]"; Assume that the class
          // looks like this "List [T:...]".  Build a subst "T->int".
          const subst: Mapping<TypeParm, Type> = buildSubstitution(
            classDef1.typeParms,
            namedType1.typeArgs,
          );

          // If t1 has a superclass, then try going up that chain...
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
            );
            g.recursionCounter--;
            if (sub) return true;
          }

          // Else, run through the interfaces that t1 implements and see if
          // t1 is a subType of any of those...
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
            );
            g.recursionCounter--;
            if (sub) return true;
          }
          return false;

          // Else if t2 is an Interface...
        } else if (namedType1.myDef.op === Op.INTERFACE) {
          const interface1 = namedType1.myDef as Interface;

          // We've got "List[int]" and "Collection[...]"; Assume that the interface
          // looks like this "List [T:...]".  Build a subst "T->int".
          const subst: Mapping<TypeParm, Type> = buildSubstitution(
            interface1.typeParms,
            namedType1.typeArgs,
          );

          // Run through the interfaces that t1 extends and see if
          // t1 is a subType of any of those...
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
            );
            g.recursionCounter--;
            if (sub) return true;
          }
          return false;
        } else {
          programLogicError(
            "Tested above that t1 was either Class or Interface",
          );
        }
      }
      return true;
    }

    default: // in isSubType
      programLogicError("Unknown op in isSubType");
  }
}

// assignable (t1, t2) --> bool
//
// This routine is passed two Types.  It returns true if
//        t1 <- t2
//
// If problems arise, this routine returns true, hoping to
// supress further error messages.
//
export function assignable(t1: Type, t2: Type): boolean {
  // If for any reason, we've had earlier problems, just return immediately...
  if (t1 === NULL || t2 === NULL) return true;

  // If either of the types is a type-def, then use that...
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
    case Op.ANY_TYPE: // in assignable
      return false;

    case Op.CHAR_TYPE: // in assignable
      return t2.op === Op.CHAR_TYPE;

    case Op.INT_TYPE: // in assignable
      return t2.op === Op.INT_TYPE;

    case Op.DOUBLE_TYPE: // in assignable
      return t2.op === Op.DOUBLE_TYPE;

    case Op.BOOL_TYPE: // in assignable
      return t2.op === Op.BOOL_TYPE;

    case Op.VOID_TYPE: // in assignable
      return t2.op === Op.VOID_TYPE;

    case Op.TYPE_OF_NULL_TYPE: // in assignable
      return t2.op === Op.TYPE_OF_NULL_TYPE;

    case Op.PTR_TYPE: {
      // in assignable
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
        (t1 as PtrType).baseType,
      );
      g.recursionCounter--;
      return sub;
    }

    case Op.RECORD_TYPE: {
      // in assignable
      if (t2.op !== Op.RECORD_TYPE) return false;
      // To be a assignable, the records must match exactly...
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
      // in assignable
      if (t2.op !== Op.ARRAY_TYPE) return false;
      if (g.recursionCounter++ > 100) {
        error(t1, "This type appears to be recursively defined");
        error2(t2, "This type appears to be recursively defined");
        g.recursionCounter--;
        return true;
      }

      const equal: boolean = typesEqual(
        (t1 as ArrayType).baseType,
        (t2 as ArrayType).baseType,
      );
      g.recursionCounter--;
      if (!equal) return false;
      // Next, take a look at the size expressions...
      const intCon1 = (t1 as ArrayType).sizeExpr as IntConst;
      const intCon2 = (t2 as ArrayType).sizeExpr as IntConst;
      // If either is dynamic, not assignable...
      if (intCon1 === NULL || intCon2 === NULL) return false;
      // We have run evalExprs already, so we *hope* that all expressions
      // have been evaluated.  However, there may be perfectly reasonable
      // size expressions (e.g., involving constants) which have not been
      // computed at the time "typesEqual" is used.
      if (intCon1.op !== Op.INT_CONST) {
        error(
          intCon1,
          "The size of the array cannot be determined at this time",
        );
        errorWithType("when testing for assignability, this type", t1);
        errorWithType("and this type", t2);
        return true;
      }
      if (intCon2.op !== Op.INT_CONST) {
        error(
          intCon2,
          "The size of the array cannot be determined at this time",
        );
        errorWithType("when testing for assignability, this type", t1);
        errorWithType("and this type", t2);
        return true;
      }
      return intCon1.ivalue === intCon2.ivalue;
    }

    case Op.FUNCTION_TYPE: // in assignable
      return false;

    case Op.NAMED_TYPE: // If either happens to be undefined, it is an error, so just return true. // If one type is a NamedType, make sure both types are NamedTypes. // in assignable
    {
      const namedType1 = t1 as NamedType;
      const def1: AstNode = namedType1.myDef;
      if (def1 === NULL) return true;

      if (t2.op !== Op.NAMED_TYPE) return false;
      const namedType2 = t2 as NamedType;
      const def2: AstNode = namedType2.myDef;
      if (def2 === NULL) return true;

      // If both types refer to the same TypeParameter, return true;
      // Else if either is a typeParm, then return false.
      if (def1.op === Op.TYPE_PARM) return def2 === def1;
      if (def2.op === Op.TYPE_PARM) return false;

      // If either type refers to an interface, then return false.
      if (def1.op === Op.INTERFACE) return false;
      if (def2.op === Op.INTERFACE) return false;

      // We have something like "Person <- Person" or "List[anyType] <- List[int]"...
      // Make sure the ID's are the same.
      if (namedType1.id !== namedType2.id) return false;

      // The names are known to be defined; make sure they refer to the same class.
      if (def2 !== def1) return false;

      // NamedTypes may be: TypeDefs, TypeParms, Interfaces, Classes, or undefined.
      // By this time, we have checked for everything except classes, so they
      // must both name a class.
      if (def1.op !== Op.CLASS_DEF) {
        programLogicError(
          "In assignable: This must be a CLASS_DEF, but is not",
        );
      }

      // Now run through the typeArgs.  Make sure there are the same number
      // and make sure they are pairwise equal...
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

    default: // in assignable
      programLogicError("Unknown op in assignable");
  }
}
