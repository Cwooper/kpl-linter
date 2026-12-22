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

import { error, error2 } from "./reporting";
import { primitiveSymbolOf } from "./strings";
import { Mapping } from "./mapping";
import { g } from "./state";
import { NULL, Op } from "./symbols";
import {
  AstNode,
  Header,
  Interface,
  ClassDef,
  MethodProto,
  Method,
  TypeParm,
  TypeArg,
  Type,
  NamedType,
  ClassField,
} from "./ast";
import { copyTypeWithSubst, copyParmListWithSubst } from "./substitute";

// inheritFields (hdr)
//
// This routine builds the "classMapping" for each ClassDef.  It also re-builds the
// list of fields.  First, copies of the inherited fields are created.  Then the
// inherited fields are placed at the beginning of the list "fields".  Then the
// new fields of this class are added at the end.
//
// When inherited ClassFields are copied, their types are copied with a possible
// substitution.  Here is an example showing why this might be necessary:
//
//      class Super [T:anyType]
//        fields
//          f: ptr to T
//      ...
//      class Sub [S:Number]
//        superclass Super [S]
//
// In "Sub", the field will become:
//          f : ptr to S
//
// This routine also fills in the "superclassDef" field in each ClassDef.
//
export function inheritFields(hdr: Header): void {
  for (let cl: ClassDef = hdr.classes; cl; cl = cl.next) {
    // Create the classMapping...
    cl.classMapping = new Mapping<string, AstNode>(hdr.packageMapping);

    // Create the superclassMapping...
    let superDef: ClassDef = NULL;
    if (cl.superclass) {
      const nType = cl.superclass as NamedType;
      let typeArg: TypeArg = nType.typeArgs;
      superDef = nType.myDef as ClassDef;
      if (superDef) {
        // else previous errors...
        if (superDef.op !== Op.CLASS_DEF) {
          // if previous errors...
          superDef = NULL;
        } else {
          let typeParm: TypeParm = superDef.typeParms;
          for (;;) {
            if (typeParm === NULL && typeArg === NULL) break;
            if (typeParm === NULL || typeArg === NULL) {
              error(
                cl.superclass,
                "The number of type arguments here does not match the number of type parameters in the superclass definition",
              );
              break;
            }
            if (cl.superclassMapping === NULL) {
              cl.superclassMapping = new Mapping<TypeParm, Type>(NULL);
            }
            cl.superclassMapping.enter(typeParm, typeArg.type);
            typeParm = typeParm.next;
            typeArg = typeArg.next;
          }
        }
      }
    }
    cl.superclassDef = superDef;

    // Build the new field list.
    let newFields: ClassField = NULL;
    let newFieldsLast: ClassField = NULL;

    // Run through the superclass's fields.  For each, copy the field
    // and place it onto the newField list.
    if (superDef) {
      for (
        let oldField: ClassField = superDef.fields;
        oldField;
        oldField = oldField.next as ClassField
      ) {
        const f = new ClassField();
        f.positionAt(oldField);
        f.id = oldField.id;
        f.type = copyTypeWithSubst(oldField.type, cl.superclassMapping);
        if (newFields) {
          newFieldsLast.next = f;
        } else {
          newFields = f;
        }
        newFieldsLast = f;
        cl.classMapping.enter(f.id, f);
      }
    }

    // Add all fields new to this class to the classMapping...
    for (let f: ClassField = cl.fields; f; f = f.next as ClassField) {
      const def: AstNode = cl.classMapping.findInTopScope(f.id);
      if (def) {
        error(f, "A field with this name already exists in this class");
        error2(def, "Here is the other field");
      } else {
        cl.classMapping.enter(f.id, f);
        if (primitiveSymbolOf(f.id)) {
          error(
            f,
            "This field happens to have the same name as that of a built-in primitive function; please select a different name",
          );
        }
      }
    }

    // Put the fields in this class at the end of the new field list...
    if (newFields) {
      newFieldsLast.next = cl.fields;
    } else {
      newFields = cl.fields;
    }

    // Make this field list the class's field list...
    cl.fields = newFields;
  }
}

// inheritMethodProtos (hdr)
//
// For each ClassDef, this routine builds the "selectorMapping", which maps selectors
// (like "foo" or "at:put:") to MethodProtos.  First, the MethodProtos of this class
// are placed in the mapping.  Then, we run through all the MethodProtos in the
// superclass.  For each, we make a copy and add that to the mapping.
// We also add the copy to the list "methodProtos" in this class.
//
// When inherited MethodProtos are copied, their types are copied with a possible
// substitution.  Here is an example showing why this might be necessary:
//
//      class Super [T:anyType]
//        methods
//          foo (x:T) returns ptr to T
//      ...
//      class Sub [S:Number]
//        superclass Super [S]
//      ...
// In "Sub", the MethodProto will become:
//          foo (x:S) returns ptr to S
//
// When methods are overridden, then the copy of the MethodProto will have the
// selector prefixed with "_super_".
//
// This routine checks that there are no duplicate Methods or duplicate MethodProtos.
// It checks that for every MethodProto there is a Method, and it checks that for every
// Method there is a MethodProto.  (Only if this class is in the MainHeader.)
//
// This routine makes each Method point back to the MethodProto in its class.  It also
// makes each MethodProto point to the Method that will implement it.  Whenever Methods
// are inherited, the newly created MethodProto in the subclass will be made to point
// to the Method in the superclass.
//
// It is possible that the class will have two Methods with the same operator, if one
// is infix and the other is prefix.  For example:
//
//      class C
//        methods
//          prefix + () returns int
//          infix + (x: int) returns int
//
// In the case of a prefix operator, we will enter it into the selector mapping
// using a key made by adding "_prefix_" to it.  In this example, the mapping key will
// be "_prefix_+".  An infix method will be entered using the selector ("+") as is.
// The selector in the method, however, will not be changed.
//
// When a prefix operator is inherited and overridden in the subclass, the newly
// created MethodProto will have a selector like "_super__prefix_+".  It will be
// entered in the selector mapping with the same selector.
//
export function inheritMethodProtos(hdr: Header): void {
  for (let cl: ClassDef = hdr.classes; cl; cl = cl.next) {
    // Create the "localMethodMapping".  This is a mapping from selectors
    // to the Methods that are actually in this class; it does not include
    // any inherited methods.  The "_prefix_" string will be added to the
    // selector for the keys of prefix methods...
    cl.localMethodMapping = new Mapping<string, Method>(NULL);

    // Run thru the methods and add them to "localMethodMapping".
    // Check to make sure each method has a different selctor...
    for (let meth: Method = cl.methods; meth; meth = meth.next) {
      const newSelector: string = meth.selector;
      const def: AstNode = cl.localMethodMapping.findInTopScope(newSelector);
      if (def) {
        error(
          meth,
          "Another method with the same selector already exists in this class",
        );
        error2(def, "Here is the other method");
      } else {
        cl.localMethodMapping.enter(newSelector, meth);
      }
    }

    // Create the "selectorMapping"...
    cl.selectorMapping = new Mapping<string, MethodProto>(NULL);

    // Add all MethodProtos in this class to the "selectorMapping".
    // Make sure all MethodProtos have different selectors.
    // For classes in the mainHeader, also make sure that there is
    // a Method for each MethodProto...
    for (let proto: MethodProto = cl.methodProtos; proto; proto = proto.next) {
      const newSelector: string = proto.selector;
      const def: AstNode = cl.selectorMapping.findInTopScope(newSelector);
      if (def) {
        error(
          proto,
          "A method prototype with this selector already exists in this class",
        );
        error2(def, "Here is the other method prototype");
      } else {
        cl.selectorMapping.enter(newSelector, proto);
        if (hdr === g.mainHeader) {
          // Make sure there is a method for this MethodProto...
          const meth = cl.localMethodMapping.find(newSelector) as Method;
          if (meth === NULL) {
            error(proto, "There is no method for this method prototype");
          } else {
            // Link the method and its prototype
            meth.myMethodProto = proto;
            proto.myMethod = meth;
          }
        }
      }
    }

    // Run through the list of Methods in this class and make sure
    // there is a MethodProto for each...
    for (let meth: Method = cl.methods; meth; meth = meth.next) {
      const newSelector: string = meth.selector;
      const def: AstNode = cl.selectorMapping.findInTopScope(newSelector);
      if (def === NULL) {
        error(meth, "There is no method prototype for this method");
      }
    }

    // Run through the superclass's MethodProtos and make copies of them...
    if (cl.superclassDef) {
      for (
        let proto: MethodProto = cl.superclassDef.methodProtos;
        proto;
        proto = proto.next
      ) {
        let newSelector: string = proto.selector;

        // See if this methodProto is being overridden by a method in this class,
        // and keep adding "_super_" until not...
        while (cl.selectorMapping.findInTopScope(newSelector)) {
          newSelector = addSuperTo(newSelector);
        }

        // Create a new MethodProto and add it to this class...
        const newProto = new MethodProto();
        newProto.positionAt(proto);
        newProto.kind = proto.kind;
        newProto.selector = newSelector;
        newProto.parmList = copyParmListWithSubst(
          proto.parmList,
          cl.superclassMapping,
        );
        newProto.retType = copyTypeWithSubst(
          proto.retType,
          cl.superclassMapping,
        );
        cl.selectorMapping.enter(newSelector, newProto);
        newProto.myMethod = proto.myMethod;
        newProto.next = cl.methodProtos;
        cl.methodProtos = newProto;
      }
    }
  }
}

// addSuperTo (str)
//
// This routine returns the string prefixed with "_super_".
//
export function addSuperTo(str: string): string {
  return "_super_" + str;
}

// inheritMessages (hdr)
//
// This routine builds the "selectorMapping" for each Interface by placing the
// local MethodProtos into it.  This is done to check for duplicate messages in this
// interface.  Then, we go through each super-interface and make a copy of each
// inherited method.  We do not place these in the selectorMapping yet since,
// because of the semantics of message inheritance, there may be duplicates.
// Instead, we accumulate them into a list for use later.
//
// When inherited MethodProtos are copied, their types are copied with a possible
// substitution.  Here is an example showing why this might be necessary:
//
//      interface Super [T:anyType]
//        messages
//          foo (x:T) returns ptr to T
//      ...
//      interface Sub [S:Number]
//        extends Super [S]
//      ...
//
// In "Sub", the MethodProto will become:
//          foo (x:S) returns ptr to S
//
export function inheritMessages(hdr: Header): void {
  // Run through all interfaces...
  for (let inter: Interface = hdr.interfaces; inter; inter = inter.next) {
    // Create the "selectorMapping"...
    inter.selectorMapping = new Mapping<string, MethodProto>(NULL);

    // Add all methodProtos in this interface to the "selectorMapping"...
    for (
      let proto: MethodProto = inter.methodProtos;
      proto;
      proto = proto.next
    ) {
      const def: AstNode = inter.selectorMapping.findInTopScope(proto.selector);
      if (def) {
        error(
          proto,
          "A message with this selector already exists in this interface",
        );
        error2(def, "Here is the other message");
      } else {
        inter.selectorMapping.enter(proto.selector, proto);
      }
    }

    // Run through each of the interfaces that we extend...
    for (
      let superTypeArg: TypeArg = inter.extends;
      superTypeArg;
      superTypeArg = superTypeArg.next
    ) {
      const nType = superTypeArg.type as NamedType;
      const superInter = nType.myDef as Interface;
      // If no previous errors...
      if (superInter) {
        if (superInter.op === Op.INTERFACE) {
          // Build a substitution for the TypeParms...
          let subst: Mapping<TypeParm, Type> = NULL;
          let typeParm: TypeParm = superInter.typeParms;
          let typeArg: TypeArg = nType.typeArgs;
          for (;;) {
            if (typeParm === NULL && typeArg === NULL) break;
            if (typeParm === NULL || typeArg === NULL) {
              error(
                superTypeArg,
                "The number of type arguments here does not match the number of type parameters in the interface definition",
              );
              break;
            }
            if (subst === NULL) {
              subst = new Mapping<TypeParm, Type>(NULL);
            }
            subst.enter(typeParm, typeArg.type);
            typeParm = typeParm.next;
            typeArg = typeArg.next;
          }

          // Run through the superInterfaces's methodProtos and make copies of them...
          for (
            let proto: MethodProto = superInter.methodProtos;
            proto;
            proto = proto.next
          ) {
            const newProto = new MethodProto();
            newProto.positionAt(proto);
            newProto.kind = proto.kind;
            newProto.selector = proto.selector;
            newProto.parmList = copyParmListWithSubst(proto.parmList, subst);
            newProto.retType = copyTypeWithSubst(proto.retType, subst);
            // Add to the list of inherited messages...
            newProto.next = inter.inheritedMethodProtos;
            inter.inheritedMethodProtos = newProto;
          }

          // Go through the superInterface's inherited messages (inheritedMethodProtos)
          // and make copies of them, too...
          for (
            let proto: MethodProto = superInter.inheritedMethodProtos;
            proto;
            proto = proto.next
          ) {
            const newProto = new MethodProto();
            newProto.positionAt(proto);
            newProto.kind = proto.kind;
            newProto.selector = proto.selector;
            newProto.parmList = copyParmListWithSubst(proto.parmList, subst);
            newProto.retType = copyTypeWithSubst(proto.retType, subst);
            // Add to the list of inherited messages...
            newProto.next = inter.inheritedMethodProtos;
            inter.inheritedMethodProtos = newProto;
          }
        }
      }
    }
  }
}
