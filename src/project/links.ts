import type { AstNode, FunctionProto } from "../parsers/kpl/compiler/ast";
import type { Token } from "../parsers/kpl/compiler/lexer";
import { stringMain } from "../parsers/kpl/compiler/strings";
import { nameOf } from "../parsers/kpl/program";
import {
  linkedNameOf,
  linkedNodesOf,
  MAIN_ENTRY,
} from "../parsers/linker/units";
import { AssemblyFile, Package, withoutExtension } from "./project";

/** A name that the linker sees, in a KPL file or in an assembly file. */
export interface LinkedName {
  /** As the linker knows it, such as "_P_Kernel_TimerInterruptHandler". */
  readonly name: string;
  readonly path: string;
  /** Where KPL declares it; undefined for assembly. */
  readonly token: Token | undefined;
  /** The files whose object files have it, without their extensions. */
  readonly units: Set<string>;
  /** Whether it has a value there, and is not only used. */
  readonly isDefined: boolean;
}

/** The names of generated code that the assembly files of BLITZ define. */
const RUNTIME =
  /^(_putString|_heap(Initialize|Alloc|Free)|_IsKindOf|_RestoreCatchStack|_PerformThrow|_runtimeError\w+)$/;

/** What the assembly files of BLITZ use of the package "System". */
export const USED_BY_RUNTIME =
  /^_(P_\w+_KPL(SystemInitialize|Memory(Alloc|Free)|UncaughtThrow|IsKindOf)|Error_P_\w+_UncaughtThrowError)$/;

/** Why a name can only be this one, if that is so. */
export function reservedFor(linkedName: string): string | undefined {
  if (linkedName === "_entry") {
    return "is where the linker starts a program";
  } else if (linkedName === MAIN_ENTRY || linkedName === stringMain) {
    return "is where a KPL program starts";
  }
  return RUNTIME.test(linkedName)
    ? "is used in the code that the KPL compiler makes"
    : undefined;
}

/** All names that KPL packages have in common with the linker. */
export function linkedByKpl(packages: readonly Package[]): LinkedName[] {
  const names = new Map<string, LinkedName>();
  for (const pack of packages) {
    const { headerList } = pack.analysis.state;
    for (let header = headerList; header; header = header.next) {
      for (const node of linkedNodesOf(header)) {
        const name = linkedNameOf(node, header.packageName);
        // After a syntax error the token may be another one.
        if (name && node.tokn.value === nameOf(node)) {
          addLinkedName(name, node, pack, names);
          if (name === stringMain) {
            addLinkedName(MAIN_ENTRY, node, pack, names);
          }
        }
      }
    }
  }
  return [...names.values()];
}

function addLinkedName(
  name: string,
  node: AstNode,
  pack: Package,
  names: Map<string, LinkedName>
): void {
  const token = node.tokn;
  const path = pack.pathOfToken(token);
  const key = `${path}:${token.start}:${name}`;
  const isExternal = !!(node as Partial<FunctionProto>).isExternal;
  let linked = names.get(key);
  if (!linked) {
    linked = { name, path, token, units: new Set(), isDefined: !isExternal };
    names.set(key, linked);
  }
  // The object file of a package has the names of all headers that it uses.
  linked.units.add(isExternal ? pack.unit : withoutExtension(path));
}

/** What an assembly file has in common with others by a name, if anything. */
export function linkedByAssembly(
  { path, analysis }: AssemblyFile,
  name: string
): LinkedName | undefined {
  const symbol = analysis.assembly.symbols.get(name);
  if (!symbol?.exported && !symbol?.imported) {
    return undefined;
  }
  const units = new Set([withoutExtension(path)]);
  return { name, path, token: undefined, units, isDefined: symbol.exported };
}

/**
 * Whether two files are ever linked into the same program: "maybe" if no
 * makefile here links one of them.
 */
export function shareProgram(
  a: Pick<LinkedName, "units">,
  b: Pick<LinkedName, "units">,
  programs: readonly ReadonlySet<string>[]
): boolean | "maybe" {
  const has = (program: ReadonlySet<string>, { units }: typeof a) =>
    [...units].some((unit) => program.has(unit));
  if (
    has(a.units, b) ||
    programs.some((program) => has(program, a) && has(program, b))
  ) {
    return true;
  }
  const isKnown = (name: typeof a) => programs.some((p) => has(p, name));
  return isKnown(a) && isKnown(b) ? false : "maybe";
}
