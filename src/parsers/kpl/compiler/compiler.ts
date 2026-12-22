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

import { Code, Header } from "./ast";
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
  /**
   * Check what could be parsed even where the compiler stops, so that names
   * and types are known in a file with syntax errors.  See "stoppedAt".  Where
   * a bug in the compiler stops it at a type error, report that error instead.
   */
  keepGoing?: boolean;
  /** Returns the text of a file such as "List.h", or undefined. */
  readonly readFile: (name: string) => string | undefined;
}

/**
 * Runs the front end of the compiler over a package.  Whatever the input, it
 * returns: the state holds the reports and as much of the program as was
 * understood.
 */
export function compile(options: CompileOptions): CompilerState {
  const state = resetState();
  state.safe = !options.unsafe;
  const { keepGoing = false } = options;
  state.keepGoing = keepGoing;
  if (!keepGoing) {
    state.maxLexicalErrors = Infinity;
  }
  const attempt = (step: () => void) => stopsAreFine(step, keepGoing);
  attempt(() => {
    parsePackages(options);
    // One of the errors is a cycle among packages.  The checks assume that
    // the packages this one uses have been processed first.
    topoProcessAllPackages();
    if (state.errorsDetected) {
      stop(keepGoing);
    }
    checkPackages(keepGoing ? attempt : (step) => step());
  });
  return state;
}

/** Runs a step; returns false if the compiler stopped in it. */
function stopsAreFine(step: () => void, keepGoing: boolean): boolean {
  try {
    step();
    return true;
  } catch (e) {
    // The checks were written for programs that parsed.  Past a syntax error
    // they can meet a missing node, or a cycle that was never broken.  The
    // compiler itself runs out of stack on some cycles.
    const stopped = e instanceof CompilerStopped;
    const outOfRoom = e instanceof RangeError;
    if (!stopped && !outOfRoom && !keepGoing) {
      throw e;
    }
    if (outOfRoom || (!stopped && !g.errorsDetected)) {
      g.incompleteAt ??= g.reports.length;
    }
    g.recursionCounter = 0;
    g.currentNode = NULL;
    markStop();
    return false;
  }
}

function stop(keepGoing: boolean): void {
  if (!keepGoing) {
    terminateCompiler();
  }
  markStop();
}

function markStop(): void {
  g.stoppedAt ??= g.reports.length;
  // Not unlimited: this is what ends the comparison of some recursive types.
  g.maxErrors = g.errorsDetected + 1000;
}

function parsePackages(options: CompileOptions): void {
  const { packageName, readFile, keepGoing = false } = options;
  g.headerMapping = new Mapping<string, Header>(NULL);

  // Returns what there is of the file if the parser hits the end of it.
  const parseFile = <T extends Code | Header>(parse: () => T): T => {
    if (!keepGoing) {
      return parse();
    }
    let result: T = NULL;
    g.partial = NULL;
    const parsed = stopsAreFine(() => {
      result = parse();
    }, keepGoing);
    return parsed ? result : (g.partial as T);
  };

  const codeFileName = `${packageName}.k`;
  if (initScanner(codeFileName, readFile(codeFileName))) {
    g.code = parseFile(parseCode);
  }

  const headerFileName = `${packageName}.h`;
  if (initScanner(headerFileName, readFile(headerFileName))) {
    g.mainHeader = parseFile(parseHeader);
    g.headerList = g.mainHeader;
    g.headerListLast = g.mainHeader;
    if (g.mainHeader) {
      g.headerMapping.enter(packageName, g.mainHeader);
    }
  }

  // The list grows in this loop, so it reaches the packages used indirectly.
  for (let hdr = g.headerList; hdr !== NULL; hdr = hdr.next) {
    for (let uses = hdr.uses; uses !== NULL; uses = uses.next) {
      if (g.headerMapping.alreadyDefined(uses.id)) {
        continue;
      }
      const fileName = `${uses.id}.h`;
      if (!initScanner(fileName, readFile(fileName), uses.tokn)) {
        continue;
      }
      const newHeader = parseFile(parseHeader);
      if (newHeader !== NULL) {
        g.headerMapping.enter(uses.id, newHeader);
        g.headerListLast.next = newHeader;
        g.headerListLast = newHeader;
      }
    }
  }
  g.parsing = false;
}

function checkPackages(run: (step: () => void) => void): void {
  const saveSafe = g.safe;
  for (let hdr = g.headerList; hdr !== NULL; hdr = hdr.next) {
    g.currentHeader = hdr;
    // Allow unsafe constructs in any header we are using.
    g.safe = hdr === g.mainHeader ? saveSafe : false;

    // Attempted one by one: if a step does not survive a broken program, the
    // steps after it still do most of their work.
    const steps = [
      () => buildPackageMapping(hdr),
      () => topoProcessInterfaces(hdr),
      () => topoProcessClasses(hdr),
      () => bindTypeNames(hdr, NULL),
      () => checkTypeDefCircularity(hdr),
      () => inheritFields(hdr),
      () => inheritMethodProtos(hdr),
      () => inheritMessages(hdr),
      () => bindVarNames(hdr, NULL),
      () => assignOffsetsAndEvalExprs(hdr),
      // The subtype test is operative after this point.
      () => checkImplements(hdr),
      () => checkMethodProtos(hdr),
      () => checkExtends(hdr),
      () => checkTypes(hdr),
      () => evalExprsAgain(hdr),
      () => checkRecursionCounter(),
      () => fallsThru(hdr),
      () => assignDispatchTableOffsets(hdr),
    ];
    for (const step of steps) {
      run(step);
    }
  }
  g.safe = saveSafe;
  checkRecursionCounter();
}

/** Handles anything introduced by checkTypes. */
function evalExprsAgain(hdr: Header): void {
  do {
    g.changed = false;
    evalExprsIn(hdr);
  } while (g.changed);
}

function checkRecursionCounter(): void {
  if (g.recursionCounter !== 0) {
    programLogicError(
      "recursionCounter not incremented and decremented equally"
    );
  }
}
