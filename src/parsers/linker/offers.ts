import * as path from "path";
import type { Completion } from "../blitz/features";
import { keywords } from "../kpl/compiler/lexer";
import type { LinkedUnit, Place } from "./units";

// What a file can use of the others that it is linked with.

/** The names for ".import"; those that the compiler makes up come last. */
export function importsFrom(units: readonly LinkedUnit[]): Completion[] {
  const items = units.flatMap(({ file, packageName, exports }) =>
    [...exports].map(([name, { about }]): Completion => {
      const where = path.basename(file);
      return packageName
        ? { name, kind: "label", detail: about, text: `Declared in ${where}` }
        : { name, kind: "label", detail: `exported by ${where}`, text: about };
    })
  );
  const isForPeople = ({ name }: Completion) => !name.startsWith("_");
  return [
    ...items.filter(isForPeople),
    ...items.filter((item) => !isForPeople(item)),
  ];
}

/** A routine in assembly that no header declares. */
export interface UndeclaredRoutine {
  readonly name: string;
  /** Such as "(p: ptr to int) returns int", if its comment says so. */
  readonly parameters: string | undefined;
  /** Such as "Switch.s". */
  readonly file: string;
  readonly comment: string;
}

/** What "external" can be followed by at an offset in a header. */
export function undeclaredRoutines(
  units: readonly LinkedUnit[],
  header: string,
  offset: number
): UndeclaredRoutine[] {
  // The name that is being typed declares nothing yet.
  const isAtCursor = ({ file, start, end }: Place) =>
    file === header && start <= offset && offset <= end;
  const declared = new Set(
    units
      .filter(({ packageName }) => packageName)
      .flatMap(({ imports }) => imports)
      .filter(({ place }) => !isAtCursor(place))
      .map(({ name }) => name)
  );
  const found = new Map<string, UndeclaredRoutine>();
  for (const { file, packageName, exports } of units) {
    for (const [name, { about }] of packageName ? [] : exports) {
      const isKplName = /^[a-z]\w*$/i.test(name) && !keywords.includes(name);
      if (isKplName && !declared.has(name) && !found.has(name)) {
        found.set(name, {
          ...{ name, file: path.basename(file), comment: about },
          parameters: parametersIn(about, name),
        });
      }
    }
  }
  return [...found.values()];
}

/** People put the declaration for KPL in the comment above a routine. */
function parametersIn(comment: string, name: string): string | undefined {
  const [, parameters, result = ""] =
    new RegExp(
      `\\b${name}\\s*(\\((?:|\\s*\\w[^():]*:[^()]*)\\))(\\s*returns[\\w \\t]+)?`
    ).exec(comment) ?? [];
  return parameters && `${parameters}${result}`.replace(/\s+/g, " ").trim();
}
