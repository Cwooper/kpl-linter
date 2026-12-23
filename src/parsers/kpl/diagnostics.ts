import { byteOrderMark } from "../shared/wording";
import { Analysis, Span } from "./analysis";
import type { KplFix } from "./changes";
import { MethOrFunction } from "./compiler/ast";
import { Report } from "./compiler/reporting";
import { Op } from "./compiler/symbols";
import {
  NO_FUNCTION_BODY,
  NO_METHOD,
  Problem,
  withoutFollowOns,
} from "./followOn";
import { lexicalFixes, lexicalWording } from "./lexicalWording";
import { functionNames, typeNames } from "./program";
import { sourceTokens } from "./sourceTokens";
import { syntaxWording } from "./syntaxWording";
import {
  asSeenFrom,
  operatorNames,
  relatedWording,
  typeWording,
} from "./typeWording";

export interface KplDiagnostic {
  readonly span: Span;
  readonly message: string;
  readonly severity: "error" | "warning";
  /** The name is never used; editors fade it. */
  readonly unnecessary: boolean;
  readonly related: readonly { span: Span; message: string }[];
  /** What may help; unlike elsewhere, the edits are for the editor. */
  readonly fixes: readonly KplFix[];
  /** What the compiler said, unless this is only ours. */
  readonly said?: string;
  /** It is not about a mistake, but about how much is shown. */
  readonly isNote?: boolean;
  /** After an error like this one, the compiler does not check the rest. */
  readonly hidesOthers: boolean;
}

interface Draft extends KplDiagnostic {
  message: string;
  related: { span: Span; message: string }[];
}

const PLAIN = {
  unnecessary: false,
  related: [],
  fixes: [],
  hidesOthers: false,
};

export const UNUSED = /^This variable was never used/;
const ILLEGAL_BYTE =
  /^Illegal character 0x[89a-f][0-9a-f] (in string )?ignored$/;
const ILLEGAL_IN_STRING = /^Illegal character \S+ in string ignored$/;

/**
 * Errors about a statement.  Any other error at the first token of a body is
 * about the parameters or the result type before it.
 */
const IN_A_STATEMENT =
  /^(Expecting a statement|Expecting 'end(Function|Method)'|Unexpected (expression|SEMI_COLON)|This (BREAK|CONTINUE) is not)/;

/**
 * The errors the compiler reports, at the tokens it names but in our words,
 * with links to the places that it prints below them.  An error about the
 * value of a constant is shown where the constant is used instead.  Those that
 * are only the result of an earlier error are left out.
 */
export function diagnosticsOf(analysis: Analysis): readonly KplDiagnostic[] {
  const found = cache.get(analysis) ?? findDiagnostics(analysis);
  cache.set(analysis, found);
  return found;
}

const cache = new WeakMap<Analysis, readonly KplDiagnostic[]>();

function findDiagnostics(analysis: Analysis): KplDiagnostic[] {
  const { state } = analysis;
  const root = analysis.options.packageName;
  const printed = state.stoppedAt ?? state.reports.length;
  const problems: Problem[] = [];
  const badStrings = new Set<string>();
  let problem: Problem | undefined;

  state.reports.slice(0, state.incompleteAt).forEach((report, i) => {
    if (isFollowUp(report)) {
      problem?.details.push(report);
      return;
    }
    problem = undefined;
    if (i >= printed && !isHeldBack(i, analysis)) {
      return;
    }
    const span = spanOfReport(report, analysis);
    if (!span) {
      return;
    }
    const previous = problems[problems.length - 1];
    if (previous && isSameCharacter(previous, span, report)) {
      return;
    }
    if (ILLEGAL_IN_STRING.test(report.message)) {
      const place = `${span.file}:${span.start}`;
      if (badStrings.has(place)) {
        return;
      }
      badStrings.add(place);
    }
    problem = { report, details: [], span, repeats: [] };
    problems.push(problem);
  });

  const drafts: Draft[] = [];
  for (const problem of withoutFollowOns(problems, analysis)) {
    const { report, details, span, repeats } = problem;
    const { message, open, fixes } = wordingOf(problem, problems, analysis);
    const current: Draft = {
      span: firstLineOf(span, analysis),
      message,
      severity: "error",
      unnecessary: UNUSED.test(report.message),
      related: [],
      fixes: (fixes ?? []).map((fix) => forEditor(fix, analysis)),
      said: report.message,
      isNote: report.kind === "tooMany",
      hidesOthers: report.kind !== "error",
    };
    if (open) {
      const what = analysis.source(open.file)?.text.slice(open.start, open.end);
      current.related.push({
        span: open,
        message: `The '${what}' starts here`,
      });
    }
    const constant = report.usedAt && analysis.spanOf(report.token);
    if (constant) {
      const message = "The compiler reports this here, at the constant";
      current.related.push({ span: constant, message });
    }
    for (const detail of details) {
      addDetail(current, detail, details, analysis);
    }
    for (const repeat of repeats) {
      const message = `'${report.token.value}' is also used here`;
      current.related.push({ span: repeat, message });
    }
    drafts.push(current);
  }

  for (const file of analysis.fileNames) {
    if (analysis.source(file)?.hasCarriageReturns) {
      drafts.push(carriageReturns(file, analysis));
    }
    if (analysis.source(file)?.hasByteOrderMark) {
      drafts.push(byteOrderMarkIn(file));
    }
  }
  if (state.incompleteAt !== undefined && !drafts.length) {
    drafts.push(notFullyChecked(analysis.fileNames[0]));
  }
  drafts.push(...packagesWithErrors(drafts, root, analysis));
  return drafts;
}

export function forEditor(fix: KplFix, analysis: Analysis): KplFix {
  const edits = fix.edits.map((edit) => {
    const { file, start, end } = edit;
    const offsetOf = (at: number) => analysis.source(file)?.offsetOf(at) ?? at;
    return { ...edit, start: offsetOf(start), end: offsetOf(end) };
  });
  return { ...fix, edits };
}

function isFollowUp(report: Report): boolean {
  return ["detail", "type", "skipping"].includes(report.kind);
}

/** Links to what the compiler prints below an error. */
function addDetail(
  to: Draft,
  detail: Report,
  details: readonly Report[],
  analysis: Analysis
): void {
  const span = analysis.spanOf(detail.token);
  // A function without a result has the type "void" at whatever follows it.
  const isWritten = detail.type?.op !== Op.VOID_TYPE;
  if (
    detail.kind !== "skipping" &&
    isWritten &&
    span &&
    !sameSpan(span, to.span)
  ) {
    to.related.push({ span, message: relatedWording(detail, details) });
  }
}

/** A string that is never closed goes on to the end of the file. */
function firstLineOf(span: Span, analysis: Analysis): Span {
  const text = analysis.source(span.file)?.text.slice(span.start, span.end);
  const length = text?.search(/\r?\n/) ?? -1;
  return length < 0 ? span : { ...span, end: span.start + length };
}

function sameSpan(a: Span, b: Span): boolean {
  return a.file === b.file && a.start === b.start;
}

/**
 * With a syntax error anywhere, the compiler stops before it checks types.
 * While a statement is being typed that would hide every other error in the
 * file and bring it back a moment later.  So as long as the syntax errors are
 * in the bodies of routines with an end of their own, the errors in the other
 * routines are still shown.
 */
function isHeldBack(i: number, analysis: Analysis): boolean {
  const { reports } = analysis.state;
  const report = reports[i];
  if (report.kind !== "error") {
    return false;
  }
  const damaged = damagedRoutines(analysis);
  const span = damaged && spanOfReport(report, analysis);
  if (!damaged || !span) {
    return false;
  } else if (
    hasNoCodeFile(analysis) &&
    [NO_METHOD, NO_FUNCTION_BODY].some((body) => body.test(report.message))
  ) {
    return false;
  }
  // What it follows from can be in the broken body.
  for (let n = i + 1; n < reports.length && isFollowUp(reports[n]); n++) {
    const cause = analysis.spanOf(reports[n].token);
    if (cause && damaged.some(({ body }) => contains(body, cause))) {
      return false;
    }
  }
  return !damaged.some(({ whole }) => contains(whole, span));
}

/** A header without a code file is a package that is still being written. */
function hasNoCodeFile(analysis: Analysis): boolean {
  return !analysis.source(`${analysis.options.packageName}.k`);
}

interface Routine {
  /** From its name to its end. */
  readonly whole: Span;
  readonly body: Span;
}

const damagedCache = new WeakMap<Analysis, Routine[] | undefined>();

/**
 * The routines with syntax errors in their bodies, or undefined if there are
 * any elsewhere.  Those can take away a declaration that the rest needs.
 */
function damagedRoutines(analysis: Analysis): Routine[] | undefined {
  if (!damagedCache.has(analysis)) {
    damagedCache.set(analysis, findDamagedRoutines(analysis));
  }
  return damagedCache.get(analysis);
}

function findDamagedRoutines(analysis: Analysis): Routine[] | undefined {
  const { state } = analysis;
  const routines: Routine[] = [];
  for (const node of state.parsedNodes) {
    if (node.op !== Op.FUNCTION && node.op !== Op.METHOD) {
      continue;
    }
    const name = analysis.spanOf(node.tokn);
    const body = analysis.spanOf((node as MethOrFunction).localsTokn);
    const end = endOf(node as MethOrFunction, analysis);
    if (name && body && end !== undefined) {
      routines.push({ whole: { ...name, end }, body: { ...body, end } });
    }
  }
  const damaged: Routine[] = [];
  for (const report of state.reports.slice(0, state.stoppedAt)) {
    const isNoCodeFile = !report.token && hasNoCodeFile(analysis);
    if (isFollowUp(report) || isNoCodeFile) {
      continue;
    }
    const span = analysis.spanOf(report.token);
    const routine =
      ["syntax", "lexical"].includes(report.kind) &&
      span &&
      routines.find(({ body }) => contains(body, span));
    if (
      !routine ||
      isAboutHeading(report, span, routine.body, analysis) ||
      swallowsAnother(routine.body, analysis)
    ) {
      return undefined;
    }
    damaged.push(routine);
  }
  return damaged;
}

/** Where the parser goes on after an error between the functions of a file. */
const DECLARATIONS = new Set([
  ...[Op.CONST, Op.ERRORS, Op.VAR, Op.ENUM, Op.TYPE, Op.FUNCTION],
  ...[Op.INTERFACE, Op.CLASS, Op.BEHAVIOR, Op.END_CODE],
]);

/**
 * Where a routine ends.  At a token that no statement starts with, the parser
 * leaves it early and skips the rest.  That is undefined if the parser takes a
 * part of the rest, such as "var", for something outside of the routine.
 */
function endOf(
  { op, localsTokn, endTokn }: MethOrFunction,
  analysis: Analysis
): number | undefined {
  const end = op === Op.METHOD ? Op.END_METHOD : Op.END_FUNCTION;
  if (endTokn?.type === end) {
    return analysis.spanOf(endTokn)?.end;
  }
  const file = analysis.spanOf(localsTokn)?.file;
  const source = file && analysis.source(file);
  if (!source) {
    return undefined;
  }
  const inFile = sourceTokens(analysis, file);
  for (let i = inFile.indexOf(localsTokn); inFile.tokens[i]; i++) {
    const { type, start, end: endOffset } = inFile.tokens[i];
    if (type === end) {
      return source.offsetOf(endOffset);
    } else if (start > localsTokn.start) {
      const isOutside =
        op === Op.METHOD ? type === Op.METHOD : DECLARATIONS.has(type);
      if (isOutside) {
        return undefined;
      }
    }
  }
  return undefined;
}

/**
 * Whether an error in what the parser takes for the body is about the heading.
 * On the line of the name, a word can be a result type without its "returns",
 * or the rest of a heading that was read wrong.
 */
function isAboutHeading(
  report: Report,
  span: Span,
  body: Span,
  analysis: Analysis
): boolean {
  const text = analysis.source(span.file)?.text ?? "";
  const lineStart = text.lastIndexOf("\n", body.start - 1) + 1;
  const isOnLineOfName = /\S/.test(text.slice(lineStart, body.start));
  if (span.start > body.start) {
    return isOnLineOfName && !text.slice(body.start, span.start).includes("\n");
  }
  return (
    !IN_A_STATEMENT.test(report.message) ||
    (isOnLineOfName && !/^[;{]/.test(text.slice(span.start)))
  );
}

/** Whether the parser missed the end of a routine and took a later one. */
function swallowsAnother({ file, start, end }: Span, analysis: Analysis) {
  const source = analysis.source(file);
  const inFile = sourceTokens(analysis, file);
  return inFile.tokens.some((token, i) => {
    const offset = source?.offsetOf(token.start) ?? 0;
    return (
      start <= offset &&
      offset < end &&
      inFile.startsRoutine(i) &&
      inFile.startsLine(i)
    );
  });
}

function contains(outer: Span, inner: Span): boolean {
  return (
    outer.file === inner.file &&
    outer.start <= inner.start &&
    inner.end <= outer.end
  );
}

function spanOfReport(report: Report, analysis: Analysis): Span | undefined {
  const span = analysis.spanOf(report.usedAt ?? report.token);
  if (span) {
    return span;
  }
  // The package's own files are not named by any token.
  const { packageName } = analysis.options;
  const present = analysis.fileNames[0];
  if (report.kind === "lexical" && present === `${packageName}.k`) {
    return { file: present, start: 0, end: 0 };
  }
  // A header without a code file is a package still being written.
  return undefined;
}

/** The compiler reports each byte of a character that is not ASCII. */
function isSameCharacter(
  previous: Problem,
  span: Span,
  report: Report
): boolean {
  return ILLEGAL_BYTE.test(report.message) && sameSpan(previous.span, span);
}

function wordingOf(
  problem: Problem,
  problems: readonly Problem[],
  analysis: Analysis
): { message: string; open?: Span; fixes?: readonly KplFix[] } {
  const { report, span } = problem;
  const { message, token } = report;
  const source = analysis.source(span.file);
  const isFirst = !problems.some(
    (other) =>
      ["syntax", "lexical"].includes(other.report.kind) &&
      other.span.file === span.file &&
      other.span.start < span.start
  );
  if (report.kind === "logic") {
    return {
      message: `The compiler stops here with an internal error: ${message}`,
    };
  } else if (report.kind === "tooMany") {
    return { message: "The compiler gives up here, after 100 errors" };
  } else if (/^File could not be opened/.test(message)) {
    const name = token ? token.value : analysis.options.packageName;
    return { message: `There is no file '${name}.h'` };
  } else if (report.kind === "lexical") {
    // In a string, the token starts at the quote and ends at the character.
    const at = token ? source?.offsetOf(token.end - 1) : undefined;
    const char = source?.text.codePointAt(at ?? 0) ?? 0;
    const tokens = sourceTokens(analysis, span.file);
    return {
      message: lexicalWording(report, String.fromCodePoint(char)),
      fixes: token && source && lexicalFixes(report, tokens, source, isFirst),
    };
  } else if (report.kind === "error") {
    const { message: said, fixes } = typeWording(problem, analysis);
    return { message: said, fixes };
  }
  const state = asSeenFrom(span.file, analysis.state);
  const wording = syntaxWording(report, {
    source: sourceTokens(analysis, span.file),
    isFirst,
    types: new Set(typeNames(state)),
    functions: new Set(functionNames(state)),
    operators: operatorNames(state),
  });
  const { open, message: said, fixes } = wording;
  return {
    ...{ message: said, fixes },
    open: open &&
      source && {
        file: span.file,
        start: source.offsetOf(open.start),
        end: source.offsetOf(open.end),
      },
  };
}

function carriageReturns(file: string, analysis: Analysis): Draft {
  const text = analysis.source(file)?.text ?? "";
  const edits = Array.from(text.matchAll(/\r(?=\n)/g), ({ index: start }) => ({
    ...{ file, start, end: start + 1, text: "" },
  }));
  return {
    ...PLAIN,
    span: { file, start: 0, end: edits[0].start },
    fixes: [
      { title: "Change the line ends to LF", edits, isForLineEnds: true },
    ],
    message:
      "This file has CRLF line endings.  The compiler reports 'Illegal " +
      "character 0x0d ignored' for every line; change them to LF",
    severity: "error",
  };
}

function byteOrderMarkIn(file: string): Draft {
  return {
    ...PLAIN,
    span: { file, start: 0, end: 1 },
    message: byteOrderMark("compiler"),
    severity: "error",
  };
}

/** So that the package does not look correct. */
function notFullyChecked(file: string): Draft {
  return {
    ...PLAIN,
    span: { file, start: 0, end: 0 },
    message:
      "This package could not be checked completely, so it may have errors " +
      "that are not shown here.  Code that is nested very deeply can cause this",
    severity: "error",
  };
}

/**
 * Points from "uses X" to the errors in X.h, or in a header that it uses in
 * turn, which stop the compiler.
 */
function packagesWithErrors(
  drafts: Draft[],
  root: string,
  analysis: Analysis
): Draft[] {
  const { state } = analysis;
  const firstErrorFrom = (
    name: string,
    seen: Set<string>
  ): Draft | undefined => {
    if (seen.has(name)) {
      return undefined;
    }
    seen.add(name);
    let first = drafts.find(({ span }) => span.file === `${name}.h`);
    let uses = state.headerMapping?.find(name)?.uses;
    for (; uses && !first; uses = uses.next) {
      first = firstErrorFrom(uses.id, seen);
    }
    return first;
  };
  const result: Draft[] = [];
  for (let uses = state.mainHeader?.uses; uses; uses = uses.next) {
    const span = analysis.spanOf(uses.tokn);
    const first = firstErrorFrom(uses.id, new Set([root]));
    if (span && first) {
      const { file } = first.span;
      const hasErrors =
        file === `${uses.id}.h`
          ? `${file} has errors, which the compiler reports`
          : `'${uses.id}' needs ${file}, which has errors; the compiler reports them`;
      result.push({
        ...PLAIN,
        span,
        message: `${hasErrors} when compiling this package`,
        severity: "warning",
        related: [{ span: first.span, message: first.message }],
      });
    }
  }
  return result;
}
