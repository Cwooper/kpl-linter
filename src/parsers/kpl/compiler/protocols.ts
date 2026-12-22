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

// checkImplements (hdr)
//
// This routine looks at each class and then looks at the interfaces that it
// "implements".  It makes sure that the class provides a method for each message
// that is in the interface and that the parameter types and return type are correct,
// according to co- and contra-variance.
//
export function checkImplements(hdr: Header): void {
  // Run through all classes...
  for (let cl: ClassDef = hdr.classes; cl; cl = cl.next) {
    // Run through each of the interfaces that this class implements...
    for (
      let superTypeArg: TypeArg = cl.implements;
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

          // Run through the superInterfaces's methodProtos...
          for (
            let proto: MethodProto = superInter.methodProtos;
            proto;
            proto = proto.next
          ) {
            // First, make sure this class has this method...
            const classProto: MethodProto = cl.selectorMapping.findInTopScope(
              proto.selector,
            );
            if (classProto === NULL) {
              error(cl, "This class fails to provide a method");
              error2(
                proto,
                "Here is the message from an interface this class implements",
              );
            } else {
              // Make sure the parameter types are correct...
              let superParm: Parameter = proto.parmList;
              let subParm: Parameter = classProto.parmList;
              for (;;) {
                if (superParm === NULL && subParm === NULL) break;
                if (superParm === NULL || subParm === NULL) {
                  error(
                    classProto,
                    "This method does not have the correct number of parameters",
                  );
                  error2(
                    proto,
                    "Here is the message from an interface this class implements",
                  );
                  break;
                }
                if (
                  !assignable(
                    subParm.type,
                    copyTypeWithSubst(superParm.type, subst),
                  )
                ) {
                  error(
                    subParm,
                    "This parameter's type is not correct (perhaps it is not general enough)",
                  );
                  error2(
                    superParm,
                    "Here is the corresponding parameter from a message in an interface this class implements",
                  );
                  errorWithType(
                    "The interface requires that this parameter be able to handle values of type",
                    copyTypeWithSubst(superParm.type, subst),
                  );
                  errorWithType(
                    "The type of this method's parameter is",
                    subParm.type,
                  );
                }
                superParm = superParm.next as Parameter;
                subParm = subParm.next as Parameter;
              }
              // Make sure the return type is correct...
              if (
                !assignable(
                  copyTypeWithSubst(proto.retType, subst),
                  classProto.retType,
                )
              ) {
                error(
                  classProto,
                  "The return type of this method is not correct (perhaps it is too general)",
                );
                error2(
                  proto,
                  "Here is the corresponding message in an interface this class implements",
                );
                errorWithType(
                  "The interface requires this method to return a type assignable to",
                  copyTypeWithSubst(proto.retType, subst),
                );
                errorWithType(
                  "This method's return type is",
                  classProto.retType,
                );
              }
              // Make sure the kind is correct...
              if (proto.kind !== classProto.kind) {
                error(
                  classProto,
                  "This method is not the correct kind (infix, binary, keyword, normal)",
                );
                error2(
                  proto,
                  "Here is the message from an interface this class implements",
                );
              }
            }
          } // for all protos
        } // if superInter == INTERFACE
      } // if superInter
    } // for all superTypeArgs
  } // for all classes
}

// checkMethodProtos (hdr)
//
// This routine looks at each class and does the following:
//
// 1.  For each method, make sure its parameter types and return type match a prototype
//     in that class.
// 2.  When methods are inherited, make sure that the parameter and return types
//     of the super-prototype and the sub-prototype respect co/contra-variance.
// 3.  Make sure the names of the parameters exactly match in the Method and in the
//     MethodPrototype.
//
export function checkMethodProtos(hdr: Header): void {
  // Run through all classes...
  for (let cl: ClassDef = hdr.classes; cl; cl = cl.next) {
    // Run though all the methods...
    for (let meth: Method = cl.methods; meth; meth = meth.next) {
      // Find the prototype in this class...
      const proto: MethodProto = cl.selectorMapping.findInTopScope(
        meth.selector,
      );
      if (proto) {
        // If no earlier errors...

        //         meth->selector->chars, proto->selector->chars);

        // Make sure it is the same kind.  (This is not strictly necessary, since if
        // they are different kinds, there will always be another error message.)
        if (meth.kind !== proto.kind) {
          error(
            meth,
            "This method is not the same kind (infix, prefix, keyword, normal) as the corresponding prototype",
          );
          error2(proto, "Here is the prototype");
        }

        // Make sure each parameter type matches according to contra-variance...
        let protoParm: Parameter = proto.parmList;
        let methParm: Parameter = meth.parmList;
        for (;;) {
          if (protoParm === NULL && methParm === NULL) break;
          if (protoParm === NULL || methParm === NULL) {
            error(
              meth,
              "This method does not have the same number of parameters as the corresponding prototype",
            );
            error2(proto, "Here is the prototype");
            break;
          }
          if (!assignable(methParm.type, protoParm.type)) {
            error(
              methParm,
              "The type of this parameter fails to match the type of the corresponding parameter in the prototype (perhaps the type is not general enough)",
            );
            error2(proto, "Here is the method prototype");
            errorWithType("The type of the method parameter is", methParm.type);
            errorWithType("The expected type is", protoParm.type);
          }
          // Make sure that the parameters have the same names...
          if (protoParm.id !== methParm.id) {
            error(
              methParm,
              "The name of this parameter does not match the name of the corresponding parameter in the method prototype",
            );
            error2(protoParm, "Here is the name used in the method prototype");
          }
          protoParm = protoParm.next as Parameter;
          methParm = methParm.next as Parameter;
        }

        // Make sure the return types match according to covariance...
        if (!assignable(proto.retType, meth.retType)) {
          error(
            meth,
            "The return type of this method fails to match the corresponding prototype (perhaps the type is too general)",
          );
          error2(proto, "Here is the method prototype");
          errorWithType("The return type of this method is", meth.retType);
          errorWithType("The expected type is", proto.retType);
        }

        // Make this MethodProto point to this Method, and the Method
        // point to the MethodProto...
      }
    }

    // Run through all methods that override something from the superclass...
    for (let meth: Method = cl.methods; meth; meth = meth.next) {
      // See if we have prototypes for this method and for an inherited version...
      const superSelector: string = addSuperTo(meth.selector);
      const protoSub: MethodProto = cl.selectorMapping.findInTopScope(
        meth.selector,
      );
      const protoSuper: MethodProto =
        cl.selectorMapping.findInTopScope(superSelector);
      if (protoSub && protoSuper) {
        checkProtos(protoSuper, protoSub);
      }
    }
  } // for all classes
}

// checkProtos (protoSuper, protoSub)
//
// This routine is passed two MethodProtos.  It checks to make sure they are compatable
// according to co- and contra-variance.  It will print error messages if not.
//
// See also checkProtos2, which is a VERY SIMILAR ROUTINE.
//
export function checkProtos(
  protoSuper: MethodProto,
  protoSub: MethodProto,
): void {
  if (protoSuper === NULL || protoSub === NULL) {
    programLogicError("Should have two non-NULL protos");
  }

  // They should have the same kind...
  if (protoSuper.kind !== protoSub.kind) {
    programLogicError("Kind mismatch in checkProtos");
  }

  // Make sure each parm type matches according to contra-variance...
  let protoParm: Parameter = protoSuper.parmList;
  let subParm: Parameter = protoSub.parmList;
  for (;;) {
    if (protoParm === NULL && subParm === NULL) break;
    if (protoParm === NULL || subParm === NULL) {
      error(
        protoSub,
        "This method does not have the same number of parameters as the corresponding method in the super class",
      );
      error2(protoSuper, "Here is the prototype from the super class");
      break;
    }
    if (!assignable(subParm.type, protoParm.type)) {
      error(
        subParm,
        "When overriding a method... the type of this parameter fails to match the type of the corresponding parameter in the method from the super class (perhaps it is not general enough)",
      );
      error2(protoSuper, "Here is the method from the super class");
      errorWithType("The parameter type in the subclass is", subParm.type);
      errorWithType("The expected type is", protoParm.type);
    }
    protoParm = protoParm.next as Parameter;
    subParm = subParm.next as Parameter;
  }

  // Make sure the return types match according to covariance...
  if (!assignable(protoSuper.retType, protoSub.retType)) {
    error(
      protoSub,
      "When overriding a method... the return type of this method fails to match the corresponding method from the super class (perhaps it is too general)",
    );
    error2(protoSuper, "Here is the method from the super class");
    errorWithType("The type returned in the subclass is", protoSub.retType);
    errorWithType("The expected type is", protoSuper.retType);
  }
}

// checkProtos2 (protoSuper, protoSub)
//
// This routine is passed two MethodProtos.  It checks to make sure they are compatable
// according to co- and contra-variance.  It will print error messages if not.
//
// This routine differs from "checkProtos" in that it is used for checking "extends"
// among interfaces.  The code is the same, but the error message texts differ slightly.
//
export function checkProtos2(
  protoSuper: MethodProto,
  protoSub: MethodProto,
): void {
  if (protoSuper === NULL || protoSub === NULL) {
    programLogicError("Should have two non-NULL protos");
  }

  // They should have the same kind...
  if (protoSuper.kind !== protoSub.kind) {
    programLogicError("Kind mismatch in checkProtos2");
  }

  // Make sure each parm type matches according to contra-variance...
  let protoParm: Parameter = protoSuper.parmList;
  let subParm: Parameter = protoSub.parmList;
  for (;;) {
    if (protoParm === NULL && subParm === NULL) break;
    if (protoParm === NULL || subParm === NULL) {
      error(
        protoSub,
        "This message does not have the same number of parameters as the corresponding message in an interface we are extending",
      );
      error2(protoSuper, "Here is the prototype from the super-interface");
      break;
    }
    if (!assignable(subParm.type, protoParm.type)) {
      error(
        subParm,
        "The type of this parameter fails to match the type of the corresponding parameter in the same message in an interface we are extending (perhaps it is not general enough)",
      );
      error2(protoSuper, "Here is the message from the super-interface");
      errorWithType("The parameter type in the sub-interface is", subParm.type);
      errorWithType("The expected type is", protoParm.type);
    }
    protoParm = protoParm.next as Parameter;
    subParm = subParm.next as Parameter;
  }

  // Make sure the return types match according to covariance...
  if (!assignable(protoSuper.retType, protoSub.retType)) {
    error(
      protoSub,
      "The return type of this message fails to match the corresponding message in an interface we are extending (perhaps it is too general)",
    );
    error2(protoSuper, "Here is the message from the super-interface");
    errorWithType(
      "The type returned in the sub-interface is",
      protoSub.retType,
    );
    errorWithType("The expected type is", protoSuper.retType);
  }
}

// checkProtos3 (proto1, proto2)
//
// This routine is passed two MethodProtos.  It checks to make sure their parameter and
// return types are equal.  It will print error messages if not.
//
export function checkProtos3(
  proto1: MethodProto,
  proto2: MethodProto,
  inter: Interface,
): void {
  if (proto1 === NULL || proto2 === NULL) {
    programLogicError("Should have two non-NULL protos in checkProtos3");
  }

  // They should have the same kind...
  if (proto1.kind !== proto2.kind) {
    programLogicError("Kind mismatch in checkProtos3");
  }

  // Make sure each parm type matches exactly...
  let parm1: Parameter = proto1.parmList;
  let parm2: Parameter = proto2.parmList;
  for (;;) {
    if (parm1 === NULL && parm2 === NULL) break;
    if (parm1 === NULL || parm2 === NULL) {
      error(
        inter,
        "This interface extends two other interfaces; both contain the same message but the messages do not have the same number of parameters",
      );
      error2(proto1, "Here is the message in one super-interface");
      error2(proto2, "Here is the message in the other super-interface");
      break;
    }
    if (!typesEqual(parm1.type, parm2.type)) {
      error(
        inter,
        "This interface extends two other interfaces and both contain the same message; since there is no corresponding message in this interface, the types of the parameters must match exactly, but they do not (You might consider adding a message in this interface with a parameter type that is more general)",
      );
      error2(parm2, "Here is the parameter from one super-interface");
      error2(parm1, "Here is the parameter from the other super-interface");
    }
    parm1 = parm1.next as Parameter;
    parm2 = parm2.next as Parameter;
  }

  // Make sure the return types match according to covariance...
  if (!typesEqual(proto2.retType, proto1.retType)) {
    error(
      inter,
      "This interface extends two other interfaces and both contain the same message; since there is no corresponding message in this interface, the return types of must match exactly, but they do not (You might consider adding a message in this interface with a more specific return type)",
    );
    error2(proto1, "Here is the message from one super interface");
    error2(proto2, "Here is the message from the other super interface");
  }
}

// checkExtends (hdr)
//
// This routine runs through each interface and for each, checks the following:
//
// 1.  If this interface provides a message that is also inherited, we make sure
//     that the parameter and return types respect co- and contra-variance.
// 2.  If this interface inherits the same message from different sources,
//     but does not contain the message itself, we check to make sure that
//     the parameter and return types are equal on all versions of the inherited
//     method.
//
export function checkExtends(hdr: Header): void {
  const otherMap: Mapping<string, MethodProto> = new Mapping<
    string,
    MethodProto
  >(NULL);

  // Run through all interfaces...
  for (let inter: Interface = hdr.interfaces; inter; inter = inter.next) {
    // Run through all inherited methods...
    for (
      let protoSuper: MethodProto = inter.inheritedMethodProtos;
      protoSuper;
      protoSuper = protoSuper.next
    ) {
      // See if this interface also provides this method and, if so, check that
      // they are compatible...
      const protoSub: MethodProto = inter.selectorMapping.findInTopScope(
        protoSuper.selector,
      );
      if (protoSub) {
        checkProtos2(protoSuper, protoSub);

        // If this message is inherited, but not present in this class...
      } else {
        // See if we've seen something similar before...
        const otherProto: MethodProto = otherMap.findInTopScope(
          protoSuper.selector,
        );
        if (otherProto) {
          checkProtos3(protoSuper, otherProto, inter);
        } else {
          otherMap.enter(protoSuper.selector, protoSuper);
        }
      }
    }

    // Now run through all inherited methods and add them to our "selectorMapping".
    // There may be duplicates, due to multiple inheritance, but they must all
    // have equal parm and return types.  If there are multiple occurrences, just
    // add the first one.
    for (
      let protoSuper: MethodProto = inter.inheritedMethodProtos;
      protoSuper;
      protoSuper = protoSuper.next
    ) {
      // If not found, add it...
      const protoSub: MethodProto = inter.selectorMapping.findInTopScope(
        protoSuper.selector,
      );
      if (protoSub === NULL) {
        inter.selectorMapping.enter(protoSuper.selector, protoSuper);
      }
    }
  }
}
