// Ported from asm.c, the BLITZ Assembler.
//
// Copyright 2000-2007, Harry H. Porter III
//
// This file may be freely copied, modified and compiled, on the sole
// condition that if you modify it...
//   (1) Your name and the date of modification is added to this comment
//       under "Modifications by", and
//   (2) Your name and the date of modification is added to the printHelp()
//       routine under "Modifications by".
//
// Original Author:
//   11/12/00 - Harry H. Porter III
//
// Modifications by:
//   03/15/06 - Harry H. Porter III
//   04/25/07 - Harry H. Porter III - Support for little endian added
//   12/22/26 - Cooper Morgan - Ported to TypeScript for the kpl-linter extension

import type { AsmSymbol } from "./expressions";
import { evaluate } from "./expressions";
import { Lexer } from "./lexer";
import { parse, resolveEquate, Statement } from "./parser";
import { hexWord, Report, Reporter, Span } from "./reporting";

export interface AssembleOptions {
  /**
   * For the editor.  A line is always read as a line of its own, where the
   * assembler skips one after a missing ")", and after a quote or a "\x" at the
   * end of a line.  And the warnings that the assembler gives in its second pass
   * are there even if there are errors.
   */
  readonly keepGoing?: boolean;
}

/** All offsets are into the UTF-8 bytes of the text. */
export interface Assembly {
  /** In the order in which the assembler prints them. */
  readonly reports: readonly Report[];
  readonly errorsDetected: number;
  /** In the order of the text, those with errors included. */
  readonly statements: readonly Statement[];
  /** Each from its "!" up to the end of the line. */
  readonly comments: readonly Span[];
  /** Every name in the file, also those that have no value. */
  readonly symbols: ReadonlyMap<string, AsmSymbol>;
}

/** Runs the checks of the assembler over a file.  It never throws. */
export function assemble(
  text: string,
  { keepGoing = false }: AssembleOptions = {}
): Assembly {
  const reporter = new Reporter();
  const lexer = new Lexer(text, reporter, keepGoing);
  const program = parse(lexer, reporter, keepGoing);
  const { statements, instructions, equates, symbols } = program;
  reporter.statement = undefined;
  if (instructions.length === 0) {
    const { length } = lexer.bytes;
    const end = { start: length, end: length };
    reporter.error("No legal instructions encountered", end);
  } else {
    processEquates(equates, reporter);
    checkExportsAndImports(instructions, reporter);
    checkExpressions(instructions, reporter);
    if (keepGoing || reporter.errorsDetected === 0) {
      checkLimits(instructions, reporter);
    }
  }
  const { reports, errorsDetected } = reporter;
  const { comments } = lexer;
  return { reports, errorsDetected, statements, comments, symbols };
}

function goTo(statement: Statement, reporter: Reporter): void {
  reporter.line = statement.line;
  reporter.statement = statement;
}

function processEquates(
  equates: readonly Statement[],
  reporter: Reporter
): void {
  let unresolved = equates;
  let before: number;
  do {
    before = unresolved.length;
    unresolved = unresolved.filter((equate) => !resolveEquate(equate));
  } while (unresolved.length < before);
  for (const equate of unresolved) {
    goTo(equate, reporter);
    resolveEquate(equate, reporter);
  }
}

function checkExportsAndImports(
  instructions: readonly Statement[],
  reporter: Reporter
): void {
  for (const statement of instructions) {
    const { reference } = statement;
    if (!reference) {
      continue;
    }
    const { role, symbol } = reference;
    goTo(statement, reporter);
    if (role === "import" && symbol.base !== undefined) {
      reporter.error(
        "Attempt to import a symbol which is also defined in this file",
        reference
      );
    } else if (role === "export" && symbol.base === undefined) {
      reporter.error(
        "Attempt to export a symbol which is not defined in this file: %s",
        reference,
        symbol.name
      );
    }
  }
}

function checkExpressions(
  instructions: readonly Statement[],
  reporter: Reporter
): void {
  for (const statement of instructions) {
    const { kind, expression, limit } = statement;
    // Equates have had their turn, and would give the same errors again.
    if (!expression || kind === "equate") {
      continue;
    }
    goTo(statement, reporter);
    evaluate(expression, reporter);
    if (limit === 24 && expression.base === "absolute") {
      reporter.error(
        "Call, jump, or branch has an absolute value as an operand",
        expression
      );
    }
  }
}

/** The warnings of pass 2. */
function checkLimits(
  instructions: readonly Statement[],
  reporter: Reporter
): void {
  for (const statement of instructions) {
    const { expression, limit, segment, address } = statement;
    if (!expression || !limit) {
      continue;
    }
    goTo(statement, reporter);
    const { base, value } = expression;
    if (limit === 16 && base === "absolute" && !fits(value, 16)) {
      reporter.warning(
        "Immediate value (%s) exceeds 16-bit limit.",
        expression,
        `0x${hexWord(value)}`
      );
    } else if (limit === 24 && base === segment) {
      const distance = (value - address) | 0;
      if (!fits(distance, 24)) {
        reporter.warning(
          "Relative branch offset (%s) exceeds 24-bit limit.",
          expression,
          hexWord(distance)
        );
      }
    }
  }
}

/** Whether a signed value fits in a number of bits. */
function fits(value: number, bits: number): boolean {
  const unused = 32 - bits;
  return (value << unused) >> unused === value;
}
