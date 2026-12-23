import * as path from "path";
import { closestName } from "../shared/spelling";
import type { LinkedUnit, Named, Place } from "./units";

export interface LinkProblem {
  readonly place: Place;
  readonly message: string;
}

/**
 * What the linker will say when it links these files into a program.  The
 * files are all that it links, and "headerOf" finds those of other packages.
 */
export function linkProblems(
  program: string,
  units: readonly LinkedUnit[],
  headerOf: (user: LinkedUnit, packageName: string) => LinkedUnit | undefined
): LinkProblem[] {
  const problems: LinkProblem[] = [];
  const into = `linked into '${program}'`;
  const names = [...new Set(units.flatMap((u) => [...u.exports.keys()]))];
  const check = (unit: LinkedUnit) => {
    for (const { name, place } of unit.imports) {
      if (!units.some((u) => u.exports.has(name) || u.mayExport(name))) {
        const message = `No file that is ${into} exports '${name}'`;
        const hint = hintFor(name, unit, units, names);
        problems.push({ place, message: `${message}${hint && `\n${hint}`}` });
      }
    }
  };
  for (const unit of units.filter((u) => !u.packageName)) {
    check(unit);
  }
  // The code of a package refers to all packages that it uses, also those that
  // it only uses by way of others.
  const packages = new Map(
    units.filter((u) => u.packageName).map((unit) => [unit.file, unit])
  );
  for (const unit of packages.values()) {
    check(unit);
    for (const { name, place } of unit.uses) {
      const used = headerOf(unit, name);
      if (used && !packages.has(used.file)) {
        packages.set(used.file, used);
        problems.push({
          place,
          message:
            `Package '${name}' is not ${into}\n` +
            `Add '${name}.o' to the 'lddd' command in the makefile`,
        });
      }
    }
  }
  return [...problems, ...exportedTwice(into, units)];
}

function hintFor(
  name: string,
  { packageName }: LinkedUnit,
  units: readonly LinkedUnit[],
  names: readonly string[]
): string {
  const local = units.find((u) => u.local.has(name));
  if (local) {
    const file = path.basename(local.file);
    return `${file} defines it, but does not have '.export ${name}'`;
  }
  const isOfPackage = (n: string) => /^(_Error)?_P_/.test(n);
  const ofPackage = names.find((n) => isOfPackage(n) && n.endsWith(`_${name}`));
  if (ofPackage && !packageName) {
    return `In assembly, the name of what KPL declares is '${ofPackage}'`;
  }
  // KPL can only name what is written in assembly.
  const close = closestName(
    name,
    names.filter((n) => !packageName || !isOfPackage(n))
  );
  return close ? `Did you mean '${close}'?` : "";
}

/** Only for assembly: in KPL, each package has its own names. */
function exportedTwice(
  into: string,
  units: readonly LinkedUnit[]
): LinkProblem[] {
  const first = new Map<string, LinkedUnit>();
  const problems: LinkProblem[] = [];
  for (const unit of units) {
    for (const [name, place] of unit.exports) {
      const other = first.get(name);
      if (!other) {
        first.set(name, unit);
      } else if (other !== unit && !unit.packageName) {
        const file = path.basename(other.file);
        problems.push({
          place,
          message: `'${name}' is also exported by ${file}, and both are ${into}`,
        });
      }
    }
  }
  return problems;
}

/** The places in other files that a name of a file goes to in the linker. */
export function linkedPlaces(
  { name }: Pick<Named, "name">,
  units: readonly LinkedUnit[],
  role: "exports" | "imports"
): Place[] {
  return units.flatMap((unit) =>
    role === "exports"
      ? unit.exports.get(name) ?? []
      : unit.imports.filter((i) => i.name === name).map(({ place }) => place)
  );
}
