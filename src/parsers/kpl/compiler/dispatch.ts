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

import { error, error2, programLogicError } from "./reporting";
import { Mapping } from "./mapping";
import { g } from "./state";
import { NULL, Op } from "./symbols";
import {
  Header,
  Abstract,
  Interface,
  ClassDef,
  MethodProto,
  TypeArg,
  NamedType,
  Offset,
  AbstractStack,
} from "./ast";

/**
 * Gives each message of the classes and interfaces a place in the dispatch
 * tables.  An object can be used through any of its classes and interfaces, so
 * related ones must have a message at the same offset.  "Abstract" means a
 * class or an interface here.
 *
 * An overridden method "mess" is still in the table, as "_super_mess"; one
 * that was overridden twice is "_super__super_mess".
 */
export function assignDispatchTableOffsets(hdr: Header): void {
  if (g.firstDispatchOffset === NULL) {
    const offset = new Offset();
    offset.ivalue = 4;
    offset.nextOffset = NULL;
    g.firstDispatchOffset = offset;
  }

  // Lists the interfaces and then the classes, each after its supers.
  let absList: Abstract = NULL;
  for (let inter: Interface = hdr.interfaces; inter; inter = inter.next) {
    inter.nextAbstract = absList;
    absList = inter;
  }
  for (let cl: ClassDef = hdr.classes; cl; cl = cl.next) {
    cl.nextAbstract = absList;
    absList = cl;
  }
  let abs: Abstract = absList;
  absList = NULL;
  while (abs) {
    const nextAbs: Abstract = abs.nextAbstract;
    abs.knownSubAbstracts = new Mapping<Abstract, Abstract>(NULL);
    abs.superAbstractsInThisPackage = new Mapping<Abstract, Abstract>(NULL);
    abs.supersAbstractsInOtherPackages = new Mapping<Abstract, Abstract>(NULL);
    abs.offsetToSelector = new Mapping<Offset, string>(NULL);
    abs.selectorToOffset = new Mapping<string, Offset>(NULL);
    abs.unavailableOffsets = new Mapping<Offset, string>(NULL);
    abs.nextAbstract = absList;
    absList = abs;
    abs = nextAbs;
  }

  // Finds the supers of each abstract, itself included.  A super in another
  // package already has its offsets, so its own supers are not looked at.
  for (abs = absList; abs; abs = abs.nextAbstract) {
    addAllSuperAbstracts(
      abs,
      hdr,
      abs.superAbstractsInThisPackage,
      abs.supersAbstractsInOtherPackages
    );
  }

  for (abs = absList; abs; abs = abs.nextAbstract) {
    let nextAbs: Abstract = abs.superAbstractsInThisPackage.getFirst();
    while (nextAbs) {
      if (!nextAbs.knownSubAbstracts.alreadyDefined(abs)) {
        nextAbs.knownSubAbstracts.enter(abs, abs);
      }
      nextAbs = abs.superAbstractsInThisPackage.getNext();
    }
  }

  // Pass 1: take over the offsets from supers in other packages.
  for (abs = absList; abs; abs = abs.nextAbstract) {
    let nextAbs: Abstract = abs.supersAbstractsInOtherPackages.getFirst();
    while (nextAbs) {
      let sel: string = nextAbs.offsetToSelector.getFirst();
      while (sel) {
        const offset: Offset = nextAbs.selectorToOffset.findInTopScope(sel);

        const prevOff: Offset = abs.selectorToOffset.findInTopScope(sel);
        if (prevOff) {
          if (prevOff !== offset) {
            error(
              abs,
              "A problem has been encountered when laying out the dispatch table for this class or interface.  This class or interface inherits a message from two or more classes or interfaces which are in a different package from the one being compiled now.  When the other package was compiled, this message happens to have been assigned different offsets in the different super-classes or super-interfaces.  This was possible since the classes or interfaces in the other package were unrelated (e.g., had no common sub-class or sub-interface).  The class or interface in which this problem is arising inherits this message from these previously unrelated classes or interfaces.  The problem is that it is not possible now to assign this message a single offset consistent with all super-classes and super-interfaces, without changing the offset assigned to this message in the super-classes or super-interfaces.  You may resolve this problem by forcing this message to be given identical offsets in all relevant super-classes and super-interfaces.  This can be done by adding a dummy class or interface to the other package and making it extend all relevant classes or interfaces in that other package.  (Inheritance conflict type 1)"
            );
            const methProto2: MethodProto =
              abs.selectorMapping.findInTopScope(sel);
            if (methProto2) {
              error2(
                methProto2,
                "Here is the message that is causing the problem"
              );
            }
            error2(
              nextAbs,
              "Here is one of the classes or interfaces in other packages that are contributing to the problem"
            );
          }
        } else {
          abs.selectorToOffset.enter(sel, offset);
          abs.offsetToSelector.enter(offset, sel);

          let other: Abstract = abs.superAbstractsInThisPackage.getFirst();
          while (other) {
            if (!other.unavailableOffsets.findInTopScope(offset)) {
              other.unavailableOffsets.enter(offset, sel);
            }
            other = abs.superAbstractsInThisPackage.getNext();
          }
        }
        sel = nextAbs.offsetToSelector.getNext();
      }
      nextAbs = abs.supersAbstractsInOtherPackages.getNext();
    }
  }

  // Pass 2: assign offsets to the remaining messages.  For each message this
  // uses two sets of abstracts:
  // - related: those that have the message and are connected by any chain of
  //   subs and supers that have it.  They all must get the same offset.
  // - affected: the supers of the related ones.  They may not have the message,
  //   but must not use its offset for another one, since a sub inherits both.
  for (abs = absList; abs; abs = abs.nextAbstract) {
    let methProto: MethodProto = abs.selectorMapping.getFirst();
    while (methProto) {
      const sel: string = methProto.selector;

      if (abs.selectorToOffset.findInTopScope(sel)) {
        methProto = abs.selectorMapping.getNext();
        continue;
      }

      const st: AbstractStack = newStack();
      stackPush(st, abs);
      const relatedSet: Mapping<Abstract, Abstract> = new Mapping<
        Abstract,
        Abstract
      >(NULL);
      while (!stackEmpty(st)) {
        const nextAbs: Abstract = stackPop(st);
        if (nextAbs.selectorMapping.findInTopScope(sel)) {
          if (!relatedSet.findInTopScope(nextAbs)) {
            relatedSet.enter(nextAbs, nextAbs);
            let other: Abstract = nextAbs.knownSubAbstracts.getFirst();
            while (other) {
              stackPush(st, other);
              other = nextAbs.knownSubAbstracts.getNext();
            }
            other = nextAbs.superAbstractsInThisPackage.getFirst();
            while (other) {
              stackPush(st, other);
              other = nextAbs.superAbstractsInThisPackage.getNext();
            }
          }
        }
      }

      // The affected set.
      const affectedSet: Mapping<Abstract, Abstract> = new Mapping<
        Abstract,
        Abstract
      >(NULL);
      let nextAbs: Abstract = relatedSet.getFirst();
      while (nextAbs) {
        let other: Abstract = nextAbs.superAbstractsInThisPackage.getFirst();
        while (other) {
          if (!affectedSet.findInTopScope(other)) {
            affectedSet.enter(other, other);
          }
          other = nextAbs.superAbstractsInThisPackage.getNext();
        }
        nextAbs = relatedSet.getNext();
      }

      // An offset inherited from another package cannot be changed, so it has
      // to be used.
      let offset: Offset = NULL;
      nextAbs = relatedSet.getFirst();
      while (nextAbs) {
        offset = nextAbs.selectorToOffset.findInTopScope(sel);
        if (offset !== NULL) {
          break;
        }
        nextAbs = relatedSet.getNext();
      }

      // Otherwise, the first one that is free in all the related abstracts.
      if (offset === NULL) {
        offset = g.firstDispatchOffset;
        for (;;) {
          if (isThisOffsetOK(sel, offset, relatedSet)) {
            break;
          }
          offset = nextDispatchOffset(offset);
        }
      }

      assignOffsetToSelector(sel, offset, relatedSet, affectedSet);

      methProto = abs.selectorMapping.getNext();
    }

    methProto = abs.selectorMapping.getFirst();
    while (methProto) {
      const offset: Offset = abs.selectorToOffset.findInTopScope(
        methProto.selector
      );
      if (offset === NULL) {
        programLogicError("Offset should have been assigned for all selectors");
      }
      methProto.offset = offset.ivalue;
      methProto = abs.selectorMapping.getNext();
    }
  }
}

/** Whether no abstract in the set uses this offset. */
export function isThisOffsetOK(
  sel: string,
  offset: Offset,
  setToCheck: Mapping<Abstract, Abstract>
): boolean {
  let abs: Abstract = setToCheck.getFirst();
  while (abs) {
    const otherSel: string = abs.unavailableOffsets.findInTopScope(offset);
    if (otherSel) {
      return false;
    }
    abs = setToCheck.getNext();
  }
  return true;
}

/**
 * Gives the message this offset in the related set, and reserves it in the
 * affected set.
 */
export function assignOffsetToSelector(
  sel: string,
  offset: Offset,
  relatedSet: Mapping<Abstract, Abstract>,
  affectedSet: Mapping<Abstract, Abstract>
): void {
  let abs: Abstract = relatedSet.getFirst();
  while (abs) {
    let prevOff: Offset = abs.selectorToOffset.findInTopScope(sel);
    if (prevOff) {
      // Two supers in another package gave it different offsets.
      if (prevOff !== offset) {
        error(
          abs,
          "A problem has been encountered when laying out the dispatch table for this class or interface.  This class or interface shares a message with other classes or interfaces via inheritance.  Two or more related classes or interfaces in this package inherit this message from classes or interfaces which are in a different package from the one being compiled now.  When the other package was compiled, this message happens to have been assigned different offsets in the different super-classes or super-interfaces in that package.  This was possible since the classes or interfaces in the other package were unrelated (e.g., had no common sub-class or sub-interface).  The class or interface in which this problem is arising must assign an offset to this message that is compatible with these (previously unrelated) classes or interfaces in the other package.  The problem is that it is not possible now to assign this message a single offset consistent with all related classes and interfaces, since it is not possible to change the offset assigned to this message in classes or interfaces in other packages.  You may resolve this problem by forcing this message to be given identical offsets in all relevant super-classes and super-interfaces.  This can be done by adding a dummy class or interface to the other package and making it extend all relevant classes or interfaces in that other package.  (Inheritance conflict type 2)"
        );
        const methodProto: MethodProto =
          abs.selectorMapping.findInTopScope(sel);
        if (methodProto) {
          error2(
            methodProto,
            "Here is the message that is causing the problem"
          );
        }
      }
    } else {
      abs.selectorToOffset.enter(sel, offset);
      abs.offsetToSelector.enter(offset, sel);

      // Pass 1 took over the offsets of all supers in other packages, so this
      // cannot find a conflict.
      let superAbs: Abstract = abs.supersAbstractsInOtherPackages.getFirst();
      while (superAbs) {
        prevOff = superAbs.selectorToOffset.findInTopScope(sel);
        if (prevOff !== NULL && prevOff !== offset) {
          programLogicError(
            "We have already inherited all messages from supers"
          );
        }
        superAbs = abs.supersAbstractsInOtherPackages.getNext();
      }
    }
    abs = relatedSet.getNext();
  }

  abs = affectedSet.getFirst();
  while (abs) {
    if (!abs.unavailableOffsets.findInTopScope(offset)) {
      abs.unavailableOffsets.enter(offset, sel);
    }
    abs = affectedSet.getNext();
  }
}

/**
 * Adds this abstract and all of its supers to one of the sets.  The search does
 * not go past a super in another package.
 */
export function addAllSuperAbstracts(
  abs: Abstract,
  hdr: Header,
  supersInThisPackage: Mapping<Abstract, Abstract>,
  supersInOtherPackages: Mapping<Abstract, Abstract>
): void {
  if (abs.myHeader !== hdr) {
    supersInOtherPackages.enter(abs, abs);
    return;
  }

  // Put this abstract into the set if it is not already there.  If it is,
  // its supers are in too.  The C++ goes on regardless and overflows its
  // stack when a class or interface is its own super.
  if (supersInThisPackage.alreadyDefined(abs)) return;
  supersInThisPackage.enter(abs, abs);

  if (abs.op === Op.CLASS_DEF) {
    const cl = abs as ClassDef;
    let nType: NamedType = cl.superclass;
    if (nType && nType.myDef && nType.myDef.op === Op.CLASS_DEF) {
      const supercl = nType.myDef as ClassDef;
      addAllSuperAbstracts(
        supercl,
        hdr,
        supersInThisPackage,
        supersInOtherPackages
      );
    }
    for (
      let typeArg: TypeArg = cl.implements;
      typeArg;
      typeArg = typeArg.next
    ) {
      nType = typeArg.type as NamedType;
      if (
        nType &&
        nType.op === Op.NAMED_TYPE &&
        nType.myDef &&
        nType.myDef.op === Op.INTERFACE
      ) {
        const superInter = nType.myDef as Interface;
        addAllSuperAbstracts(
          superInter,
          hdr,
          supersInThisPackage,
          supersInOtherPackages
        );
      }
    }
  } else if (abs.op === Op.INTERFACE) {
    const inter = abs as Interface;
    for (
      let typeArg: TypeArg = inter.extends;
      typeArg;
      typeArg = typeArg.next
    ) {
      const nType = typeArg.type as NamedType;
      if (
        nType &&
        nType.op === Op.NAMED_TYPE &&
        nType.myDef &&
        nType.myDef.op === Op.INTERFACE
      ) {
        const superInter = nType.myDef as Interface;
        addAllSuperAbstracts(
          superInter,
          hdr,
          supersInThisPackage,
          supersInOtherPackages
        );
      }
    }
  } else {
    programLogicError("Unexpected node in addAllSuperAbstracts");
  }
}

/**
 * The offset after this one.  It is created only once, so offsets can be
 * compared with "===".
 */
export function nextDispatchOffset(previousOffset: Offset): Offset {
  let newOff: Offset = previousOffset.nextOffset;
  if (newOff) return newOff;
  newOff = new Offset();
  newOff.ivalue = previousOffset.ivalue + 4;
  newOff.nextOffset = NULL;
  previousOffset.nextOffset = newOff;
  return newOff;
}

/** A stack is a linked list that starts with a dummy element. */
export function stackPush(st: AbstractStack, elt: Abstract): void {
  const n: AbstractStack = new AbstractStack();
  n.element = elt;
  n.next = st.next;
  st.next = n;
}

export function stackPop(st: AbstractStack): Abstract {
  const old: AbstractStack = st.next;
  if (old === NULL) {
    programLogicError("Attempt to pop from an empty stack of Abstracts");
  }
  const result: Abstract = old.element;
  st.next = old.next;
  return result;
}

export function stackEmpty(st: AbstractStack): boolean {
  if (st.next === NULL) return true;
  return false;
}

export function newStack(): AbstractStack {
  const n: AbstractStack = new AbstractStack();
  n.element = NULL;
  n.next = NULL;
  return n;
}
