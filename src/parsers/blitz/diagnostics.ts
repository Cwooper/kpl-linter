import { byteOrderMark, quoted } from "../shared/wording";
import type { Analysis } from "./analysis";
import type {
  AsmSymbol,
  Expression,
  UnaryExpression,
} from "./assembler/expressions";
import type { Statement } from "./assembler/parser";
import type { Message, Span } from "./assembler/reporting";
import { MAX_REPEATS, Problem, withoutFollowOns } from "./followOn";
import { wordingOf } from "./wording";

export interface BlitzDiagnostic {
  /** Unlike elsewhere, this and the spans of the links are for the editor. */
  readonly span: Span;
  readonly message: string;
  readonly severity: "error" | "warning";
  /** The code has no effect; editors fade it. */
  readonly unnecessary: boolean;
  readonly related: readonly Link[];
}

interface Link {
  readonly span: Span;
  readonly message: string;
}

/** A binary file can have an error on every line. */
const MAX_SHOWN = 100;

const DEFINED_TWICE: Message = "This symbol is already defined";

/**
 * What the assembler reports, in our words, without what is only the result of
 * an earlier error; and two mistakes that it says nothing about.
 */
export function diagnosticsOf(analysis: Analysis): BlitzDiagnostic[] {
  const { source, assembly } = analysis;
  const problems = withoutFollowOns(analysis);
  const errors = problems.filter(({ report }) => report.severity === "error");
  const warnings = problems.filter((p) => p.report.severity === "warning");
  // The errors come first, so that they are not the ones left out.
  const all = [...errors, ...warnings];
  const found = all.slice(0, MAX_SHOWN).map((p) => describe(p, analysis));
  if (all.length > MAX_SHOWN) {
    const { report } = all[MAX_SHOWN];
    found.push({
      span: report,
      message: `${all.length - MAX_SHOWN} more problems are not shown`,
      severity: report.severity,
      unnecessary: false,
      related: [],
    });
  }

  const wrong = new Set(
    assembly.reports
      .filter(({ severity }) => severity === "error")
      .map(({ statement }) => statement)
  );
  const definedTwice = new Set(
    assembly.reports
      .filter(({ message }) => message === DEFINED_TWICE)
      .map(({ statement }) => statement!.token.text)
  );
  const correct = assembly.statements.filter(
    (statement) => statement.complete && !wrong.has(statement)
  );
  found.push(
    ...[
      ...correct.flatMap((statement) =>
        withoutEffect(statement, analysis, definedTwice)
      ),
      ...correct.flatMap((statement) => takenAsZero(statement)),
    ].slice(0, MAX_SHOWN)
  );

  const toEditor = ({ start, end }: Span): Span => ({
    start: source.offsetOf(start),
    end: source.offsetOf(end),
  });
  const result = found.map((diagnostic) => ({
    ...diagnostic,
    span: toEditor(diagnostic.span),
    related: diagnostic.related.map((link) => ({
      ...link,
      span: toEditor(link.span),
    })),
  }));
  if (source.hasByteOrderMark) {
    result.push({
      span: { start: 0, end: Math.min(1, source.text.length) },
      message: byteOrderMark("assembler"),
      severity: "error",
      unnecessary: false,
      related: [],
    });
  }
  return result;
}

function describe(problem: Problem, analysis: Analysis): BlitzDiagnostic {
  const { report, circle } = problem;
  const { severity } = report;
  const unnecessary = false;
  if (circle) {
    const [{ token }, ...others] = circle;
    return {
      span: token,
      message: `The value of ${quoted(token.text)} depends on itself`,
      severity,
      unnecessary,
      related: others.slice(0, MAX_REPEATS).map((other) => ({
        span: other,
        message: `It goes through ${quoted(other.token.text)} here`,
      })),
    };
  }
  const { message, span = report } = wordingOf(report, analysis);
  const related = linksOf(problem);
  return { span, message, severity, unnecessary, related };
}

function linksOf({ report, repeats }: Problem): Link[] {
  if (repeats.length) {
    const message = `${quoted(report.inserted)} is also used here`;
    return repeats.map((span) => ({ span, message }));
  }
  const isLabel = report.message === DEFINED_TWICE;
  const isImport =
    report.message ===
    "Attempt to import a symbol which is also defined in this file";
  const { statement } = report;
  const symbol = statement?.reference?.symbol;
  const definition =
    isLabel && symbol
      ? definitionBefore(statement!, symbol)
      : isImport
      ? symbol?.definition
      : undefined;
  return definition
    ? [
        {
          span: definition.token,
          message: `${quoted(definition.token.text)} is defined here`,
        },
      ]
    : [];
}

/** What gave a symbol its value before a label did it again. */
function definitionBefore(
  label: Statement,
  { references }: AsmSymbol
): Statement | undefined {
  const before = references
    .filter(({ start }) => start < label.start)
    .map(({ statement }) => statement)
    .filter(({ complete }) => complete);
  return (
    before.find(({ kind }) => kind === "label") ??
    before.find((s) => s.kind === "equate" && s.expression?.base !== undefined)
  );
}

/** The assembler takes the first equate that it can evaluate. */
function withoutEffect(
  { kind, reference, start, end }: Statement,
  { source }: Analysis,
  definedTwice: ReadonlySet<string>
): BlitzDiagnostic[] {
  const { name, definition } = reference?.symbol ?? {};
  if (
    kind !== "equate" ||
    !name ||
    !definition ||
    definition.reference === reference ||
    definedTwice.has(name)
  ) {
    return [];
  }
  const { line } = source.positionAt(source.offsetOf(definition.start));
  return [
    {
      span: { start, end },
      message: `This has no effect, since ${quoted(
        name
      )} gets its value from line ${line + 1}`,
      severity: "warning",
      unnecessary: true,
      related: [
        {
          span: definition.token,
          message: `${quoted(name)} is defined here`,
        },
      ],
    },
  ];
}

/** At a "-" before something that has no value yet. */
function takenAsZero({ expression, start }: Statement): BlitzDiagnostic[] {
  return unaryIn(expression)
    .filter(({ ignoresOperand }) => ignoresOperand)
    .flatMap((unary) => {
      const symbol = nameWithoutValue(unary);
      const { name = "", definition, base } = symbol ?? {};
      if (symbol && !definition && isWritten(symbol)) {
        return []; // There is an error about its definition.
      }
      const canMove =
        definition && definition.start > start && base === "absolute";
      return {
        span: unary,
        message:
          `The assembler takes this as 0, since ${whyZero(symbol)}` +
          (canMove ? `\nDefine ${quoted(name)} above this line` : ""),
        severity: "warning",
        unnecessary: false,
        related: definition
          ? [
              {
                span: definition.token,
                message: `${quoted(name)} is defined here`,
              },
            ]
          : [],
      };
    });
}

function whyZero(symbol: AsmSymbol | undefined): string {
  if (!symbol) {
    return "its value cannot be computed";
  }
  const { name, definition, imported } = symbol;
  const why = definition
    ? "has no value yet on this line"
    : imported
    ? "is from another file"
    : "is not defined";
  return `${quoted(name)} ${why}`;
}

function isWritten({ references }: AsmSymbol): boolean {
  return references.some(({ role }) => role === "label" || role === "equate");
}

/** Not recursive, since "1+1+1+..." can be deeper than the stack. */
function partsOf(expression: Expression | undefined): Expression[] {
  const parts = expression ? [expression] : [];
  for (let i = 0; i < parts.length; i++) {
    const part = parts[i];
    if (part.kind === "unary") {
      parts.push(part.operand);
    } else if (part.kind === "binary") {
      parts.push(part.left, part.right);
    }
  }
  return parts;
}

function unaryIn(expression: Expression | undefined): UnaryExpression[] {
  return partsOf(expression).filter(
    (part): part is UnaryExpression => part.kind === "unary"
  );
}

function nameWithoutValue(expression: Expression): AsmSymbol | undefined {
  for (const part of partsOf(expression)) {
    if (part.kind === "symbol" && part.base === undefined) {
      return part.reference.symbol;
    }
  }
  return undefined;
}
