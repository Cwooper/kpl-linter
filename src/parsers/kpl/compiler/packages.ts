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

/**
 * Orders the headers so that each comes after the ones it uses, and sets the
 * "myDef" of each Uses.
 */
export function topoProcessAllPackages(): void {
  let tempList: Header = NULL;

  let next: Header;

  const tempMapping: Mapping<string, AstNode> = new Mapping<string, AstNode>(
    NULL
  );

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

  for (let hdr: Header = tempList; hdr !== NULL; hdr = next) {
    next = hdr.tempNext;
    hdr.tempNext = NULL;
    topoProcessOnePackage(hdr);
  }

  let hdr: Header = g.headerList;
  g.headerList = NULL;
  while (hdr !== NULL) {
    next = hdr.next;
    hdr.next = g.headerList;
    g.headerList = hdr;
    hdr = next;
  }
}

/** Adds the headers this one uses to the list, then this one. */
export function topoProcessOnePackage(hdr: Header): void {
  if (hdr.mark === 2) return;

  if (hdr.mark === 1) {
    error(
      hdr,
      "Circularity in package-use hierarchy (this package appears to use itself, possibly indirectly)"
    );
    return;
  }

  hdr.mark = 1;

  for (let uses: Uses = hdr.uses; uses !== NULL; uses = uses.next) {
    const superHeader: Header = g.headerMapping.find(uses.id);
    if (superHeader) {
      uses.myDef = superHeader;
      topoProcessOnePackage(superHeader);
    }
  }

  hdr.mark = 2;

  hdr.next = g.headerList;
  g.headerList = hdr;
}

/**
 * Builds the symbol table of a package: first the packages it uses, then its
 * header.  For the main package, moves the contents of the code file into the
 * header and gives each class the methods of its behavior.
 */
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

  const tempMapping: Mapping<string, AstNode> = new Mapping<string, AstNode>(
    NULL
  );

  for (let uses: Uses = hdr.uses; uses; uses = uses.next) {
    const renaming: Mapping<string, string> = new Mapping<string, string>(NULL);
    for (let ren: Renaming = uses.renamings; ren; ren = ren.next) {
      if (renaming.alreadyDefined(ren.from)) {
        error(
          ren,
          "This symbol appears more than once as a 'from' symbol in this renaming clause"
        );
      } else {
        renaming.enter(ren.from, ren.to);
        if (primitiveSymbolOf(ren.to)) {
          error(
            ren,
            "The 'to' symbol happens to be the same as the name of a built-in primitive function; please select a different symbol"
          );
        }
      }
    }

    let oldDef: AstNode = tempMapping.find(uses.id);
    if (oldDef === NULL) {
      tempMapping.enter(uses.id, uses);
    } else {
      error(oldDef, "This package appears more than once in the 'uses' clause");
      error2(uses, "Here is the other occurrence");
    }

    const superHeader: Header = uses.myDef;
    if (superHeader) {
      const superMapping: Mapping<string, AstNode> = superHeader.packageMapping;
      for (
        let val: AstNode = superMapping.getFirst();
        val;
        val = superMapping.getNext()
      ) {
        key = superMapping.getItsKey();
        const newStr: string = renaming.find(key);
        if (newStr) {
          key = newStr;
        }
        oldDef = hdr.packageMapping.find(key);
        if (oldDef && oldDef !== val) {
          error(
            val,
            "The name to be used for this item also names something else in this package"
          );
          error2(oldDef, "Here is the other item with the same name");
          error2(hdr, "The naming conflict was detected within this package");
        } else if (oldDef === NULL) {
          hdr.packageMapping.enter(key, val);
        }
      }
      for (
        let errorDecl: ErrorDecl = superHeader.errors;
        errorDecl;
        errorDecl = errorDecl.next
      ) {
        const newStr: string = renaming.find(errorDecl.id);
        if (newStr) {
          key = newStr;
        } else {
          key = errorDecl.id;
        }
        const otherErrorDecl: ErrorDecl = hdr.errorMapping.find(key);
        if (otherErrorDecl && otherErrorDecl !== errorDecl) {
          error(
            errorDecl,
            "The name to be used for this error already names a different error in this package"
          );
          error2(otherErrorDecl, "Here is the other error with the same name");
          error2(hdr, "The naming conflict was detected within this package");
        } else if (otherErrorDecl === NULL) {
          hdr.errorMapping.enter(key, errorDecl);
        }
      }
    }
  }

  for (let con: ConstDecl = hdr.consts; con; con = con.next) {
    const oldDef: AstNode = hdr.packageMapping.find(con.id);
    if (oldDef) {
      error(con, "This name is already defined within this package");
      error2(oldDef, "Here is the other item with the same name");
    } else {
      addToPackage(hdr, con.id, con);
    }
  }

  for (
    let errorDecl: ErrorDecl = hdr.errors;
    errorDecl;
    errorDecl = errorDecl.next
  ) {
    const oldDef: AstNode = hdr.errorMapping.find(errorDecl.id);
    if (oldDef) {
      error(
        errorDecl,
        "This error has already been declared within this package"
      );
      error2(oldDef, "Here is the other declaration");
    } else {
      hdr.errorMapping.enter(errorDecl.id, errorDecl);
    }
  }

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

  for (let typeDef: TypeDef = hdr.typeDefs; typeDef; typeDef = typeDef.next) {
    const oldDef: AstNode = hdr.packageMapping.find(typeDef.id);
    if (oldDef) {
      error(typeDef, "This name is already defined within this package");
      error2(oldDef, "Here is the other item with the same name");
    } else {
      addToPackage(hdr, typeDef.id, typeDef);
    }
  }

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

  for (let inter: Interface = hdr.interfaces; inter; inter = inter.next) {
    const oldDef: AstNode = hdr.packageMapping.find(inter.id);
    if (oldDef) {
      error(inter, "This name is already defined within this package");
      error2(oldDef, "Here is the other item with the same name");
    } else {
      addToPackage(hdr, inter.id, inter);
    }
  }

  for (let cl: ClassDef = hdr.classes; cl; cl = cl.next) {
    const oldDef: AstNode = hdr.packageMapping.find(cl.id);
    if (oldDef) {
      error(cl, "This name is already defined within this package");
      error2(oldDef, "Here is the other item with the same name");
    } else {
      addToPackage(hdr, cl.id, cl);
    }
  }

  // Only the main package has a code file.
  if (hdr !== g.mainHeader) return;
  if (g.code === NULL) {
    programLogicError("Should have quit before now if no code file");
  }

  if (g.code.packageName !== hdr.packageName) {
    error(
      g.code,
      "The package name in the code file must be the same as the package name in the header file"
    );
    error2(hdr, "Here is the name used in the header file");
  }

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
    con.next = hdr.consts;
    hdr.consts = con;
  }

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
        "This error has already been declared within this package"
      );
      error2(oldDef, "Here is the other declaration");
    } else {
      hdr.errorMapping.enter(errorDecl.id, errorDecl);
    }
    errorDecl.next = hdr.errors;
    hdr.errors = errorDecl;
  }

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
    if (lastGlobal) {
      lastGlobal.next = global;
    } else {
      hdr.globals = global;
    }
    lastGlobal = global;
    global.next = NULL;
  }

  for (let typeDef: TypeDef = g.code.typeDefs; typeDef; typeDef = nextTypeDef) {
    nextTypeDef = typeDef.next;
    const oldDef: AstNode = hdr.packageMapping.find(typeDef.id);
    if (oldDef) {
      error(typeDef, "This name is already defined within this package");
      error2(oldDef, "Here is the other item with the same name");
    } else {
      addToPackage(hdr, typeDef.id, typeDef);
    }
    typeDef.next = hdr.typeDefs;
    hdr.typeDefs = typeDef;
  }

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
            "External functions must not have definitions in the code file"
          );
          error2(fun, "Here is a definition");
        } else if (proto.myHeader !== hdr) {
          error(
            fun,
            "This function has the same name as a function supplied in another package"
          );
          error2(proto, "Here is a matching prototype from other package");
        } else {
          proto.myFunction = fun;
          fun.myProto = proto;
        }
      }
    } else {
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
  hdr.functions = g.code.functions;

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
    inter.next = hdr.interfaces;
    hdr.interfaces = inter;
  }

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
    cl.next = hdr.classes;
    hdr.classes = cl;
  }

  const behaviorMapping: Mapping<string, AstNode> = new Mapping<
    string,
    AstNode
  >(NULL);
  for (let behav: Behavior = g.code.behaviors; behav; behav = behav.next) {
    const cl = hdr.packageMapping.find(behav.id) as ClassDef;
    if (cl) {
      if (cl.op !== Op.CLASS_DEF) {
        error(behav, "The name used here must match the name of a class");
        error2(
          cl,
          "Here is another item with the same name which is not a class"
        );
      } else {
        const oldDef: AstNode = behaviorMapping.find(behav.id);
        if (oldDef) {
          error(behav, "There must not be multiple behaviors for any class");
          error2(oldDef, "Here is another behavior for this class");
        } else {
          behaviorMapping.enter(behav.id, behav);
          if (primitiveSymbolOf(behav.id)) {
            error(
              behav,
              "This item happens to have the same name as that of a built-in primitive function; please select a different name"
            );
          }
          cl.methods = behav.methods;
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

export function addToPackage(hdr: Header, id: string, item: AstNode): void {
  hdr.packageMapping.enter(id, item);
  if (primitiveSymbolOf(id)) {
    error(
      item,
      "This item happens to have the same name as that of a built-in primitive function; please select a different name"
    );
  }
}

/**
 * Orders the interfaces so that each comes after the ones it extends, and sets
 * the "myDef" of those.
 */
export function topoProcessInterfaces(hdr: Header): void {
  let next: Interface;

  for (let inter: Interface = hdr.interfaces; inter; inter = inter.next) {
    inter.myHeader = hdr;
  }

  g.tempInterList = NULL;
  for (let inter: Interface = hdr.interfaces; inter; inter = inter.next) {
    topoProcessOneInterface(inter);
  }

  // The list is in reverse order, and includes interfaces of other packages.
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

/** Adds the interfaces this one extends to the list, then this one. */
export function topoProcessOneInterface(inter: Interface): void {
  if (inter.mark === 2) return;

  if (inter.mark === 1) {
    error(
      inter,
      "Circularity in interface-extends hierarchy (this interface appears to extend itself, possibly indirectly)"
    );
    return;
  }

  inter.mark = 1;

  for (let typeArg: TypeArg = inter.extends; typeArg; typeArg = typeArg.next) {
    const namedType = typeArg.type as NamedType;
    if (namedType === NULL || namedType.op !== Op.NAMED_TYPE) {
      programLogicError(
        "ParseInterface calls parseNamedType for extends clause"
      );
    }
    const superInter = inter.myHeader.packageMapping.find(
      namedType.id
    ) as Interface;
    if (superInter === NULL) {
      error(typeArg, "This interface could not be located");
    } else if (superInter.op !== Op.INTERFACE) {
      error(
        typeArg,
        "Interfaces may only extend other interfaces; this is not an interface"
      );
    } else {
      namedType.myDef = superInter;
      topoProcessOneInterface(superInter);
    }
  }

  inter.mark = 2;

  inter.tempNext = g.tempInterList;
  g.tempInterList = inter;
}

/**
 * Orders the classes so that each comes after its superclass, and sets the
 * "myDef" of the superclass and of the interfaces it implements.
 */
export function topoProcessClasses(hdr: Header): void {
  let next: ClassDef;

  for (let cl: ClassDef = hdr.classes; cl; cl = cl.next) {
    cl.myHeader = hdr;
  }

  g.tempClassList = NULL;
  for (let cl: ClassDef = hdr.classes; cl; cl = cl.next) {
    topoProcessOneClass(cl);
  }

  // The list is in reverse order, and includes classes of other packages.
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

/** Adds the superclass of this one to the list, then this one. */
export function topoProcessOneClass(cl: ClassDef): void {
  if (cl.mark === 2) return;

  if (cl.mark === 1) {
    error(
      cl,
      "Circularity in superclass hierarchy (this class appears to be a subclass of itself, possibly indirectly)"
    );
    return;
  }

  cl.mark = 1;

  if (cl.superclass !== NULL) {
    const superclass = cl.myHeader.packageMapping.find(
      cl.superclass.id
    ) as ClassDef;
    if (superclass === NULL) {
      error(cl.superclass, "This superclass could not be located");
    } else if (superclass.op !== Op.CLASS_DEF) {
      error(
        cl.superclass,
        "The thing listed in the superclass clause names something other than a class"
      );
    } else {
      cl.superclass.myDef = superclass;
      topoProcessOneClass(superclass);
    }
  }

  for (let typeArg: TypeArg = cl.implements; typeArg; typeArg = typeArg.next) {
    const namedType = typeArg.type as NamedType;
    if (namedType === NULL || namedType.op !== Op.NAMED_TYPE) {
      programLogicError(
        "ParseClass calls parseNamedType for implements clause"
      );
    }
    const superInter = cl.myHeader.packageMapping.find(
      namedType.id
    ) as Interface;
    if (superInter === NULL) {
      error(typeArg, "This interface could not be located");
    } else if (superInter.op !== Op.INTERFACE) {
      error(
        typeArg,
        "Classes may only implement interfaces; this is not an interface"
      );
    } else {
      namedType.myDef = superInter;
    }
  }

  cl.mark = 2;

  cl.tempNext = g.tempClassList;
  g.tempClassList = cl;
}
