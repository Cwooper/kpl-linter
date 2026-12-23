import type { NameClass } from "../shared/nameClass";
import { Analysis, declarationOf, isDeclaration } from "./analysis";
import {
  AstNode,
  CallExpr,
  ConstDecl,
  ErrorDecl,
  Header,
  MethodProto,
  Renaming,
  Uses,
} from "./compiler/ast";
import { extractFileIndex, Token } from "./compiler/lexer";
import type { CompilerState } from "./compiler/state";
import { primitiveSymbolOf } from "./compiler/strings";
import { Op } from "./compiler/symbols";
import { nameOf } from "./program";
import { SourceTokens, sourceTokens } from "./sourceTokens";

// Which name is a constant, a field, a parameter, and so on, for highlighting.

/** The language has no other static variables than global ones. */
const CLASSES = new Map<Op, NameClass>([
  [Op.HEADER, { type: "namespace", modifiers: [] }],
  [Op.CLASS_DEF, { type: "class", modifiers: [] }],
  [Op.INTERFACE, { type: "interface", modifiers: [] }],
  [Op.TYPE_DEF, { type: "type", modifiers: [] }],
  [Op.TYPE_PARM, { type: "typeParameter", modifiers: [] }],
  [Op.CONST_DECL, { type: "variable", modifiers: ["readonly"] }],
  [Op.GLOBAL, { type: "variable", modifiers: ["static"] }],
  [Op.LOCAL, { type: "variable", modifiers: [] }],
  [Op.PARAMETER, { type: "parameter", modifiers: [] }],
  [Op.CLASS_FIELD, { type: "property", modifiers: [] }],
  [Op.RECORD_FIELD, { type: "property", modifiers: [] }],
  [Op.FUNCTION_PROTO, { type: "function", modifiers: [] }],
  [Op.FUNCTION, { type: "function", modifiers: [] }],
  [Op.METHOD_PROTO, { type: "method", modifiers: [] }],
  [Op.METHOD, { type: "method", modifiers: [] }],
  [Op.ERROR_DECL, { type: "event", modifiers: [] }],
]);
const ENUM_MEMBER: NameClass = { type: "enumMember", modifiers: ["readonly"] };
const BUILT_IN: NameClass = { type: "function", modifiers: ["defaultLibrary"] };

/** The tokens of a file, and for each what it names, if that is known. */
export interface ClassifiedTokens {
  readonly source: SourceTokens;
  readonly classes: readonly (NameClass | undefined)[];
}

/**
 * While someone types, the program has errors most of the time, and the parser
 * makes nothing, or something else, of what is around them.  So that the colors
 * do not change back and forth, "before" is what to go by after a syntax error,
 * and for a name that is not known after any other.
 */
export function classifyNames(
  analysis: Analysis,
  file: string,
  before?: ClassifiedTokens
): ClassifiedTokens {
  const { state } = analysis;
  const source = sourceTokens(analysis, file);
  const found = classesFromNodes(state, file);
  const hasErrors = state.errorsDetected > 0;
  const hasSyntaxErrors = state.reports.some(({ kind }) =>
    ["syntax", "lexical"].includes(kind)
  );
  const placeBefore =
    hasErrors && before ? sameTokens(before.source, source) : () => -1;
  const classes = source.tokens.map(({ type, start }, i) => {
    if (type !== Op.ID) {
      return undefined;
    } else if (i === 1 && [Op.HEADER, Op.CODE].includes(source.type(0))) {
      return CLASSES.get(Op.HEADER);
    }
    const old = before?.classes[placeBefore(i)];
    const now = found.get(start);
    const inPackage = () =>
      classOf(state.mainHeader?.packageMapping?.find(source.textAt(i)));
    return (
      (hasSyntaxErrors ? old : now) ??
      (hasSyntaxErrors ? now : old) ??
      (hasErrors ? inPackage() : undefined)
    );
  });
  return { source, classes };
}

/** For the place of a token, its place in the text before a change, or -1. */
function sameTokens(
  before: SourceTokens,
  after: SourceTokens
): (i: number) => number {
  const [a, b] = [before.tokens.length, after.tokens.length];
  const shortest = Math.min(a, b);
  let first = 0;
  while (first < shortest && before.textAt(first) === after.textAt(first)) {
    first++;
  }
  let last = 0;
  while (
    last < shortest - first &&
    before.textAt(a - 1 - last) === after.textAt(b - 1 - last)
  ) {
    last++;
  }
  return (i) => (i < first ? i : i >= b - last ? i + a - b : -1);
}

/** By where the name is in the file. */
function classesFromNodes(
  state: CompilerState,
  file: string
): Map<number, NameClass> {
  const classes = new Map<number, NameClass>();
  // The parser adds nodes of its own at the position of an existing one, and
  // after a syntax error a token may be another one than the name.
  const add = (token: Token | null, name: string, found?: NameClass) => {
    if (token?.value === name && found && !classes.has(token.start)) {
      classes.set(token.start, found);
    }
  };
  for (const node of state.parsedNodes) {
    if (state.files[extractFileIndex(node.tokn)]?.name !== file) {
      continue;
    }
    if (node.op === Op.USES) {
      addRenamings(node as Uses, add);
    }
    const found = classOfName(node, state);
    const { wordTokns = [] } = node as Partial<MethodProto>;
    if (wordTokns.length) {
      wordTokns.forEach((word) => add(word, word.value as string, found));
    } else {
      add(node.tokn, nameOf(node), found);
    }
  }
  return classes;
}

function addRenamings(
  { myDef, renamings }: Uses,
  add: (token: Token | null, name: string, found?: NameClass) => void
): void {
  const header = myDef as Header | null;
  for (let r = renamings as Renaming | null; r; r = r.next) {
    let error = header?.errors as ErrorDecl | null | undefined;
    while (error && error.id !== r.from) {
      error = error.next;
    }
    const found = classOf(header?.packageMapping?.find(r.from) ?? error);
    add(r.tokn, r.from, found);
    add(r.toTokn, r.to, found);
  }
}

function classOfName(
  node: AstNode,
  state: CompilerState
): NameClass | undefined {
  const declaration = declarationOf(node, state);
  if (!declaration) {
    const isBuiltIn =
      node.op === Op.CALL_EXPR && primitiveSymbolOf((node as CallExpr).id);
    return isBuiltIn ? BUILT_IN : undefined;
  }
  const found = classOf(declaration);
  return found && isDeclaration(node)
    ? { ...found, modifiers: ["declaration", ...found.modifiers] }
    : found;
}

function classOf(declaration?: AstNode | null): NameClass | undefined {
  return declaration?.op === Op.CONST_DECL && (declaration as ConstDecl).isEnum
    ? ENUM_MEMBER
    : declaration
    ? CLASSES.get(declaration.op)
    : undefined;
}
