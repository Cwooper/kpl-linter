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
import { primitiveSymbolOf } from "./strings";
import { Mapping } from "./mapping";
import { g } from "./state";
import { NULL, Op } from "./symbols";
import {
  AstNode,
  Header,
  Uses,
  Renaming,
  Interface,
  ClassDef,
  Behavior,
  TypeDef,
  ConstDecl,
  ErrorDecl,
  FunctionProto,
  FunctionDef,
  Method,
  TypeArg,
  NamedType,
  Global,
} from "./ast";

// topoProcessAllPackages ()
//
// This function runs through all packages and reorders the header list so that
// all packages come before their sub-packages.  It also sets the "myDef" field
// for each header.
//
export function topoProcessAllPackages(): void {
  let tempList: Header = NULL;

  let next: Header;

  //   printString (stdout, hdr->packageName);

  // This mapping is from package names to packages.  It is used to make
  // sure each package has a distinct name.
  const tempMapping: Mapping<string, AstNode> = new Mapping<string, AstNode>(
    NULL,
  );

  // Run through all headers and put them on a temp list.
  for (let hdr: Header = g.headerList; hdr !== NULL; hdr = next) {
    const def: AstNode = tempMapping.find(hdr.packageName);
    if (def === NULL) {
      tempMapping.enter(hdr.packageName, hdr);
    } else if (def !== hdr) {
      error(hdr, "This .h file uses the same package name as another .h file");
      error2(def, "Here is the other .h file");
    }
    next = hdr.next;
    hdr.next = NULL;
    hdr.tempNext = tempList;
    tempList = hdr;
  }
  g.headerList = NULL;

  // Run through all headers and call topoProcessOnePackage on each.
  for (let hdr: Header = tempList; hdr !== NULL; hdr = next) {
    next = hdr.tempNext;
    hdr.tempNext = NULL;
    topoProcessOnePackage(hdr);
  }

  // Reverse the headerList.
  let hdr: Header = g.headerList;
  g.headerList = NULL;
  while (hdr !== NULL) {
    next = hdr.next;
    hdr.next = g.headerList;
    g.headerList = hdr;
    hdr = next;
  }

  //   printString (stdout, hdr->packageName);
}

// topoProcessOnePackage (hdr)
//
// Mark this package as "in process".  Then call self recursively to process
// all super-packages.  Finally mark this package as "done" and add it to
// the growing list of packages.  Also check for cycles.
//
export function topoProcessOnePackage(hdr: Header): void {
  // printString (stdout, hdr->packageName);

  // This header may have been done earlier in the topoProcessing...
  if (hdr.mark === 2) return;

  // Check for circularity...
  if (hdr.mark === 1) {
    error(
      hdr,
      "Circularity in package-use hierarchy (this package appears to use itself, possibly indirectly)",
    );
    return;
  }

  // Set mark to "processing"...
  hdr.mark = 1;

  // Process all super-packages first
  for (let uses: Uses = hdr.uses; uses !== NULL; uses = uses.next) {
    const superHeader: Header = g.headerMapping.find(uses.id);
    if (superHeader) {
      uses.myDef = superHeader;
      topoProcessOnePackage(superHeader);
    }
  }

  // Set mark to "done"...
  hdr.mark = 2;

  // Put this one on the headerList
  hdr.next = g.headerList;
  g.headerList = hdr;

  // // Fill in the fieldMapping and the methodMapping
  // // Use the superclass's mapping or the global mapping as the
  // // surrounding mapping.  Make the initial mapping size 2 since most
  // // classes have at least 2 fields and 2 methods.
  //   hdr->methodMapping = new Mapping<String,AstNode>
}

// buildPackageMapping (Header * hdr)
//
// Run through all packages and build their symbol tables.
//
export function buildPackageMapping(hdr: Header): void {
  let nextCon: ConstDecl;

  let nextErrorDecl: ErrorDecl;

  let nextGlobal: Global;

  let nextTypeDef: TypeDef;

  let nextInterface: Interface;

  let nextClass: ClassDef;

  let key: string;

  hdr.packageMapping = new Mapping<string, AstNode>(NULL);
  hdr.errorMapping = new Mapping<string, ErrorDecl>(NULL);

  // This mapping is from package names to anything.  It is used to make
  // sure each use clause has a different package name.
  const tempMapping: Mapping<string, AstNode> = new Mapping<string, AstNode>(
    NULL,
  );

  // Run through the uses list...
  for (let uses: Uses = hdr.uses; uses; uses = uses.next) {
    // Build the renaming map...
    const renaming: Mapping<string, string> = new Mapping<string, string>(NULL);
    for (let ren: Renaming = uses.renamings; ren; ren = ren.next) {
      if (renaming.alreadyDefined(ren.from)) {
        error(
          ren,
          "This symbol appears more than once as a 'from' symbol in this renaming clause",
        );
      } else {
        renaming.enter(ren.from, ren.to);
        if (primitiveSymbolOf(ren.to)) {
          error(
            ren,
            "The 'to' symbol happens to be the same as the name of a built-in primitive function; please select a different symbol",
          );
        }
      }
    }

    // Check to make sure this package is only used once...
    let oldDef: AstNode = tempMapping.find(uses.id);
    if (oldDef === NULL) {
      tempMapping.enter(uses.id, uses);
    } else {
      error(oldDef, "This package appears more than once in the 'uses' clause");
      error2(uses, "Here is the other occurrence");
    }

    const superHeader: Header = uses.myDef;
    if (superHeader) {
      // Run through the super's package mapping.  Add everything there to this package...
      const superMapping: Mapping<string, AstNode> = superHeader.packageMapping;
      for (
        let val: AstNode = superMapping.getFirst();
        val;
        val = superMapping.getNext()
      ) {
        key = superMapping.getItsKey();
        // See if we are renaming this thing...
        const newStr: string = renaming.find(key);
        if (newStr) {
          //         key->chars, newStr->chars);
          key = newStr;
        }
        // See if it is already defined and has a different definition...
        oldDef = hdr.packageMapping.find(key);
        if (oldDef && oldDef !== val) {
          error(
            val,
            "The name to be used for this item also names something else in this package",
          );
          error2(oldDef, "Here is the other item with the same name");
          error2(hdr, "The naming conflict was detected within this package");
        } else if (oldDef === NULL) {
          hdr.packageMapping.enter(key, val);
        }
      }
      // Run through the super's "errors" and add these to this package...
      for (
        let errorDecl: ErrorDecl = superHeader.errors;
        errorDecl;
        errorDecl = errorDecl.next
      ) {
        const newStr: string = renaming.find(errorDecl.id);
        if (newStr) {
          //         key->chars, newStr->chars);
          key = newStr;
        } else {
          key = errorDecl.id;
        }
        // See if it is already defined and has a different definition...
        const otherErrorDecl: ErrorDecl = hdr.errorMapping.find(key);
        if (otherErrorDecl && otherErrorDecl !== errorDecl) {
          error(
            errorDecl,
            "The name to be used for this error already names a different error in this package",
          );
          error2(otherErrorDecl, "Here is the other error with the same name");
          error2(hdr, "The naming conflict was detected within this package");
        } else if (otherErrorDecl === NULL) {
          hdr.errorMapping.enter(key, errorDecl);
        }
      }
    }
  }

  // Run through the constants and add them...
  for (let con: ConstDecl = hdr.consts; con; con = con.next) {
    const oldDef: AstNode = hdr.packageMapping.find(con.id);
    if (oldDef) {
      error(con, "This name is already defined within this package");
      error2(oldDef, "Here is the other item with the same name");
    } else {
      addToPackage(hdr, con.id, con);
    }
  }

  // Run through the errors and add them...
  for (
    let errorDecl: ErrorDecl = hdr.errors;
    errorDecl;
    errorDecl = errorDecl.next
  ) {
    const oldDef: AstNode = hdr.errorMapping.find(errorDecl.id);
    if (oldDef) {
      error(
        errorDecl,
        "This error has already been declared within this package",
      );
      error2(oldDef, "Here is the other declaration");
    } else {
      hdr.errorMapping.enter(errorDecl.id, errorDecl);
    }
  }

  // Run through the globals and add them...
  for (
    let global: Global = hdr.globals;
    global;
    global = global.next as Global
  ) {
    const oldDef: AstNode = hdr.packageMapping.find(global.id);
    if (oldDef) {
      error(global, "This name is already defined within this package");
      error2(oldDef, "Here is the other item with the same name");
    } else {
      addToPackage(hdr, global.id, global);
    }
  }

  // Run through the typeDefs and add them...
  for (let typeDef: TypeDef = hdr.typeDefs; typeDef; typeDef = typeDef.next) {
    const oldDef: AstNode = hdr.packageMapping.find(typeDef.id);
    if (oldDef) {
      error(typeDef, "This name is already defined within this package");
      error2(oldDef, "Here is the other item with the same name");
    } else {
      addToPackage(hdr, typeDef.id, typeDef);
    }
  }

  // Run through the functionProtos and add them...
  for (
    let functionProto: FunctionProto = hdr.functionProtos;
    functionProto;
    functionProto = functionProto.next
  ) {
    const oldDef: AstNode = hdr.packageMapping.find(functionProto.id);
    if (oldDef) {
      error(functionProto, "This name is already defined within this package");
      error2(oldDef, "Here is the other item with the same name");
    } else {
      addToPackage(hdr, functionProto.id, functionProto);
    }
    functionProto.myHeader = hdr;
  }

  // Run though all functionProtos and link them to their headers...
  for (
    let proto: FunctionProto = hdr.functionProtos;
    proto;
    proto = proto.next
  ) {}

  // Run through the interfaces and add them...
  for (let inter: Interface = hdr.interfaces; inter; inter = inter.next) {
    const oldDef: AstNode = hdr.packageMapping.find(inter.id);
    if (oldDef) {
      error(inter, "This name is already defined within this package");
      error2(oldDef, "Here is the other item with the same name");
    } else {
      addToPackage(hdr, inter.id, inter);
    }
  }

  // Run through the classDefs and add them...
  for (let cl: ClassDef = hdr.classes; cl; cl = cl.next) {
    const oldDef: AstNode = hdr.packageMapping.find(cl.id);
    if (oldDef) {
      error(cl, "This name is already defined within this package");
      error2(oldDef, "Here is the other item with the same name");
    } else {
      addToPackage(hdr, cl.id, cl);
    }
  }

  // If this is the package we are compiling, keep going.  Else, return now.
  if (hdr !== g.mainHeader) return;
  if (g.code === NULL) {
    programLogicError("Should have quit before now if no code file");
  }

  // Check that the code and header have the same package name...
  if (g.code.packageName !== hdr.packageName) {
    error(
      g.code,
      "The package name in the code file must be the same as the package name in the header file",
    );
    error2(hdr, "Here is the name used in the header file");
  }

  // Run though the const's and add them to this header...
  for (let con: ConstDecl = g.code.consts; con; con = nextCon) {
    nextCon = con.next;
    const oldDef: AstNode = hdr.packageMapping.find(con.id);
    if (oldDef) {
      error(con, "This name is already defined within this package");
      error2(oldDef, "Here is the other item with the same name");
    } else {
      addToPackage(hdr, con.id, con);
    }
    con.isPrivate = 1;
    // Add this constant to mainHeader's constList...
    con.next = hdr.consts;
    hdr.consts = con;
  }

  // Run though the errorDecl's and add them to this header...
  for (
    let errorDecl: ErrorDecl = g.code.errors;
    errorDecl;
    errorDecl = nextErrorDecl
  ) {
    nextErrorDecl = errorDecl.next;
    const oldDef: AstNode = hdr.errorMapping.find(errorDecl.id);
    if (oldDef) {
      error(
        errorDecl,
        "This error has already been declared within this package",
      );
      error2(oldDef, "Here is the other declaration");
    } else {
      hdr.errorMapping.enter(errorDecl.id, errorDecl);
    }
    // Add this errorDecl to mainHeader's "errors" list...
    errorDecl.next = hdr.errors;
    hdr.errors = errorDecl;
  }

  // Run though the globals and add them to this header...
  let lastGlobal: Global = hdr.globals;
  if (lastGlobal) {
    while (lastGlobal.next) {
      lastGlobal = lastGlobal.next as Global;
    }
  }
  for (let global: Global = g.code.globals; global; global = nextGlobal) {
    nextGlobal = global.next as Global;
    const oldDef: AstNode = hdr.packageMapping.find(global.id);
    if (oldDef) {
      error(global, "This name is already defined within this package");
      error2(oldDef, "Here is the other item with the same name");
    } else {
      addToPackage(hdr, global.id, global);
    }
    global.isPrivate = 1;
    // Add this global to the end of the mainHeader's global list...
    if (lastGlobal) {
      lastGlobal.next = global;
    } else {
      hdr.globals = global;
    }
    lastGlobal = global;
    global.next = NULL;
  }

  // Run though the typeDef's and add them to this header...
  for (let typeDef: TypeDef = g.code.typeDefs; typeDef; typeDef = nextTypeDef) {
    nextTypeDef = typeDef.next;
    const oldDef: AstNode = hdr.packageMapping.find(typeDef.id);
    if (oldDef) {
      error(typeDef, "This name is already defined within this package");
      error2(oldDef, "Here is the other item with the same name");
    } else {
      addToPackage(hdr, typeDef.id, typeDef);
    }
    // Add this typeDef to mainHeader's typeDef List...
    typeDef.next = hdr.typeDefs;
    hdr.typeDefs = typeDef;
  }

  // Run though the functions and add match them to their prototypes...
  for (let fun: FunctionDef = g.code.functions; fun; fun = fun.next) {
    let proto = hdr.packageMapping.find(fun.id) as FunctionProto;
    if (proto) {
      if (proto.op !== Op.FUNCTION_PROTO) {
        error(fun, "This name is already defined within this package");
        error2(proto, "Here is the other item with the same name");
      } else {
        if (proto.myFunction !== NULL) {
          error(fun, "There are two definitions of this function");
          error2(proto.myFunction, "Here is the other definition");
        } else if (proto.isExternal) {
          error(
            proto,
            "External functions must not have definitions in the code file",
          );
          error2(fun, "Here is a definition");
        } else if (proto.myHeader !== hdr) {
          error(
            fun,
            "This function has the same name as a function supplied in another package",
          );
          error2(proto, "Here is a matching prototype from other package");
        } else {
          // Link this function to its prototype...
          proto.myFunction = fun;
          fun.myProto = proto;
        }
      }
    } else {
      // Create a new prototype and link it to this function...
      proto = new FunctionProto();
      proto.positionAt(fun);
      proto.id = fun.id;
      proto.parmList = fun.parmList;
      proto.retType = fun.retType;
      proto.isPrivate = 1;
      proto.myHeader = hdr;
      proto.myFunction = fun;
      fun.myProto = proto;
      proto.next = hdr.functionProtos;
      hdr.functionProtos = proto;
      addToPackage(hdr, proto.id, proto);
    }
  }
  // Make sure all prototypes have functions...
  for (
    let proto: FunctionProto = hdr.functionProtos;
    proto;
    proto = proto.next
  ) {
    if (proto.isExternal === 0) {
      if (proto.myFunction === NULL) {
        error(proto, "The code file is missing a definition for this function");
      }
    }
  }
  // Move all functions into the header...
  hdr.functions = g.code.functions;

  // Run though the interface's and add them to this header...
  for (let inter: Interface = g.code.interfaces; inter; inter = nextInterface) {
    nextInterface = inter.next;
    const oldDef: AstNode = hdr.packageMapping.find(inter.id);
    if (oldDef) {
      error(inter, "This name is already defined within this package");
      error2(oldDef, "Here is the other item with the same name");
    } else {
      addToPackage(hdr, inter.id, inter);
      inter.isPrivate = 1;
    }
    // Add this interface to mainHeader's interface List...
    inter.next = hdr.interfaces;
    hdr.interfaces = inter;
  }

  // Run though the classes and add them to this header...
  for (let cl: ClassDef = g.code.classes; cl; cl = nextClass) {
    nextClass = cl.next;
    const oldDef: AstNode = hdr.packageMapping.find(cl.id);
    if (oldDef) {
      error(cl, "This name is already defined within this package");
      error2(oldDef, "Here is the other item with the same name");
    } else {
      addToPackage(hdr, cl.id, cl);
      cl.isPrivate = 1;
    }
    // Add this class to mainHeader's class List...
    cl.next = hdr.classes;
    hdr.classes = cl;
  }

  // Run though the behaviors and add their methods to the
  // corresponding classes...
  const behaviorMapping: Mapping<string, AstNode> = new Mapping<
    string,
    AstNode
  >(NULL);
  for (let behav: Behavior = g.code.behaviors; behav; behav = behav.next) {
    // Make sure their is a corresponding class...
    const cl = hdr.packageMapping.find(behav.id) as ClassDef;
    if (cl) {
      if (cl.op !== Op.CLASS_DEF) {
        error(behav, "The name used here must match the name of a class");
        error2(
          cl,
          "Here is another item with the same name which is not a class",
        );
      } else {
        // Make sure this behavior does not occur more than once...
        const oldDef: AstNode = behaviorMapping.find(behav.id);
        if (oldDef) {
          error(behav, "There must not be multiple behaviors for any class");
          error2(oldDef, "Here is another behavior for this class");
        } else {
          // Make a note of this behavior and add its methods to the class...
          behaviorMapping.enter(behav.id, behav);
          if (primitiveSymbolOf(behav.id)) {
            error(
              behav,
              "This item happens to have the same name as that of a built-in primitive function; please select a different name",
            );
          }
          cl.methods = behav.methods;
          // Set all methods to point to their "owning" class...
          for (let meth: Method = cl.methods; meth; meth = meth.next) {
            meth.myClass = cl;
          }
        }
      }
    } else {
      error(behav, "There is no corresponding class with this name");
    }
  }
}

// addToPackage (hdr, id, item)
//
// This routine adds this item to the packageMapping in this header.
//
export function addToPackage(hdr: Header, id: string, item: AstNode): void {
  hdr.packageMapping.enter(id, item);
  if (primitiveSymbolOf(id)) {
    error(
      item,
      "This item happens to have the same name as that of a built-in primitive function; please select a different name",
    );
  }
}

// topoProcessInterfaces (hdr)
//
// Run through all interfaces in this package.  Reorder the interface
// list so that all interfaces come after interfaces they use.  Also set
// the myDef field for every "typeArg" encountered.
//
export function topoProcessInterfaces(hdr: Header): void {
  let next: Interface;

  // Run through all interfaces and set their "myHeader" field.
  for (let inter: Interface = hdr.interfaces; inter; inter = inter.next) {
    inter.myHeader = hdr;
  }

  // Run through all interfaces in this hdr and call topoProcessOneInterface on each.
  g.tempInterList = NULL;
  for (let inter: Interface = hdr.interfaces; inter; inter = inter.next) {
    topoProcessOneInterface(inter);
  }

  // The tempInterList now contains all the interfaces, in order.  Go through it.
  // For each interface, if it is in this header, put it on our "interfaces" list.
  // The order will be reversed.
  hdr.interfaces = NULL;
  for (let inter: Interface = g.tempInterList; inter; inter = next) {
    next = inter.tempNext;
    inter.tempNext = NULL;
    if (inter.myHeader === hdr) {
      inter.next = hdr.interfaces;
      hdr.interfaces = inter;
    }
  }
}

// topoProcessOneInterface (inter)
//
// Mark this interface as "in process".  Then call self recursively to process
// all super-interfaces.  Finally mark this interface as "done" and add it to
// the growing list of interfaces.  Also check for cycles.
//
export function topoProcessOneInterface(inter: Interface): void {
  // printString (stdout, inter->id);

  // This interface may have been done earlier in the topoProcessing...
  if (inter.mark === 2) return;

  // Check for circularity...
  if (inter.mark === 1) {
    error(
      inter,
      "Circularity in interface-extends hierarchy (this interface appears to extend itself, possibly indirectly)",
    );
    return;
  }

  // Set mark to "processing"...
  inter.mark = 1;

  // Process all super-interfaces first...
  for (let typeArg: TypeArg = inter.extends; typeArg; typeArg = typeArg.next) {
    const namedType = typeArg.type as NamedType;
    if (namedType === NULL || namedType.op !== Op.NAMED_TYPE) {
      programLogicError(
        "ParseInterface calls parseNamedType for extends clause",
      );
    }
    const superInter = inter.myHeader.packageMapping.find(
      namedType.id,
    ) as Interface;
    if (superInter === NULL) {
      error(typeArg, "This interface could not be located");
    } else if (superInter.op !== Op.INTERFACE) {
      error(
        typeArg,
        "Interfaces may only extend other interfaces; this is not an interface",
      );
    } else {
      namedType.myDef = superInter;
      topoProcessOneInterface(superInter);
    }
  }

  // Set mark to "done"...
  inter.mark = 2;

  // Put this one on the tempInterList...
  inter.tempNext = g.tempInterList;
  g.tempInterList = inter;
}

// topoProcessClasses (hdr)
//
// Run through all classes in this package.  Reorder the class
// list so that all classes come after their superclass.  Also set
// the myDef fields in the superclass and implements "namedType"s encountered.
//
export function topoProcessClasses(hdr: Header): void {
  let next: ClassDef;

  // Run through all classes and set their "myHeader" field.
  for (let cl: ClassDef = hdr.classes; cl; cl = cl.next) {
    cl.myHeader = hdr;
  }

  // Run through all classes in this hdr and call topoProcessOneClass on each.
  g.tempClassList = NULL;
  for (let cl: ClassDef = hdr.classes; cl; cl = cl.next) {
    topoProcessOneClass(cl);
  }

  // The tempClassList now contains all the classes, in order.  Go through it.
  // For each class, if it is in this header, put it on our "classes" list.
  // The order will be reversed.
  hdr.classes = NULL;
  for (let cl: ClassDef = g.tempClassList; cl; cl = next) {
    next = cl.tempNext;
    cl.tempNext = NULL;
    if (cl.myHeader === hdr) {
      cl.next = hdr.classes;
      hdr.classes = cl;
    }
  }
}

// topoProcessOneClass (cl)
//
// Mark this class as "in process".  Then call self recursively to process
// the super-class.  Finally mark this class as "done" and add it to
// the growing list of classes.  Also check for cycles.
//
export function topoProcessOneClass(cl: ClassDef): void {
  // printString (stdout, cl->id);

  // This class may have been done earlier in the topoProcessing...
  if (cl.mark === 2) return;

  // Check for circularity...
  if (cl.mark === 1) {
    error(
      cl,
      "Circularity in superclass hierarchy (this class appears to be a subclass of itself, possibly indirectly)",
    );
    return;
  }

  // Set mark to "processing"...
  cl.mark = 1;

  // Process the superclass first...
  if (cl.superclass !== NULL) {
    const superclass = cl.myHeader.packageMapping.find(
      cl.superclass.id,
    ) as ClassDef;
    if (superclass === NULL) {
      error(cl.superclass, "This superclass could not be located");
    } else if (superclass.op !== Op.CLASS_DEF) {
      error(
        cl.superclass,
        "The thing listed in the superclass clause names something other than a class",
      );
    } else {
      cl.superclass.myDef = superclass;
      topoProcessOneClass(superclass);
    }
  }

  // Run through all the interfaces this class implements and set "myDef"...
  for (let typeArg: TypeArg = cl.implements; typeArg; typeArg = typeArg.next) {
    const namedType = typeArg.type as NamedType;
    if (namedType === NULL || namedType.op !== Op.NAMED_TYPE) {
      programLogicError(
        "ParseClass calls parseNamedType for implements clause",
      );
    }
    const superInter = cl.myHeader.packageMapping.find(
      namedType.id,
    ) as Interface;
    if (superInter === NULL) {
      error(typeArg, "This interface could not be located");
    } else if (superInter.op !== Op.INTERFACE) {
      error(
        typeArg,
        "Classes may only implement interfaces; this is not an interface",
      );
    } else {
      namedType.myDef = superInter;
    }
  }

  // Set mark to "done"...
  cl.mark = 2;

  // Put this one on the tempClassList...
  cl.tempNext = g.tempClassList;
  g.tempClassList = cl;
}
