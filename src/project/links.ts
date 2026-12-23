import { AstNode, FunctionProto, Header } from "../parsers/kpl/compiler/ast";
import type { Token } from "../parsers/kpl/compiler/lexer";
import { stringMain } from "../parsers/kpl/compiler/strings";
import { Op } from "../parsers/kpl/compiler/symbols";
import { nameOf } from "../parsers/kpl/program";
import type { AssemblyFile, Package } from "./project";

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
  } else if (linkedName === "_mainEntry" || linkedName === stringMain) {
    return "is where a KPL program starts";
  }
  return RUNTIME.test(linkedName)
    ? "is used in the code that the KPL compiler makes"
    : undefined;
}

/** See "sanitizedPackageName" and "generateIR" in the compiler's gen.cc. */
function linkedNameOf(node: AstNode, { packageName }: Header): string {
  const name = nameOf(node);
  const { isExternal, isPrivate } = node as Partial<FunctionProto>;
  if (node.op === Op.FUNCTION_PROTO && (isExternal || name === stringMain)) {
    return name;
  } else if (node.op === Op.FUNCTION_PROTO || node.op === Op.GLOBAL) {
    if (isPrivate) {
      return ""; // Its name has a number in it, or is only known in its file.
    }
  }
  const kind = node.op === Op.ERROR_DECL ? "_Error" : "";
  return `${kind}_P_${packageName.replace(/[^a-z\d]/gi, "__")}_${name}`;
}

/** All names that KPL packages have in common with the linker. */
export function linkedByKpl(packages: readonly Package[]): LinkedName[] {
  const names = new Map<string, LinkedName>();
  for (const pack of packages) {
    const { headerList } = pack.analysis.state;
    for (let header = headerList; header; header = header.next) {
      for (let node of [
        ...[header.functionProtos, header.globals, header.errors],
        ...[header.classes, header.interfaces],
      ] as (AstNode | null)[]) {
        for (; node; node = (node as { next?: AstNode }).next ?? null) {
          addLinkedName(node, header, pack, names);
        }
      }
    }
  }
  return [...names.values()];
}

function addLinkedName(
  node: AstNode,
  header: Header,
  pack: Package,
  names: Map<string, LinkedName>
): void {
  const token = node.tokn;
  const name = linkedNameOf(node, header);
  // After a syntax error the token may be another one.
  if (!name || token.value !== nameOf(node)) {
    return;
  }
  const path = pack.pathOfToken(token);
  const key = `${path}:${token.start}`;
  const isExternal = !!(node as Partial<FunctionProto>).isExternal;
  let linked = names.get(key);
  if (!linked) {
    linked = { name, path, token, units: new Set(), isDefined: !isExternal };
    names.set(key, linked);
  }
  // The object file of a package has the names of all headers that it uses.
  linked.units.add(isExternal ? pack.unit : path.replace(/\.\w+$/, ""));
}

/** What an assembly file has in common with others by a name, if anything. */
export function linkedByAssembly(
  { path, analysis }: AssemblyFile,
  name: string
): LinkedName | undefined {
  const symbol = analysis.assembly.symbols.get(name);
  const isDefined = symbol?.references.some(({ role }) => role === "export");
  const isImported = symbol?.references.some(({ role }) => role === "import");
  if (!isDefined && !isImported) {
    return undefined;
  }
  const units = new Set([path.replace(/\.s$/, "")]);
  return { name, path, token: undefined, units, isDefined: !!isDefined };
}

/**
 * Whether two files are ever linked into the same program: "maybe" if no
 * makefile here links one of them.
 */
export function shareProgram(
  a: LinkedName,
  b: LinkedName,
  programs: readonly ReadonlySet<string>[]
): boolean | "maybe" {
  const has = (program: ReadonlySet<string>, { units }: LinkedName) =>
    [...units].some((unit) => program.has(unit));
  if (
    has(a.units, b) ||
    programs.some((program) => has(program, a) && has(program, b))
  ) {
    return true;
  }
  const isKnown = (name: LinkedName) => programs.some((p) => has(p, name));
  return isKnown(a) && isKnown(b) ? false : "maybe";
}
