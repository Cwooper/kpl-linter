import * as fs from "fs";
import * as path from "path";
import { Analysis } from "../parsers/blitz/analysis";
import { optionsFromMakefile } from "../parsers/kpl/buildOptions";
import {
  LinkedUnit,
  unitOfAssembly,
  unitOfPackage,
} from "../parsers/linker/units";
import { linkedSourcesOf } from "../parsers/shared/makefile";
import { withoutExtension } from "../project/project";

/** Files that a makefile links into one program. */
export interface LinkedProgram {
  readonly name: string;
  readonly units: readonly LinkedUnit[];
}

/** What a file can have in common with others by names. */
export interface Neighbors {
  /** With those of the file itself. */
  readonly units: readonly LinkedUnit[];
  /** Whether a makefile links them, and they are not only next to it. */
  readonly areLinked: boolean;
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
    return linkedSourcesOf(makefile).flatMap(({ file, sources }) => {
      const units = sources.map((source) => {
        const isPackage =
          source?.isPackage ??
          this.read(path.resolve(directory, `${source?.name}.k`)) !==
            undefined;
        return (
          source &&
          (isPackage
            ? this.packageAt(path.resolve(directory, `${source.name}.h`))
            : this.assemblyAt(path.resolve(directory, `${source.name}.s`)))
        );
      });
      return units.every((unit) => unit !== undefined)
        ? [{ name: file, units: [...new Set(units)] }]
        : [];
    });
  }

  /**
   * The files that are linked with one, such as "/os/Switch.s".  If no makefile
   * tells, any file next to it may be.
   */
  neighborsOf(file: string, makefile: string): Neighbors {
    const { dir, name } = path.parse(file);
    const own = path.join(dir, name);
    const isOwn = (unit: LinkedUnit) => withoutExtension(unit.file) === own;
    const linked = this.programsIn(dir, makefile)
      .map(({ units }) => units)
      .filter((units) => units.some(isOwn));
    if (linked.length) {
      return { units: [...new Set(linked.flat())], areLinked: true };
    }
    const names = new Set(fs.existsSync(dir) ? fs.readdirSync(dir) : []);
    const units = [...names].map((other) =>
      other.endsWith(".h")
        ? this.packageAt(path.join(dir, other))
        : other.endsWith(".s") && !names.has(other.replace(/s$/, "k"))
        ? this.assemblyAt(path.join(dir, other))
        : undefined
    );
    return { units: units.filter((u) => u !== undefined), areLinked: false };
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
      this.units.delete(file);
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
