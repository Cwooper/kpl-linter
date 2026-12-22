import {
  Abstract,
  AstNode,
  BoolConst,
  CharConst,
  ClassDef,
  ConstDecl,
  DoubleConst,
  ErrorDecl,
  Expression,
  FunctionDef,
  FunctionProto,
  IntConst,
  Method,
  MethodProto,
  MethOrFunction,
  NamedType,
  Parameter,
  PtrType,
  RecordType,
  SendExpr,
  StringConst,
  Type,
  TypeDef,
  TypeParm,
  Uses,
  VarDecl,
} from "./compiler/ast";
import { extractFileIndex, Token } from "./compiler/lexer";
import {
  escapeChar,
  escapeString,
  formatDouble,
  typeToString,
} from "./compiler/reporting";
import type { CompilerState } from "./compiler/state";
import { Op } from "./compiler/symbols";

// Questions about a checked program.  Every name here may come from a program
// with errors, so any part of it can be missing.

export interface Named {
  readonly name: string;
  readonly node: AstNode;
}

/** The type with defined names and pointers to objects looked through. */
function memberType(type: Type | null | undefined): Type | undefined {
  // Bounded because a program with errors can have circular definitions.
  for (let i = 0; type && i < 100; i++) {
    if (type.op === Op.PTR_TYPE) {
      type = (type as PtrType).baseType;
    } else if (type.op === Op.NAMED_TYPE) {
      const def = (type as NamedType).myDef;
      if (def?.op === Op.TYPE_DEF) {
        type = (def as TypeDef).type;
      } else if (def?.op === Op.TYPE_PARM) {
        type = (def as TypeParm).type;
      } else {
        return type;
      }
    } else {
      return type;
    }
  }
  return undefined;
}

/** The type of an expression as it was written. */
export function expressionType(expr: Expression): Type | undefined {
  // Checking wraps a pointer in a dereference before looking up a member.
  const inserted = !expr.checkedType && expr.op === Op.SEND_EXPR;
  return (
    (inserted ? (expr as SendExpr).receiver?.checkedType : expr.checkedType) ??
    undefined
  );
}

/**
 * The fields and methods that can follow "expr.", or all of them: operators
 * and methods such as "at:put:" are not used with a period.
 */
export function membersOf(
  type: Type | null | undefined,
  which: "afterPeriod" | "all" = "afterPeriod"
): Named[] {
  const base = memberType(type);
  if (base?.op === Op.RECORD_TYPE) {
    return fieldsOf((base as RecordType).fields);
  }
  const def = base?.op === Op.NAMED_TYPE ? (base as NamedType).myDef : null;
  if (def?.op !== Op.CLASS_DEF && def?.op !== Op.INTERFACE) {
    return [];
  }
  const fields =
    def.op === Op.CLASS_DEF ? fieldsOf((def as ClassDef).fields) : [];
  const methods: Named[] = [];
  const others: Named[] = [];
  for (const proto of (def as Abstract).selectorMapping?.values() ?? []) {
    const isNormal = proto.kind === Op.NORMAL;
    (isNormal ? methods : others).push({ name: nameOf(proto), node: proto });
  }
  return [...fields, ...methods, ...(which === "all" ? others : [])];
}

function fieldsOf(first: VarDecl): Named[] {
  const fields: Named[] = [];
  for (let field = first; field; field = field.next) {
    fields.push({ name: field.id, node: field });
  }
  return fields;
}

const TYPE_OPS = new Set([Op.CLASS_DEF, Op.INTERFACE, Op.TYPE_DEF]);

/** Everything visible in the whole package, by name. */
export function packageNames(state: CompilerState): Named[] {
  const names = new Map<string, AstNode>();
  const header = state.mainHeader;
  for (const node of header?.packageMapping?.values() ?? []) {
    names.set(nameOf(node), node);
  }
  return [...names].map(([name, node]) => ({ name, node }));
}

export function errorNames(state: CompilerState): Named[] {
  const names: Named[] = [];
  for (const node of state.mainHeader?.errorMapping?.values() ?? []) {
    names.push({ name: node.id, node });
  }
  return names;
}

export function isTypeName({ node }: Named): boolean {
  return TYPE_OPS.has(node.op);
}

export function* typeNames(state: CompilerState): Iterable<string> {
  yield* ["int", "char", "bool", "double", "void", "anyType"];
  for (const named of packageNames(state)) {
    if (isTypeName(named)) {
      yield named.name;
    }
  }
}

export function functionNames(state: CompilerState): string[] {
  return packageNames(state)
    .filter(({ node }) => node.op === Op.FUNCTION_PROTO)
    .map(({ name }) => name);
}

/** The names that a variable or function at this token could have been. */
export function* variableNames(
  state: CompilerState,
  token: Token
): Iterable<string> {
  yield* ["null", "self", "true", "false"];
  const routine = routineOf(token, state);
  for (const { name } of routine ? localNames(routine) : []) {
    yield name;
  }
  for (const named of packageNames(state)) {
    if (!isTypeName(named)) {
      yield named.name;
    }
  }
}

/** The innermost function, method, or closure at a byte offset. */
export function routineAt(
  state: CompilerState,
  file: number,
  offset: number
): MethOrFunction | undefined {
  let found: MethOrFunction | undefined;
  for (const node of state.parsedNodes) {
    if (
      (node.op === Op.FUNCTION || node.op === Op.METHOD) &&
      extractFileIndex(node.tokn) === file &&
      node.tokn.start <= offset &&
      (!node.endTokn || offset <= node.endTokn.start) &&
      (!found || node.tokn.start >= found.tokn.start)
    ) {
      found = node as MethOrFunction;
    }
  }
  return found;
}

/** The routine that a token is in. */
export function routineOf(
  token: Token,
  state: CompilerState
): MethOrFunction | undefined {
  return routineAt(state, extractFileIndex(token), token.start);
}

/** The node that the parser made at a token. */
export function nodeAt(
  token: Token,
  op: Op,
  state: CompilerState
): AstNode | undefined {
  return state.parsedNodes.find((n) => n.op === op && n.tokn === token);
}

/** The class that declares a method. */
export function classOf(
  proto: MethodProto,
  state: CompilerState
): ClassDef | undefined {
  return state.parsedNodes.find((node) => {
    let p = node.op === Op.CLASS_DEF ? (node as ClassDef).methodProtos : null;
    while (p && p !== proto) {
      p = p.next;
    }
    return !!p;
  }) as ClassDef | undefined;
}

/** Parameters, variables, and for a method the fields and type parameters. */
export function localNames(routine: MethOrFunction): Named[] {
  const names = [...fieldsOf(routine.parmList), ...fieldsOf(routine.locals)];
  if (routine.op === Op.METHOD) {
    const cl = (routine as Method).myClass;
    if (cl) {
      names.push(...fieldsOf(cl.fields));
      for (let parm = cl.typeParms; parm; parm = parm.next) {
        names.push({ name: parm.id, node: parm });
      }
    }
  }
  return names;
}

/** Empty if the file ends before the name. */
function selectorOf({ selector }: MethodProto | Method | SendExpr): string {
  return ((selector as string | null) ?? "").replace("_prefix_", "");
}

/** Empty for a node without a name, and if the file ends before the name. */
export function nameOf(node: AstNode): string {
  if (
    node.op === Op.METHOD ||
    node.op === Op.METHOD_PROTO ||
    node.op === Op.SEND_EXPR
  ) {
    return selectorOf(node as MethodProto | Method | SendExpr);
  } else if (node.op === Op.HEADER) {
    return (node as unknown as { packageName: string }).packageName;
  }
  return (node as unknown as { id: string | null }).id ?? "";
}

const WORDS = new Map<Op, string>([
  [Op.GLOBAL, "global variable"],
  [Op.LOCAL, "local variable"],
  [Op.PARAMETER, "parameter"],
  [Op.CLASS_FIELD, "field"],
  [Op.RECORD_FIELD, "record field"],
  [Op.CONST_DECL, "constant"],
  [Op.ERROR_DECL, "error"],
  [Op.TYPE_DEF, "type"],
  [Op.TYPE_PARM, "type parameter"],
  [Op.FUNCTION_PROTO, "function"],
  [Op.FUNCTION, "function"],
  [Op.METHOD_PROTO, "method"],
  [Op.METHOD, "method"],
  [Op.CLASS_DEF, "class"],
  [Op.INTERFACE, "interface"],
  [Op.HEADER, "package"],
]);

/** Such as "local variable" or "class". */
export function kindOf(node: AstNode): string {
  return WORDS.get(node.op) ?? "";
}

/** A declaration as one would write it in KPL. */
export function signatureOf(node: AstNode): string {
  switch (node.op) {
    case Op.GLOBAL:
    case Op.LOCAL:
    case Op.PARAMETER:
    case Op.CLASS_FIELD:
    case Op.RECORD_FIELD:
      return `${nameOf(node)}: ${typeName((node as VarDecl).type)}`;
    case Op.CONST_DECL:
      return `const ${nameOf(node)}${constantValue(node as ConstDecl)}`;
    case Op.ERROR_DECL:
      return `${nameOf(node)} ${parameters((node as ErrorDecl).parmList)}`;
    case Op.TYPE_DEF:
      return `type ${nameOf(node)} = ${typeName((node as TypeDef).type)}`;
    case Op.TYPE_PARM:
      return `${nameOf(node)}: ${typeName((node as TypeParm).type)}`;
    case Op.FUNCTION_PROTO:
    case Op.FUNCTION: {
      const { parmList, retType } = node as FunctionProto | FunctionDef;
      const external = (node as FunctionProto).isExternal ? "external " : "";
      return `${external}function ${nameOf(node)} ${parameters(
        parmList
      )}${returns(retType)}`;
    }
    case Op.METHOD_PROTO:
    case Op.METHOD:
      return methodSignature(node as MethodProto | Method);
    case Op.CLASS_DEF: {
      const { typeParms, superclass, implements: impl } = node as ClassDef;
      const lines = [`class ${nameOf(node)}${typeParameters(typeParms)}`];
      if (impl) {
        const types: string[] = [];
        for (let arg = impl; arg; arg = arg.next) {
          types.push(typeName(arg.type));
        }
        lines.push(`  implements ${types.join(", ")}`);
      }
      if (superclass) {
        lines.push(`  superclass ${typeName(superclass)}`);
      }
      return lines.join("\n");
    }
    case Op.INTERFACE:
      return `interface ${nameOf(node)}`;
    case Op.USES:
      return `uses ${(node as Uses).id}`;
    case Op.HEADER:
      return `header ${nameOf(node)}`;
    default:
      return nameOf(node);
  }
}

export function typeName(type: Type | null | undefined): string {
  return type ? typeToString(type, false) : "?";
}

function methodSignature(node: MethodProto | Method): string {
  const { kind, parmList, retType } = node;
  if (kind === Op.KEYWORD) {
    // "at:put:" is written "at: (i: int) put: (x: char)"
    const parms = fieldsOf(parmList);
    const parts = selectorOf(node)
      .split(":")
      .slice(0, -1)
      .map(
        (word, i) => `${word}: (${parms[i] ? signatureOf(parms[i].node) : ""})`
      );
    return `method ${parts.join(" ")}${returns(retType)}`;
  }
  const fix =
    kind === Op.INFIX ? "infix " : kind === Op.PREFIX ? "prefix " : "";
  return `method ${fix}${nameOf(node)} ${parameters(parmList)}${returns(
    retType
  )}`;
}

function parameters(first: Parameter): string {
  return `(${fieldsOf(first)
    .map(({ node }) => signatureOf(node))
    .join(", ")})`;
}

function typeParameters(first: TypeParm): string {
  const parms: string[] = [];
  for (let parm = first; parm; parm = parm.next) {
    parms.push(signatureOf(parm));
  }
  return parms.length ? ` [${parms.join(", ")}]` : "";
}

function returns(type: Type): string {
  return !type || type.op === Op.VOID_TYPE ? "" : ` returns ${typeName(type)}`;
}

/** " = 5" if the compiler could work it out. */
function constantValue({ expr }: ConstDecl): string {
  switch (expr?.op) {
    case Op.INT_CONST:
      return ` = ${(expr as IntConst).ivalue}`;
    case Op.DOUBLE_CONST:
      return ` = ${formatDouble((expr as DoubleConst).rvalue)}`;
    case Op.CHAR_CONST:
      return ` = '${escapeChar((expr as CharConst).ivalue)}'`;
    case Op.BOOL_CONST:
      return ` = ${(expr as BoolConst).ivalue ? "true" : "false"}`;
    case Op.STRING_CONST:
      return ` = "${escapeString((expr as StringConst).svalue)}"`;
    case Op.NULL_CONST:
      return " = null";
    default:
      return "";
  }
}
