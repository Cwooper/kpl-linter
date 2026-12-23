import { Analysis, declarationOf, isDeclaration } from "./analysis";
import {
  AstNode,
  ClassDef,
  Code,
  ErrorDecl,
  FunctionDef,
  FunctionProto,
  Header,
  Interface,
  Method,
  MethodProto,
  NamedType,
  Parameter,
  SendExpr,
  Uses,
  VarDecl,
} from "./compiler/ast";
import { extractFileIndex, Token } from "./compiler/lexer";
import type { CompilerState } from "./compiler/state";
import { primitiveSymbolOf } from "./compiler/strings";
import { Op } from "./compiler/symbols";
import { nameOf, namesOf } from "./program";

/** A place where a name is written: where it is declared, or where it is used. */
export interface NameUse {
  readonly file: string;
  readonly token: Token;
  /** One word of the name, for a method such as "at: put:". */
  readonly text: string;
  readonly node: AstNode;
  /**
   * Where the name is declared; undefined if that is not known.  A name after
   * "renaming" is not the one there.
   */
  readonly declaration: Token | undefined;
  readonly isDeclaration: boolean;
  /** Whether it is a part of the language, such as "intToChar" or "+". */
  readonly isBuiltIn: boolean;
  /**
   * For a prototype without a body, a body without a prototype, and a parameter
   * that the other one does not have.  It is "hidden" if the other one may be
   * there but was not understood.
   */
  readonly counterpart: "missing" | "hidden" | undefined;
}

/** Two declarations that need the same name, such as a method and its override. */
export type Tie = readonly [Token, Token];

/**
 * Every name in the files of a package and of those that it uses, with what it
 * refers to.  The compiler makes copies of what a class inherits, which have
 * the token of the original, so tokens tell declarations apart and nodes do not.
 */
export interface NameIndex {
  readonly uses: readonly NameUse[];
  readonly ties: readonly Tie[];
}

export function nameIndexOf(analysis: Analysis): NameIndex {
  const index = cache.get(analysis) ?? indexNames(analysis);
  cache.set(analysis, index);
  return index;
}

const cache = new WeakMap<Analysis, NameIndex>();

function indexNames({ state }: Analysis): NameIndex {
  /** The words of a method such as "at: put:", by the first one. */
  const words = new Map<Token, readonly Token[]>();
  for (const node of state.parsedNodes) {
    const { wordTokns } = node as Partial<MethodProto>;
    if (wordTokns?.length) {
      words.set(node.tokn, wordTokns);
    }
  }
  const wordsAt = (token: Token) => words.get(token) ?? [token];

  const unpaired = unpairedIn(state);
  const uses: NameUse[] = [];
  const seen = new Set<Token>();
  const add = (
    token: Token | null,
    text: string,
    node: AstNode,
    declaration: Token | undefined
  ) => {
    // The parser makes nodes of its own at the position of an existing one, and
    // after a syntax error the token may be another one.
    if (!token || seen.has(token) || token.value !== text) {
      return;
    }
    seen.add(token);
    uses.push({
      ...{ file: state.files[extractFileIndex(token)].name, token, text, node },
      declaration,
      isDeclaration: isDeclaration(node) || PACKAGE.has(node.op),
      isBuiltIn: !declaration && isBuiltIn(node, text),
      counterpart: unpaired.get(node.tokn),
    });
  };
  for (const node of state.parsedNodes) {
    if (node.op === Op.USES) {
      addRenamings(node as Uses, add);
    }
    const written = node.op === Op.CODE ? (node as Code).packageName : "";
    const name = written || nameOf(node);
    if (!name) {
      continue;
    }
    const declaration = tokenDeclaredBy(node, state);
    const { wordTokns } = node as Partial<MethodProto | Method | SendExpr>;
    if (wordTokns?.length) {
      const declared = declaration && wordsAt(declaration);
      name
        .split(":")
        .slice(0, -1)
        .forEach((word, i) => add(wordTokns[i], word, node, declared?.[i]));
    } else {
      add(node.tokn, name, node, declaration);
    }
  }
  const ties = tiesOf(state).flatMap(([a, b]) => {
    const others = wordsAt(b);
    return wordsAt(a).map((word, i): Tie => [word, others[i]]);
  });
  return { uses, ties: ties.filter(([a, b]) => a && b && a !== b) };
}

function unpairedIn({
  parsedNodes,
  mainHeader,
  reports,
}: CompilerState): Map<Token, "missing" | "hidden"> {
  const unpaired = new Map<Token, "missing" | "hidden">();
  const header = mainHeader ? extractFileIndex(mainHeader.tokn) : 0;
  const code = 0; // The compiler reads it first.
  const withErrors = new Set(
    reports
      .filter(({ kind }) => kind === "syntax")
      .map(({ token }) => extractFileIndex(token))
  );
  const add = (
    node: FunctionProto | MethodProto | FunctionDef | Method,
    other: { parmList: Parameter } | null,
    /** Where the other one would be. */
    files: readonly number[],
    canBeAlone = false
  ) => {
    const mayBeHidden =
      nameOf(node).startsWith("<missing") ||
      files.some((file) => withErrors.has(file));
    if (!other && (mayBeHidden || !canBeAlone)) {
      unpaired.set(node.tokn, mayBeHidden ? "hidden" : "missing");
    }
    let match: VarDecl | null | undefined = other?.parmList;
    for (let parm: VarDecl = node.parmList; parm; parm = parm.next) {
      if (other ? match?.id !== parm.id : mayBeHidden) {
        unpaired.set(parm.tokn, "hidden");
      }
      match = match?.next;
    }
  };
  for (const node of parsedNodes) {
    if (node.op === Op.METHOD) {
      add(node as Method, (node as Method).myMethodProto, [header, code]);
    } else if (node.op === Op.FUNCTION && nameOf(node)) {
      const { myProto } = node as FunctionDef;
      const isPrivate = !!myProto?.isPrivate;
      const proto = isPrivate ? null : myProto;
      add(node as FunctionDef, proto, [header], isPrivate);
    }
  }
  for (let proto = mainHeader?.functionProtos; proto; proto = proto.next) {
    if (!proto.isExternal && !proto.isPrivate) {
      add(proto, proto.myFunction, [code]);
    }
  }
  for (let cl = mainHeader?.classes; cl; cl = cl.next) {
    for (let proto = cl.methodProtos; proto; proto = proto.next) {
      // Without the copies of what it inherits from another package, which come
      // without their bodies.
      if (extractFileIndex(proto.tokn) <= header) {
        add(proto, proto.myMethod, [code]);
      }
    }
  }
  return unpaired;
}

const PACKAGE = new Set([Op.HEADER, Op.CODE]);

function tokenDeclaredBy(
  node: AstNode,
  state: CompilerState
): Token | undefined {
  if (node.op === Op.HEADER) {
    return node.tokn;
  } else if (node.op === Op.CODE) {
    return state.mainHeader?.packageName === (node as Code).packageName
      ? state.mainHeader.tokn
      : undefined;
  }
  return declarationOf(node, state)?.tokn;
}

function isBuiltIn(node: AstNode, text: string): boolean {
  return node.op === Op.SEND_EXPR
    ? (node as SendExpr).primitiveSymbol !== 0
    : primitiveSymbolOf(text) !== Op.NONE;
}

function addRenamings(
  uses: Uses,
  add: (
    token: Token | null,
    text: string,
    node: AstNode,
    declaration: Token | undefined
  ) => void
): void {
  const header = uses.myDef as Header | null;
  for (let renaming = uses.renamings; renaming; renaming = renaming.next) {
    const { from, to, tokn, toTokn } = renaming;
    let error = header?.errors as ErrorDecl | null | undefined;
    while (error && error.id !== from) {
      error = error.next;
    }
    const renamed = header?.packageMapping?.find(from) ?? error;
    add(tokn, from, renaming, renamed?.tokn);
    add(toTokn, to, renaming, renamed?.tokn);
  }
}

function tiesOf({ headerList }: CompilerState): Tie[] {
  const ties: Tie[] = [];
  const tie = (a: AstNode | null, b: AstNode | null) => {
    if (a && b) {
      ties.push([a.tokn, b.tokn]);
    }
  };
  /** The compiler wants the same names for them in the body. */
  const tieParameters = (a: VarDecl | null, b: VarDecl | null) => {
    for (; a && b; a = a.next, b = b.next) {
      if (a.id === b.id) {
        tie(a, b);
      }
    }
  };
  for (let header = headerList; header; header = header.next) {
    for (let proto = header.functionProtos; proto; proto = proto.next) {
      tie(proto, proto.myFunction);
      tieParameters(proto.parmList, proto.myFunction?.parmList);
    }
    for (let inter = header.interfaces; inter; inter = inter.next) {
      const messages = inter.selectorMapping;
      let inherited = inter.inheritedMethodProtos;
      for (; inherited; inherited = inherited.next) {
        tie(messages?.find(inherited.selector), inherited);
      }
    }
    for (let cl = header.classes; cl; cl = cl.next) {
      for (let proto = cl.methodProtos; proto; proto = proto.next) {
        const method = proto.myMethod;
        tie(proto, method);
        tieParameters(proto.parmList, method?.parmList);
        // See "inheritMethodProtos" for this name of an overridden method.
        const selector = proto.selector?.replace(/^(_super_)+/, "");
        tie(cl.selectorMapping?.find(selector), proto);
      }
      tieMessages(cl, tie);
    }
  }
  return ties;
}

function tieMessages(
  cl: ClassDef,
  tie: (a: AstNode | null, b: AstNode | null) => void
): void {
  for (let arg = cl.implements; arg; arg = arg.next) {
    const myDef = (arg.type as NamedType | null)?.myDef;
    if (myDef?.op === Op.INTERFACE) {
      const { selectorMapping } = myDef as Interface;
      for (const { name, node } of namesOf(selectorMapping)) {
        tie(cl.selectorMapping?.find(name), node);
      }
    }
  }
}
