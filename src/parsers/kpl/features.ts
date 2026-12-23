import { describeBits, hex, isAboutBits } from "../shared/numbers";
import {
  Analysis,
  counterpartOf,
  declarationOf,
  isDeclaration,
  NameAt,
  Span,
} from "./analysis";
import {
  AstNode,
  CharConst,
  ConstDecl,
  FunctionProto,
  IntConst,
  NamedType,
  VarDecl,
} from "./compiler/ast";
import { Op } from "./compiler/symbols";
import { describeWord } from "./keywordHelp";
import { layoutOf } from "./layout";
import { kindOf, nameOf, signatureOf, typeName } from "./program";
import { sourceTokens } from "./sourceTokens";
import { hoverOfToken } from "./tokenHover";

// What the editor asks about a place in a file.  Nothing here depends on VS
// Code.

export interface HoverInfo {
  readonly span: Span;
  /** KPL source, to be shown as code. */
  readonly signature: string;
  /** Such as "local variable". */
  readonly kind: string;
  readonly declaredAt: Span | undefined;
  /** Such as "Offset 68, 4 bytes.", or an empty string. */
  readonly facts: string;
  /**
   * The comment next to the declaration, or what a word of KPL does; can be an
   * empty string.
   */
  readonly comment: string;
}

export function hoverAt(
  analysis: Analysis,
  file: string,
  offset: number,
  isForAssembly = false
): HoverInfo | undefined {
  const source = analysis.source(file);
  if (!source) {
    return undefined;
  }
  const tokens = sourceTokens(analysis, file);
  const { inside, before } = tokens.around(source.byteOffsetOf(offset));
  const name = analysis.nameAt(file, offset);
  return (
    // First, since a name can end where a number starts, as in "-1".
    hoverOfToken(analysis, tokens, inside) ??
    (name
      ? hoverOfName(name, analysis, isForAssembly)
      : hoverOfToken(analysis, tokens, before))
  );
}

function hoverOfName(
  name: NameAt,
  analysis: Analysis,
  isForAssembly: boolean
): HoverInfo | undefined {
  const { node, span } = name;
  const declaration = declarationOf(node, analysis.state);
  if (!declaration) {
    return builtInHover(name);
  }
  return {
    span,
    signature: isDeclaration(declaration)
      ? withTypeDef(declaration)
      : signatureOf(declaration),
    kind: kindOf(declaration),
    declaredAt: analysis.spanOf(declaration.tokn),
    facts: layoutOf(declaration, analysis, isForAssembly),
    comment: commentAt(declaration, analysis),
    ...(declaration.op === Op.CONST_DECL
      ? describeConstant(declaration as ConstDecl, analysis)
      : undefined),
  };
}

/** A constant that was written in hex, or with "<<", is shown in hex. */
function describeConstant(
  node: ConstDecl,
  analysis: Analysis
): Partial<HoverInfo> {
  const { expr } = node;
  if (expr?.op === Op.CHAR_CONST) {
    const { ivalue } = expr as CharConst;
    return { facts: `The code ${ivalue}, or ${hex(ivalue)} in hex.` };
  } else if (expr?.op !== Op.INT_CONST) {
    return {};
  }
  const { ivalue } = expr as IntConst;
  const name = analysis.spanOf(node.tokn);
  const end = analysis.spanOf(node.endTokn)?.end;
  const written = name && analysis.source(name.file)?.text.slice(name.end, end);
  if (written && end !== undefined && isAboutBits(written)) {
    return {
      signature: `const ${node.id} = ${hex(ivalue)}`,
      facts: `${ivalue} in decimal.  ${describeBits(ivalue)}`.trimEnd(),
    };
  }
  // The others are the same in hex.
  const isDifferent = ivalue < 0 || ivalue > 9;
  return { facts: isDifferent ? `${hex(ivalue)} in hex.` : "" };
}

/** Operators and functions such as "intToChar" have no declaration. */
function builtInHover({ node, span }: NameAt): HoverInfo | undefined {
  const about = { span, declaredAt: undefined, facts: "" };
  const { checkedType } = node;
  const help = node.op === Op.CALL_EXPR ? describeWord(nameOf(node)) : undefined;
  if (help) {
    const { code, text } = help;
    return { ...about, signature: code, kind: "built-in", comment: text };
  }
  return checkedType
    ? {
        ...about,
        signature: `${nameOf(node)}: ${typeName(checkedType)}`,
        kind: "built-in",
        comment: "",
      }
    : undefined;
}

/** With the type a name stands for, which says little by itself. */
function withTypeDef(node: AstNode): string {
  const type = (node as VarDecl).type;
  const def = type?.op === Op.NAMED_TYPE ? (type as NamedType).myDef : null;
  return def?.op === Op.TYPE_DEF && node.op !== Op.TYPE_DEF
    ? `${signatureOf(node)}\n${signatureOf(def)}`
    : signatureOf(node);
}

/** The comment of a declaration, or else of its body or prototype. */
export function commentAt(declaration: AstNode, analysis: Analysis): string {
  const counterpart = counterpartOf(declaration);
  return (
    commentOf(declaration, analysis) ||
    (counterpart ? commentOf(counterpart, analysis) : "")
  );
}

/**
 * Comments go above a declaration, or, for the body of a function or method,
 * between its first line and its variables.
 */
function commentOf(node: AstNode, analysis: Analysis): string {
  const span = analysis.spanOf(node.tokn);
  const text = span && analysis.source(span.file)?.text;
  if (!span || !text) {
    return "";
  }
  const lines = text.split(/\r?\n/);
  const line = text.slice(0, span.start).split("\n").length - 1;
  // What is above a line is about each name in "x, y: int" or "enum A = 1, B",
  // but not about a parameter.
  const startOfLine = text.lastIndexOf("\n", span.start - 1) + 1;
  if (/[([:]/.test(text.slice(startOfLine, span.start))) {
    return "";
  }
  const isComment = (i: number) => /^\s*--/.test(lines[i] ?? "");

  let first = line;
  while (isComment(first - 1)) {
    first--;
  }
  let end = line;
  if (first === line && (node.op === Op.FUNCTION || node.op === Op.METHOD)) {
    first = line + 1;
    // The parameters can take several lines.
    let depth = balance(lines[line]);
    while (depth > 0 && first < lines.length) {
      depth += balance(lines[first++]);
    }
    end = first;
    while (isComment(end)) {
      end++;
    }
  }
  return lines
    .slice(first, end)
    .map((l) => l.replace(/^\s*-+\s?/, "").replace(/\s*-{2,}\s*$/, ""))
    .join("\n")
    .trim();
}

function balance(line: string): number {
  return line.split("(").length - line.split(")").length;
}

/**
 * Where a name is declared.  For a function or method that is its body if
 * there is one, and from the body it is the prototype.  For the name of a
 * package it is the header, and from there the code.
 */
export function definitionAt(
  analysis: Analysis,
  file: string,
  offset: number
): Span | undefined {
  const { mainHeader, code } = analysis.state;
  for (const [from, to] of [
    [code, mainHeader],
    [mainHeader, code],
  ]) {
    const span = analysis.spanOf(from?.tokn);
    if (span?.file === file && span.start <= offset && offset <= span.end) {
      return analysis.spanOf(to?.tokn);
    }
  }
  const name = analysis.nameAt(file, offset);
  if (name?.node.op === Op.USES) {
    return nameInHeader(analysis, `${nameOf(name.node)}.h`);
  }
  const declaration = name && declarationOf(name.node, analysis.state);
  if (!name || !declaration) {
    return undefined;
  }
  const counterpart = counterpartOf(declaration);
  const own = analysis.spanOf(declaration.tokn);
  const other = counterpart && analysis.spanOf(counterpart.tokn);
  const isBody =
    other && other.file === file && other.start === name.span.start;
  return (isBody ? own : other) ?? own;
}

/** The name after "header", even if there are errors in the file. */
function nameInHeader(analysis: Analysis, file: string): Span | undefined {
  const source = analysis.source(file);
  const { start, end } = sourceTokens(analysis, file).tokens[1] ?? { start: 0, end: 0 };
  return (
    source && {
      file,
      start: source.offsetOf(start),
      end: source.offsetOf(end),
    }
  );
}

/** The name of a routine at an offset that is written in assembly. */
export function externalAt(
  analysis: Analysis,
  file: string,
  offset: number
): string | undefined {
  const name = analysis.nameAt(file, offset);
  const declaration = name && declarationOf(name.node, analysis.state);
  return declaration?.op === Op.FUNCTION_PROTO &&
    (declaration as FunctionProto).isExternal
    ? nameOf(declaration)
    : undefined;
}

export interface OutlineItem {
  readonly name: string;
  readonly detail: string;
  readonly op: Op;
  /** The whole construct, as far as it is known. */
  readonly start: number;
  readonly end: number;
  readonly nameSpan: Span;
  readonly children: OutlineItem[];
}

const OUTLINE = new Set<Op>([
  Op.CLASS_DEF,
  Op.INTERFACE,
  Op.BEHAVIOR,
  Op.FUNCTION,
  Op.FUNCTION_PROTO,
  Op.METHOD,
  Op.METHOD_PROTO,
  Op.CLASS_FIELD,
  Op.CONST_DECL,
  Op.ERROR_DECL,
  Op.GLOBAL,
  Op.TYPE_DEF,
]);

export function outlineOf(analysis: Analysis, file: string): OutlineItem[] {
  const top: OutlineItem[] = [];
  const open: OutlineItem[] = [];
  for (const { node, span } of analysis.namesIn(file)) {
    if (!OUTLINE.has(node.op) || !nameOf(node)) {
      continue;
    }
    while (open.length && open[open.length - 1].end < span.end) {
      open.pop();
    }
    const parent = open[open.length - 1];
    const text = analysis.source(file)?.text ?? "";
    const item: OutlineItem = {
      name: nameOf(node),
      detail: kindOf(node) || "behavior",
      op: node.op,
      start: text.lastIndexOf("\n", span.start - 1) + 1,
      end: analysis.spanOf(node.endTokn)?.end ?? span.end,
      nameSpan: span,
      children: [],
    };
    (parent?.children ?? top).push(item);
    if (item.end > span.end) {
      open.push(item);
    }
  }
  return top;
}
