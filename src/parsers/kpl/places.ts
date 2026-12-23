import {
  Abstract,
  ArrayAccess,
  ArrayType,
  AstNode,
  FieldAccess,
  IntConst,
  nextInList,
  SendExpr,
  Type,
  VarDecl,
  VariableExpr,
} from "./compiler/ast";
import type { Token } from "./compiler/lexer";
import { Op } from "./compiler/symbols";
import {
  getArrayType,
  getClassDef,
  getInterface,
  getPtrType,
} from "./compiler/typeQueries";

// Which variable or field an expression of a checked program stands for.

/**
 * A variable and the fields after it, as in ".self.12.7." for "self.fcb.lock".
 * Two expressions with the same path are the same place in memory, as long as
 * nothing in the path is assigned.
 */
export type Path = string;

const SELF = ".self.";

/** Where each node has its statements and expressions. */
const PARTS = new Map<Op, readonly string[]>([
  [Op.FUNCTION, ["locals", "stmts"]],
  [Op.METHOD, ["locals", "stmts"]],
  [Op.LOCAL, ["initExpr"]],
  [Op.IF_STMT, ["expr", "thenStmts", "elseStmts"]],
  [Op.ASSIGN_STMT, ["expr", "lvalue"]],
  [Op.CALL_STMT, ["expr"]],
  [Op.SEND_STMT, ["expr"]],
  [Op.WHILE_STMT, ["expr", "stmts"]],
  [Op.DO_STMT, ["stmts", "expr"]],
  [Op.RETURN_STMT, ["expr"]],
  [Op.FOR_STMT, ["expr1", "expr2", "expr3", "lvalue", "stmts"]],
  [Op.SWITCH_STMT, ["expr", "caseList", "defaultStmts"]],
  [Op.CASE, ["stmts"]],
  [Op.TRY_STMT, ["stmts", "catchList"]],
  [Op.CATCH, ["stmts"]],
  [Op.THROW_STMT, ["argList"]],
  [Op.FREE_STMT, ["expr"]],
  [Op.CALL_EXPR, ["argList"]],
  [Op.SEND_EXPR, ["receiver", "argList"]],
  [Op.FIELD_ACCESS, ["expr"]],
  [Op.ARRAY_ACCESS, ["arrayExpr", "indexExpr"]],
  [Op.CONSTRUCTOR, ["countValueList", "fieldInits"]],
  [Op.AS_PTR_TO_EXPR, ["expr"]],
  [Op.AS_INTEGER_EXPR, ["expr"]],
  [Op.ARRAY_SIZE_EXPR, ["expr"]],
  [Op.IS_INSTANCE_OF_EXPR, ["expr"]],
  [Op.IS_KIND_OF_EXPR, ["expr"]],
  [Op.DYNAMIC_CHECK, ["expr"]],
  [Op.ARGUMENT, ["expr"]],
  [Op.COUNT_VALUE, ["count", "value"]],
  [Op.FIELD_INIT, ["expr"]],
]);

const NO_PARTS: readonly AstNode[] = [];

/** The statements and expressions right below a node, as they are run. */
export function partsOf(node: AstNode): readonly AstNode[] {
  const names = PARTS.get(node.op);
  if (!names) {
    return NO_PARTS;
  }
  const parts: AstNode[] = [];
  for (const name of names) {
    let part = (node as unknown as Record<string, AstNode | null>)[name];
    for (; part; part = nextInList(part)) {
      parts.push(part);
    }
  }
  return parts;
}

export function isPrimitive(node: AstNode, op: Op): node is SendExpr {
  return node?.op === Op.SEND_EXPR && (node as SendExpr).primitiveSymbol === op;
}

/** The variable or field that a name is, as opposed to one of its elements. */
export function variableOf(node: AstNode): VarDecl | undefined {
  let def: AstNode | null = null;
  if (node?.op === Op.VARIABLE_EXPR) {
    def = (node as VariableExpr).myDef;
  } else if (node?.op === Op.FIELD_ACCESS) {
    def = (node as FieldAccess).myDef;
  }
  return def && def.op !== Op.FUNCTION_PROTO ? (def as VarDecl) : undefined;
}

export function isLocal(def: AstNode): boolean {
  return def.op === Op.LOCAL || def.op === Op.PARAMETER;
}

export function intValue(node: AstNode | null): number | undefined {
  return node?.op === Op.INT_CONST ? (node as IntConst).ivalue : undefined;
}

/** The type of an expression, also of a dereference that checking inserted. */
function typeOf(node: AstNode): Type | undefined {
  const pointer =
    !node.checkedType && isPrimitive(node, Op.PRIMITIVE_DEREF)
      ? getPtrType(node.receiver.checkedType)
      : null;
  return pointer?.baseType ?? node.checkedType ?? undefined;
}

export function classOfReceiver({ receiver }: SendExpr): Abstract | undefined {
  const type = typeOf(receiver);
  return type && (getClassDef(type) ?? getInterface(type) ?? undefined);
}

/** The number of elements, if the type of an array says it. */
export function sizeOfArray(array: AstNode): number | undefined {
  const type = typeOf(array);
  const arrayType = type && (getArrayType(type) as ArrayType | null);
  return intValue(arrayType?.sizeExpr ?? null);
}

/** Without a dereference or "&" around it. */
export function withoutPointer(node: AstNode): AstNode {
  while (
    isPrimitive(node, Op.PRIMITIVE_DEREF) ||
    isPrimitive(node, Op.PRIMITIVE_ADDRESS_OF)
  ) {
    node = node.receiver;
  }
  return node;
}

/** The variable or field at a place, or the one that has the array it is in. */
export function holderOf(node: AstNode): VarDecl | undefined {
  node = withoutPointer(node);
  while (node.op === Op.ARRAY_ACCESS) {
    node = withoutPointer((node as ArrayAccess).arrayExpr);
  }
  return variableOf(node);
}

/** The first token of an expression such as "self.fcb.lock.Lock ()". */
export function firstToken(node: AstNode): Token {
  for (;;) {
    let left: AstNode | undefined;
    if (node.op === Op.FIELD_ACCESS) {
      left = (node as FieldAccess).expr;
    } else if (node.op === Op.ARRAY_ACCESS) {
      left = (node as ArrayAccess).arrayExpr;
    } else if (node.op === Op.SEND_EXPR) {
      left = (node as SendExpr).receiver;
    }
    // A "*" or "&" that was written comes before its operand.
    if (!left || left.tokn.tokenPos > node.tokn.tokenPos) {
      return node.usedAt ?? node.tokn;
    }
    node = left;
  }
}

/** The last token of an operand such as "i + 1", without a ")" or "]". */
export function lastToken(node: AstNode): Token {
  // A constant is in the tree as the value from where it is defined.
  let last = node.usedAt ?? node.tokn;
  for (const part of partsOf(node)) {
    const token = lastToken(part);
    last = token.tokenPos > last.tokenPos ? token : last;
  }
  return last;
}

/** Such as "self.fcb.lock", or undefined if it has other parts. */
export function textOf(node: AstNode): string | undefined {
  node = withoutPointer(node);
  if (node.op === Op.SELF_EXPR) {
    return "self";
  } else if (node.op === Op.VARIABLE_EXPR) {
    return (node as VariableExpr).id;
  } else if (node.op === Op.FIELD_ACCESS) {
    const { expr, id } = node as FieldAccess;
    const object = textOf(expr);
    return object && `${object}.${id}`;
  } else if (node.op === Op.ARRAY_ACCESS) {
    const { arrayExpr, indexExpr } = node as ArrayAccess;
    const array = textOf(arrayExpr);
    const index = intValue(indexExpr) ?? textOf(indexExpr);
    return array && index !== undefined ? `${array}[${index}]` : undefined;
  }
  return undefined;
}

/** Names the variables of a program and the places in it. */
export class Places {
  // By token, since a subclass has copies of the fields that it inherits.
  private readonly names = new Map<Token, string>();

  /** Unique, and with a "%" for a local variable or a parameter. */
  nameOf(def: AstNode): string {
    let name = this.names.get(def.tokn);
    if (name === undefined) {
      name = `${isLocal(def) ? "%" : ""}${this.names.size}`;
      this.names.set(def.tokn, name);
    }
    return name;
  }

  ofVariable(def: AstNode): Path {
    return `${def.op === Op.CLASS_FIELD ? SELF : "."}${this.nameOf(def)}.`;
  }

  /** Looks through pointers: "lock" and "& lock" are the same place. */
  of(node: AstNode): Path | undefined {
    node = withoutPointer(node);
    if (node.op === Op.SELF_EXPR || node.op === Op.SUPER_EXPR) {
      return SELF;
    } else if (node.op === Op.FIELD_ACCESS) {
      const { expr, myDef } = node as FieldAccess;
      const object = this.of(expr);
      return object && myDef && `${object}${this.nameOf(myDef)}.`;
    } else if (node.op === Op.ARRAY_ACCESS) {
      const { arrayExpr, indexExpr } = node as ArrayAccess;
      const array = this.of(arrayExpr);
      const value = intValue(indexExpr);
      const index = value === undefined ? this.of(indexExpr) : `.#${value}.`;
      return array && index && `${array}[${index}].`;
    }
    const def = variableOf(node);
    return def && this.ofVariable(def);
  }

  isIn(path: Path, def: AstNode): boolean {
    return path.includes(`.${this.nameOf(def)}.`);
  }

  isInElementOf(path: Path, array: AstNode): boolean {
    return path.includes(`.${this.nameOf(array)}.[`);
  }
}

/** Whether a place is in a global variable or in "self". */
function isShared(path: Path): boolean {
  return !path.includes("%");
}

/** The name of the field or variable at the end, or of the array there. */
export function lastName(path: Path): string {
  const isElement = path.endsWith("].");
  const end = isElement ? path.indexOf("[") - 1 : path.length - 1;
  return path.slice(path.lastIndexOf(".", end - 1) + 1, end);
}

/** What a path in a method is for a caller that sends it to "receiver". */
export function seenByCaller(
  path: Path,
  receiver: Path | undefined
): Path | undefined {
  if (path.startsWith(SELF)) {
    return receiver && receiver + path.slice(SELF.length);
  }
  return isShared(path) ? path : undefined;
}
