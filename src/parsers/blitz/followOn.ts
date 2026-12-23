import { Analysis, firstIndex } from "./analysis";
import type { Segment } from "./assembler/expressions";
import type { Statement } from "./assembler/parser";
import type { Message, Report, Span } from "./assembler/reporting";
import { isMissingLineBreak } from "./wording";

export interface Problem {
  readonly report: Report;
  /** The other places with the same undefined name. */
  readonly repeats: Span[];
  /** For an equate that needs its own value: the equates in the circle. */
  readonly circle: readonly Statement[] | undefined;
}

/** More links than this help nobody. */
export const MAX_REPEATS = 20;

const UNDEFINED: Message = "Undefined symbol: %s";
const NOT_EXPORTED: Message =
  "Attempt to export a symbol which is not defined in this file: %s";
/** The second report about a name in a ".skip". */
const TOO_LATE: Message =
  ".skip expression may not use symbols defined after it";
const NO_LABEL: Message = "A label is not allowed on %s";
const NOT_ALIGNED: Message = "Instruction not on aligned address";
const NO_SEGMENT = new Set<Message>([
  "Not in .text, .data, or .bss segment",
  "Not currently in a .text, .data, or .bss segment",
  "We are not currently in the .text or .data segment",
]);

/**
 * The reports without those that are the result of an earlier one.  If there is
 * any error, at least one stays, except that a file with nothing but comments
 * is fine here, and that a name can be defined in a part that is not checked.
 */
export function withoutFollowOns(analysis: Analysis): Problem[] {
  const { reports, statements } = analysis.assembly;
  const segmentOf = segmentParts(statements);
  const restOfSkip = afterSkip(statements);
  const misaligned = firstMisaligned(statements, reports);
  const { broken, circles } = brokenNames(analysis);

  const problems: Problem[] = [];
  const names = new Map<string, Problem>();
  const seen = new Set<unknown>();
  const seenParts = new Set<Statement | "none">();
  /** Those with a name that has its error elsewhere. */
  const explained = new Set<Statement>();
  for (const report of reports) {
    const { message, statement, inserted: name, start, end } = report;
    if (
      message === "No legal instructions encountered" ||
      (message === "End-of-file encountered within a comment" &&
        statements.length === 0) ||
      (message === NOT_ALIGNED && !misaligned.has(statement!)) ||
      (message === TOO_LATE && explained.has(statement!))
    ) {
      continue;
    } else if (report.severity === "warning") {
      problems.push({ report, repeats: [], circle: undefined });
      continue;
    }

    const isAboutName = message === UNDEFINED || message === NOT_EXPORTED;
    if (isAboutName && analysis.isCut) {
      continue;
    }
    const circle = isAboutName ? circles.get(statement!) : undefined;
    const same = isAboutName ? names.get(name) : undefined;
    if (same || (isAboutName && broken.has(name) && !circle)) {
      explained.add(statement!);
      // There are two instructions in a "set", each with the same reports.
      const isNew =
        same && [same.report, ...same.repeats].every((s) => s.start !== start);
      if (isNew && same.repeats.length < MAX_REPEATS) {
        same.repeats.push({ start, end });
      }
      continue;
    }
    const subject = isMissingLineBreak(report, analysis)
      ? "the last line"
      : message === NO_LABEL
      ? statements[firstIndex(statements, (s) => s.start >= start)]
      : restOfSkip.get(statement!) ?? statement ?? report.line;
    const part = NO_SEGMENT.has(message)
      ? segmentOf.get(statement!)
      : undefined;
    if (seen.has(subject) || (part && seenParts.has(part))) {
      continue;
    }
    seen.add(subject);
    if (part) {
      seenParts.add(part);
    }
    const problem = { report, repeats: [], circle };
    problems.push(problem);
    if (isAboutName) {
      names.set(name, problem);
    }
  }
  return problems;
}

/** For each statement, the segment directive before it, or "none". */
function segmentParts(
  statements: readonly Statement[]
): Map<Statement, Statement | "none"> {
  let current: Statement | "none" = "none";
  const parts = new Map<Statement, Statement | "none">();
  for (const statement of statements) {
    parts.set(statement, current);
    if ([".text", ".data", ".bss"].includes(statement.operation?.name ?? "")) {
      current = statement;
    }
  }
  return parts;
}

/**
 * After an operand that is an address, the assembler takes the rest of the line
 * for a statement of its own.  This has the ".skip" for each of those.
 */
function afterSkip(
  statements: readonly Statement[]
): Map<Statement, Statement> {
  const result = new Map<Statement, Statement>();
  statements.forEach((statement, i) => {
    const before = statements[i - 1];
    if (before?.operation?.name === ".skip" && before.line === statement.line) {
      result.set(statement, before);
    }
  });
  return result;
}

/**
 * The first instruction that is not aligned after each piece of data that makes
 * it so.  There are none after data of which the size is not known.
 */
function firstMisaligned(
  statements: readonly Statement[],
  reports: readonly Report[]
): Set<Statement> {
  const first = new Set<Statement>();
  const about = (isWanted: (report: Report) => boolean) =>
    new Set(reports.filter(isWanted).map(({ statement }) => statement));
  const misaligned = about(({ message }) => message === NOT_ALIGNED);
  if (misaligned.size === 0) {
    return first;
  }
  // A ".byte" is one byte whatever its value is, but may be meant as a list.
  const wrong = about(
    ({ severity, found, statement }) =>
      severity === "error" &&
      (found !== undefined || statement?.operation?.name !== ".byte")
  );
  const isSizeKnown = (statement: Statement) => {
    const { kind, token, operation, complete } = statement;
    return operation?.kind === "directive"
      ? complete &&
          !(/ascii|byte|skip/.test(operation.name) && wrong.has(statement))
      : kind !== "unknown" || !token.text.startsWith(".");
  };
  const unsure = new Set<Segment>();
  const reported = new Set<Segment>();
  for (const statement of statements) {
    const { segment, operation, address, size } = statement;
    if (!segment) {
      continue;
    } else if (operation?.name === ".align") {
      unsure.delete(segment);
      reported.delete(segment);
    } else if (address % 4 === 0) {
      reported.delete(segment);
    } else if (
      misaligned.has(statement) &&
      !unsure.has(segment) &&
      !reported.has(segment)
    ) {
      first.add(statement);
      reported.add(segment);
    }
    if (!isSizeKnown(statement)) {
      unsure.add(segment);
    } else if (size % 4 !== 0) {
      reported.delete(segment);
    }
  }
  return first;
}

interface BrokenNames {
  /** The names whose definitions have an error that is reported by itself. */
  readonly broken: ReadonlySet<string>;
  /** The equates in each circle, by the first of them. */
  readonly circles: ReadonlyMap<Statement, readonly Statement[]>;
}

function brokenNames({ assembly }: Analysis): BrokenNames {
  const { statements, reports, symbols } = assembly;
  const broken = new Set<string>();
  const circles = new Map<Statement, readonly Statement[]>();

  /** The equates without a value, by name; the first of each. */
  const equates = new Map<string, Statement>();
  for (const statement of statements) {
    const { kind, complete, token } = statement;
    const hasValue = symbols.get(token.text)?.base !== undefined;
    if (token.kind !== "name" || hasValue) {
      continue;
    } else if (!complete) {
      broken.add(token.text);
    } else if (kind === "equate" && !equates.has(token.text)) {
      equates.set(token.text, statement);
    }
  }

  const needs = new Map<Statement, string[]>();
  const usedBy = new Map<string, string[]>();
  const add = <K>(map: Map<K, string[]>, key: K, name: string) =>
    map.get(key)?.push(name) ?? map.set(key, [name]);
  const pending = [...broken];
  for (const { message, statement, inserted, operator } of reports) {
    const name = statement?.token.text ?? "";
    if (statement?.kind !== "equate" || equates.get(name) !== statement) {
      continue;
    } else if (message === UNDEFINED) {
      add(needs, statement, inserted);
      add(usedBy, inserted, name);
    }
    const isUnknown = !equates.has(inserted) && !broken.has(inserted);
    if (operator || (message === UNDEFINED && isUnknown)) {
      pending.push(name);
    }
  }
  const spread = () => {
    for (let name = pending.pop(); name !== undefined; name = pending.pop()) {
      broken.add(name);
      for (const user of usedBy.get(name) ?? []) {
        if (!broken.has(user)) {
          pending.push(user);
        }
      }
      usedBy.delete(name);
    }
  };
  spread();

  // What is left needs itself, or something that does.
  for (const name of equates.keys()) {
    const path = new Set<string>();
    let next: string | undefined = name;
    while (next !== undefined && !broken.has(next) && !path.has(next)) {
      path.add(next);
      next = needs.get(equates.get(next)!)?.find((n) => !broken.has(n));
    }
    if (next !== undefined && path.has(next)) {
      const names = [...path];
      const circle = names
        .slice(names.indexOf(next))
        .map((n) => equates.get(n)!)
        .sort((a, b) => a.start - b.start);
      circles.set(circle[0], circle);
      circle.forEach(({ token }) => pending.push(token.text));
      spread();
    }
  }
  return { broken, circles };
}
