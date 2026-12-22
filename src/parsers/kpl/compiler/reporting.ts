// Ported from main.cc and printAst.cc of the KPL Compiler.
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

import {
  ArrayType,
  AstNode,
  FunctionType,
  IntConst,
  NamedType,
  PtrType,
  RecordType,
  Type,
  TypeDef,
  TypeParm,
} from "./ast";
import { extractFileIndex, extractLineNumber, Token } from "./lexer";
import { g } from "./state";
import { NULL, Op } from "./symbols";

// Skipping more tokens than this to recover from a syntax error is reported.
const TOKEN_SKIP_COUNT = 1;

export type ReportKind =
  | "lexical"
  | "syntax"
  | "error"
  /** A bug in the compiler, or a limit it does not handle. */
  | "logic"
  /** Extra information about the error before it. */
  | "detail"
  | "type"
  | "skipping"
  | "tooMany";

export interface Report {
  readonly kind: ReportKind;
  readonly message: string;
  readonly token: Token;
  /** For "type": the type being shown. */
  readonly type?: Type;
  /** For an error at a constant: where its name is used. */
  readonly usedAt?: Token;
  /** Exactly what the compiler writes to stderr, without the newline. */
  readonly text: string;
}

/** Thrown where the C++ calls exit(). */
export class CompilerStopped extends Error {}

export function terminateCompiler(): never {
  throw new CompilerStopped();
}

function report(
  kind: ReportKind,
  token: Token,
  message: string,
  text: string,
  extra: Pick<Report, "type" | "usedAt"> = {}
): void {
  g.reports.push({ kind, token, message, text, ...extra });
}

function position(token: Token): string {
  return `${fileName(token)}:${extractLineNumber(token)}:`;
}

function fileName(token: Token): string {
  return g.files[extractFileIndex(token)]?.name ?? "(null)";
}

/** An error about a node.  The compiler carries on. */
export function error(node: AstNode, message: string): void {
  g.errorsDetected++;
  doMessage("error", node.tokn, "*****  ERROR", message, {
    usedAt: node.usedAt ?? undefined,
  });
}

/** Additional information after an "error". */
export function error2(node: AstNode, message: string): void {
  doMessage("detail", node.tokn, "            ", message);
}

export function syntaxError(message: string): void {
  syntaxErrorWithToken(g.token, message);
}

export function syntaxErrorWithToken(token: Token, message: string): void {
  if (token.tokenPos !== g.tokenPosOfLastError) {
    g.errorsDetected++;
    doMessage("syntax", token, "*****  SYNTAX ERROR", message);
  }
  g.tokenPosOfLastError = token.tokenPos;
}

export function lexicalError(
  message: string,
  line: number,
  token: Token
): void {
  g.errorsDetected++;
  g.lexicalErrors++;
  const isBadCharacter = /^Illegal character/.test(message);
  if (isBadCharacter && g.lexicalErrors > g.maxLexicalErrors) {
    return;
  }
  const file = g.files[g.files.length - 1].name;
  const where = line >= 65535 ? "<line number not available>" : line;
  report(
    "lexical",
    token,
    message,
    `${file}:${where}: *****  LEXICAL ERROR: ${message}`
  );
}

export function reportUnopenedFile(name: string, usedAt: Token): void {
  const message = "File could not be opened for reading";
  report(
    "lexical",
    usedAt,
    message,
    `${name}:0: *****  LEXICAL ERROR: ${message}`
  );
  g.errorsDetected++;
}

export function programLogicError(message: string): never {
  const stars = "*".repeat(68);
  // Once all is parsed, "g.token" is at the end of the last file.
  const node = g.parsing ? NULL : g.currentNode ?? g.currentHeader;
  report(
    "logic",
    node?.tokn ?? g.token,
    message,
    [
      stars,
      "*****",
      "*****  PROGRAM LOGIC ERROR",
      "*****",
      "*****  It appears that this compiler contains a software bug.",
      "*****  I apologize for the inconvenience it causes you.",
      "*****",
      `*****  Error message: "${message}"`,
      "*****",
      stars,
    ].join("\n")
  );
  g.errorsDetected++;
  terminateCompiler();
}

function doMessage(
  kind: ReportKind,
  token: Token,
  prefix: string,
  message: string,
  extra: Pick<Report, "usedAt"> = {}
): void {
  report(
    kind,
    token,
    message,
    `${position(token)} ${prefix} at ${describeToken(token)}: ${message}`,
    extra
  );
  if (g.errorsDetected >= g.maxErrors) {
    const tooMany = "Too many errors - I'm giving up";
    report("tooMany", token, tooMany, `${position(token)} *****  ${tooMany}`);
    terminateCompiler();
  }
}

export function describeToken(token: Token): string {
  switch (token.type) {
    case Op.ID:
      return `'${escapeString(token.value as string)}'`;
    case Op.STRING_CONST:
    case Op.OPERATOR:
      return `"${escapeString(token.value as string)}"`;
    case Op.CHAR_CONST:
      return `'${escapeChar(token.value as number)}'`;
    case Op.INT_CONST:
      return `'${token.value}'`;
    case Op.DOUBLE_CONST:
      return formatDouble(token.value as number);
    case Op.NULL_KEYWORD:
      return "NULL";
    default:
      return Op[token.type];
  }
}

/** Prints a type after an error, such as "The expected type is: int". */
export function errorWithType(message: string, type: Type): void {
  const token =
    type === NULL
      ? { type: Op.NONE, value: 0, tokenPos: 0, start: 0, end: 0 }
      : type.tokn;
  report(
    "type",
    token,
    message,
    `${position(token)}              ${message}: ${typeToString(type)}`,
    { type }
  );
}

/** Reports that "count" tokens were skipped, and stops the compiler at EOF. */
export function checkTokenSkipping(count: number): void {
  if (count > TOKEN_SKIP_COUNT) {
    const message = `Skipping ${count} tokens...`;
    report(
      "skipping",
      g.token,
      message,
      `${position(g.token)}        ${message}`
    );
  }
  if (g.token.type === Op.EOF) {
    const message = "Unexpected EOF... aborting";
    report(
      "syntax",
      g.token,
      message,
      `${position(g.token)} *****  SYNTAX ERROR: ${message}`
    );
    terminateCompiler();
  }
}

export function escapeString(value: string): string {
  if (value === NULL) {
    return "*****NULL-STRING*****";
  }
  let result = "";
  for (let i = 0; i < value.length; i++) {
    result += escapeChar(value.charCodeAt(i));
  }
  return result;
}

const CHAR_ESCAPES: Record<number, string> = {
  0: "\\0",
  7: "\\a",
  8: "\\b",
  9: "\\t",
  10: "\\n",
  11: "\\v",
  12: "\\f",
  13: "\\r",
  34: '\\"',
  39: "\\'",
  92: "\\\\",
};

export function escapeChar(c: number): string {
  const escaped = CHAR_ESCAPES[c];
  if (escaped !== undefined) {
    return escaped;
  } else if (c >= 32 && c < 127) {
    return String.fromCharCode(c);
  }
  return "\\x" + (c & 0xff).toString(16).toUpperCase().padStart(2, "0");
}

/** printf's "%.16g" */
export function formatDouble(value: number): string {
  if (Number.isNaN(value)) {
    return "-nan"; // x86 sets the sign bit on a NaN it creates
  } else if (!Number.isFinite(value)) {
    return value > 0 ? "inf" : "-inf";
  } else if (value === 0) {
    return Object.is(value, -0) ? "-0" : "0";
  }
  const [mantissa, exponent] = toDigits(Math.abs(value)).split("e");
  const sign = value < 0 ? "-" : "";
  const exp = Number(exponent);
  const trim = (s: string) => s.replace(/\.?0*$/, "");
  if (exp < -4 || exp >= 16) {
    const digits = String(Math.abs(exp)).padStart(2, "0");
    return `${sign}${trim(mantissa)}e${exp < 0 ? "-" : "+"}${digits}`;
  }
  const digits = "0".repeat(Math.max(-exp, 0)) + mantissa.replace(".", "");
  const point = Math.max(exp, 0) + 1;
  return `${sign}${trim(`${digits.slice(0, point)}.${digits.slice(point)}`)}`;
}

/**
 * The value with 16 digits, such as "1.000000000000000e+0".  One that is halfway
 * between two of those becomes the even one, as in printf; JavaScript rounds it
 * up.
 */
function toDigits(value: number): string {
  // oxlint-disable-next-line oxc/number-arg-out-of-range -- 100 is allowed.
  const [digits, exponent] = value.toExponential(100).split("e");
  const kept = digits.slice(0, 17);
  const isTie = /^50*$/.test(digits.slice(17));
  return isTie && /[02468]$/.test(kept)
    ? `${kept}e${exponent}`
    : value.toExponential(15);
}

/**
 * The type as the compiler prints it.  A defined type prints as
 * "MyType = record f: int endRecord", expanding the outermost name only so
 * that recursive types end.
 */
export function typeToString(type: Type, expandNames = true): string {
  if (type === NULL) {
    return "***** TYPE IS MISSING *****";
  }
  switch (type.op) {
    case Op.CHAR_TYPE:
      return "char";
    case Op.INT_TYPE:
      return "int";
    case Op.DOUBLE_TYPE:
      return "double";
    case Op.BOOL_TYPE:
      return "bool";
    case Op.VOID_TYPE:
      return "void";
    case Op.TYPE_OF_NULL_TYPE:
      return "typeOfNull";
    case Op.ANY_TYPE:
      return "anyType";
    case Op.PTR_TYPE:
      return `ptr to ${typeToString((type as PtrType).baseType, false)}`;
    case Op.ARRAY_TYPE: {
      const { sizeExpr, baseType } = type as ArrayType;
      let size = "*";
      if (sizeExpr) {
        size =
          sizeExpr.op === Op.INT_CONST
            ? String((sizeExpr as IntConst).ivalue)
            : "...";
      }
      return `array [${size}] of ${typeToString(baseType, false)}`;
    }
    case Op.RECORD_TYPE: {
      const fields: string[] = [];
      for (let f = (type as RecordType).fields; f; f = f.next) {
        fields.push(`${escapeString(f.id)}: ${typeToString(f.type, false)}`);
      }
      return `record ${fields.join(", ")} endRecord`;
    }
    case Op.FUNCTION_TYPE: {
      const { parmTypes, retType } = type as FunctionType;
      return `function (${typeList(parmTypes)}) returns ${typeToString(
        retType,
        false
      )}`;
    }
    case Op.TYPE_PARM: {
      const typeParm = type as unknown as TypeParm;
      return `${typeParm.id}: ${typeToString(typeParm.type, false)}`;
    }
    case Op.NAMED_TYPE: {
      const { id, typeArgs, myDef } = type as NamedType;
      let text = escapeString(id);
      if (typeArgs) {
        text += ` [${typeList(typeArgs)}]`;
      }
      if (myDef && myDef.op === Op.TYPE_PARM) {
        text += `: ${typeToString((myDef as TypeParm).type, false)}`;
      } else if (myDef && myDef.op === Op.TYPE_DEF && expandNames) {
        text += ` = ${typeToString((myDef as TypeDef).type, false)}`;
      }
      return text;
    }
    default:
      return programLogicError("Unexpected OP in fpretty");
  }
}

function typeList(first: { type: Type; next: typeof first }): string {
  const types: string[] = [];
  for (let arg = first; arg; arg = arg.next) {
    types.push(typeToString(arg.type, false));
  }
  return types.join(", ");
}
