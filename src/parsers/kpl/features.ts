import {
  Analysis,
  counterpartOf,
  declarationOf,
  isDeclaration,
  NameAt,
  Span,
} from "./analysis";
import { AstNode, NamedType, SendExpr, VarDecl } from "./compiler/ast";
import { Op } from "./compiler/symbols";
import { kindOf, nameOf, signatureOf, typeName } from "./program";

// What the editor asks about a name.  Nothing here depends on VS Code.

export interface HoverInfo {
  readonly span: Span;
  /** KPL source, to be shown as code. */
  readonly signature: string;
  /** Such as "local variable". */
  readonly kind: string;
  readonly declaredAt: Span | undefined;
  /** The comment next to the declaration, or an empty string. */
  readonly comment: string;
}

export function hoverAt(
  analysis: Analysis,
  file: string,
  offset: number
): HoverInfo | undefined {
  const name = analysis.nameAt(file, offset);
  if (!name) {
    return undefined;
  }
  const { node, span } = name;
  const declaration = declarationOf(node, analysis.state);
  if (!declaration) {
    return builtInHover(name);
  }
  const declaredAt = analysis.spanOf(declaration.tokn);
  const signature = isDeclaration(declaration)
    ? withTypeDef(declaration)
    : signatureOf(declaration);
  const comment = commentAt(declaration, analysis);
  return { span, signature, kind: kindOf(declaration), declaredAt, comment };
}

/** Operators and functions such as "intToChar" have no declaration. */
function builtInHover({ node, span }: NameAt): HoverInfo | undefined {
  const { checkedType } = node;
  if (!checkedType) {
    return undefined;
  }
  const name =
    node.op === Op.SEND_EXPR
      ? (node as SendExpr).selector.replace("_prefix_", "")
      : nameOf(node);
  return {
    span,
    signature: `${name}: ${typeName(checkedType)}`,
    kind: "built-in",
    declaredAt: undefined,
    comment: "",
  };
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
 * there is one, and from the body it is the prototype.
 */
export function definitionAt(
  analysis: Analysis,
  file: string,
  offset: number
): Span | undefined {
  const name = analysis.nameAt(file, offset);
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
