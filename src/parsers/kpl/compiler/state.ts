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

import * as ast from "./ast";
import type { SourceFile, Token } from "./lexer";
import type { Mapping } from "./mapping";
import type { Report } from "./reporting";
import { NULL, Op } from "./symbols";

/**
 * The compiler's global variables.  A compilation is synchronous and starts
 * with a fresh object (see "resetState"), so nothing leaks between runs.
 */
export class CompilerState {
  // The current token, the four after it, and the one before it.
  token: Token = NULL;
  token2: Token = NULL;
  token3: Token = NULL;
  token4: Token = NULL;
  token5: Token = NULL;
  tokenMinusOne: Token = NULL;
  /** Every file opened so far; a token's file index points in here. */
  files: SourceFile[] = [];
  eofCount = 0;
  /** Token types of names first seen as something other than an ID. */
  internedTypes = new Map<string, Op>();

  reports: Report[] = [];
  errorsDetected = 0;
  /** Lexical errors in the current file. */
  lexicalErrors = 0;
  /**
   * How many of those to keep.  The compiler has no limit, but the editor has to
   * survive a binary file with the extension of a KPL file.
   */
  maxLexicalErrors = 1000;
  /** A second syntax error at this position is suppressed. */
  tokenPosOfLastError = -1;

  safe = true;
  headerList: ast.Header = NULL;
  headerListLast: ast.Header = NULL;
  headerMapping: Mapping<string, ast.Header> = NULL;
  /** The package being compiled. */
  code: ast.Code = NULL;
  mainHeader: ast.Header = NULL;
  /** Results of topoProcessInterfaces and topoProcessClasses. */
  tempInterList: ast.Interface = NULL;
  tempClassList: ast.ClassDef = NULL;
  /** Set when folding a constant changed something; another pass is needed. */
  changed = false;
  currentClass: ast.ClassDef = NULL;
  currentHeader: ast.Header = NULL;
  /** The innermost node that "checkTypes" is at. */
  currentNode: ast.AstNode = NULL;
  /** How deep a walk over types is, to stop on recursive types. */
  recursionCounter = 0;
  /** The chain of every offset used so far: 4, 8, 12, ... */
  firstDispatchOffset: ast.Offset = NULL;

  /**
   * Every node the parser built, in source order.  Checking rewrites the
   * tree (it folds constants and inserts conversions), so the editor
   * features read names from this list instead.
   */
  parsedNodes: ast.AstNode[] = [];
  parsing = true;
  /** The file being parsed, as far as it got. */
  partial: ast.Code | ast.Header = NULL;
  /**
   * How many of the reports the compiler prints; it stops there.  Reports
   * past that come from "keepGoing" and may be a result of earlier errors.
   */
  stoppedAt: number | undefined;
  /**
   * Set if the port failed where the compiler may not: how many reports there
   * were.  Those after that may be wrong, and others may be missing.  The usual
   * reason is code nested too deeply for the stack of JavaScript.
   */
  incompleteAt: number | undefined;
  /** See "CompileOptions". */
  keepGoing = false;
  maxErrors = 100;

  basicCharType: ast.CharType = NULL;
  basicIntType: ast.IntType = NULL;
  basicDoubleType: ast.DoubleType = NULL;
  basicBoolType: ast.BoolType = NULL;
  basicVoidType: ast.VoidType = NULL;
  basicTypeOfNullType: ast.TypeOfNullType = NULL;
  basicAnyType: ast.AnyType = NULL;
  basicCharArrayPtrType: ast.PtrType = NULL;
  basicAnyPtrType: ast.PtrType = NULL;
}

export let g = new CompilerState();

export function resetState(): CompilerState {
  g = new CompilerState();
  g.parsing = false;
  initializeConstants();
  g.parsing = true;
  return g;
}

function initializeConstants(): void {
  const at = (type: Op) => {
    g.token = { type, value: NULL, tokenPos: 0, start: 0, end: 0 };
  };
  at(Op.CHAR);
  g.basicCharType = new ast.CharType();
  at(Op.INT);
  g.basicIntType = new ast.IntType();
  at(Op.DOUBLE);
  g.basicDoubleType = new ast.DoubleType();
  at(Op.BOOL);
  g.basicBoolType = new ast.BoolType();
  at(Op.VOID);
  g.basicVoidType = new ast.VoidType();
  at(Op.TYPE_OF_NULL);
  g.basicTypeOfNullType = new ast.TypeOfNullType();
  at(Op.ANY_TYPE);
  g.basicAnyType = new ast.AnyType();

  at(Op.ARRAY); // array [*] of char
  const arrayType = new ast.ArrayType();
  arrayType.baseType = g.basicCharType;
  arrayType.sizeOfElements = 1;

  at(Op.PTR);
  g.basicCharArrayPtrType = new ast.PtrType();
  g.basicCharArrayPtrType.baseType = arrayType;
  g.basicAnyPtrType = new ast.PtrType();
  g.basicAnyPtrType.baseType = g.basicAnyType;
}
