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

import {
  FLOAT_REGISTERS,
  Operation,
  OPERATIONS,
  REGISTERS,
} from "./operations";
import { ErrorReporter, Message, Reporter, Span } from "./reporting";

const PUNCTUATION = [
  ...["=", ",", "[", "]", ":", "(", ")", "+", "++", "-", "--", "*", "/", "%"],
  ...["<<", ">>", ">>>", "&", "|", "^", "~"],
] as const;

export type TokenKind =
  | "name"
  | "operation"
  /** "r0" to "r15" */
  | "register"
  /** "f0" to "f15" */
  | "floatRegister"
  /** ".absolute", which the assembler keeps for itself. */
  | "reserved"
  | "integer"
  | "real"
  | "string"
  | "endOfLine"
  | "endOfFile"
  | (typeof PUNCTUATION)[number];

export interface Token extends Span {
  readonly kind: TokenKind;
  /** The word, or what a string stands for, with a character for each byte. */
  readonly text: string;
  /** Of an integer or a real number. */
  readonly value: number;
  /** Of an op-code. */
  readonly operation: Operation | undefined;
}

const MAX_STR_LEN = 200;
const EOF = -1;
const NL = 10;
const CR = 13;
/** What stands in a string for an escape that is not valid: '?' */
const PROBLEM = 63;
const code = (s: string) => s.charCodeAt(0);

interface Word {
  readonly kind: TokenKind;
  readonly operation?: Operation;
}

const WORDS = new Map<string, Word>([
  [".absolute", { kind: "reserved" }],
  ...REGISTERS.map((name): [string, Word] => [name, { kind: "register" }]),
  ...FLOAT_REGISTERS.map((name): [string, Word] => [
    name,
    { kind: "floatRegister" },
  ]),
  ...[...OPERATIONS].map(([name, operation]): [string, Word] => [
    name,
    { kind: "operation", operation },
  ]),
]);

/** By their code; the longer ones are put together from these. */
const SINGLE = new Map(
  PUNCTUATION.filter((text) => text.length === 1).map((text) => [
    code(text),
    text,
  ])
);

const ESCAPES = new Map<number, number>([
  [code("0"), 0],
  [code("a"), 7],
  [code("b"), 8],
  [code("t"), 9],
  [code("n"), 10],
  [code("v"), 11],
  [code("f"), 12],
  [code("r"), 13],
  [code('"'), code('"')],
  [code("'"), code("'")],
  [code("\\"), code("\\")],
]);

export class Lexer {
  /** One character per byte, since the assembler reads bytes. */
  readonly bytes: string;
  /** Each from its "!" up to the end of the line. */
  readonly comments: Span[] = [];
  private offset = 0;

  /**
   * With "keepLines" a line break is never a part of a token with an error.
   * The assembler drops one after a quote or a "\x", and so the next line is a
   * part of the statement.
   */
  constructor(
    text: string,
    private readonly reporter: ErrorReporter,
    private readonly keepLines: boolean
  ) {
    this.bytes = toBytes(text);
  }

  /** The next token; at the end of the file, the same one again and again. */
  next(): Token {
    for (;;) {
      const start = this.offset;
      const ch = this.read();
      if (ch === 32 || ch === 9) {
        continue;
      } else if (isWordStart(ch)) {
        return this.word(start);
      } else if (ch === EOF) {
        return this.token("endOfFile", start);
      } else if (ch === NL || ch === CR) {
        return this.token("endOfLine", start);
      } else if (ch === 33) {
        this.comment(start);
        continue;
      } else if (isDigit(ch)) {
        return this.number(start, ch);
      } else if (ch === 34) {
        return this.string(start);
      } else if (ch === 39) {
        return this.character(start);
      }

      const symbol = SINGLE.get(ch);
      if (symbol === "+" && this.skip(ch)) {
        return this.token("++", start);
      } else if (symbol === "-" && this.skip(ch)) {
        return this.token("--", start);
      } else if (symbol !== undefined) {
        return this.token(symbol, start);
      }

      const char = String.fromCharCode(ch);
      if (char === "<" || char === ">") {
        if (!this.skip(ch)) {
          this.error("A lone %s is not a valid token", start, char);
          continue;
        } else if (char === "<") {
          return this.token("<<", start);
        }
        return this.token(this.skip(ch) ? ">>>" : ">>", start);
      }
      this.illegalCharacter(
        "Illegal character %s ignored",
        ch >= 32 && ch <= 126 ? `'${char}'` : hexByte(ch)
      );
    }
  }

  private token(
    kind: TokenKind,
    start: number,
    text = "",
    value = 0,
    operation?: Operation
  ): Token {
    return { kind, start, end: this.offset, text, value, operation };
  }

  private word(start: number): Token {
    const { bytes } = this;
    let end = this.offset;
    while (isWordPart(bytes.charCodeAt(end))) {
      end++;
    }
    this.offset = end;
    const text = bytes.slice(start, Math.min(end, start + MAX_STR_LEN));
    const word = WORDS.get(text);
    if (!word && bytes.slice(start, end).includes(".")) {
      this.error("Unexpected period within identifier", start);
    }
    if (end - start > MAX_STR_LEN) {
      this.error("Maximum string length exceeded", start);
    }
    return this.token(word?.kind ?? "name", start, text, 0, word?.operation);
  }

  private comment(start: number): void {
    let ch: number;
    do {
      ch = this.read();
    } while (ch !== NL && ch !== CR && ch !== EOF);
    this.unread(ch);
    this.comments.push({ start, end: this.offset });
    if (ch === EOF) {
      this.error("End-of-file encountered within a comment", start);
    }
  }

  private string(start: number): Token {
    let text = "";
    let tooLong = false;
    for (;;) {
      let ch = this.read();
      if (ch === 34) {
        break;
      } else if (ch === NL || ch === CR || ch === EOF) {
        this.unread(ch);
        if (ch === EOF) {
          this.error("EOF encountered within a string", start);
        } else {
          this.error(
            "End-of-line (%s) encountered within a string",
            start,
            nameOfBreak(ch)
          );
        }
        break;
      } else if (ch < 32 || ch > 126) {
        this.illegalCharacter(
          "Illegal character %s in string ignored",
          hexByte(ch)
        );
        continue;
      } else if (ch === 92) {
        ch = this.escape();
      }
      if (text.length < MAX_STR_LEN) {
        text += String.fromCharCode(ch);
      } else {
        tooLong = true;
      }
    }
    if (tooLong) {
      this.error("Maximum string length exceeded", start);
    }
    return this.token("string", start, text);
  }

  private character(start: number): Token {
    let value = this.read();
    if (value === 92) {
      value = this.escape();
    } else if (this.keepLines && (value === NL || value === CR)) {
      // A quote on the next line would make this a valid constant.
      if (this.bytes.charCodeAt(this.offset) !== 39) {
        this.unread(value);
      }
    }
    if (!this.skip(39)) {
      this.error("Expecting closing quote in character constant", start);
    }
    return this.token("integer", start, "", value);
  }

  /** Reads the rest of an escape; returns '?' after reporting a problem. */
  private escape(): number {
    const start = this.offset - 1;
    const ch = this.read();
    if (ch === NL || ch === CR) {
      this.unread(ch);
      this.error(
        "End-of-line (%s) encountered after a \\ escape",
        start,
        nameOfBreak(ch)
      );
      return PROBLEM;
    } else if (ch === EOF) {
      this.error("End-of-file encountered after a \\ escape", start);
      return PROBLEM;
    }
    const simple = ESCAPES.get(ch);
    if (simple !== undefined) {
      return simple;
    } else if (ch !== 120) {
      this.error(
        "Illegal escape (only \\0, \\a, \\b, \\t, \\n, \\v, \\f, \\r, \\\", \\', \\\\, and \\xHH allowed)",
        start
      );
      return PROBLEM;
    }
    let value = 0;
    for (const message of [
      "Must have a hex digit after \\x",
      "Must have two hex digits after \\x",
    ] as const) {
      const ch = this.read();
      if (ch === NL || ch === CR) {
        this.unread(ch);
        this.error(
          "End-of-line (%s) encountered after a \\x escape",
          start,
          nameOfBreak(ch)
        );
        if (!this.keepLines) {
          this.read();
        }
        return PROBLEM;
      } else if (ch === EOF) {
        this.error("End-of-file encountered after a \\x escape", start);
        return PROBLEM;
      }
      const digit = hexDigit(ch);
      if (digit < 0) {
        this.error(message, start);
        return PROBLEM;
      }
      value = (value << 4) + digit;
    }
    return value;
  }

  private number(start: number, first: number): Token {
    const { reports } = this.reporter;
    const reportsBefore = reports.length;
    const token =
      first === 48 && this.skip(120)
        ? this.hexNumber(start)
        : this.decimalNumber(start, first);
    // They are made before the whole number has been read.
    for (let i = reportsBefore; i < reports.length; i++) {
      reports[i].end = token.end;
    }
    return token;
  }

  private hexNumber(start: number): Token {
    let ch = this.read();
    if (hexDigit(ch) < 0) {
      this.error("Must have a hex digit after 0x", start);
    }
    let value = 0;
    let digits = 0;
    while (hexDigit(ch) >= 0) {
      value = (value << 4) | hexDigit(ch);
      digits++;
      ch = this.read();
    }
    this.unread(ch);
    if (digits > 8) {
      this.error("Hex constants must be 8 or fewer digits", start);
      value = 0;
    }
    return this.token("integer", start, "", value);
  }

  private decimalNumber(start: number, ch: number): Token {
    let integer = 0;
    let real = 0;
    let isTooLarge = false;
    while (isDigit(ch)) {
      const next = appendDigit(integer, ch);
      if (next < integer) {
        isTooLarge = true;
      }
      integer = next;
      real = real * 10 + (ch - 48);
      ch = this.read();
    }
    if (ch !== 46 && ch !== 101 && ch !== 69) {
      this.unread(ch);
      if (isTooLarge) {
        this.error(
          "Integer out of range (0..2147483647); use 0x80000000 for -2147483648",
          start
        );
        integer = 0;
      }
      return this.token("integer", start, "", integer);
    }

    let isOutOfRange = real > Number.MAX_VALUE;
    if (ch === 46) {
      ch = this.read();
      if (!isDigit(ch)) {
        this.error("At least one digit is required after decimal", start);
      }
      for (let scale = 10; isDigit(ch); scale *= 10) {
        real += (ch - 48) / scale;
        ch = this.read();
      }
    }
    if (ch === 101 || ch === 69) {
      ch = this.read();
      const sign = ch === 45 ? -1 : 1;
      if (ch === 43 || ch === 45) {
        ch = this.read();
      }
      let exponent = 0;
      let isTooLarge = false;
      if (!isDigit(ch)) {
        this.error("Expecting exponent numerals", start);
      }
      while (isDigit(ch)) {
        const next = appendDigit(exponent, ch);
        if (next < exponent) {
          isTooLarge = true;
        }
        exponent = next;
        ch = this.read();
      }
      if (isTooLarge) {
        this.error("Exponent is out of range", start);
        exponent = 0;
      }
      // Unlike "**", a literal is rounded as well as pow() in C is.
      real *= Number(`1e${Math.imul(sign, exponent)}`);
    }
    this.unread(ch);
    isOutOfRange ||= real > Number.MAX_VALUE;
    if (isOutOfRange) {
      this.error("Real number is out of range", start);
      real = 0;
    }
    return this.token("real", start, "", real);
  }

  /** An error from an offset to where the lexer is. */
  private error(message: Message, start: number, inserted?: string): void {
    // Errors are about bytes, but the span has all of a character.
    let end = this.offset;
    while (isContinuation(this.bytes.charCodeAt(end))) {
      end++;
    }
    this.reporter.error(message, { start, end }, inserted);
  }

  /** About the byte just read. */
  private illegalCharacter(message: Message, inserted: string): void {
    let start = this.offset - 1;
    while (isContinuation(this.bytes.charCodeAt(start))) {
      start--;
    }
    this.error(message, start, inserted);
  }

  private read(): number {
    return this.offset < this.bytes.length
      ? this.bytes.charCodeAt(this.offset++)
      : EOF;
  }

  private unread(ch: number): void {
    if (ch !== EOF) {
      this.offset--;
    }
  }

  /** Reads a character if it is the one given. */
  private skip(ch: number): boolean {
    if (this.bytes.charCodeAt(this.offset) !== ch) {
      return false;
    }
    this.offset++;
    return true;
  }
}

/**
 * The tokens and comments of a text, for tools that need the layout.  The last
 * token is the "endOfFile".  Errors are left out.
 */
export function tokenize(text: string): {
  readonly tokens: readonly Token[];
  readonly comments: readonly Span[];
} {
  const lexer = new Lexer(text, new Reporter(false), true);
  const tokens = [lexer.next()];
  while (tokens[tokens.length - 1].kind !== "endOfFile") {
    tokens.push(lexer.next());
  }
  return { tokens, comments: lexer.comments };
}

// With NaN, which charCodeAt gives past the end, these are all false.

function isWordStart(ch: number): boolean {
  return (
    (ch >= 97 && ch <= 122) || (ch >= 65 && ch <= 90) || ch === 95 || ch === 46
  );
}

function isWordPart(ch: number): boolean {
  return isWordStart(ch) || isDigit(ch);
}

function isDigit(ch: number): boolean {
  return ch >= 48 && ch <= 57;
}

/** Whether a byte is inside of a UTF-8 character. */
function isContinuation(ch: number): boolean {
  return ch >= 0x80 && ch < 0xc0;
}

function hexDigit(ch: number): number {
  if (isDigit(ch)) {
    return ch - 48;
  } else if (ch >= 97 && ch <= 102) {
    return ch - 97 + 10;
  } else if (ch >= 65 && ch <= 70) {
    return ch - 65 + 10;
  }
  return -1;
}

/**
 * In 32 bits.  The assembler takes a result below "value" for an overflow, which
 * misses some, such as 5000000000.
 */
function appendDigit(value: number, digit: number): number {
  return (Math.imul(value, 10) + (digit - 48)) | 0;
}

function hexByte(ch: number): string {
  return "0x" + ch.toString(16).padStart(2, "0");
}

function nameOfBreak(ch: number): string {
  return ch === NL ? "NL" : "CR";
}

function toBytes(text: string): string {
  return /^[\x00-\x7f]*$/.test(text)
    ? text
    : Buffer.from(text, "utf8").toString("latin1");
}
