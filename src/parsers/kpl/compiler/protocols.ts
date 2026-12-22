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
import { NULL, Op } from "./symbols";
import {
  Header,
  Interface,
  ClassDef,
  MethodProto,
  Method,
  TypeParm,
  TypeArg,
  Type,
  NamedType,
  Parameter,
} from "./ast";
import { addSuperTo } from "./inherit";
import { copyTypeWithSubst } from "./substitute";
import { typesEqual, assignable } from "./typeRelations";

/**
 * Checks that each class has a method for each message of the interfaces it
 * implements, with suitable types: parameters may be more general and the
 * result more specific.  As in the C++, a message that the interface itself
 * inherits is not looked for.
 */
export function checkImplements(hdr: Header): void {
  for (let cl: ClassDef = hdr.classes; cl; cl = cl.next) {
    for (
      let superTypeArg: TypeArg = cl.implements;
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
            const classProto: MethodProto = cl.selectorMapping.findInTopScope(
              proto.selector
            );
            if (classProto === NULL) {
              error(cl, "This class fails to provide a method");
              error2(
                proto,
                "Here is the message from an interface this class implements"
              );
            } else {
              let superParm: Parameter = proto.parmList;
              let subParm: Parameter = classProto.parmList;
              for (;;) {
                if (superParm === NULL && subParm === NULL) break;
                if (superParm === NULL || subParm === NULL) {
                  error(
                    classProto,
                    "This method does not have the correct number of parameters"
                  );
                  error2(
                    proto,
                    "Here is the message from an interface this class implements"
                  );
                  break;
                }
                if (
                  !assignable(
                    subParm.type,
                    copyTypeWithSubst(superParm.type, subst)
                  )
                ) {
                  error(
                    subParm,
                    "This parameter's type is not correct (perhaps it is not general enough)"
                  );
                  error2(
                    superParm,
                    "Here is the corresponding parameter from a message in an interface this class implements"
                  );
                  errorWithType(
                    "The interface requires that this parameter be able to handle values of type",
                    copyTypeWithSubst(superParm.type, subst)
                  );
                  errorWithType(
                    "The type of this method's parameter is",
                    subParm.type
                  );
                }
                superParm = superParm.next as Parameter;
                subParm = subParm.next as Parameter;
              }
              if (
                !assignable(
                  copyTypeWithSubst(proto.retType, subst),
                  classProto.retType
                )
              ) {
                error(
                  classProto,
                  "The return type of this method is not correct (perhaps it is too general)"
                );
                error2(
                  proto,
                  "Here is the corresponding message in an interface this class implements"
                );
                errorWithType(
                  "The interface requires this method to return a type assignable to",
                  copyTypeWithSubst(proto.retType, subst)
                );
                errorWithType(
                  "This method's return type is",
                  classProto.retType
                );
              }
              if (proto.kind !== classProto.kind) {
                error(
                  classProto,
                  "This method is not the correct kind (infix, binary, keyword, normal)"
                );
                error2(
                  proto,
                  "Here is the message from an interface this class implements"
                );
              }
            }
          }
        }
      }
    }
  }
}

/**
 * Checks that each method matches its prototype, including the names of the
 * parameters, and that overriding methods have suitable types.
 */
export function checkMethodProtos(hdr: Header): void {
  for (let cl: ClassDef = hdr.classes; cl; cl = cl.next) {
    for (let meth: Method = cl.methods; meth; meth = meth.next) {
      const proto: MethodProto = cl.selectorMapping.findInTopScope(
        meth.selector
      );
      if (proto) {
        // Not strictly necessary: other errors always come with this one.
        if (meth.kind !== proto.kind) {
          error(
            meth,
            "This method is not the same kind (infix, prefix, keyword, normal) as the corresponding prototype"
          );
          error2(proto, "Here is the prototype");
        }

        let protoParm: Parameter = proto.parmList;
        let methParm: Parameter = meth.parmList;
        for (;;) {
          if (protoParm === NULL && methParm === NULL) break;
          if (protoParm === NULL || methParm === NULL) {
            error(
              meth,
              "This method does not have the same number of parameters as the corresponding prototype"
            );
            error2(proto, "Here is the prototype");
            break;
          }
          if (!assignable(methParm.type, protoParm.type)) {
            error(
              methParm,
              "The type of this parameter fails to match the type of the corresponding parameter in the prototype (perhaps the type is not general enough)"
            );
            error2(proto, "Here is the method prototype");
            errorWithType("The type of the method parameter is", methParm.type);
            errorWithType("The expected type is", protoParm.type);
          }
          if (protoParm.id !== methParm.id) {
            error(
              methParm,
              "The name of this parameter does not match the name of the corresponding parameter in the method prototype"
            );
            error2(protoParm, "Here is the name used in the method prototype");
          }
          protoParm = protoParm.next as Parameter;
          methParm = methParm.next as Parameter;
        }

        if (!assignable(proto.retType, meth.retType)) {
          error(
            meth,
            "The return type of this method fails to match the corresponding prototype (perhaps the type is too general)"
          );
          error2(proto, "Here is the method prototype");
          errorWithType("The return type of this method is", meth.retType);
          errorWithType("The expected type is", proto.retType);
        }
      }
    }

    for (let meth: Method = cl.methods; meth; meth = meth.next) {
      const superSelector: string = addSuperTo(meth.selector);
      const protoSub: MethodProto = cl.selectorMapping.findInTopScope(
        meth.selector
      );
      const protoSuper: MethodProto =
        cl.selectorMapping.findInTopScope(superSelector);
      if (protoSub && protoSuper) {
        checkProtos(protoSuper, protoSub);
      }
    }
  }
}

/**
 * Checks that the types of an overriding method are suitable: parameters may be
 * more general and the result more specific.
 */
export function checkProtos(
  protoSuper: MethodProto,
  protoSub: MethodProto
): void {
  if (protoSuper === NULL || protoSub === NULL) {
    programLogicError("Should have two non-NULL protos");
  }

  if (protoSuper.kind !== protoSub.kind) {
    programLogicError("Kind mismatch in checkProtos");
  }

  let protoParm: Parameter = protoSuper.parmList;
  let subParm: Parameter = protoSub.parmList;
  for (;;) {
    if (protoParm === NULL && subParm === NULL) break;
    if (protoParm === NULL || subParm === NULL) {
      error(
        protoSub,
        "This method does not have the same number of parameters as the corresponding method in the super class"
      );
      error2(protoSuper, "Here is the prototype from the super class");
      break;
    }
    if (!assignable(subParm.type, protoParm.type)) {
      error(
        subParm,
        "When overriding a method... the type of this parameter fails to match the type of the corresponding parameter in the method from the super class (perhaps it is not general enough)"
      );
      error2(protoSuper, "Here is the method from the super class");
      errorWithType("The parameter type in the subclass is", subParm.type);
      errorWithType("The expected type is", protoParm.type);
    }
    protoParm = protoParm.next as Parameter;
    subParm = subParm.next as Parameter;
  }

  if (!assignable(protoSuper.retType, protoSub.retType)) {
    error(
      protoSub,
      "When overriding a method... the return type of this method fails to match the corresponding method from the super class (perhaps it is too general)"
    );
    error2(protoSuper, "Here is the method from the super class");
    errorWithType("The type returned in the subclass is", protoSub.retType);
    errorWithType("The expected type is", protoSuper.retType);
  }
}

/**
 * The same as "checkProtos", but for an interface that extends another, which
 * has slightly different messages.
 */
export function checkProtos2(
  protoSuper: MethodProto,
  protoSub: MethodProto
): void {
  if (protoSuper === NULL || protoSub === NULL) {
    programLogicError("Should have two non-NULL protos");
  }

  if (protoSuper.kind !== protoSub.kind) {
    programLogicError("Kind mismatch in checkProtos2");
  }

  let protoParm: Parameter = protoSuper.parmList;
  let subParm: Parameter = protoSub.parmList;
  for (;;) {
    if (protoParm === NULL && subParm === NULL) break;
    if (protoParm === NULL || subParm === NULL) {
      error(
        protoSub,
        "This message does not have the same number of parameters as the corresponding message in an interface we are extending"
      );
      error2(protoSuper, "Here is the prototype from the super-interface");
      break;
    }
    if (!assignable(subParm.type, protoParm.type)) {
      error(
        subParm,
        "The type of this parameter fails to match the type of the corresponding parameter in the same message in an interface we are extending (perhaps it is not general enough)"
      );
      error2(protoSuper, "Here is the message from the super-interface");
      errorWithType("The parameter type in the sub-interface is", subParm.type);
      errorWithType("The expected type is", protoParm.type);
    }
    protoParm = protoParm.next as Parameter;
    subParm = subParm.next as Parameter;
  }

  if (!assignable(protoSuper.retType, protoSub.retType)) {
    error(
      protoSub,
      "The return type of this message fails to match the corresponding message in an interface we are extending (perhaps it is too general)"
    );
    error2(protoSuper, "Here is the message from the super-interface");
    errorWithType(
      "The type returned in the sub-interface is",
      protoSub.retType
    );
    errorWithType("The expected type is", protoSuper.retType);
  }
}

/** Checks that the parameter and return types are equal. */
export function checkProtos3(
  proto1: MethodProto,
  proto2: MethodProto,
  inter: Interface
): void {
  if (proto1 === NULL || proto2 === NULL) {
    programLogicError("Should have two non-NULL protos in checkProtos3");
  }

  if (proto1.kind !== proto2.kind) {
    programLogicError("Kind mismatch in checkProtos3");
  }

  let parm1: Parameter = proto1.parmList;
  let parm2: Parameter = proto2.parmList;
  for (;;) {
    if (parm1 === NULL && parm2 === NULL) break;
    if (parm1 === NULL || parm2 === NULL) {
      error(
        inter,
        "This interface extends two other interfaces; both contain the same message but the messages do not have the same number of parameters"
      );
      error2(proto1, "Here is the message in one super-interface");
      error2(proto2, "Here is the message in the other super-interface");
      break;
    }
    if (!typesEqual(parm1.type, parm2.type)) {
      error(
        inter,
        "This interface extends two other interfaces and both contain the same message; since there is no corresponding message in this interface, the types of the parameters must match exactly, but they do not (You might consider adding a message in this interface with a parameter type that is more general)"
      );
      error2(parm2, "Here is the parameter from one super-interface");
      error2(parm1, "Here is the parameter from the other super-interface");
    }
    parm1 = parm1.next as Parameter;
    parm2 = parm2.next as Parameter;
  }

  if (!typesEqual(proto2.retType, proto1.retType)) {
    error(
      inter,
      "This interface extends two other interfaces and both contain the same message; since there is no corresponding message in this interface, the return types of must match exactly, but they do not (You might consider adding a message in this interface with a more specific return type)"
    );
    error2(proto1, "Here is the message from one super interface");
    error2(proto2, "Here is the message from the other super interface");
  }
}

/**
 * Checks inherited messages.  One that the interface also has itself must have
 * suitable types; one that it only inherits, but more than once, must have the
 * same types each time.  Then adds them to the "selectorMapping".
 */
export function checkExtends(hdr: Header): void {
  // One map for all the interfaces, as in the C++, so the messages that two
  // unrelated interfaces inherit are compared too.
  const otherMap: Mapping<string, MethodProto> = new Mapping<
    string,
    MethodProto
  >(NULL);

  for (let inter: Interface = hdr.interfaces; inter; inter = inter.next) {
    for (
      let protoSuper: MethodProto = inter.inheritedMethodProtos;
      protoSuper;
      protoSuper = protoSuper.next
    ) {
      const protoSub: MethodProto = inter.selectorMapping.findInTopScope(
        protoSuper.selector
      );
      if (protoSub) {
        checkProtos2(protoSuper, protoSub);
      } else {
        const otherProto: MethodProto = otherMap.findInTopScope(
          protoSuper.selector
        );
        if (otherProto) {
          checkProtos3(protoSuper, otherProto, inter);
        } else {
          otherMap.enter(protoSuper.selector, protoSuper);
        }
      }
    }

    // Of messages that are inherited more than once, only the first is added.
    for (
      let protoSuper: MethodProto = inter.inheritedMethodProtos;
      protoSuper;
      protoSuper = protoSuper.next
    ) {
      const protoSub: MethodProto = inter.selectorMapping.findInTopScope(
        protoSuper.selector
      );
      if (protoSub === NULL) {
        inter.selectorMapping.enter(protoSuper.selector, protoSuper);
      }
    }
  }
}
