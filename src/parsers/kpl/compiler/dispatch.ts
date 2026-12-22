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

// assignDispatchTableOffsets (hdr)
//
// This routine assigns offset to all selectors in classes and interfaces.
//
// First, it fills in the following sets:
//       knownSubAbstracts
//       SuperAbstractsInThisPackage
//
// Then, it...
//
//  Message naming convention...
//    Inherited message (with no overriding):
//      The sub-abstract will have the message name, unaltered.
//    Inherited message (with overriding):
//      The sub-abstract will have the message name, unaltered; this is the new version.
//      The sub-abstract will have the _super_ version; this is the inherited method.
//    A sub-abstract of this:
//      mess  -  the new version
//      _super_mess  --  the parent's version
//      _super__super_mess  --  the grandparent's version.
//
export function assignDispatchTableOffsets(hdr: Header): void {
  // Initialize the Dispatch Table offset list...
  if (g.firstDispatchOffset === NULL) {
    const offset = new Offset();
    offset.ivalue = 4; // This is the offset of the first message
    offset.nextOffset = NULL;
    g.firstDispatchOffset = offset;
  }

  // Build a list of all interfaces and classes, in topo-order.  All
  // Interfaces will come first followed by all classes.  Each will
  // come before is sub-classes and sub-interfaces.  Together, classes
  // and interfaces are referred to as "abstracts".
  //
  // Also initialize the per-abstract mappings.
  //
  let absList: Abstract = NULL;
  // Add all interfaces to the list.
  for (let inter: Interface = hdr.interfaces; inter; inter = inter.next) {
    inter.nextAbstract = absList;
    absList = inter;
  }
  // Add all classes to the list.
  for (let cl: ClassDef = hdr.classes; cl; cl = cl.next) {
    cl.nextAbstract = absList;
    absList = cl;
  }
  // Reverse the list and initialize the pre-abstract fields.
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

  // DEBUGGING: Print a list of all Abstracts in this package...

  // Run through all abstracts in this package and identify all super-abstracts
  // in this package, including self, direct, and indirect supers.
  // Also follow the chains up until we hit any abstract(s) in other packages,
  // but then stop and go no further.  Add all such "minimal" abstracts in
  // pther packages to "supersAbstractsInOtherPackages".
  //
  for (abs = absList; abs; abs = abs.nextAbstract) {
    addAllSuperAbstracts(
      abs,
      hdr,
      abs.superAbstractsInThisPackage,
      abs.supersAbstractsInOtherPackages,
    );
  }

  // Now run through the list of all abstracts and fill in all sub-abstracts
  // that are in this package...
  //
  for (abs = absList; abs; abs = abs.nextAbstract) {
    let nextAbs: Abstract = abs.superAbstractsInThisPackage.getFirst();
    while (nextAbs) {
      if (!nextAbs.knownSubAbstracts.alreadyDefined(abs)) {
        nextAbs.knownSubAbstracts.enter(abs, abs);
      }
      nextAbs = abs.superAbstractsInThisPackage.getNext();
    }
  }

  // **********  PASS-1: INHERIT OFFSETS FROM SUPERS IN OTHER PACKAGES  **********
  //
  // Go through all abstracts and inherit all offsets from super-abstracts
  // that are in other packages.  Watch for conflicts and print an error if
  // we run into trouble.
  //
  for (abs = absList; abs; abs = abs.nextAbstract) {
    // Go through all super-abstracts in other packages...
    let nextAbs: Abstract = abs.supersAbstractsInOtherPackages.getFirst();
    while (nextAbs) {
      // Go through all messages in this super-abstract...
      let sel: string = nextAbs.offsetToSelector.getFirst();
      while (sel) {
        const offset: Offset = nextAbs.selectorToOffset.findInTopScope(sel);

        // If we already have an offset for this selector...
        const prevOff: Offset = abs.selectorToOffset.findInTopScope(sel);
        if (prevOff) {
          // Make sure it is the same...
          if (prevOff !== offset) {
            // This error occurs in "test9>>F>>mess2"
            //            abs->id->chars, prevOff->ivalue);
            //            nextAbs->id->chars, offset->ivalue);
            error(
              abs,
              "A problem has been encountered when laying out the dispatch table for this class or interface.  This class or interface inherits a message from two or more classes or interfaces which are in a different package from the one being compiled now.  When the other package was compiled, this message happens to have been assigned different offsets in the different super-classes or super-interfaces.  This was possible since the classes or interfaces in the other package were unrelated (e.g., had no common sub-class or sub-interface).  The class or interface in which this problem is arising inherits this message from these previously unrelated classes or interfaces.  The problem is that it is not possible now to assign this message a single offset consistent with all super-classes and super-interfaces, without changing the offset assigned to this message in the super-classes or super-interfaces.  You may resolve this problem by forcing this message to be given identical offsets in all relevant super-classes and super-interfaces.  This can be done by adding a dummy class or interface to the other package and making it extend all relevant classes or interfaces in that other package.  (Inheritance conflict type 1)",
            );
            const methProto2: MethodProto =
              abs.selectorMapping.findInTopScope(sel);
            if (methProto2) {
              error2(
                methProto2,
                "Here is the message that is causing the problem",
              );
            }
            error2(
              nextAbs,
              "Here is one of the classes or interfaces in other packages that are contributing to the problem",
            );

            //    } else {      // This case occurs in "test9>>W>>mess2"
          }

          // Else if no offset yet, then assign this offset...
        } else {
          //            offset->ivalue,
          //            sel->chars,
          abs.selectorToOffset.enter(sel, offset);
          abs.offsetToSelector.enter(offset, sel);

          // Now run through all supers of this abstract that occur in
          // in the same package and mark this offset as unavailable...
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
  // ********************  END OF PASS-1  ********************

  // **********  PASS-2: ASSIGN OFFSETS TO ALL REMAINING MESSAGES  **********
  //
  // Go through all abstracts.  For each, go through all message selectors.
  //
  // For each selector, begin by identifying all related abstracts with this
  // selector.  (These are abstracts that are related by any chain of sub and/or
  // super and that contain the given message.  Call this the "related" set.)
  //
  // Then identify all classes that will have to block out this offset for that
  // selector.  Call this the "affected" set.  (It includes the related classes.)
  //
  // Next find an offset for this selector.  Start by looking through the "related"
  // set and see if any of them give the selector an offset.  If so, use it.
  // Otherwise, start looking through all possible offsets, one-by-one.  For
  // each offset, see if it is available for use (i.e., not in "unavailableOffsets")
  // for each of the abstracts in the "related" set.
  //
  // Once an offset has been identified, then set the offset for this selector in all
  // abstracts in the "related" set.  Watch for conflicts; this selector could be
  // given a different offset in some abstracts (due to conflicting inheritance from
  // abstracts in other packages).  Also, mark this offset as unavailable in all
  // abstracts in the "affected" set.
  //

  // Look at each abstract...
  for (abs = absList; abs; abs = abs.nextAbstract) {
    // Look at each message that is in this abstract...
    let methProto: MethodProto = abs.selectorMapping.getFirst();
    while (methProto) {
      const sel: string = methProto.selector;

      // If this selector already has an offset, then skip to the next selector...
      if (abs.selectorToOffset.findInTopScope(sel)) {
        const offset: Offset = abs.selectorToOffset.findInTopScope(sel);
        methProto = abs.selectorMapping.getNext();
        continue;
      }

      // Create the "related" set.  Begin by creating a stack of all abstracts
      // that still to be looked at and push this abstract onto it.
      const st: AbstractStack = newStack();
      stackPush(st, abs);
      const relatedSet: Mapping<Abstract, Abstract> = new Mapping<
        Abstract,
        Abstract
      >(NULL);
      // While there is another abstract to consider...
      while (!stackEmpty(st)) {
        const nextAbs: Abstract = stackPop(st);
        // If this abstract contains this selector, then we'll need to look at it...
        if (nextAbs.selectorMapping.findInTopScope(sel)) {
          // If it is not already in the "related" set then...
          if (!relatedSet.findInTopScope(nextAbs)) {
            // Add it...
            relatedSet.enter(nextAbs, nextAbs);
            // Run through all subs and push them...
            let other: Abstract = nextAbs.knownSubAbstracts.getFirst();
            while (other) {
              stackPush(st, other);
              other = nextAbs.knownSubAbstracts.getNext();
            }
            // Run through all supers and push them...
            other = nextAbs.superAbstractsInThisPackage.getFirst();
            while (other) {
              stackPush(st, other);
              other = nextAbs.superAbstractsInThisPackage.getNext();
            }
          }
        }
      }

      // Now compute the "affected set".  This is the set of all super-abstracts
      // of all abstracts in the "related set", that are in this package.  (These
      // are abstracts which may or may not contain the message, but which will
      // need to have the offset occupied by this message reserved; they cannot
      // place any other message at this offset.)
      const affectedSet: Mapping<Abstract, Abstract> = new Mapping<
        Abstract,
        Abstract
      >(NULL);
      let nextAbs: Abstract = relatedSet.getFirst();
      while (nextAbs) {
        // Run through all supers in this package, and add them if not
        // already in the "affected set"...
        let other: Abstract = nextAbs.superAbstractsInThisPackage.getFirst();
        while (other) {
          if (!affectedSet.findInTopScope(other)) {
            affectedSet.enter(other, other);
          }
          other = nextAbs.superAbstractsInThisPackage.getNext();
        }
        nextAbs = relatedSet.getNext();
      }

      // DEBUGGING: Print the related set...

      // DEBUGGING: Print the affected set...

      // Look through all abstracts in the "related" set.  See if any one of
      // them assigns this selector an offset.  (This could occur if one of
      // the abstracts inherits an offset from a super in another package.)
      // If so, we will have to use this offset.
      // (This situation occurs in Test9>>II>>m.)
      let offset: Offset = NULL;
      nextAbs = relatedSet.getFirst();
      while (nextAbs) {
        offset = nextAbs.selectorToOffset.findInTopScope(sel);
        if (offset !== NULL) {
          //            nextAbs->id->chars, offset->ivalue);
          break;
        }
        nextAbs = relatedSet.getNext();
      }

      // If we did not have an offset imposed by a related abstract, then
      // find an offset that will work...
      if (offset === NULL) {
        offset = g.firstDispatchOffset;
        for (;;) {
          if (isThisOffsetOK(sel, offset, relatedSet)) {
            break;
          }
          offset = nextDispatchOffset(offset);
        }
      }

      // Assign this offset to this selector in all abstracts in the
      // "relatedSet".  Also, mark this offset as unavailable in all the
      // abstracts in the "affectedSet"...
      assignOffsetToSelector(sel, offset, relatedSet, affectedSet);

      // Move on to the next selector...
      methProto = abs.selectorMapping.getNext();
    }

    // Print "offsetToSelector", "selectorToOffset", and "unavailableOffsets"...

    // Now go through all the methodProtos in this class or interface and
    // set their offsets...
    methProto = abs.selectorMapping.getFirst();
    while (methProto) {
      const offset: Offset = abs.selectorToOffset.findInTopScope(
        methProto.selector,
      );
      if (offset === NULL) {
        programLogicError("Offset should have been assigned for all selectors");
      }
      methProto.offset = offset.ivalue;
      methProto = abs.selectorMapping.getNext();
    }
  }
}

// isThisOffsetOK (sel, offset, setToCheck) --> bool
//
// This routine searches the given set to see if this offset is okay for
// use.  It checks to see if this offset is in the "unavailableOffsets" mapping
// in any of the abstracts in the "setToCheck".  If so, then if it is associated
// with the given selector ("sel") then it is okay; return true.  If it is in the
// "unavailableOffsets" mapping, but for a different selector, then return false.
//
export function isThisOffsetOK(
  sel: string,
  offset: Offset,
  setToCheck: Mapping<Abstract, Abstract>,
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

// assignOffsetToSelector (sel, offset, relatedSet, affectedSet)
//
// This routine assigns this offset to this selector in the abstracts in
// the "relatedSet".  It then marks this offset as unavailable for all
// the abstracts in the "affectedSet".
//
export function assignOffsetToSelector(
  sel: string,
  offset: Offset,
  relatedSet: Mapping<Abstract, Abstract>,
  affectedSet: Mapping<Abstract, Abstract>,
): void {
  // Run through all abstracts in "related set"...
  let abs: Abstract = relatedSet.getFirst();
  while (abs) {
    let prevOff: Offset = abs.selectorToOffset.findInTopScope(sel);
    if (prevOff) {
      // If we found an abstract which has this selector at a different offset...
      if (prevOff !== offset) {
        //            abs->id->chars, prevOff->ivalue);
        error(
          abs,
          "A problem has been encountered when laying out the dispatch table for this class or interface.  This class or interface shares a message with other classes or interfaces via inheritance.  Two or more related classes or interfaces in this package inherit this message from classes or interfaces which are in a different package from the one being compiled now.  When the other package was compiled, this message happens to have been assigned different offsets in the different super-classes or super-interfaces in that package.  This was possible since the classes or interfaces in the other package were unrelated (e.g., had no common sub-class or sub-interface).  The class or interface in which this problem is arising must assign an offset to this message that is compatible with these (previously unrelated) classes or interfaces in the other package.  The problem is that it is not possible now to assign this message a single offset consistent with all related classes and interfaces, since it is not possible to change the offset assigned to this message in classes or interfaces in other packages.  You may resolve this problem by forcing this message to be given identical offsets in all relevant super-classes and super-interfaces.  This can be done by adding a dummy class or interface to the other package and making it extend all relevant classes or interfaces in that other package.  (Inheritance conflict type 2)",
        );
        const methodProto: MethodProto =
          abs.selectorMapping.findInTopScope(sel);
        if (methodProto) {
          error2(
            methodProto,
            "Here is the message that is causing the problem",
          );
        }

        // If we found another abstract which has this selector at the same offset...
      } else {
      }

      // Else this abstract does not have an offset for this selector...
    } else {
      // Assign this offset to this selector...
      //            offset->ivalue, abs->id->chars);
      abs.selectorToOffset.enter(sel, offset);
      abs.offsetToSelector.enter(offset, sel);

      // Make sure this offset is compatible with any supers in other packages.
      // It must be, since we already inherited offsets from supers in the first pass,
      // so signal a logic error if we find any inconsistencies.
      let superAbs: Abstract = abs.supersAbstractsInOtherPackages.getFirst();
      while (superAbs) {
        prevOff = superAbs.selectorToOffset.findInTopScope(sel);
        if (prevOff !== NULL && prevOff !== offset) {
          programLogicError(
            "We have already inherited all messages from supers",
          );
        }
        superAbs = abs.supersAbstractsInOtherPackages.getNext();
      }
    }
    abs = relatedSet.getNext();
  }

  // Run through all Abstracts in "affected set"...
  abs = affectedSet.getFirst();
  while (abs) {
    //            offset->ivalue,
    // If this offset is not already marked "unavailable", then mark it as such...
    if (!abs.unavailableOffsets.findInTopScope(offset)) {
      abs.unavailableOffsets.enter(offset, sel);
    }
    abs = affectedSet.getNext();
  }
}

// addAllSuperAbstracts (abs, hdr, supersInThisPackage, supersInOtherPackages)
//
// This routine is passed an abstract "abs".  It visits each of its superclasses
// superInterfaces and adds each of them (if they are in this package) to the
// set "supersInThisPackage".  If the super is not in this package,
// then we add it to "supersInOtherPackages" and we follow the chain no
// further upward.
//
export function addAllSuperAbstracts(
  abs: Abstract,
  hdr: Header,
  supersInThisPackage: Mapping<Abstract, Abstract>,
  supersInOtherPackages: Mapping<Abstract, Abstract>,
): void {
  // Only consider Abstracts in this package...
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
    // Identify the superclass, if any...
    let nType: NamedType = cl.superclass;
    if (nType && nType.myDef && nType.myDef.op === Op.CLASS_DEF) {
      const supercl = nType.myDef as ClassDef;
      // Recursively consider adding it to the set.
      addAllSuperAbstracts(
        supercl,
        hdr,
        supersInThisPackage,
        supersInOtherPackages,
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
        //            abs->id->chars, nType->id->chars);
        // Recursively consider adding it to the set.
        addAllSuperAbstracts(
          superInter,
          hdr,
          supersInThisPackage,
          supersInOtherPackages,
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
        //            abs->id->chars, nType->id->chars);
        // Recursively consider adding it to the set.
        addAllSuperAbstracts(
          superInter,
          hdr,
          supersInThisPackage,
          supersInOtherPackages,
        );
      }
    }
  } else {
    programLogicError("Unexpected node in addAllSuperAbstracts");
  }
}

// nextDispatchOffset (offset)  -->  offset
//
// This routine is passed an offset; it returns the next, successor offset.  It will
// see if we have already created this offset.  If so, it will return a pre-existing
// offset.  (This allows offsets to be compared with ==.)  If not, it will create
// a new offset and add it to the linked list as the successor of the given offset.
// Once created, an offset is never freed.
//
export function nextDispatchOffset(previousOffset: Offset): Offset {
  let newOff: Offset = previousOffset.nextOffset;
  if (newOff) return newOff;
  newOff = new Offset();
  // The value used here is the increment between message offsets in dispatch tables...
  newOff.ivalue = previousOffset.ivalue + 4;
  newOff.nextOffset = NULL;
  previousOffset.nextOffset = newOff;
  return newOff;
}

// stackPush (stack, Abstract)
//
// The routine "stackPush", "stackPop", "stackEmpty", and "newStack" are used
// to manipulate stacks of Abstracts.  A stack is represented as a pointer to
// a linked list of "AbstractStack" structs.  The top element is a dummy
// element, with "element" == NULL.  The linked list always contains this dummy
// element.
//
// This routine pushes an Abstract onto the stack given stack.
//
export function stackPush(st: AbstractStack, elt: Abstract): void {
  let n: AbstractStack = new AbstractStack();
  n.element = elt;
  n.next = st.next;
  st.next = n;
}

// stackPop (stack)   -->  Abstract
//
// This routine pops the top element from a stack and returns it.
// If the stack is empty, a programLogicError will be generated.
//
export function stackPop(st: AbstractStack): Abstract {
  let old: AbstractStack = st.next;
  if (old === NULL) {
    programLogicError("Attempt to pop from an empty stack of Abstracts");
  }
  const result: Abstract = old.element;
  st.next = old.next;
  return result;
}

// stackEmpty (stack)
//
// This routine returns true if the given stack is empty.
//
export function stackEmpty(st: AbstractStack): boolean {
  if (st.next === NULL) return true;
  return false;
}

// newStack ()  --> stack
//
// This routine returns a dummy element and is used to initialize the stack.
//
export function newStack(): AbstractStack {
  let n: AbstractStack = new AbstractStack();
  n.element = NULL;
  n.next = NULL;
  return n;
}
