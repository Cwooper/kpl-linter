// Ported from lexer.cc of the KPL Compiler.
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

import { g, resetState } from "./state";
import {
  lexicalError,
  programLogicError,
  reportUnopenedFile,
} from "./reporting";
import { NULL, Op } from "./symbols";

export interface Token {
  readonly type: Op;
  /** The name, string, or number; a keyword as a word, and else NULL. */
  readonly value: string | number;
  /**
   * File, line, and column packed into 32 bits, FFLLLLPP.  The compiler
   * treats two errors with equal positions as one, and both the line and
   * the column saturate, so this is kept exactly.
   */
  readonly tokenPos: number;
  /** Byte offsets into the file; not in the C++. */
  readonly start: number;
  readonly end: number;
}

export interface SourceFile {
  readonly name: string;
  /** One character per byte, since the compiler reads bytes. */
  readonly bytes: string;
}

const MAX_STR_LEN = 2000;
const MAX_INPUT_FILES = 255;
const MAX_LINE = 65535;
const MAX_CHAR_POS = 255;

const EOF = -1;
const NEWLINE = 10;
const code = (s: string) => s.charCodeAt(0);

const KEYWORDS = new Map<string, Op>([
  ["=", Op.EQUAL],
  ["alloc", Op.ALLOC],
  ["anyType", Op.ANY_TYPE],
  ["array", Op.ARRAY],
  ["arraySize", Op.ARRAY_SIZE],
  ["asInteger", Op.AS_INTEGER],
  ["asPtrTo", Op.AS_PTR_TO],
  ["behavior", Op.BEHAVIOR],
  ["bool", Op.BOOL],
  ["break", Op.BREAK],
  ["by", Op.BY],
  ["case", Op.CASE],
  ["catch", Op.CATCH],
  ["char", Op.CHAR],
  ["class", Op.CLASS],
  ["code", Op.CODE],
  ["const", Op.CONST],
  ["continue", Op.CONTINUE],
  ["debug", Op.DEBUG],
  ["default", Op.DEFAULT],
  ["do", Op.DO],
  ["double", Op.DOUBLE],
  ["else", Op.ELSE],
  ["elseIf", Op.ELSE_IF],
  ["endBehavior", Op.END_BEHAVIOR],
  ["endClass", Op.END_CLASS],
  ["endCode", Op.END_CODE],
  ["endFor", Op.END_FOR],
  ["endFunction", Op.END_FUNCTION],
  ["endHeader", Op.END_HEADER],
  ["endIf", Op.END_IF],
  ["endInterface", Op.END_INTERFACE],
  ["endMethod", Op.END_METHOD],
  ["endRecord", Op.END_RECORD],
  ["endSwitch", Op.END_SWITCH],
  ["endTry", Op.END_TRY],
  ["endWhile", Op.END_WHILE],
  ["enum", Op.ENUM],
  ["errors", Op.ERRORS],
  ["extends", Op.EXTENDS],
  ["external", Op.EXTERNAL],
  ["false", Op.FALSE],
  ["fields", Op.FIELDS],
  ["for", Op.FOR],
  ["free", Op.FREE],
  ["function", Op.FUNCTION],
  ["functions", Op.FUNCTIONS],
  ["header", Op.HEADER],
  ["if", Op.IF],
  ["implements", Op.IMPLEMENTS],
  ["infix", Op.INFIX],
  ["int", Op.INT],
  ["interface", Op.INTERFACE],
  ["isInstanceOf", Op.IS_INSTANCE_OF],
  ["isKindOf", Op.IS_KIND_OF],
  ["messages", Op.MESSAGES],
  ["method", Op.METHOD],
  ["methods", Op.METHODS],
  ["new", Op.NEW],
  ["null", Op.NULL_KEYWORD],
  ["of", Op.OF],
  ["prefix", Op.PREFIX],
  ["ptr", Op.PTR],
  ["record", Op.RECORD],
  ["renaming", Op.RENAMING],
  ["return", Op.RETURN],
  ["returns", Op.RETURNS],
  ["self", Op.SELF],
  ["sizeOf", Op.SIZE_OF],
  ["super", Op.SUPER],
  ["superclass", Op.SUPER_CLASS],
  ["switch", Op.SWITCH],
  ["throw", Op.THROW],
  ["to", Op.TO],
  ["true", Op.TRUE],
  ["try", Op.TRY],
  ["type", Op.TYPE],
  ["typeOfNull", Op.TYPE_OF_NULL],
  ["until", Op.UNTIL],
  ["uses", Op.USES],
  ["var", Op.VAR],
  ["void", Op.VOID],
  ["while", Op.WHILE],
]);

export const keywords: readonly string[] = [...KEYWORDS.keys()].filter(
  (word) => word !== "="
);

const PUNCTUATION = new Map<number, Op>([
  [code("("), Op.L_PAREN],
  [code(")"), Op.R_PAREN],
  [code("{"), Op.L_BRACE],
  [code("}"), Op.R_BRACE],
  [code("["), Op.L_BRACK],
  [code("]"), Op.R_BRACK],
  [code(","), Op.COMMA],
  [code("."), Op.PERIOD],
  [code(":"), Op.COLON],
  [code(";"), Op.SEMI_COLON],
]);

const OP_CHARS = new Set("+-*/\\!@#$%^&~`|?<>=".split("").map(code));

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

let bytes = "";
let offset = 0;
let fileIndex = -1;
let line = 1;
let charPos = 0;
let posOfNextToken = 0;
let startOfNextToken = 0;
/** Where the token ends, if not where the scanner is. */
let endOfNextToken: number | undefined;
let currentTokenValue: string | number = NULL;

/** Opens a file and fills the 5 token look-ahead buffer. */
export function initScanner(
  name: string,
  text: string | undefined,
  usedAt: Token = NULL
): boolean {
  line = 1;
  charPos = 0;
  fileIndex = g.files.length - 1;
  posOfNextToken = createTokenPos();
  g.eofCount = 0;
  if (text === undefined) {
    reportUnopenedFile(name, usedAt);
    const eof = {
      type: Op.EOF,
      value: 0,
      tokenPos: posOfNextToken,
      start: 0,
      end: 0,
    };
    g.tokenMinusOne = g.token = g.token2 = eof;
    g.token3 = g.token4 = g.token5 = eof;
    return false;
  }
  const colon = {
    type: Op.COLON,
    value: 0,
    tokenPos: posOfNextToken,
    start: 0,
    end: 0,
  };
  g.token = g.token2 = g.token3 = g.token4 = colon;
  if (g.files.length >= MAX_INPUT_FILES) {
    programLogicError("Maximum number of input files exceeded");
  }
  bytes = toBytes(text);
  offset = 0;
  g.lexicalErrors = 0;
  fileIndex = g.files.length;
  g.files.push({ name, bytes });
  g.token5 = nextToken();
  g.token4 = g.token5;
  scan();
  scan();
  scan();
  scan();
  return true;
}

/** All the tokens of a text, without the EOF.  Starts a new CompilerState. */
export function tokenize(name: string, text: string): Token[] {
  resetState();
  initScanner(name, text);
  const tokens: Token[] = [];
  while (g.token.type !== Op.EOF) {
    tokens.push(g.token);
    scan();
  }
  return tokens;
}

/** At EOF, all the tokens will be EOF. */
export function scan(): void {
  g.tokenMinusOne = g.token;
  g.token = g.token2;
  g.token2 = g.token3;
  g.token3 = g.token4;
  g.token4 = g.token5;
  if (g.token5.type !== Op.EOF) {
    g.token5 = nextToken();
  } else {
    g.eofCount++;
    if (g.eofCount > 10) {
      programLogicError("Parser is looping on EOF");
    }
  }
}

// The parser asks through functions because TypeScript would otherwise assume
// that "g.token.type" is unchanged by a call to "scan".
export function tokenType(): Op {
  return g.token.type;
}

export function token2Type(): Op {
  return g.token2.type;
}

export function token3Type(): Op {
  return g.token3.type;
}

function nextToken(): Token {
  currentTokenValue = NULL;
  endOfNextToken = undefined;
  const type = getToken();
  return {
    type,
    value: currentTokenValue,
    tokenPos: posOfNextToken,
    start: startOfNextToken,
    end: endOfNextToken ?? offset,
  };
}

/** Scans the next token, returns its type, and sets "currentTokenValue". */
function getToken(): Op {
  for (;;) {
    startOfNextToken = offset;
    let ch = getNextChar();
    if (ch === EOF) {
      unGetChar(ch);
      posOfNextToken = createTokenPos();
      return Op.EOF;
    } else if (ch === NEWLINE) {
      incrLineNumber();
      continue;
    } else if (ch === 32 || ch === 9) {
      continue;
    }

    posOfNextToken = createTokenPos();

    if (isAlpha(ch)) {
      const from = offset - 1;
      while (isAlpha(ch) || isDigit(ch) || ch === 95) {
        ch = getNextChar();
      }
      unGetChar(ch);
      const name = bytes.slice(from, Math.min(offset, from + MAX_STR_LEN));
      currentTokenValue = name;
      if (offset - from > MAX_STR_LEN) {
        lexError("Identifier exceeds maximum allowable length");
      }
      return tokenTypeOf(name, Op.ID);
    } else if (ch === 34) {
      return scanString();
    } else if (OP_CHARS.has(ch)) {
      const from = offset - 1;
      const ch2 = getNextChar();
      if (ch === 45 && ch2 === 45) {
        if (!skipLineComment()) {
          return Op.EOF;
        }
        continue;
      } else if (ch === 47 && ch2 === 42) {
        if (!skipBlockComment()) {
          return Op.EOF;
        }
        continue;
      }
      ch = ch2;
      while (OP_CHARS.has(ch)) {
        ch = getNextChar();
      }
      unGetChar(ch);
      const name = bytes.slice(from, Math.min(offset, from + MAX_STR_LEN));
      currentTokenValue = name;
      if (offset - from > MAX_STR_LEN) {
        lexError("Operator exceeds maximum allowable length");
      }
      return tokenTypeOf(name, Op.OPERATOR);
    } else if (ch === 39) {
      return scanCharConst();
    } else if (isDigit(ch)) {
      return scanNumber(ch);
    }

    const punctuation = PUNCTUATION.get(ch);
    if (punctuation !== undefined) {
      return punctuation;
    }
    if (ch >= 32 && ch <= 126) {
      lexError(`Illegal character '${String.fromCharCode(ch)}' ignored`);
    } else {
      lexError(`Illegal character ${hex(ch)} ignored`);
    }
  }
}

/**
 * The type the string table holds for this name.  The table is shared by
 * names, operators, and string constants, so an operator whose characters
 * appeared earlier as a string constant is scanned as an ID.
 */
function tokenTypeOf(name: string, newType: Op): Op {
  return KEYWORDS.get(name) ?? internedType(name, newType);
}

function internedType(name: string, newType: Op): Op {
  const type = g.internedTypes.get(name);
  if (type !== undefined) {
    return type;
  }
  // Only operators can be mistaken for something else.
  if (newType === Op.OPERATOR) {
    g.internedTypes.set(name, newType);
  }
  return newType;
}

function scanString(): Op {
  let value = "";
  let lengthError = false;
  const add = (ch: number) => {
    if (value.length >= MAX_STR_LEN) {
      lengthError = true;
    } else {
      value += String.fromCharCode(ch);
    }
  };
  for (;;) {
    const ch = getNextChar();
    if (ch === 34) {
      break;
    } else if (ch === NEWLINE) {
      incrLineNumber();
      add(ch);
    } else if (ch === EOF) {
      lexError("End-of-file encountered within a string");
      unGetChar(ch);
      break;
    } else if (ch < 32 || ch > 126) {
      lexError(`Illegal character ${hex(ch)} in string ignored`);
    } else {
      add(ch === 92 ? scanEscape() : ch);
    }
  }
  currentTokenValue = value;
  if (OP_CHARS.has(value.charCodeAt(0)) && !BUILT_IN_OPERATORS.has(value)) {
    if (!g.internedTypes.has(value)) {
      g.internedTypes.set(value, Op.ID);
    }
  }
  if (lengthError) {
    lexError("Maximum string length exceeded");
  }
  return Op.STRING_CONST;
}

/** Operators that are in the string table before any file is read. */
const BUILT_IN_OPERATORS = new Set(
  "+ - * / % | ^ & || && == != < <= > >= << >> >>>".split(" ")
);

/** Returns false at EOF. */
function skipLineComment(): boolean {
  for (;;) {
    const ch = getNextChar();
    if (ch === EOF) {
      lexError("End-of-file encountered within a -- comment");
      unGetChar(ch);
      return false;
    } else if (ch === NEWLINE) {
      incrLineNumber();
      return true;
    }
  }
}

/** Block comments nest.  Returns false at EOF. */
function skipBlockComment(): boolean {
  let ch2 = 32;
  let depth = 1;
  for (;;) {
    let ch = ch2;
    ch2 = getNextChar();
    if (ch2 === EOF) {
      lexError("End-of-file encountered within a /* comment");
      unGetChar(ch2);
      return false;
    } else if (ch2 === NEWLINE) {
      incrLineNumber();
    }
    if (ch === 47 && ch2 === 42) {
      depth++;
      ch = 32;
      ch2 = 32;
    }
    if (ch === 42 && ch2 === 47) {
      if (depth <= 1) {
        return true;
      }
      depth--;
      ch2 = 32;
    }
  }
}

function scanCharConst(): Op {
  currentTokenValue = 63; // '?'
  let ch = getNextChar();
  if (ch === EOF) {
    lexError("End-of-file encountered within a char constant");
    unGetChar(ch);
    return Op.EOF;
  } else if (ch === NEWLINE) {
    // The line break is not a part of the token, though the scanner is past it.
    endOfNextToken = offset - 1;
    lexError("End-of-line encountered within a char constant");
    incrLineNumber();
    return Op.CHAR_CONST;
  }
  if (ch === 92) {
    ch = scanEscape();
  }
  currentTokenValue = ch;
  ch = getNextChar();
  if (ch !== 39) {
    unGetChar(ch);
    if (bytes.charCodeAt(offset - 1) === NEWLINE) {
      endOfNextToken = offset - 1;
    }
    lexError("Expecting closing quote in character constant");
  }
  return Op.CHAR_CONST;
}

function scanNumber(ch: number): Op {
  if (ch === 48) {
    const ch2 = getNextChar();
    if (ch2 === 120) {
      return scanHex();
    }
    unGetChar(ch2);
  }

  let intVal = 0;
  let intOverflow = false;
  let realOverflow = false;
  let realValue = 0;
  while (isDigit(ch)) {
    // This is the C++ test for overflow; it misses some, such as 4294967297.
    const t = (Math.imul(intVal, 10) + (ch - 48)) | 0;
    if (t < intVal) {
      intOverflow = true;
    }
    intVal = t;
    realValue = realValue * 10 + (ch - 48);
    if (realValue > Number.MAX_VALUE) {
      realOverflow = true;
    }
    ch = getNextChar();
  }

  if (ch !== 46 && ch !== 101 && ch !== 69) {
    unGetChar(ch);
    if (intOverflow) {
      lexError(
        "Integer out of range (0..2147483647); use 0x80000000 for -2147483648"
      );
      intVal = 0;
    }
    currentTokenValue = intVal;
    return Op.INT_CONST;
  }

  if (ch === 46) {
    ch = getNextChar();
    if (!isDigit(ch)) {
      lexError("At least one digit is required after decimal point");
    }
    let exp = 1;
    while (isDigit(ch)) {
      exp *= 10;
      realValue += (ch - 48) / exp;
      ch = getNextChar();
    }
  }
  intVal = 0;
  let sign = 1;
  if (ch === 101 || ch === 69) {
    ch = getNextChar();
    if (ch === 43) {
      ch = getNextChar();
    } else if (ch === 45) {
      ch = getNextChar();
      sign = -1;
    }
    if (!isDigit(ch)) {
      lexError("Expecting exponent numerals");
    } else {
      // As in the C++, an overflow in the digits before the '.' is forgotten.
      intOverflow = false;
      while (isDigit(ch)) {
        const t = (Math.imul(intVal, 10) + (ch - 48)) | 0;
        if (t < intVal) {
          intOverflow = true;
        }
        intVal = t;
        ch = getNextChar();
      }
      if (intOverflow) {
        lexError("Exponent is out of range");
        intVal = 0;
      }
    }
  }
  unGetChar(ch);
  realValue *= raisedToThePower(sign * intVal);
  if (realValue > Number.MAX_VALUE) {
    realOverflow = true;
  }
  currentTokenValue = realValue;
  if (realOverflow) {
    lexError("Real number is out of range");
    currentTokenValue = 0;
  }
  return Op.DOUBLE_CONST;
}

function scanHex(): Op {
  let ch = getNextChar();
  if (hexCharToInt(ch) < 0) {
    lexError("Must have a hex digit after 0x");
  }
  let numDigits = 0;
  let intVal = 0;
  while (hexCharToInt(ch) >= 0) {
    intVal = ((intVal << 4) + hexCharToInt(ch)) | 0;
    numDigits++;
    ch = getNextChar();
  }
  unGetChar(ch);
  if (numDigits > 8) {
    lexError("Hex constants must be 8 or fewer digits");
    intVal = 0;
  }
  currentTokenValue = intVal;
  return Op.INT_CONST;
}

/** Reads the rest of an escape; returns '?' after reporting a problem. */
function scanEscape(): number {
  const PROBLEM = 63;
  const ch2 = getNextChar();
  if (ch2 === NEWLINE) {
    lexError("End-of-line encountered after a \\ escape", offset - 1);
    incrLineNumber();
    return PROBLEM;
  }
  if (ch2 === EOF) {
    lexError("End-of-file encountered after a \\ escape");
    unGetChar(ch2);
    return PROBLEM;
  }
  const simple = ESCAPES.get(ch2);
  if (simple !== undefined) {
    return simple;
  }
  if (ch2 !== 120) {
    lexError(
      "Illegal escape (only \\0, \\a, \\b, \\t, \\n, \\v, \\f, \\r, \\\", \\', \\\\, and \\xHH allowed)"
    );
    return PROBLEM;
  }
  let value = 0;
  for (const message of [
    "Must have a hex digit after \\x",
    "Must have two hex digits after \\x",
  ]) {
    const ch = getNextChar();
    if (ch === NEWLINE) {
      lexError("End-of-line encountered after a \\x escape", offset - 1);
      incrLineNumber();
      return PROBLEM;
    }
    if (ch === EOF) {
      lexError("End-of-file encountered after a \\x escape");
      unGetChar(ch);
      return PROBLEM;
    }
    const digit = hexCharToInt(ch);
    if (digit < 0) {
      lexError(message);
      return PROBLEM;
    }
    value = (value << 4) + digit;
  }
  return value;
}

function lexError(message: string, end = endOfNextToken ?? offset): void {
  lexicalError(message, line, {
    type: Op.NONE,
    value: 0,
    tokenPos: createTokenPos(),
    start: startOfNextToken,
    end: Math.max(end, startOfNextToken + 1),
  });
}

function isAlpha(ch: number): boolean {
  return (ch >= 97 && ch <= 122) || (ch >= 65 && ch <= 90);
}

function isDigit(ch: number): boolean {
  return ch >= 48 && ch <= 57;
}

function hexCharToInt(ch: number): number {
  if (isDigit(ch)) {
    return ch - 48;
  } else if (ch >= 97 && ch <= 102) {
    return ch - 97 + 10;
  } else if (ch >= 65 && ch <= 70) {
    return ch - 65 + 10;
  }
  return -1;
}

function hex(ch: number): string {
  return "0x" + ch.toString(16).padStart(2, "0");
}

/**
 * 10**i by repeated multiplication, as in the C++, for the same rounding.
 * Past 400 steps the result can no longer change.
 */
function raisedToThePower(i: number): number {
  let d = 1;
  for (let n = Math.min(i, 400); n > 0; n--) {
    d *= 10;
  }
  for (let n = Math.max(i, -400); n < 0; n++) {
    d /= 10;
  }
  return d;
}

function createTokenPos(): number {
  return ((fileIndex & 0xff) << 24) | ((line & 0xffff) << 8) | (charPos & 0xff);
}

export function extractLineNumber(token: Token): number {
  const i = (token.tokenPos & 0x00ffff00) >> 8;
  return i >= MAX_LINE ? -1 : i;
}

export function extractFileIndex(token: Token): number {
  return (token.tokenPos >> 24) & 0xff;
}

function incrLineNumber(): void {
  line = Math.min(line + 1, MAX_LINE);
  charPos = 0;
}

function getNextChar(): number {
  charPos = Math.min(charPos + 1, MAX_CHAR_POS);
  if (offset >= bytes.length) {
    return EOF;
  }
  return bytes.charCodeAt(offset++);
}

function unGetChar(ch: number): void {
  if (charPos < MAX_CHAR_POS) {
    charPos--;
  }
  if (ch !== EOF) {
    offset--;
  }
}

function toBytes(text: string): string {
  return /^[\x00-\x7f]*$/.test(text)
    ? text
    : Buffer.from(text, "utf8").toString("latin1");
}
