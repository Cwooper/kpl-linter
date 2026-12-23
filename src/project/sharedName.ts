import { basename } from "path";
import { wordAt } from "../parsers/blitz/features";
import type { Reference } from "../parsers/blitz/assembler/expressions";
import type { Span } from "../parsers/blitz/assembler/reporting";
import type { Analysis } from "../parsers/kpl/analysis";
import { hoverAt, HoverInfo } from "../parsers/kpl/features";
import type { Renaming } from "../parsers/kpl/compiler/ast";
import type { Token } from "../parsers/kpl/compiler/lexer";
import { Op } from "../parsers/kpl/compiler/symbols";
import type { NameUse } from "../parsers/kpl/nameIndex";
import type { SourceText } from "../parsers/shared/sourceText";
import {
  linkedByAssembly,
  linkedByKpl,
  LinkedName,
  shareProgram,
} from "./links";
import { MAIN_ENTRY } from "../parsers/linker/units";
import { AssemblyFile, Package, Project } from "./project";

/** A place where a name is written, in the offsets of the editor. */
export interface Occurrence {
  readonly path: string;
  readonly span: Span;
  readonly text: string;
  readonly isDeclaration: boolean;
  readonly source: SourceText;
}

/** The name at a place in a KPL file. */
export function useAt(
  { analysis, index, paths }: Package,
  path: string,
  offset: number
): NameUse | undefined {
  const file = analysis.state.files[paths.indexOf(path)]?.name;
  const at = analysis.source(file)?.byteOffsetOf(offset);
  const touching = index.uses.filter(
    ({ file: other, token: { start, end } }) =>
      other === file && at !== undefined && start <= at && at <= end
  );
  // Two can touch, as in "-x".
  return touching.find(({ token }) => token.start === at) ?? touching[0];
}

/** The name at a place in an assembly file. */
export function referenceAt(
  { analysis }: AssemblyFile,
  offset: number
): Reference | undefined {
  const word = wordAt(analysis, offset);
  return analysis.assembly.symbols
    .get(word?.text ?? "")
    ?.references.find(({ start }) => start === word?.start);
}

/** Everywhere that a name is written; empty if it is not known what it is. */
export function referencesAt(project: Project, offset: number): Occurrence[] {
  const { own, file } = project;
  if (own) {
    const declaration = useAt(own, file, offset)?.declaration;
    const name = declaration && SharedName.ofKpl(project, own, declaration);
    return name ? [...name.usesInKpl(), ...name.usesInAssembly(project)] : [];
  }
  const assembly = project.assemblyFile(file);
  const text = referenceAt(assembly, offset)?.symbol.name;
  const linked = text === undefined ? text : linkedByAssembly(assembly, text);
  if (!linked) {
    return referencesInAssembly(assembly, offset);
  }
  const name = SharedName.ofAssembly(project, linked);
  return [...name.usesInKpl(), ...name.usesInAssembly(project)];
}

/**
 * Where other files have what a name stands for that the linker connects them
 * by: the label of an "external" function, or from assembly the KPL function.
 */
export function linkedDefinitionsOf(
  project: Project,
  offset: number
): Occurrence[] {
  const declarations = referencesAt(project, offset).filter(
    ({ isDeclaration, path }) => isDeclaration && path !== project.file
  );
  const paths = new Set(declarations.map(({ path }) => path));
  return declarations.filter(({ path }) =>
    project.own
      ? path.endsWith(".s")
      : // The body of a function, if it has one.
        !path.endsWith(".h") || !paths.has(path.replace(/\.h$/, ".k"))
  );
}

/** What KPL says about a name in an assembly file that the linker knows. */
export function hoverFromKpl(
  project: Project,
  offset: number
): { info: HoverInfo; analysis: Analysis } | undefined {
  const inKpl = referencesAt(project, offset).filter(
    ({ isDeclaration, path }) => isDeclaration && !path.endsWith(".s")
  );
  const isInHeader = ({ path }: Occurrence) => path.endsWith(".h");
  const found = inKpl.find(isInHeader) ?? inKpl[0];
  const analysis =
    found && project.packages.find((p) => p.isOwnFile(found.path))?.analysis;
  const file = found && basename(found.path);
  const info = analysis && hoverAt(analysis, file!, found.span.start, true);
  return info && { info, analysis };
}

/** Those in one file, as far as its own package knows. */
export function referencesInKpl(
  analysis: Analysis,
  file: string,
  offset: number
): Occurrence[] {
  const pack = new Package("", analysis, (name) => name);
  const declaration = useAt(pack, file, offset)?.declaration;
  return declaration
    ? SharedName.inPackage(pack, declaration)
        .usesInKpl()
        .filter(({ path }) => path === file)
    : [];
}

export function referencesInAssembly(
  file: AssemblyFile,
  offset: number
): Occurrence[] {
  const reference = referenceAt(file, offset);
  return reference ? occurrencesIn(file, reference.symbol.name) : [];
}

/** Declarations in KPL files, by the path and the start of the token. */
class Declarations {
  private readonly starts = new Map<string, Set<number>>();
  size = 0;

  add(path: string, { start }: Token): void {
    const inFile = this.starts.get(path) ?? new Set();
    this.starts.set(path, inFile);
    if (!inFile.has(start)) {
      inFile.add(start);
      this.size++;
    }
  }

  has(path: string, { start }: Token): boolean {
    return this.starts.get(path)?.has(start) ?? false;
  }

  get paths(): string[] {
    return [...this.starts.keys()];
  }

  startsIn(path: string): number[] {
    return [...(this.starts.get(path) ?? [])];
  }
}

/**
 * Everything that has to have the same name: a method with the methods that
 * override it, a function with its prototype and with the assembly that it is
 * written in or called from, and so on.
 */
export class SharedName {
  private readonly declarations = new Declarations();
  /** What the linker sees of it. */
  readonly linked = new Set<LinkedName>();
  /** Those of them that may be in another program, for all the makefiles say. */
  readonly uncertain = new Set<LinkedName>();
  /** All that may have it. */
  packages: readonly Package[];

  private constructor(packages: readonly Package[]) {
    this.packages = packages;
  }

  /** As far as one package knows it. */
  static inPackage(own: Package, declaration: Token): SharedName {
    const name = new SharedName([own]);
    name.declarations.add(own.pathOfToken(declaration), declaration);
    name.followTies();
    return name;
  }

  static ofKpl(project: Project, own: Package, declaration: Token): SharedName {
    const name = SharedName.inPackage(own, declaration);
    const isPrivate =
      name.paths.every((path) => path.endsWith(".k")) &&
      !name.linkedIn(linkedByKpl([own])).length &&
      // Without its prototype, others may still use it.
      !own.index.uses.some(
        (use) => use.counterpart && name.isDeclaredBy(use, own)
      );
    if (!isPrivate) {
      name.follow(project);
    }
    return name;
  }

  /** Of a name that the file has in common with others. */
  static ofAssembly(project: Project, linked: LinkedName): SharedName {
    const name = new SharedName([]);
    // What the compiler writes is defined in KPL.
    const isDefined = linked.isDefined && !project.isGenerated(linked.path);
    name.follow(project, { ...linked, isDefined });
    return name;
  }

  /** The KPL files that declare it. */
  get paths(): string[] {
    return this.declarations.paths;
  }

  /** In the bytes of a file. */
  startsIn(path: string): number[] {
    return this.declarations.startsIn(path);
  }

  /**
   * Leaves only the packages that know it by the same name after "renaming" as
   * one of them.  A header hands that name on to all that use it.
   */
  keepAlias(text: string, own: Package): void {
    const headersWith = (pack: Package) =>
      pack.index.uses
        .filter(
          (use) =>
            use.text === text &&
            use.node.op === Op.RENAMING &&
            (use.node as Renaming).toTokn === use.token &&
            this.isDeclaredBy(use, pack)
        )
        .map(({ token }) => pack.pathOfToken(token));
    const headers = new Set(headersWith(own));
    if (!headers.size) {
      return;
    }
    const kept = new Set<Package>();
    let size: number;
    do {
      ({ size } = headers);
      for (const pack of this.packages) {
        const its = headersWith(pack);
        if (its.some((header) => headers.has(header))) {
          kept.add(pack);
          its.forEach((header) => headers.add(header));
        }
      }
    } while (headers.size > size);
    this.packages = [...kept];
  }

  isDeclaredBy({ declaration }: NameUse, pack: Package): boolean {
    return (
      declaration !== undefined &&
      this.declarations.has(pack.pathOfToken(declaration), declaration)
    );
  }

  /** In KPL files, each once, though many packages can use a header. */
  usesInKpl(): Occurrence[] {
    const found = new Map<string, Occurrence>();
    for (const pack of this.packages) {
      for (const use of pack.index.uses) {
        if (this.isDeclaredBy(use, pack)) {
          const path = pack.pathOfToken(use.token);
          const key = `${path}:${use.token.start}`;
          const source = pack.analysis.source(use.file);
          if (source && !found.has(key)) {
            const { text, isDeclaration } = use;
            const span = toEditor(source, use.token);
            found.set(key, { path, span, text, isDeclaration, source });
          }
        }
      }
    }
    return [...found.values()];
  }

  usesInAssembly(project: Project): Occurrence[] {
    return [...this.linked]
      .filter(({ token }) => !token)
      .flatMap(({ path, name }) =>
        occurrencesIn(project.assemblyFile(path), name)
      );
  }

  private followTies(): void {
    const { declarations, packages } = this;
    let size: number;
    do {
      ({ size } = declarations);
      for (const pack of packages) {
        for (const [a, b] of pack.index.ties) {
          const [pathA, pathB] = [pack.pathOfToken(a), pack.pathOfToken(b)];
          if (declarations.has(pathA, a)) {
            declarations.add(pathB, b);
          } else if (declarations.has(pathB, b)) {
            declarations.add(pathA, a);
          }
        }
      }
    } while (declarations.size > size);
  }

  private linkedIn(names: readonly LinkedName[]): LinkedName[] {
    return names.filter(
      ({ path, token }) => token && this.declarations.has(path, token)
    );
  }

  /** Until no directory is left that may have it as well. */
  private follow(project: Project, first?: LinkedName): void {
    const { linked, uncertain } = this;
    let paths: string[];
    do {
      this.packages = project.packages;
      linked.clear();
      uncertain.clear();
      if (first) {
        linked.add(first);
      }
      this.followLinks(project);
      paths = [...this.paths, ...[...linked].map(({ path }) => path)];
    } while (project.include(paths));
  }

  private followLinks(project: Project): void {
    const { linked, uncertain } = this;
    const inKpl = linkedByKpl(this.packages);
    const { programs } = project;
    const isMissing = (other: LinkedName) =>
      ![...linked].some(
        ({ path, token }) => path === other.path && token === other.token
      );
    let hasGrown: boolean;
    do {
      hasGrown = false;
      this.followTies();
      for (const name of this.linkedIn(inKpl)) {
        if (name.name === MAIN_ENTRY) {
          continue; // Only from assembly: all programs share Runtime.s.
        }
        hasGrown ||= !linked.has(name);
        linked.add(name);
      }
      for (const known of linked) {
        const others = namesLikeIt(known.name, inKpl, project);
        for (const other of others.filter(isMissing)) {
          // Two that both have a value are different ones, such as the "main"
          // of two programs.
          const isLinked =
            !(known.isDefined && other.isDefined) &&
            shareProgram(known, other, programs);
          if (isLinked) {
            hasGrown = true;
            linked.add(other);
            if (isLinked === "maybe") {
              uncertain.add(other);
            }
            if (other.token) {
              this.declarations.add(other.path, other.token);
            }
          }
        }
      }
    } while (hasGrown);
    for (const name of uncertain) {
      const others = [...linked].filter((other) => !uncertain.has(other));
      if (
        others.some((other) => shareProgram(name, other, programs) === true)
      ) {
        uncertain.delete(name);
      }
    }
  }
}

export function namesLikeIt(
  name: string,
  inKpl: readonly LinkedName[],
  project: Project
): LinkedName[] {
  const inAssembly = project
    .assemblyWith(name)
    .map((file) => linkedByAssembly(file, name))
    .filter((found) => found !== undefined);
  return [...inKpl.filter((other) => other.name === name), ...inAssembly];
}

/** Of a name in an assembly file. */
export function occurrencesIn(
  { path, analysis: { source, assembly } }: AssemblyFile,
  name: string
): Occurrence[] {
  // An instruction such as "set" can have the same reference twice.
  const references = new Map(
    assembly.symbols.get(name)?.references.map((r) => [r.start, r])
  );
  return [...references.values()].map((reference) => ({
    ...{ path, text: name, source, span: toEditor(source, reference) },
    isDeclaration: ["label", "equate"].includes(reference.role),
  }));
}

function toEditor(source: SourceText, { start, end }: Span): Span {
  return { start: source.offsetOf(start), end: source.offsetOf(end) };
}
