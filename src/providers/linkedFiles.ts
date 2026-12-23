import * as fs from "fs";
import * as path from "path";
import { Analysis } from "../parsers/blitz/analysis";
import { optionsFromMakefile } from "../parsers/kpl/buildOptions";
import {
  LinkedUnit,
  unitOfAssembly,
  unitOfPackage,
} from "../parsers/linker/units";
import { programsOf, rulesOf, sourceOf } from "../parsers/shared/makefile";

/** Files that a makefile links into one program. */
export interface LinkedProgram {
  readonly name: string;
  readonly units: readonly LinkedUnit[];
}

/**
 * Finds which files belong together: those that a makefile links.  Whoever
 * makes it says how to read a file as it is now, in the editor or on disk.
 */
export class LinkedFiles {
  private readonly units = new Map<
    string,
    { readonly text: string; readonly unit: LinkedUnit }
  >();

  constructor(
    private readonly read: (file: string) => string | undefined,
    /** Of a file with this text, if there is one already. */
    private readonly analysisOf: (file: string) => Analysis | undefined
  ) {}

  /**
   * The programs that the makefile in a directory links.  Those of which not
   * all files are known are left out.
   */
  programsIn(directory: string, makefile: string): LinkedProgram[] {
    const rules = rulesOf(makefile);
    return programsOf(makefile).flatMap(({ file, objects }) => {
      const units = [...new Set(objects ?? [])].map((object) => {
        const source = sourceOf(object, rules);
        const isPackage =
          source?.isPackage ??
          fs.existsSync(path.resolve(directory, `${source?.name}.k`));
        return (
          source &&
          (isPackage
            ? this.packageAt(path.resolve(directory, `${source.name}.h`))
            : this.assemblyAt(path.resolve(directory, `${source.name}.s`)))
        );
      });
      return objects && units.every((unit) => unit !== undefined)
        ? [{ name: file, units: units as LinkedUnit[] }]
        : [];
    });
  }

  /** The header of a package that another one uses. */
  headerOf(
    { file, packageName }: LinkedUnit,
    used: string,
    makefile: string
  ): LinkedUnit | undefined {
    const directory = path.dirname(file);
    const { searchPrefix } =
      optionsFromMakefile(makefile, packageName ?? "") ?? {};
    return (
      this.packageAt(path.join(directory, `${used}.h`)) ??
      (searchPrefix === undefined
        ? undefined
        : this.packageAt(path.resolve(directory, `${searchPrefix}${used}.h`)))
    );
  }

  assemblyAt(file: string): LinkedUnit | undefined {
    return this.unitAt(file, (text) =>
      unitOfAssembly(file, this.analysisOf(file) ?? new Analysis(text))
    );
  }

  packageAt(file: string): LinkedUnit | undefined {
    const { name } = path.parse(file);
    return this.unitAt(file, (text) => unitOfPackage(file, name, text));
  }

  private unitAt(
    file: string,
    make: (text: string) => LinkedUnit
  ): LinkedUnit | undefined {
    const text = this.read(file);
    if (text === undefined) {
      return undefined;
    }
    let known = this.units.get(file);
    if (known?.text !== text) {
      known = { text, unit: make(text) };
      this.units.set(file, known);
    }
    return known.unit;
  }
}
