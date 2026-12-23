import type { SendExpr } from "../parsers/kpl/compiler/ast";
import type { Token } from "../parsers/kpl/compiler/lexer";
import type { Report } from "../parsers/kpl/compiler/reporting";
import { Op } from "../parsers/kpl/compiler/symbols";
import { diagnosticsOf } from "../parsers/kpl/diagnostics";
import type { NameUse } from "../parsers/kpl/nameIndex";
import { kindOf } from "../parsers/kpl/program";
import type { Package } from "./project";
import { placeOf, refuse } from "./refusal";

/** Refuses the new name if a package would not mean the same with it. */
export function comparePackages(
  before: Package,
  after: Package,
  old: string,
  name: string,
  isOwn: (use: NameUse) => boolean
): void {
  const place = ({ file, token }: NameUse) =>
    placeOf(file, after.analysis.source(file)!, token);
  // A rename changes no token but the names, so both have the same uses.
  const oldUses = before.index.uses;
  const newUses = after.index.uses;
  const isOther = (i: number) =>
    newUses[i]?.text === name && oldUses[i] && !isOwn(oldUses[i]);
  const alreadyThere = (i: number) => {
    const { node, declaration, isBuiltIn } = oldUses[i];
    const kind = kindOf(node);
    if (kind) {
      const article = /^[aeiou]/.test(kind) ? "an" : "a";
      return `There already is ${article} ${kind} '${name}' in ${place(
        newUses[i]
      )}`;
    }
    return declaration || isBuiltIn
      ? `'${name}' already means something else in ${place(newUses[i])}`
      : `'${name}' is not declared, but used in ${place(
          newUses[i]
        )}, and would then mean this`;
  };

  const oldErrors = errorsOf(before, old, name);
  const newErrors = errorsOf(after, old, name);
  const added = [...newErrors].find(([key]) => !oldErrors.has(key))?.[1];
  if (added) {
    const positions = positionsIn(after);
    const inError = added.map(({ token }) => positions.get(token) ?? -1);
    // The compiler shows the declaration, which has another name than the one
    // after "renaming".
    const aliases = newUses.map(({ node }, i) =>
      node.op === Op.RENAMING ? i : -1
    );
    const other = [...inError, ...aliases].find(isOther);
    refuse(
      other === undefined
        ? `With the name '${name}' there would be a new error: ${wordsFor(
            added[0],
            after
          )}`
        : alreadyThere(other)
    );
  }
  const gone = [...oldErrors].find(([key]) => !newErrors.has(key))?.[1];
  if (gone) {
    const words = wordsFor(gone[0], before);
    refuse(`Fix the error about '${gone[0].token.value}' first: ${words}`);
  }

  const oldMeanings = meaningsIn(before);
  const changed = meaningsIn(after).findIndex((m, i) => m !== oldMeanings[i]);
  if (changed >= 0) {
    const { text } = newUses[changed];
    refuse(
      `With the name '${name}', '${text}' in ${place(
        newUses[changed]
      )} would mean something else`
    );
  }

  const oldTies = tiesIn(before);
  const newTies = tiesIn(after);
  const tied = [...newTies].find(([key]) => !oldTies.has(key))?.[1];
  const other = tied?.find(isOther);
  if (other !== undefined) {
    const there = alreadyThere(other);
    refuse(`${there}, and one of the two would override the other`);
  } else if (tied || oldTies.size !== newTies.size) {
    refuse(`The name '${name}' would change which methods override others`);
  }
  if (!/^\w/.test(name) && shapeOf(before) !== shapeOf(after)) {
    refuse(
      `The operator '${name}' does not bind like '${old}', so an expression would change`
    );
  }
}

/**
 * The errors of the compiler, each with what it prints below it, and by what
 * it says apart from the two names.
 */
function errorsOf(
  { analysis: { state } }: Package,
  old: string,
  name: string
): Map<string, Report[]> {
  const names = [old, name].sort((a, b) => b.length - a.length);
  const pattern = new RegExp(
    names
      .map((text) => text.replace(/\W/g, "\\$&"))
      .map((text) => (/^\w/.test(text) ? `\\b${text}\\b` : text))
      .join("|"),
    "g"
  );
  const errors = new Map<string, Report[]>();
  let current: Report[] = [];
  for (const report of state.reports) {
    if (["detail", "type", "skipping"].includes(report.kind)) {
      current.push(report);
      continue;
    }
    current = [report];
    const key = report.text.replace(pattern, "\0");
    let i = 0;
    while (errors.has(`${key} ${i}`)) {
      i++;
    }
    errors.set(`${key} ${i}`, current);
  }
  return errors;
}

function positionsIn({ index }: Package): Map<Token | undefined, number> {
  return new Map(index.uses.map(({ token }, i) => [token, i]));
}

/** For each name in turn, which one declares it. */
function meaningsIn(pack: Package): (number | undefined)[] {
  const positions = positionsIn(pack);
  return pack.index.uses.map(({ declaration }) => positions.get(declaration));
}

function tiesIn(pack: Package): Map<string, readonly number[]> {
  const positions = positionsIn(pack);
  return new Map(
    pack.index.ties
      .map((tie) => tie.map((token) => positions.get(token) ?? -1))
      .map((tie) => [tie.join(), tie])
  );
}

/** What each operator applies to. */
function shapeOf({ analysis: { state } }: Package): string {
  const nodes = state.parsedNodes;
  const positions = new Map(nodes.map(({ tokn }, i) => [tokn, i]));
  return nodes
    .filter(({ op }) => op === Op.SEND_EXPR)
    .map((node) => node as SendExpr)
    .flatMap(({ receiver, argList }) => [receiver, argList?.expr])
    .map((operand) => positions.get(operand?.tokn))
    .join();
}

function wordsFor({ token, message }: Report, { analysis }: Package): string {
  const span = analysis.spanOf(token);
  if (!span) {
    return message;
  }
  const diagnostic = diagnosticsOf(analysis).find(
    (d) => d.span.file === span.file && d.span.start === span.start
  );
  const [words] = (diagnostic?.message ?? message).split("\n");
  const place = placeOf(span.file, analysis.source(span.file)!, token);
  return `${words} (${place})`;
}
