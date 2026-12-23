import type { Analysis } from "./analysis";
import {
  ArrayType,
  AstNode,
  ClassDef,
  FunctionProto,
  NamedType,
  Parameter,
  RecordType,
  Type,
  TypeDef,
  TypeParm,
  VarDecl,
} from "./compiler/ast";
import { Op } from "./compiler/symbols";

/**
 * Where the compiler puts what a declaration is about, for reading and writing
 * the assembly that uses it.  Empty where that says nothing, and where any of
 * it is not known.
 */
export function layoutOf(
  node: AstNode,
  analysis: Analysis,
  /** Then it matters for any function where its arguments are. */
  isForAssembly = false
): string {
  if (isUncertain(node, analysis)) {
    return "";
  }
  switch (node.op) {
    case Op.CLASS_FIELD:
    case Op.RECORD_FIELD: {
      const { offset, sizeInBytes, type } = node as VarDecl;
      return offset < 0 || sizeInBytes < 0
        ? ""
        : `Offset ${offset}, ${bytes(sizeInBytes)}${elements(type, offset)}.`;
    }
    case Op.PARAMETER: {
      const parameter = node as Parameter;
      const isExternal = analysis.state.parsedNodes.some(
        (other) => isExternalFunction(other) && has(other, parameter)
      );
      return isExternal && parameter.offset >= 0
        ? `On entry at ${onEntry(parameter)}.`
        : sizeOfWhole(parameter.type);
    }
    case Op.GLOBAL:
    case Op.LOCAL:
      return sizeOfWhole((node as VarDecl).type);
    case Op.TYPE_DEF:
      return sizeOfWhole((node as TypeDef).type);
    case Op.CLASS_DEF: {
      const { sizeInBytes } = node as ClassDef;
      return sizeInBytes < 0
        ? ""
        : `${bytes(sizeInBytes)}, of which the first 4 say what class it is.`;
    }
    case Op.FUNCTION_PROTO:
      return isForAssembly || isExternalFunction(node)
        ? callOf(node as FunctionProto)
        : "";
    default:
      return "";
  }
}

/** Because a part of the declaration may be lost to a syntax error. */
function isUncertain(node: AstNode, analysis: Analysis): boolean {
  const file = analysis.spanOf(node.tokn)?.file;
  return analysis.state.reports.some((report) => {
    const isSyntax = report.kind === "syntax" || report.kind === "lexical";
    const where = isSyntax && analysis.spanOf(report.token)?.file;
    return where && (where === file || where.endsWith(".h"));
  });
}

/** Of an array, a record, or an object; the size of the others is no news. */
function sizeOfWhole(type: Type): string {
  const stored = storedType(type);
  const size =
    stored?.op === Op.ARRAY_TYPE ||
    stored?.op === Op.RECORD_TYPE ||
    stored?.op === Op.CLASS_DEF
      ? sizeOf(type)
      : -1;
  return size < 0 ? "" : `${bytes(size)}${elements(type, 0)}.`;
}

/** The number of elements is stored in front of them. */
function elements(type: Type, offset: number): string {
  const stored = storedType(type);
  if (stored?.op !== Op.ARRAY_TYPE) {
    return "";
  }
  const { sizeOfElements } = stored as ArrayType;
  return sizeOfElements < 0
    ? ""
    : `: the number of elements, and from offset ${offset + 4} on ` +
        `the elements, ${bytes(sizeOfElements)} each`;
}

/** "call" pushes the return address, so all is 4 bytes further than before. */
function callOf({ parmList, retType }: FunctionProto): string {
  const places: string[] = [];
  for (let parm = parmList; parm; parm = parm.next as Parameter) {
    if (parm.offset < 0 || parm.sizeInBytes < 0) {
      return "";
    }
    places.push(`${parm.id} at ${onEntry(parm)}`);
  }
  const size = retType?.op === Op.VOID_TYPE ? 0 : sizeOf(retType);
  if (size < 0) {
    return "";
  }
  const lines: string[] = [];
  if (places.length) {
    lines.push(`On entry: ${places.join(", ")}.`);
  }
  if (size) {
    lines.push(`The result goes to [r15+4]${unlessWord(size)}.`);
  }
  return lines.join("\n");
}

function onEntry({ offset, sizeInBytes }: Parameter): string {
  return `[r15+${offset - 4}]${unlessWord(sizeInBytes)}`;
}

function unlessWord(size: number): string {
  return size === 4 ? "" : ` (${bytes(size)})`;
}

function bytes(count: number): string {
  return count === 1 ? "1 byte" : `${count} bytes`;
}

function isExternalFunction(node: AstNode): boolean {
  return (
    node.op === Op.FUNCTION_PROTO && !!(node as FunctionProto).isExternal
  );
}

function has(proto: AstNode, parameter: Parameter): boolean {
  let parm: VarDecl | null = (proto as FunctionProto).parmList;
  while (parm && parm !== parameter) {
    parm = parm.next;
  }
  return !!parm;
}

function sizeOf(type: Type): number {
  const stored = storedType(type);
  switch (stored?.op) {
    case Op.CHAR_TYPE:
    case Op.BOOL_TYPE:
      return 1;
    case Op.INT_TYPE:
    case Op.PTR_TYPE:
      return 4;
    case Op.DOUBLE_TYPE:
      return 8;
    case Op.ARRAY_TYPE: {
      const { sizeInBytes, sizeOfElements } = stored as ArrayType;
      return sizeOfElements < 0 ? -1 : sizeInBytes;
    }
    case Op.RECORD_TYPE:
      return (stored as RecordType).sizeInBytes;
    case Op.CLASS_DEF:
      return (stored as ClassDef).sizeInBytes;
    case Op.TYPE_PARM:
      return (stored as TypeParm).fourByteRestricted ? 4 : -1;
    default:
      return -1;
  }
}

/** Like "getTypeDef", but for a program with errors, such as a circle. */
function storedType(type: Type | null): AstNode | undefined {
  let node: AstNode | null = type;
  for (let i = 0; i < 100 && node?.op === Op.NAMED_TYPE; i++) {
    node = (node as NamedType).myDef;
    if (node?.op === Op.TYPE_DEF) {
      node = (node as TypeDef).type;
    }
  }
  return node ?? undefined;
}
