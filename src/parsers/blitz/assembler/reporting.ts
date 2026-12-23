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

import type { BinaryExpression, UnaryExpression } from "./expressions";
import type { Token } from "./lexer";
import type { Statement } from "./parser";

/** Offsets into the UTF-8 bytes of the text; the end is exclusive. */
export interface Span {
  readonly start: number;
  readonly end: number;
}

/** Everything the assembler can say.  A "%s" is where the inserted text goes. */
export const MESSAGES = [
  // Lexical errors
  "End-of-file encountered within a comment",
  "End-of-line (%s) encountered within a string",
  "EOF encountered within a string",
  "Illegal character %s in string ignored",
  "Maximum string length exceeded",
  "Unexpected period within identifier",
  "Expecting closing quote in character constant",
  "Must have a hex digit after 0x",
  "Hex constants must be 8 or fewer digits",
  "At least one digit is required after decimal",
  "Expecting exponent numerals",
  "Exponent is out of range",
  "Real number is out of range",
  "Integer out of range (0..2147483647); use 0x80000000 for -2147483648",
  "A lone %s is not a valid token",
  "Illegal character %s ignored",
  "End-of-line (%s) encountered after a \\ escape",
  "End-of-file encountered after a \\ escape",
  "End-of-line (%s) encountered after a \\x escape",
  "End-of-file encountered after a \\x escape",
  "Must have a hex digit after \\x",
  "Must have two hex digits after \\x",
  "Illegal escape (only \\0, \\a, \\b, \\t, \\n, \\v, \\f, \\r, \\\", \\', \\\\, and \\xHH allowed)",

  // Labels, equates, and pseudo-ops
  "Invalid op-code or missing colon after label",
  "Invalid or missing op-code",
  "Not in .text, .data, or .bss segment",
  "Not currently in a .text, .data, or .bss segment",
  "We are not currently in the .text or .data segment",
  "This symbol is already defined",
  '"_entry" is not in the .text segment',
  '"_entry" not at beginning of .text segment',
  "A label is not allowed on %s",
  "%s takes no operands",
  "Expecting string after .ascii",
  "Expecting a floating point constant",
  "Expecting symbol after %s",
  ".skip expression may not use symbols defined after it",
  "The .skip expression must evaluate to an absolute value",
  "Unexpected tokens after expression",
  "Unexpected tokens after string",
  "Unexpected tokens after floating constant",
  "Unexpected tokens after symbol",
  "Unexpected tokens after operands",

  // Operands
  "Expecting Register %s",
  "Expecting comma",
  "Expecting comma after expression",
  "Expecting comma after reg %s",
  "Expecting comma in %s",
  "Expecting [ after op-code",
  "Expecting [ after comma",
  "Expecting [ in %s",
  "Expecting ]",
  "Expecting ] in %s",
  "Expecting ] or + after %s",
  "Expecting + or ]",
  "Expecting + after reg Ra",
  "Expecting ++ in [Ra++],Rc",
  "Expecting -- in Rc,[--Ra]",
  "Expecting Ra or Ra+Rc",
  "Expecting Rc or Rc+data16",
  "Expecting either Rc or Rc,[--Ra]",
  "Unexpected material after op-code",
  "Unexpected material after operands",
  "Unexpected material after operand Rc",
  "Unexpected material after [Ra],Rc",

  // Expressions
  "Expecting expression",
  "Expecting ')' in expression",
  "When strings are used in places expecting an integer, the string must be exactly 4 chars long",
  "Undefined symbol: %s",
  "Both operands to binary + may not be relative",
  "Operands to binary - are relative to different symbols",
  "The unary - operator requires operand to be an absolute value",
  "The ~ operator requires its operand to be an absolute value",
  "The %s operator requires operands to be absolute values",
  "Operands to %s must be positive",
  "Shift amount must be within 0..31",

  // The whole file
  "No legal instructions encountered",
  "Attempt to import a symbol which is also defined in this file",
  "Attempt to export a symbol which is not defined in this file: %s",
  "Call, jump, or branch has an absolute value as an operand",

  // Warnings
  "Instruction not on aligned address",
  "In SETLO, the data exceeds 16 bits in length",
  "In SETHI, the data appears to be in the form 0x1234 instead of 0x12340000 as expected",
  "Immediate value (%s) exceeds 16-bit limit.",
  "Relative branch offset (%s) exceeds 24-bit limit.",
] as const;

export type Message = (typeof MESSAGES)[number];

export interface Report extends Span {
  readonly severity: "error" | "warning";
  readonly message: Message;
  /** What stands in the message for "%s", or else empty. */
  readonly inserted: string;
  /**
   * The line as the assembler counts, from 1.  A CRLF counts twice, and a line
   * break that is a part of a token does not count.
   */
  readonly line: number;
  /** Exactly what the assembler writes to stderr, without the newline. */
  readonly text: string;
  /** For a syntax error: the token that is there instead. */
  readonly found?: Token;
  /** For an error in an expression: the operator that it is about. */
  readonly operator?: UnaryExpression | BinaryExpression;
  /** Not there for an illegal character on a line without a statement. */
  readonly statement?: Statement;
}

type Mutable<T> = { -readonly [K in keyof T]: T[K] };

/** A binary file has millions of these, so the text is only made if needed. */
class LineReport implements Report {
  operator?: Report["operator"];

  constructor(
    readonly severity: Report["severity"],
    readonly message: Message,
    readonly inserted: string,
    readonly line: number,
    readonly found: Token | undefined,
    public statement: Statement | undefined,
    public start: number,
    public end: number
  ) {}

  get text(): string {
    const prefix = this.severity === "error" ? "Error" : "Warning";
    const said = this.message.replace("%s", () => this.inserted);
    return `${prefix} on line ${this.line}: ${said}`;
  }
}

/** What the lexer needs, which goes over the reports of a number again. */
export interface ErrorReporter {
  readonly reports: Mutable<Report>[];
  error(message: Message, span: Span, inserted?: string): void;
}

/** Collects the reports, in the order in which the assembler prints them. */
export class Reporter {
  readonly reports: Mutable<Report>[] = [];
  errorsDetected = 0;
  /** The line and the statement that reports are about. */
  line = 1;
  statement: Statement | undefined;

  constructor(private readonly keepsReports = true) {}

  error(
    message: Message,
    span: Span,
    inserted = "",
    found?: Token
  ): Mutable<Report> {
    this.errorsDetected++;
    return this.add("error", message, span, inserted, found);
  }

  warning(message: Message, span: Span, inserted = ""): void {
    this.add("warning", message, span, inserted);
  }

  private add(
    severity: "error" | "warning",
    message: Message,
    { start, end }: Span,
    inserted: string,
    found?: Token
  ): Mutable<Report> {
    const { line, statement } = this;
    const report = new LineReport(
      ...([severity, message, inserted, line] as const),
      ...([found, statement, start, end] as const)
    );
    if (this.keepsReports) {
      this.reports.push(report);
    }
    return report;
  }
}

/** printf's "%08x" */
export function hexWord(value: number): string {
  return (value >>> 0).toString(16).padStart(8, "0");
}
