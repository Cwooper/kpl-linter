import { Analysis, Span } from "./analysis";
import { MethOrFunction } from "./compiler/ast";
import { Report } from "./compiler/reporting";
import { Op } from "./compiler/symbols";
import { Problem, withoutFollowOns } from "./followOn";
import { lexicalWording } from "./lexicalWording";
import { functionNames, typeNames } from "./program";
import { sourceTokens } from "./sourceTokens";
import { syntaxWording } from "./syntaxWording";
import { relatedWording, typeWording } from "./typeWording";

export interface KplDiagnostic {
  readonly span: Span;
  readonly message: string;
  readonly severity: "error" | "warning";
  /** The name is never used; editors fade it. */
  readonly unnecessary: boolean;
  readonly related: readonly { span: Span; message: string }[];
}

interface Draft extends KplDiagnostic {
  message: string;
  related: { span: Span; message: string }[];
}

const UNUSED = /^This variable was never used/;
const REPEATED =
  /^(Illegal character 0x[89a-f][0-9a-f] (in string )?ignored|Expecting closing quote in character constant)$/;

/**
 * The errors the compiler reports, at the tokens it names but in our words,
 * with links to the places that it prints below them.  Those that are only the
 * result of an earlier error are left out.
 */
export function diagnosticsOf(analysis: Analysis): KplDiagnostic[] {
  const { state } = analysis;
  const root = analysis.options.packageName;
  const printed = state.stoppedAt ?? state.reports.length;
  const problems: Problem[] = [];
  let problem: Problem | undefined;

  state.reports.slice(0, state.incompleteAt).forEach((report, i) => {
    if (isFollowUp(report)) {
      problem?.details.push(report);
      return;
    }
    problem = undefined;
    if (i >= printed && !isHeldBack(report, analysis)) {
      return;
    }
    const span = spanOfReport(report, analysis);
    if (!span) {
      return;
    }
    const previous = problems[problems.length - 1];
    if (previous && isSameConstant(previous, span, report)) {
      return;
    }
    problem = { report, details: [], span, repeats: [] };
    problems.push(problem);
  });

  const drafts: Draft[] = [];
  for (const problem of withoutFollowOns(problems, analysis)) {
    const { report, details, span, repeats } = problem;
    const { message, open } = wordingOf(problem, problems, analysis);
    const current: Draft = {
      span: firstLineOf(span, analysis),
      message,
      severity: "error",
      unnecessary: UNUSED.test(report.message),
      related: [],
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
      addDetail(current, detail, analysis);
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
  }
  if (state.incompleteAt !== undefined && !drafts.length) {
    drafts.push(notFullyChecked(analysis.fileNames[0]));
  }
  drafts.push(...packagesWithErrors(drafts, root, analysis));
  return drafts;
}

function isFollowUp(report: Report): boolean {
  return ["detail", "type", "skipping"].includes(report.kind);
}

/** Links to what the compiler prints below an error. */
function addDetail(to: Draft, detail: Report, analysis: Analysis): void {
  const span = analysis.spanOf(detail.token);
  // A function without a result has the type "void" at whatever follows it.
  const isWritten = detail.type?.op !== Op.VOID_TYPE;
  if (
    detail.kind !== "skipping" &&
    isWritten &&
    span &&
    !sameSpan(span, to.span)
  ) {
    to.related.push({ span, message: relatedWording(detail) });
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
 * in the bodies of routines that the parser got to the end of, the errors in
 * the other routines are still shown.
 */
function isHeldBack(report: Report, analysis: Analysis): boolean {
  if (report.kind !== "error") {
    return false;
  }
  const damaged = damagedRoutines(analysis);
  const span = damaged && spanOfReport(report, analysis);
  if (!damaged || !span) {
    return false;
  }
  return !damaged.some((routine) => contains(routine, span));
}

const damagedCache = new WeakMap<Analysis, Span[] | undefined>();

/**
 * The routines with syntax errors in their bodies, or undefined if there are
 * any elsewhere.  Those can take away a declaration that the rest needs.
 */
function damagedRoutines(analysis: Analysis): Span[] | undefined {
  if (!damagedCache.has(analysis)) {
    damagedCache.set(analysis, findDamagedRoutines(analysis));
  }
  return damagedCache.get(analysis);
}

function findDamagedRoutines(analysis: Analysis): Span[] | undefined {
  const { state } = analysis;
  const routines: { whole: Span; body: Span }[] = [];
  for (const node of state.parsedNodes) {
    if (node.op !== Op.FUNCTION && node.op !== Op.METHOD) {
      continue;
    }
    const name = analysis.spanOf(node.tokn);
    const body = analysis.spanOf((node as MethOrFunction).localsTokn);
    const end = analysis.spanOf(node.endTokn)?.end;
    if (name && body && end !== undefined) {
      // An error at the first token may be about the parameters before it.
      const inside = { file: body.file, start: body.end, end };
      routines.push({ whole: { ...name, end }, body: inside });
    }
  }
  const damaged: Span[] = [];
  for (const report of state.reports.slice(0, state.stoppedAt)) {
    if (isFollowUp(report)) {
      continue;
    }
    const span = analysis.spanOf(report.token);
    const routine =
      ["syntax", "lexical"].includes(report.kind) &&
      span &&
      routines.find(({ body }) => contains(body, span));
    if (!routine || swallowsAnother(routine.body, analysis)) {
      return undefined;
    }
    damaged.push(routine.whole);
  }
  return damaged;
}

/** Whether the parser missed the end of a routine and took a later one. */
function swallowsAnother({ file, start, end }: Span, analysis: Analysis) {
  const text = analysis.source(file)?.text.slice(start, end) ?? "";
  return /^\s*(method\b|function\s+\w)/m.test(text);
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

/**
 * The compiler reports each byte of a character that is not ASCII, and that a
 * quote is missing even if it is only because of a wrong escape.
 */
function isSameConstant(
  previous: Problem,
  span: Span,
  report: Report
): boolean {
  return REPEATED.test(report.message) && sameSpan(previous.span, span);
}

function wordingOf(
  problem: Problem,
  problems: readonly Problem[],
  analysis: Analysis
): { message: string; open?: Span } {
  const { report, span } = problem;
  const { message, token } = report;
  const source = analysis.source(span.file);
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
    return { message: lexicalWording(report, String.fromCodePoint(char)) };
  } else if (report.kind === "error") {
    return { message: typeWording(problem, analysis) };
  }
  const { state } = analysis;
  const wording = syntaxWording(report, {
    source: sourceTokens(analysis, span.file),
    isFirst: !problems.some(
      (other) =>
        ["syntax", "lexical"].includes(other.report.kind) &&
        other.span.file === span.file &&
        other.span.start < span.start
    ),
    types: new Set(typeNames(state)),
    functions: new Set(functionNames(state)),
  });
  const { open } = wording;
  return {
    message: wording.message,
    open: open &&
      source && {
        file: span.file,
        start: source.offsetOf(open.start),
        end: source.offsetOf(open.end),
      },
  };
}

function carriageReturns(file: string, analysis: Analysis): Draft {
  const end = analysis.source(file)?.text.indexOf("\r\n") ?? 0;
  return {
    span: { file, start: 0, end },
    message:
      "This file has CRLF line endings.  The compiler reports 'Illegal " +
      "character 0x0d ignored' for every line; change them to LF",
    severity: "error",
    unnecessary: false,
    related: [],
  };
}

/** So that the package does not look correct. */
function notFullyChecked(file: string): Draft {
  return {
    span: { file, start: 0, end: 0 },
    message:
      "This package could not be checked completely, so it may have errors " +
      "that are not shown here.  Code that is nested very deeply can cause this",
    severity: "error",
    unnecessary: false,
    related: [],
  };
}

/** Points from "uses X" to the errors in X.h, which stop the compiler. */
function packagesWithErrors(
  drafts: Draft[],
  root: string,
  analysis: Analysis
): Draft[] {
  const { state } = analysis;
  const broken = new Set(drafts.map((d) => d.span.file.replace(/\.[kh]$/, "")));
  const result: Draft[] = [];
  for (let uses = state.mainHeader?.uses; uses; uses = uses.next) {
    const span = analysis.spanOf(uses.tokn);
    const first = drafts.find((d) => d.span.file === `${uses?.id}.h`);
    if (span && uses.id !== root && broken.has(uses.id) && first) {
      result.push({
        span,
        message: `${uses.id}.h has errors, which the compiler reports when compiling this package`,
        severity: "warning",
        unnecessary: false,
        related: [{ span: first.span, message: first.message }],
      });
    }
  }
  return result;
}
