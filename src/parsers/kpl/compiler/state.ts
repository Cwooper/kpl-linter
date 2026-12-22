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
  // Scanner position.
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

  // Reporting.
  reports: Report[] = [];
  errorsDetected = 0;
  /** Used to suppress extraneous syntax errors. */
  tokenPosOfLastError = -1;

  /** True: only allow safe constructs. */
  safe = true;
  headerList: ast.Header = NULL;
  headerListLast: ast.Header = NULL;
  headerMapping: Mapping<string, ast.Header> = NULL;
  /** The thing being compiled, and the corresponding header. */
  code: ast.Code = NULL;
  mainHeader: ast.Header = NULL;
  /** Used in topoProcessInterfaces and topoProcessClasses. */
  tempInterList: ast.Interface = NULL;
  tempClassList: ast.ClassDef = NULL;
  /** Set when constant folding changed something; another pass is needed. */
  changed = false;
  /** What we are currently processing. */
  currentClass: ast.ClassDef = NULL;
  currentHeader: ast.Header = NULL;
  currentFunOrMeth: ast.MethOrFunction = NULL;
  /** Used to detect recursive types. */
  recursionCounter = 0;
  /** 4, 8, 12, 16, ... */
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
  maxErrors = 100;

  basicCharType: ast.CharType = NULL;
  basicIntType: ast.IntType = NULL;
  basicDoubleType: ast.DoubleType = NULL;
  basicBoolType: ast.BoolType = NULL;
  basicVoidType: ast.VoidType = NULL;
  basicTypeOfNullType: ast.TypeOfNullType = NULL;
  basicAnyType: ast.AnyType = NULL;
  basicCharArrayPtrType: ast.PtrType = NULL;
  basicVoidPtrType: ast.PtrType = NULL;
  basicAnyPtrType: ast.PtrType = NULL;
  constantIntZero: ast.IntConst = NULL;
  constantIntOne: ast.IntConst = NULL;
  constantIntMinusOne: ast.IntConst = NULL;
  constantFalse: ast.BoolConst = NULL;
  constantTrue: ast.BoolConst = NULL;
}

export let g = new CompilerState();

export function resetState(): CompilerState {
  g = new CompilerState();
  g.parsing = false;
  initializeConstants();
  g.parsing = true;
  return g;
}

/** Creates the nodes for the basic types, positioned at line 0. */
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
  g.basicVoidPtrType = new ast.PtrType();
  g.basicVoidPtrType.baseType = g.basicVoidType;
  g.basicAnyPtrType = new ast.PtrType();
  g.basicAnyPtrType.baseType = g.basicAnyType;

  g.constantIntZero = new ast.IntConst();
  g.constantIntOne = new ast.IntConst();
  g.constantIntOne.ivalue = 1;
  g.constantIntMinusOne = new ast.IntConst();
  g.constantIntMinusOne.ivalue = -1;
  g.constantFalse = new ast.BoolConst(0);
  g.constantTrue = new ast.BoolConst(1);
}
