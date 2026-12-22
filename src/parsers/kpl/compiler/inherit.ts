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

/**
 * Sets "superclassDef", puts copies of the inherited fields in front of the
 * fields of each class, and builds its "classMapping".  The copies are needed
 * because their types can change:
 *
 *     class Super [T:anyType]
 *       fields
 *         f: ptr to T
 *     ...
 *     class Sub [S:Number]
 *       superclass Super [S]   -- here f is a ptr to S
 */
export function inheritFields(hdr: Header): void {
  for (let cl: ClassDef = hdr.classes; cl; cl = cl.next) {
    cl.classMapping = new Mapping<string, AstNode>(hdr.packageMapping);

    let superDef: ClassDef = NULL;
    if (cl.superclass) {
      const nType = cl.superclass as NamedType;
      let typeArg: TypeArg = nType.typeArgs;
      superDef = nType.myDef as ClassDef;
      if (superDef) {
        if (superDef.op !== Op.CLASS_DEF) {
          // After an error.
          superDef = NULL;
        } else {
          let typeParm: TypeParm = superDef.typeParms;
          for (;;) {
            if (typeParm === NULL && typeArg === NULL) break;
            if (typeParm === NULL || typeArg === NULL) {
              error(
                cl.superclass,
                "The number of type arguments here does not match the number of type parameters in the superclass definition"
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

    let newFields: ClassField = NULL;
    let newFieldsLast: ClassField = NULL;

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
            "This field happens to have the same name as that of a built-in primitive function; please select a different name"
          );
        }
      }
    }

    if (newFields) {
      newFieldsLast.next = cl.fields;
    } else {
      newFields = cl.fields;
    }

    cl.fields = newFields;
  }
}

/**
 * Builds the "selectorMapping" of each class, adds copies of the inherited
 * MethodProtos (copied for the reason given at "inheritFields"), and links each
 * Method and MethodProto to each other.  For the main package it reports
 * prototypes and methods that lack the other.
 *
 * The copy of an overridden method gets "_super_" in front of its selector.  A
 * class can have an infix and a prefix method for the same operator; the parser
 * puts "_prefix_" in front of the latter, so the copy of an overridden prefix
 * "+" is named "_super__prefix_+".
 */
export function inheritMethodProtos(hdr: Header): void {
  for (let cl: ClassDef = hdr.classes; cl; cl = cl.next) {
    cl.localMethodMapping = new Mapping<string, Method>(NULL);

    for (let meth: Method = cl.methods; meth; meth = meth.next) {
      const newSelector: string = meth.selector;
      const def: AstNode = cl.localMethodMapping.findInTopScope(newSelector);
      if (def) {
        error(
          meth,
          "Another method with the same selector already exists in this class"
        );
        error2(def, "Here is the other method");
      } else {
        cl.localMethodMapping.enter(newSelector, meth);
      }
    }

    cl.selectorMapping = new Mapping<string, MethodProto>(NULL);

    for (let proto: MethodProto = cl.methodProtos; proto; proto = proto.next) {
      const newSelector: string = proto.selector;
      const def: AstNode = cl.selectorMapping.findInTopScope(newSelector);
      if (def) {
        error(
          proto,
          "A method prototype with this selector already exists in this class"
        );
        error2(def, "Here is the other method prototype");
      } else {
        cl.selectorMapping.enter(newSelector, proto);
        if (hdr === g.mainHeader) {
          const meth = cl.localMethodMapping.find(newSelector) as Method;
          if (meth === NULL) {
            error(proto, "There is no method for this method prototype");
          } else {
            meth.myMethodProto = proto;
            proto.myMethod = meth;
          }
        }
      }
    }

    for (let meth: Method = cl.methods; meth; meth = meth.next) {
      const newSelector: string = meth.selector;
      const def: AstNode = cl.selectorMapping.findInTopScope(newSelector);
      if (def === NULL) {
        error(meth, "There is no method prototype for this method");
      }
    }

    if (cl.superclassDef) {
      for (
        let proto: MethodProto = cl.superclassDef.methodProtos;
        proto;
        proto = proto.next
      ) {
        let newSelector: string = proto.selector;

        // More than once if the superclass itself overrides the method.
        while (cl.selectorMapping.findInTopScope(newSelector)) {
          newSelector = addSuperTo(newSelector);
        }

        const newProto = new MethodProto();
        newProto.positionAt(proto);
        newProto.kind = proto.kind;
        newProto.selector = newSelector;
        newProto.parmList = copyParmListWithSubst(
          proto.parmList,
          cl.superclassMapping
        );
        newProto.retType = copyTypeWithSubst(
          proto.retType,
          cl.superclassMapping
        );
        cl.selectorMapping.enter(newSelector, newProto);
        newProto.myMethod = proto.myMethod;
        newProto.next = cl.methodProtos;
        cl.methodProtos = newProto;
      }
    }
  }
}

export function addSuperTo(str: string): string {
  return "_super_" + str;
}

/**
 * Builds the "selectorMapping" of each interface from its own messages, and
 * collects copies of the inherited ones (copied for the reason given at
 * "inheritFields") in "inheritedMethodProtos".  Those are not in the mapping
 * yet because an interface may inherit a message twice; see "checkExtends".
 */
export function inheritMessages(hdr: Header): void {
  for (let inter: Interface = hdr.interfaces; inter; inter = inter.next) {
    inter.selectorMapping = new Mapping<string, MethodProto>(NULL);

    for (
      let proto: MethodProto = inter.methodProtos;
      proto;
      proto = proto.next
    ) {
      const def: AstNode = inter.selectorMapping.findInTopScope(proto.selector);
      if (def) {
        error(
          proto,
          "A message with this selector already exists in this interface"
        );
        error2(def, "Here is the other message");
      } else {
        inter.selectorMapping.enter(proto.selector, proto);
      }
    }

    for (
      let superTypeArg: TypeArg = inter.extends;
      superTypeArg;
      superTypeArg = superTypeArg.next
    ) {
      const nType = superTypeArg.type as NamedType;
      const superInter = nType.myDef as Interface;
      if (superInter) {
        if (superInter.op === Op.INTERFACE) {
          let subst: Mapping<TypeParm, Type> = NULL;
          let typeParm: TypeParm = superInter.typeParms;
          let typeArg: TypeArg = nType.typeArgs;
          for (;;) {
            if (typeParm === NULL && typeArg === NULL) break;
            if (typeParm === NULL || typeArg === NULL) {
              error(
                superTypeArg,
                "The number of type arguments here does not match the number of type parameters in the interface definition"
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
            newProto.next = inter.inheritedMethodProtos;
            inter.inheritedMethodProtos = newProto;
          }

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
            newProto.next = inter.inheritedMethodProtos;
            inter.inheritedMethodProtos = newProto;
          }
        }
      }
    }
  }
}
