import * as path from "path";
import { Analysis as AssemblyAnalysis } from "../parsers/blitz/analysis";
import { Analysis } from "../parsers/kpl/analysis";
import type { BuildOptions } from "../parsers/kpl/buildOptions";
import { extractFileIndex, Token } from "../parsers/kpl/compiler/lexer";
import { NameIndex, nameIndexOf } from "../parsers/kpl/nameIndex";
import { isKplHeader } from "../parsers/kpl/sourceTokens";
import {
  linkedSourcesOf,
  MAKEFILES,
  programsOf,
} from "../parsers/shared/makefile";

/** How a project reads files.  Nothing here depends on VS Code. */
export interface ProjectFiles {
  /** The text in the editor, or else on disk; undefined if there is none. */
  read(file: string): string | undefined;
  /** The names of the files in a directory. */
  list(directory: string): readonly string[];
  buildOptions(
    directory: string,
    packageName: string
  ): BuildOptions & { unsafe: boolean };
  /** Where the compiler finds a file such as "List.h". */
  locate(
    directory: string,
    file: string,
    searchPrefix: string | undefined
  ): string;
  /** Others that may have a package that uses files of this directory. */
  readonly otherDirectories: readonly string[];
}

/** A package as the compiler sees it, with the files that it uses. */
export class Package {
  readonly index: NameIndex;
  /** By the file index in a token. */
  readonly paths: readonly string[];

  constructor(
    /** Its files without their extension, such as "/os/Kernel". */
    readonly unit: string,
    readonly analysis: Analysis,
    private readonly pathOf: (file: string) => string
  ) {
    this.index = nameIndexOf(analysis);
    this.paths = analysis.state.files.map(({ name }) => pathOf(name));
  }

  /** The same package with other text in some of its files, by their path. */
  withTexts(texts: ReadonlyMap<string, string>): Package {
    const { options } = this.analysis;
    const readFile = (file: string) =>
      texts.get(this.pathOf(file)) ?? options.readFile(file);
    const analysis = new Analysis({ ...options, readFile });
    return new Package(this.unit, analysis, this.pathOf);
  }

  /** Whether it is its header or its code file. */
  isOwnFile(file: string): boolean {
    return withoutExtension(file) === this.unit;
  }

  pathOfToken(token: Token): string {
    return this.paths[extractFileIndex(token)];
  }
}

export interface AssemblyFile {
  readonly path: string;
  readonly analysis: AssemblyAnalysis;
}

/**
 * The files that can share names with a file: those next to it, and those of
 * other directories that the makefiles connect with it.  It is made for one
 * question and then dropped, so that it cannot be out of date.
 */
export class Project {
  /** The package of the file itself, if it is a KPL file. */
  readonly own: Package | undefined;
  private readonly directories: ReadonlySet<string>;
  private allPackages: readonly Package[] | undefined;
  private readonly assembly = new Map<string, AssemblyFile>();

  constructor(private readonly files: ProjectFiles, readonly file: string) {
    this.own = /\.[kh]$/.test(file)
      ? this.load(withoutExtension(file))
      : undefined;
    this.directories = connectedDirectories(files, [path.dirname(file)], true);
  }

  /** Also those that no other one uses. */
  get packages(): readonly Package[] {
    this.allPackages ??= [...this.directories].flatMap((directory) =>
      this.unitsIn(directory).map((unit) =>
        unit === this.own?.unit ? this.own : this.load(unit)
      )
    );
    return this.allPackages;
  }

  /** The assembly files that people wrote and that have a word in them. */
  assemblyWith(word: string): AssemblyFile[] {
    const found: AssemblyFile[] = [];
    for (const directory of this.directories) {
      for (const name of this.files.list(directory)) {
        const file = path.join(directory, name);
        if (name.endsWith(".s") && !this.isGenerated(file)) {
          const text = this.files.read(file);
          if (text?.includes(word)) {
            found.push(this.assemblyFile(file, text));
          }
        }
      }
    }
    return found;
  }

  assemblyFile(file: string, text = this.files.read(file)): AssemblyFile {
    let known = this.assembly.get(file);
    if (!known) {
      known = { path: file, analysis: new AssemblyAnalysis(text ?? "") };
      this.assembly.set(file, known);
    }
    return known;
  }

  /** Whether the compiler writes an assembly file, from a package. */
  isGenerated(file: string): boolean {
    const { dir, name } = path.parse(file);
    return this.files.list(dir).includes(`${name}.k`);
  }

  /**
   * The programs that the makefiles link, each as the files it is made of,
   * without their extensions.
   */
  get programs(): ReadonlySet<string>[] {
    return [...this.directories].flatMap((directory) => {
      return linkedSourcesOf(makefileIn(directory, this.files)).map(
        ({ sources }) =>
          new Set(
            sources.flatMap((source) =>
              source ? path.resolve(directory, source.name) : []
            )
          )
      );
    });
  }

  /**
   * Whether there is an object file, but not what it was made from.  There may
   * be one in a directory that is not there, or that nobody may look at.
   */
  isOnlyObject(unit: string): boolean {
    const { dir, base } = path.parse(unit);
    const names = this.files.list(dir);
    return (
      (names.includes(`${base}.o`) || !names.length) &&
      !names.includes(`${base}.s`) &&
      !names.includes(`${base}.k`)
    );
  }

  private load(unit: string): Package {
    const { dir: directory, base: packageName } = path.parse(unit);
    const { files } = this;
    const { unsafe, searchPrefix } = files.buildOptions(directory, packageName);
    const pathOf = (file: string) =>
      files.locate(directory, file, searchPrefix);
    const readFile = (file: string) => files.read(pathOf(file));
    const analysis = new Analysis({ packageName, unsafe, readFile });
    return new Package(unit, analysis, pathOf);
  }

  private unitsIn(directory: string): string[] {
    const names = new Set(this.files.list(directory));
    const isPackage = (name: string) => {
      if (name.endsWith(".k")) {
        return true;
      } else if (!name.endsWith(".h") || names.has(`${name.slice(0, -2)}.k`)) {
        return false;
      }
      const text = this.files.read(path.join(directory, name));
      return text !== undefined && isKplHeader(name, text);
    };
    return [...names]
      .filter(isPackage)
      .map((name) => withoutExtension(path.join(directory, name)));
  }
}

/** The one that make reads; empty if there is none. */
function makefileIn(directory: string, files: ProjectFiles): string {
  return (
    MAKEFILES.map((name) => files.read(path.join(directory, name))).find(
      (text) => text !== undefined
    ) ?? ""
  );
}

/** Where the object files are that the makefile in a directory links. */
function linkedDirectories(directory: string, files: ProjectFiles): string[] {
  const makefile = makefileIn(directory, files);
  // A quick look first here as well, for what can be the path of an object.
  const hasPath =
    makefile.includes("lddd") &&
    makefile
      .replace(/\\\r?\n/g, " ")
      .split("\n")
      .some((line) => /^[^#]*\//.test(line) && /=|\$|\.o\b/.test(line));
  return hasPath
    ? programsOf(makefile)
        .flatMap(({ objects }) => objects ?? [])
        .map((object) => path.dirname(path.resolve(directory, object)))
    : [];
}

/**
 * These directories, and the others that the makefiles connect with them: those
 * that packages are compiled with, and maybe also those that are only linked.
 */
export function connectedDirectories(
  files: ProjectFiles,
  starts: Iterable<string>,
  alsoLinked = false
): Set<string> {
  /** The directories that each one's makefile names. */
  const used = new Map<string, string[]>();
  const usedBy = (directory: string) => {
    let found = used.get(directory);
    if (!found) {
      // A quick look first: there can be hundreds of makefiles.
      const mayHavePrefix = MAKEFILES.some((name) =>
        /-d\s/.test(files.read(path.join(directory, name)) ?? "")
      );
      const prefixes = (mayHavePrefix ? files.list(directory) : [])
        .filter((name) => /\.[kh]$/.test(name))
        .map((name) => withoutExtension(name))
        .map((name) => files.buildOptions(directory, name).searchPrefix)
        .filter((prefix) => prefix !== undefined)
        .map((prefix) => path.dirname(path.resolve(directory, `${prefix}x`)));
      const linked = alsoLinked ? linkedDirectories(directory, files) : [];
      found = [...new Set([...prefixes, ...linked])];
      used.set(directory, found);
    }
    return found;
  };
  const connected = new Set(starts);
  let size: number;
  do {
    ({ size } = connected);
    for (const directory of new Set([
      ...connected,
      ...files.otherDirectories,
    ])) {
      if (connected.has(directory)) {
        usedBy(directory).forEach((d) => connected.add(d));
      } else if (usedBy(directory).some((d) => connected.has(d))) {
        connected.add(directory);
      }
    }
  } while (connected.size > size);
  return connected;
}

export function withoutExtension(file: string): string {
  return file.replace(/\.\w+$/, "");
}
