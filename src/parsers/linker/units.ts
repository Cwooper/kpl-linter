import type { Analysis as AssemblyAnalysis } from "../blitz/analysis";
import type { Reference } from "../blitz/assembler/expressions";
import { Analysis } from "../kpl/analysis";
import type { AstNode, FunctionProto } from "../kpl/compiler/ast";
import type { Token } from "../kpl/compiler/lexer";
import { stringMain } from "../kpl/compiler/strings";
import { nameOf } from "../kpl/program";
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

/** What the linker sees of an assembly file, or of a KPL package. */
export interface LinkedUnit {
  /** The ".s" file, or the ".h" file of the package. */
  readonly file: string;
  /** Undefined for an assembly file. */
  readonly packageName: string | undefined;
  /** By the name that the linker knows. */
  readonly exports: ReadonlyMap<string, Place>;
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
  { source, assembly, isCut }: AssemblyAnalysis
): LinkedUnit {
  const exports = new Map<string, Place>();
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
      exports.set(name, placeOf(definition.token));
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

/** See "sanitizedPackageName" in the compiler's gen.cc. */
const prefixOf = (packageName: string) =>
  `_P_${packageName.replace(/[^a-z\d]/gi, "__")}_`;

/**
 * A package as its header declares it, which is all that others see of it.
 * See "generateIR" in the compiler's gen.cc for the names.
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
  const prefix = prefixOf(header?.packageName ?? name);
  const exports = new Map<string, Place>();
  const imports: Named[] = [];
  const uses: Named[] = [];
  const source = analysis.source(`${name}.h`);
  const placeOf = (token: Token): Place | undefined => {
    const span = analysis.spanOf(token);
    return span && source && { ...span, file, source };
  };
  const add = (to: string, node: AstNode) => {
    const place = placeOf(node.tokn);
    if (place) {
      exports.set(to, place);
    }
  };
  for (const node of listOf<FunctionProto>(header?.functionProtos)) {
    const place = placeOf(node.tokn);
    if (node.isExternal && place) {
      imports.push({ name: nameOf(node), place });
    } else if (nameOf(node) === stringMain) {
      add(stringMain, node);
      add("_mainEntry", node);
    } else {
      add(prefix + nameOf(node), node);
    }
  }
  for (const list of [header?.classes, header?.interfaces, header?.globals]) {
    for (const node of listOf<AstNode>(list)) {
      add(prefix + nameOf(node), node);
    }
  }
  for (const node of listOf<AstNode>(header?.errors)) {
    add(`_Error${prefix}${nameOf(node)}`, node);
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
    ...{ file, packageName: name, exports, imports, uses },
    local: new Set(),
    // The methods and the version check have names that nobody types.
    mayExport: (wanted) =>
      wanted.startsWith(`_Method${prefix}`) ||
      wanted === `_CheckVersion${prefix}` ||
      (mayHaveMore &&
        (wanted === "_mainEntry" ||
          text.includes(wanted.slice(wanted.lastIndexOf("_") + 1)))),
  };
}

function* listOf<T extends AstNode>(
  first: (T & { next?: unknown }) | null | undefined
): Iterable<T> {
  for (let node = first; node; node = node.next as typeof first) {
    yield node;
  }
}
