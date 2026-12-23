import {
  Abstract,
  AstNode,
  BoolConst,
  Catch,
  CharConst,
  ClassDef,
  ConstDecl,
  DoubleConst,
  ErrorDecl,
  Expression,
  FunctionDef,
  FunctionProto,
  FunctionType,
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
import { extractFileIndex, Token, tokenize } from "./compiler/lexer";
import type { Mapping } from "./compiler/mapping";
import {
  escapeChar,
  escapeString,
  formatDouble,
  typeToString,
} from "./compiler/reporting";
import type { CompilerState } from "./compiler/state";
import {
  buildSubstitution,
  copyParmListWithSubst,
  copyTypeWithSubst,
} from "./compiler/substitute";
import { Op } from "./compiler/symbols";

// Questions about a checked program.  Every name here may come from a program
// with errors, so any part of it can be missing.

export interface Named {
  readonly name: string;
  readonly node: AstNode;
}

/** The type with defined names and pointers to objects looked through. */
export function memberType(type: Type | null | undefined): Type | undefined {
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

/** Of a pointer to a function; undefined for anything else. */
export function functionTypeOf(
  type: Type | null | undefined
): FunctionType | undefined {
  const base = memberType(type);
  return base?.op === Op.FUNCTION_TYPE ? (base as FunctionType) : undefined;
}

/** From the type parameters of a class to the types in "List [Thread]". */
function argumentsOf(owner: Type | undefined) {
  const { myDef, typeArgs } = (memberType(owner) ?? {}) as Partial<NamedType>;
  const { typeParms } = (myDef ?? {}) as Partial<ClassDef>;
  return typeParms && typeArgs ? buildSubstitution(typeParms, typeArgs) : null;
}

/** The type of a field as a part of an object, such as one of a "List [T]". */
export function typeIn(type: Type, owner: Type | undefined): Type {
  const subst = argumentsOf(owner);
  return subst ? copyTypeWithSubst(type, subst) : type;
}

/** A method as an object of a type such as "List [Thread]" has it. */
export function withArguments<
  T extends AstNode & { parmList: Parameter; retType?: Type }
>(method: T, owner: Type | undefined): T {
  const subst = argumentsOf(owner);
  if (!subst) {
    return method;
  }
  const { parmList, retType } = method;
  return Object.assign(Object.create(method) as T, {
    parmList: copyParmListWithSubst(parmList, subst),
    retType: retType && copyTypeWithSubst(retType, subst),
  });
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

export function fieldsOf(first: VarDecl): Named[] {
  const fields: Named[] = [];
  for (let field = first; field; field = field.next) {
    fields.push({ name: field.id, node: field });
  }
  return fields;
}

const TYPE_OPS = new Set([Op.CLASS_DEF, Op.INTERFACE, Op.TYPE_DEF]);

/** Everything visible in the whole package, by name. */
export function packageNames(state: CompilerState): Named[] {
  return namesOf(state.mainHeader?.packageMapping);
}

export function errorNames(state: CompilerState): Named[] {
  return namesOf(state.mainHeader?.errorMapping);
}

/** By key, which is not the name in the declaration after a "renaming". */
export function namesOf(
  mapping: Mapping<string, AstNode> | null | undefined
): Named[] {
  const names: Named[] = [];
  if (!mapping) {
    return names;
  }
  for (let node = mapping.getFirst(); node; node = mapping.getNext()) {
    names.push({ name: mapping.getItsKey() ?? "", node });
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
  for (const { name } of localNames(
    state,
    extractFileIndex(token),
    token.start
  )) {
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

/**
 * What is visible at a byte offset but not in the whole package: parameters,
 * variables, and in a method the fields and type parameters.
 */
export function localNames(
  state: CompilerState,
  file: number,
  offset: number
): Named[] {
  const routine = routineAt(state, file, offset);
  if (!routine) {
    return [];
  }
  const names = [
    ...catchParameters(state, routine, offset),
    ...fieldsOf(routine.parmList),
    ...fieldsOf(routine.locals),
  ];
  const cl = routine.op === Op.METHOD ? (routine as Method).myClass : null;
  return cl
    ? [...names, ...fieldsOf(cl.fields), ...typeParmsOf(cl.typeParms)]
    : names;
}

/** The parameters of each "catch" in a routine that is open at an offset. */
function catchParameters(
  state: CompilerState,
  routine: MethOrFunction,
  offset: number
): Named[] {
  const file = extractFileIndex(routine.tokn);
  const { start } = routine.tokn;
  const catches = new Map<number, Catch>();
  for (const node of state.parsedNodes) {
    const { tokn } = node;
    if (
      node.op === Op.CATCH &&
      extractFileIndex(tokn) === file &&
      start < tokn.start &&
      tokn.start <= offset
    ) {
      catches.set(tokn.start - start, node as Catch);
    }
  }
  if (!catches.size) {
    return [];
  }
  // The nodes do not say where the last "catch" of a "try" ends.
  const text = state.files[file].bytes
    .slice(start, offset)
    .replace(/[\x80-\xff]/g, " "); // As in sourceTokens.
  const open: Named[][] = [];
  tokenize("", text).forEach(({ type }, i, tokens) => {
    if (type === Op.TRY) {
      open.push([]);
    } else if (type === Op.END_TRY) {
      open.pop();
    } else if (type === Op.CATCH && open.length) {
      const { parmList } = catches.get(tokens[i + 1]?.start) ?? {};
      open[open.length - 1] = parmList ? fieldsOf(parmList) : [];
    }
  });
  return open.flat();
}

export function typeParmsOf(first: TypeParm): Named[] {
  const parms: Named[] = [];
  for (let parm = first; parm; parm = parm.next) {
    parms.push({ name: parm.id, node: parm });
  }
  return parms;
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
  const parms = typeParmsOf(first).map(({ node }) => signatureOf(node));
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
