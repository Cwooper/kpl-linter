// Ported from main.cc of the KPL Compiler.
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

import { Header } from "./ast";
import { bindTypeNames, checkTypeDefCircularity } from "./bindTypes";
import { bindVarNames } from "./bindVars";
import { checkTypes } from "./checkTypes";
import { assignDispatchTableOffsets } from "./dispatch";
import { evalExprsIn } from "./evalExprs";
import { fallsThru } from "./flow";
import { inheritFields, inheritMessages, inheritMethodProtos } from "./inherit";
import { initScanner } from "./lexer";
import { Mapping } from "./mapping";
import { assignOffsetsAndEvalExprs } from "./offsets";
import {
  buildPackageMapping,
  topoProcessAllPackages,
  topoProcessClasses,
  topoProcessInterfaces,
} from "./packages";
import { parseCode, parseHeader } from "./parser";
import { checkExtends, checkImplements, checkMethodProtos } from "./protocols";
import {
  CompilerStopped,
  programLogicError,
  terminateCompiler,
} from "./reporting";
import { CompilerState, g, resetState } from "./state";
import { NULL } from "./symbols";

export interface CompileOptions {
  /** The package to compile; its files are "name.k" and "name.h". */
  packageName: string;
  /** The compiler's "-unsafe" option. */
  unsafe: boolean;
  /** Extension of the code file.  The original compiler used "c". */
  codeExtension?: string;
  /** Returns the text of a file such as "List.h", or undefined. */
  readFile(name: string): string | undefined;
}

/**
 * Runs the front end of the compiler over a package.  Whatever the input, it
 * returns: the state holds the reports and as much of the program as was
 * understood.
 */
export function compile(options: CompileOptions): CompilerState {
  const state = resetState();
  state.safe = !options.unsafe;
  try {
    parsePackages(options);
    // One of the errors is a cycle among packages.  The checks assume that
    // the packages this one uses have been processed first.
    topoProcessAllPackages();
    if (state.errorsDetected) {
      terminateCompiler();
    }
    checkPackages();
  } catch (e) {
    if (!(e instanceof CompilerStopped)) {
      throw e;
    }
  }
  return state;
}

function parsePackages(options: CompileOptions): void {
  const { packageName, readFile } = options;
  g.headerMapping = new Mapping<string, Header>(NULL);

  const codeFileName = `${packageName}.${options.codeExtension ?? "k"}`;
  if (initScanner(codeFileName, readFile(codeFileName))) {
    g.code = parseCode();
  }

  const headerFileName = `${packageName}.h`;
  if (initScanner(headerFileName, readFile(headerFileName))) {
    g.mainHeader = parseHeader();
    g.headerList = g.mainHeader;
    g.headerListLast = g.mainHeader;
    if (g.mainHeader) {
      g.headerMapping.enter(packageName, g.mainHeader);
    }
  }

  // Run through the headerList.  For each package a header uses, if it has
  // not already been parsed then parse it and add it to the list.
  for (let hdr = g.headerList; hdr !== NULL; hdr = hdr.next) {
    for (let uses = hdr.uses; uses !== NULL; uses = uses.next) {
      if (g.headerMapping.alreadyDefined(uses.id)) {
        continue;
      }
      const fileName = `${uses.id}.h`;
      if (!initScanner(fileName, readFile(fileName))) {
        continue;
      }
      const newHeader = parseHeader();
      if (newHeader !== NULL) {
        g.headerMapping.enter(uses.id, newHeader);
        g.headerListLast.next = newHeader;
        g.headerListLast = newHeader;
      }
    }
  }
  g.parsing = false;
}

function checkPackages(): void {
  const saveSafe = g.safe;
  for (let hdr = g.headerList; hdr !== NULL; hdr = hdr.next) {
    g.currentHeader = hdr;
    // Allow unsafe constructs in any header we are using.
    g.safe = hdr === g.mainHeader ? saveSafe : false;

    buildPackageMapping(hdr);
    topoProcessInterfaces(hdr);
    topoProcessClasses(hdr);
    bindTypeNames(hdr, NULL);
    checkTypeDefCircularity(hdr);
    inheritFields(hdr);
    inheritMethodProtos(hdr);
    inheritMessages(hdr);
    bindVarNames(hdr, NULL);
    assignOffsetsAndEvalExprs(hdr);
    // The subtype test is operative after this point.
    checkImplements(hdr);
    checkMethodProtos(hdr);
    checkExtends(hdr);
    checkTypes(hdr);

    // Evaluate expressions again, to handle anything introduced by checkTypes.
    do {
      g.changed = false;
      evalExprsIn(hdr);
    } while (g.changed);

    checkRecursionCounter();
    fallsThru(hdr);
    assignDispatchTableOffsets(hdr);
  }
  g.safe = saveSafe;
  checkRecursionCounter();
}

function checkRecursionCounter(): void {
  if (g.recursionCounter !== 0) {
    programLogicError(
      "recursionCounter not incremented and decremented equally",
    );
  }
}
