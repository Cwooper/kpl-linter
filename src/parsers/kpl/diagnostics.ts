import { Analysis, Span } from "./analysis";
import {
  AstNode,
  Constructor,
  FieldAccess,
  MethOrFunction,
  SendExpr,
  Type,
} from "./compiler/ast";
import { Report } from "./compiler/reporting";
import type { CompilerState } from "./compiler/state";
import { Op } from "./compiler/symbols";
import { Problem, withoutFollowOns } from "./followOn";
import { expressionType, membersOf, typeNames, variableNames } from "./program";
import { closestName } from "./spelling";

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
const ILLEGAL_BYTE =
  /^Illegal character 0x[89a-f][0-9a-f] (in string )?ignored$/;

/**
 * The errors the compiler reports, in its words, each with what it prints
 * below the error attached, and with help it does not give.
 */
export function diagnosticsOf(analysis: Analysis): KplDiagnostic[] {
  const { state } = analysis;
  const root = analysis.options.packageName;
  const printed = state.stoppedAt ?? state.reports.length;
  const problems: Problem[] = [];
  let problem: Problem | undefined;

  state.reports.forEach((report, i) => {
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
    if (previous && isSameCharacter(previous, span, report)) {
      return;
    }
    problem = { report, details: [], span, repeats: [] };
    problems.push(problem);
  });

  const drafts: Draft[] = [];
  for (const { report, details, span, repeats } of withoutFollowOns(
    problems,
    analysis
  )) {
    const current: Draft = {
      span,
      message: messageOf(report, span, analysis),
      severity: "error",
      unnecessary: UNUSED.test(report.message),
      related: [],
    };
    const opener = analysis.spanOf(report.opener?.tokn ?? null);
    if (opener) {
      const what = report.opener ? openerName(report.opener.op) : "";
      current.related.push({ span: opener, message: `${what} starts here` });
    }
    const constant = report.usedAt && analysis.spanOf(report.token);
    if (constant) {
      const message = "The compiler reports this here, at the constant";
      current.related.push({ span: constant, message });
    }
    for (const detail of details) {
      addFollowUp(current, detail, analysis);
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
  drafts.push(...packagesWithErrors(drafts, root, analysis));
  return drafts;
}

function isFollowUp(report: Report): boolean {
  return ["detail", "type", "skipping"].includes(report.kind);
}

function addFollowUp(to: Draft, report: Report, analysis: Analysis): void {
  if (report.kind === "skipping") {
    return;
  }
  const span = analysis.spanOf(report.token);
  if (report.kind === "type") {
    // "text" is "file:line:   message: type"
    const text = report.text.replace(/^[^:]*:-?\d+:\s*/, "");
    to.message += `\n${text}`;
    if (span && !sameSpan(span, to.span)) {
      const message = text.replace(/ is: .*/, " comes from here");
      to.related.push({ span, message });
    }
  } else if (span) {
    to.related.push({ span, message: report.message });
  } else {
    to.message += `\n${report.message}`;
  }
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

/** The compiler reports each byte of a character that is not ASCII. */
function isSameCharacter(
  previous: Problem,
  span: Span,
  report: Report
): boolean {
  return ILLEGAL_BYTE.test(report.message) && sameSpan(previous.span, span);
}

function messageOf(report: Report, span: Span, analysis: Analysis): string {
  const { message } = report;
  if (report.kind === "logic") {
    return `The compiler stops here with an internal error: ${message}`;
  } else if (report.kind === "tooMany") {
    return "The compiler gives up here, after 100 errors";
  } else if (report.kind === "lexical") {
    if (!report.token) {
      return `${analysis.options.packageName}.h: ${message}`;
    } else if (report.token.type === Op.ID) {
      return `${String(report.token.value)}.h: ${message}`;
    } else if (ILLEGAL_BYTE.test(message)) {
      const text = analysis.source(span.file)?.text ?? "";
      const char = String.fromCodePoint(text.codePointAt(span.start) ?? 0);
      return message.replace(/0x[0-9a-f]+/, `'${char}'`);
    }
    return message;
  }
  return [message, ...hints(report, span, analysis)].join("\n");
}

/** Help that the compiler does not give. */
function hints(report: Report, span: Span, analysis: Analysis): string[] {
  const { state } = analysis;
  const { message, token } = report;
  if (report.kind === "syntax") {
    const text = analysis.source(span.file)?.text.slice(span.start, span.end);
    return /^Expecting/.test(message)
      ? [`Found ${text ? `'${text}'` : "the end of the file"}`]
      : [];
  }
  const suggest = (names: Iterable<string>) => {
    const closest = closestName(String(token.value), names);
    return closest === undefined ? [] : [`Did you mean '${closest}'?`];
  };

  if (/^This type name is undefined/.test(message)) {
    return suggest(typeNames(state));
  } else if (
    /^(This variable name is undefined|There is no function with this name)/.test(
      message
    )
  ) {
    return suggest(variableNames(state, token));
  }

  const isField = /this field is not in this|^This is not a field/.test(
    message
  );
  if (!isField && !/^This message is not understood/.test(message)) {
    return [];
  }
  const node = state.parsedNodes.find((n) => n.tokn === token);
  const members = membersOf(node && ownerOf(node, state)).filter(
    ({ node }) => isField === (node.op !== Op.METHOD_PROTO)
  );
  const list = members.map((member) => member.name).join(", ");
  return [
    ...suggest(members.map((member) => member.name)),
    ...(list
      ? [`${isField ? "Its fields are" : "It understands"}: ${list}`]
      : []),
  ];
}

/** The type that a field or message was looked up in. */
function ownerOf(node: AstNode, state: CompilerState): Type | undefined {
  switch (node.op) {
    case Op.FIELD_ACCESS:
      return expressionType((node as FieldAccess).expr);
    case Op.SEND_EXPR:
      return expressionType((node as SendExpr).receiver);
    case Op.FIELD_INIT:
      for (const other of state.parsedNodes) {
        if (other.op === Op.CONSTRUCTOR) {
          const { type, fieldInits } = other as Constructor;
          for (let init = fieldInits; init; init = init.next) {
            if (init === node) {
              return type;
            }
          }
        }
      }
      return undefined;
    default:
      return undefined;
  }
}

function openerName(op: Op): string {
  switch (op) {
    case Op.IF_STMT:
      return "The 'if' statement";
    case Op.WHILE_STMT:
      return "The loop";
    case Op.FOR_STMT:
      return "The 'for' loop";
    case Op.DO_STMT:
      return "The 'do' loop";
    case Op.SWITCH_STMT:
      return "The 'switch' statement";
    case Op.TRY_STMT:
      return "The 'try' statement";
    case Op.FUNCTION:
      return "The function";
    case Op.METHOD:
      return "The method";
    case Op.INTERFACE:
      return "The interface";
    default:
      return "The class";
  }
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
