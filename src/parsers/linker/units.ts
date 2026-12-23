import type { Analysis as AssemblyAnalysis } from "../blitz/analysis";
import type { Reference } from "../blitz/assembler/expressions";
import { hoverAt } from "../blitz/features";
import { Analysis } from "../kpl/analysis";
import type { AstNode, FunctionProto, Header } from "../kpl/compiler/ast";
import type { Token } from "../kpl/compiler/lexer";
import { stringMain } from "../kpl/compiler/strings";
import { Op } from "../kpl/compiler/symbols";
import { nameOf, signatureOf } from "../kpl/program";
import type { SourceText } from "../shared/sourceText";

/** Where a name is written, in the offsets of the editor. */
export interface Place {
  readonly file: string;
  readonly source: SourceText;
  readonly start: number;
  readonly end: number;
}

export interface Named {
  readonly name: string;
  readonly place: Place;
}

export interface Exported extends Place {
  /** Its comment in assembly; in KPL how it is declared. */
  readonly about: string;
}

/** What the linker sees of an assembly file, or of a KPL package. */
export interface LinkedUnit {
  /** The ".s" file, or the ".h" file of the package. */
  readonly file: string;
  /** Undefined for an assembly file. */
  readonly packageName: string | undefined;
  /** By the name that the linker knows. */
  readonly exports: ReadonlyMap<string, Exported>;
  readonly imports: readonly Named[];
  /** What an assembly file defines and does not export. */
  readonly local: ReadonlySet<string>;
  /** The packages that a package uses. */
  readonly uses: readonly Named[];
  /** Whether it is not certain that it does not export a name. */
  mayExport(name: string): boolean;
}

export function unitOfAssembly(
  file: string,
  analysis: AssemblyAnalysis
): LinkedUnit {
  const { source, assembly, isCut } = analysis;
  const exports = new Map<string, Exported>();
  const imports: Named[] = [];
  const local = new Set<string>();
  const placeOf = ({ start, end }: Pick<Reference, "start" | "end">) => ({
    ...{ file, source, start: source.offsetOf(start) },
    end: source.offsetOf(end),
  });
  for (const { name, definition, references } of assembly.symbols.values()) {
    const imported = references.find(({ role }) => role === "import");
    const isExported = references.some(({ role }) => role === "export");
    if (imported) {
      imports.push({ name, place: placeOf(imported) });
    } else if (definition && isExported) {
      const place = placeOf(definition.token);
      const about = hoverAt(analysis, place.start)?.text ?? "";
      exports.set(name, { ...place, about });
    } else if (definition) {
      local.add(name);
    }
  }
  const mayHaveMore = isCut || assembly.errorsDetected > 0;
  return {
    ...{ file, packageName: undefined, exports, imports, local, uses: [] },
    mayExport: (name) => mayHaveMore && (isCut || source.text.includes(name)),
  };
}

/** Where Runtime.s starts a KPL program, which then goes to "main". */
export const MAIN_ENTRY = "_mainEntry";

/** See "sanitizedPackageName" in the compiler's gen.cc. */
const prefixOf = (packageName: string) =>
  `_P_${packageName.replace(/[^a-z\d]/gi, "__")}_`;

/**
 * What the linker knows a function, class, interface, global variable, or error
 * by.  Undefined for one that only its own file knows.  See "generateIR" in the
 * compiler's gen.cc.
 */
export function linkedNameOf(
  node: AstNode,
  packageName: string
): string | undefined {
  const name = nameOf(node);
  const { isExternal, isPrivate } = node as Partial<FunctionProto>;
  if (node.op === Op.FUNCTION_PROTO && (isExternal || name === stringMain)) {
    return name;
  } else if (
    (node.op === Op.FUNCTION_PROTO || node.op === Op.GLOBAL) &&
    isPrivate
  ) {
    return undefined;
  }
  const kind = node.op === Op.ERROR_DECL ? "_Error" : "";
  return `${kind}${prefixOf(packageName)}${name}`;
}

/** All that a header declares and that has a name for the linker. */
export function* linkedNodesOf(header: Header | null): Iterable<AstNode> {
  if (header) {
    yield* listOf<AstNode>(header.functionProtos);
    yield* listOf<AstNode>(header.classes);
    yield* listOf<AstNode>(header.interfaces);
    yield* listOf<AstNode>(header.globals);
    yield* listOf<AstNode>(header.errors);
  }
}

/**
 * A package as its header declares it, which is all that others see of it.
 */
export function unitOfPackage(
  file: string,
  name: string,
  text: string
): LinkedUnit {
  const analysis = new Analysis({
    packageName: name,
    unsafe: true,
    readFile: (wanted) => (wanted === `${name}.h` ? text : undefined),
  });
  const header = analysis.state.mainHeader;
  const packageName = header?.packageName ?? name;
  const prefix = prefixOf(packageName);
  // Not "exports", which hides those of this module when it is compiled.
  const exported = new Map<string, Exported>();
  const imports: Named[] = [];
  const uses: Named[] = [];
  const source = analysis.source(`${name}.h`);
  const placeOf = (token: Token): Place | undefined => {
    const span = analysis.spanOf(token);
    return span && source && { ...span, file, source };
  };
  for (const node of linkedNodesOf(header)) {
    const place = placeOf(node.tokn);
    const linkedName = linkedNameOf(node, packageName);
    if (!place || !linkedName) {
      continue;
    } else if ((node as Partial<FunctionProto>).isExternal) {
      imports.push({ name: linkedName, place });
      continue;
    }
    const about = signatureOf(node);
    exported.set(linkedName, { ...place, about });
    if (linkedName === stringMain) {
      exported.set(MAIN_ENTRY, { ...place, about });
    }
  }
  for (const node of listOf(header?.uses)) {
    const place = placeOf(node.tokn);
    if (node.id && place) {
      uses.push({ name: node.id, place });
    }
  }
  const mayHaveMore =
    !header || analysis.state.reports.some(({ kind }) => kind === "syntax");
  return {
    ...{ file, packageName: name, exports: exported, imports, uses },
    local: new Set(),
    // The methods and the version check have names that nobody types.
    mayExport: (wanted) =>
      wanted.startsWith(`_Method${prefix}`) ||
      wanted === `_CheckVersion${prefix}` ||
      (mayHaveMore &&
        (wanted === MAIN_ENTRY ||
          text.includes(wanted.slice(wanted.lastIndexOf("_") + 1)))),
  };
}

export function* listOf<T extends AstNode>(
  first: (T & { next?: unknown }) | null | undefined
): Iterable<T> {
  for (let node = first; node; node = node.next as typeof first) {
    yield node;
  }
}
