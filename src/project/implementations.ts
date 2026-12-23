import { counterpartOf, declarationOf } from "../parsers/kpl/analysis";
import {
  AstNode,
  ClassDef,
  FunctionProto,
  Interface,
  MethodProto,
  NamedType,
  TypeArg,
} from "../parsers/kpl/compiler/ast";
import { Op } from "../parsers/kpl/compiler/symbols";
import { listOf } from "../parsers/linker/units";
import type { Package, Project } from "./project";
import { linkedDefinitionsOf, Occurrence, useAt } from "./sharedName";

type Abstract = ClassDef | Interface;

/**
 * What a name in a KPL file promises, where it is written out: the body of a
 * function, also in assembly; that of a method, with those that override it; the
 * classes of an interface; and the subclasses of a class.
 */
export function implementationsAt(
  project: Project,
  offset: number
): Occurrence[] {
  const { own, file } = project;
  if (!own) {
    return linkedDefinitionsOf(project, offset);
  }
  const node = useAt(own, file, offset)?.node;
  const declaration = node && declarationOf(node, own.analysis.state);
  if (declaration) {
    project.include([own.pathOfToken(declaration.tokn)]);
  }
  switch (declaration?.op) {
    case Op.FUNCTION:
    case Op.FUNCTION_PROTO: {
      const proto = prototypeOf(declaration);
      return (proto as FunctionProto).isExternal
        ? linkedDefinitionsOf(project, offset)
        : bodiesOf(new Set([keyOf(proto, own)]), project);
    }
    case Op.METHOD:
    case Op.METHOD_PROTO: {
      const proto = prototypeOf(declaration) as MethodProto;
      // See "inheritMethodProtos" for this name; "super" is always that one.
      const isOfSuper = proto.selector?.startsWith("_super_");
      const owner = isOfSuper ? undefined : ownerOf(proto, own);
      const versions = owner
        ? versionsOf(proto, keyOf(owner, own), project)
        : new Set([keyOf(proto, own)]);
      return bodiesOf(versions, project);
    }
    case Op.INTERFACE:
      return classesIn(project, (cl, pack) =>
        abstractsIn(cl.implements).some((a) =>
          isA(a, keyOf(declaration, own), pack)
        )
      );
    case Op.CLASS_DEF: {
      const key = keyOf(declaration, own);
      const subclasses = classesIn(
        project,
        (cl, pack) => keyOf(cl, pack) !== key && isA(cl, key, pack)
      );
      return subclasses.length ? subclasses : behaviorOf(key, project);
    }
    default:
      return [];
  }
}

function prototypeOf(node: AstNode): AstNode {
  const isBody = node.op === Op.FUNCTION || node.op === Op.METHOD;
  return (isBody ? counterpartOf(node) : undefined) ?? node;
}

/** The same for a declaration in each package that uses its header. */
function keyOf({ tokn }: AstNode, pack: Package): string {
  return `${pack.pathOfToken(tokn)}:${tokn.start}`;
}

/** What declares a method itself; others have copies of it. */
function ownerOf({ tokn }: MethodProto, pack: Package): Abstract | undefined {
  const file = pack.pathOfToken(tokn);
  let owner: Abstract | undefined;
  for (const node of pack.analysis.state.parsedNodes) {
    if (
      (node.op === Op.CLASS_DEF || node.op === Op.INTERFACE) &&
      pack.pathOfToken(node.tokn) === file &&
      node.tokn.start < tokn.start &&
      node.tokn.start > (owner?.tokn.start ?? -1)
    ) {
      owner = node as Abstract;
    }
  }
  return owner;
}

/** The method itself, and what overrides it or stands in for it. */
function versionsOf(
  { selector }: MethodProto,
  owner: string,
  project: Project
): Set<string> {
  const versions = new Set<string>();
  for (const pack of project.packages) {
    for (const cl of listOf(pack.analysis.state.mainHeader?.classes)) {
      const version = cl.selectorMapping?.find(selector);
      if (version && isA(cl, owner, pack)) {
        versions.add(keyOf(version, pack));
      }
    }
  }
  return versions;
}

function bodiesOf(keys: ReadonlySet<string>, project: Project): Occurrence[] {
  return occurrences(project, function* (pack) {
    const header = pack.analysis.state.mainHeader;
    for (const proto of listOf(header?.functionProtos)) {
      if (keys.has(keyOf(proto, pack))) {
        yield proto.myFunction;
      }
    }
    for (const cl of listOf(header?.classes)) {
      for (const proto of listOf(cl.methodProtos)) {
        if (keys.has(keyOf(proto, pack))) {
          yield proto.myMethod;
        }
      }
    }
  });
}

function classesIn(
  project: Project,
  isWanted: (cl: ClassDef, pack: Package) => boolean
): Occurrence[] {
  return occurrences(project, (pack) =>
    [...listOf(pack.analysis.state.mainHeader?.classes)].filter((cl) =>
      isWanted(cl, pack)
    )
  );
}

function behaviorOf(key: string, project: Project): Occurrence[] {
  return occurrences(project, (pack) => {
    const { mainHeader, code } = pack.analysis.state;
    const names = [...listOf(mainHeader?.classes)]
      .filter((cl) => keyOf(cl, pack) === key)
      .map(({ id }) => id);
    return [...listOf(code?.behaviors)].filter(({ id }) => names.includes(id));
  });
}

/** The places of nodes that packages have themselves, each once. */
function occurrences(
  project: Project,
  nodesIn: (pack: Package) => Iterable<AstNode | null>
): Occurrence[] {
  const found = new Map<string, Occurrence>();
  for (const pack of project.packages) {
    for (const node of nodesIn(pack)) {
      const span = pack.analysis.spanOf(node?.tokn);
      const source = span && pack.analysis.source(span.file);
      if (node && source) {
        const path = pack.pathOfToken(node.tokn);
        const text = source.text.slice(span.start, span.end);
        const place = { path, span, text, isDeclaration: true, source };
        found.set(keyOf(node, pack), place);
      }
    }
  }
  return [...found.values()];
}

/** Whether one is, inherits from, or implements another. */
function isA(abstract: Abstract, key: string, pack: Package): boolean {
  const all = new Set([abstract]);
  for (const node of all) {
    if (keyOf(node, pack) === key) {
      return true;
    }
    const { superclassDef, implements: interfaces } = node as ClassDef;
    const above = abstractsIn(interfaces ?? (node as Interface).extends);
    for (const other of superclassDef ? [superclassDef, ...above] : above) {
      all.add(other);
    }
  }
  return false;
}

function abstractsIn(first: TypeArg | null | undefined): Abstract[] {
  return [...listOf(first)].flatMap(({ type }) => {
    const def = (type as NamedType | null)?.myDef;
    return def?.op === Op.INTERFACE ? (def as Interface) : [];
  });
}
