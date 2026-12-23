import type { Analysis } from "./analysis";
import { afterParentheses, endOfHead } from "./calls";
import {
  AstNode,
  ClassDef,
  FunctionProto,
  Interface,
  MethodProto,
  NamedType,
} from "./compiler/ast";
import { extractFileIndex } from "./compiler/lexer";
import { Op } from "./compiler/symbols";
import { nameOf, signatureOf, withArguments } from "./program";
import { SourceTokens, sourceTokens } from "./sourceTokens";

/** A function or method that is declared but still has to be written. */
export interface MissingRoutine {
  /** The declaration that it is missing for. */
  readonly node: AstNode;
  /** Such as "feed (food: int)". */
  readonly head: string;
  /** What goes before the head; empty if it is there already. */
  readonly keyword: "" | "function " | "method ";
  /** What ends the body; undefined if this is a place for the head alone. */
  readonly end: "endFunction" | "endMethod" | undefined;
}

/**
 * The routines that could be written next at the cursor, which comes after
 * "count" tokens and maybe a part of a word.
 */
export function missingRoutines(
  analysis: Analysis,
  file: string,
  cursor: number,
  count: number
): MissingRoutine[] {
  const source = sourceTokens(analysis, file);
  const hasKeyword = [Op.FUNCTION, Op.METHOD].includes(source.type(count - 1));
  const at = hasKeyword ? count - 1 : count;
  if (!isAloneOnLine(source, at, cursor)) {
    return [];
  }
  const { state, options } = analysis;
  const block = source.innermostBlock(at);
  const isFor = (keyword: Op) =>
    !hasKeyword || source.type(count - 1) === keyword;
  if (!block && file === `${options.packageName}.k` && isFor(Op.FUNCTION)) {
    const written = selectorsIn(source, Op.FUNCTION, 0, count);
    const missing: MissingRoutine[] = [];
    const first = at > 0 ? state.mainHeader?.functionProtos : null;
    for (let node = first; node; node = node.next) {
      if (!node.isExternal && !node.isPrivate && !written.has(node.id)) {
        const keyword = hasKeyword ? "" : "function ";
        const head = headOf(node, analysis);
        missing.push({ node, head, keyword, end: "endFunction" });
      }
    }
    return missing;
  }

  const cl = block && classNamed(source.textAt(block.at + 1), analysis);
  if (cl && block.token.type === Op.BEHAVIOR && isFor(Op.METHOD)) {
    const written = selectorsIn(source, Op.METHOD, block.at + 1, count);
    return ownPrototypes(cl, analysis)
      .filter(({ selector }) => !written.has(selector))
      .map((node) => ({
        node,
        head: headOf(node, analysis),
        keyword: hasKeyword ? "" : "method ",
        end: "endMethod",
      }));
  } else if (cl && block.token.type === Op.CLASS && !hasKeyword) {
    let section = at - 1;
    while (![Op.METHODS, Op.FIELDS, Op.CLASS].includes(source.type(section))) {
      section--;
    }
    return source.type(section) === Op.METHODS ? undeclared(cl) : [];
  }
  return [];
}

/**
 * The names of the functions of a file, or of the methods of a behavior.  They
 * come from the tokens because one that is half-written hides the others from
 * the parser.  The one that is at the cursor does not count.
 */
function selectorsIn(
  source: SourceTokens,
  keyword: Op,
  from: number,
  cursor: number
): Set<string> {
  const selectors = new Set<string>();
  for (let i = from; i < source.tokens.length; i++) {
    const type = source.type(i);
    if (type === Op.BEHAVIOR && keyword === Op.METHOD) {
      break;
    } else if (type !== keyword || i + 1 === cursor) {
      continue;
    }
    selectors.add(selectorAt(source, i + 1).selector);
  }
  return selectors;
}

/**
 * The name of a routine as the compiler has it, such as "at:put:", and the
 * places of its first word and of what comes after its last one.
 */
export function selectorAt(
  source: SourceTokens,
  start: number
): { selector: string; name: number; end: number } {
  let selector = source.type(start) === Op.PREFIX ? "_prefix_" : "";
  const isOperator = [Op.INFIX, Op.PREFIX].includes(source.type(start));
  const name = isOperator ? start + 1 : start;
  let at = name;
  selector += source.textAt(at);
  // The other words of "at: (i: int) put: (x: char)".
  while (source.type(at + 1) === Op.COLON) {
    at = afterParentheses(source, at + 2, source.tokens.length) ?? at + 2;
    const isWord = source.type(at + 1) === Op.COLON;
    selector += `:${isWord ? source.textAt(at) : ""}`;
  }
  return { selector, name, end: Math.max(at, name + 1) };
}

/** Whether nothing else is on the line but the token and the word there. */
function isAloneOnLine(
  source: SourceTokens,
  at: number,
  cursor: number
): boolean {
  const { text, tokens } = source;
  const [rest] = /[^\n]*/.exec(text.slice(cursor))!;
  const before = text.slice(at > 0 ? tokens[at - 1].end : 0, cursor);
  return /^\w*\s*(--.*)?$/.test(rest) && /\n[^\n]*$/.test(before);
}

function classNamed(name: string, { state }: Analysis): ClassDef | undefined {
  const def = state.mainHeader?.packageMapping?.find(name);
  return def?.op === Op.CLASS_DEF ? (def as ClassDef) : undefined;
}

/** Without the copies of those that the class inherits. */
function ownPrototypes(cl: ClassDef, { state }: Analysis): MethodProto[] {
  const parsed = new Set<AstNode>(state.parsedNodes);
  const own: MethodProto[] = [];
  for (let proto = cl.methodProtos; proto; proto = proto.next) {
    if (parsed.has(proto)) {
      own.push(proto);
    }
  }
  return own;
}

/** What the interfaces of a class ask for, but its header does not have. */
function undeclared(cl: ClassDef): MissingRoutine[] {
  const missing = new Map<string, MissingRoutine>();
  for (let arg = cl.implements; arg; arg = arg.next) {
    const def = (arg.type as NamedType).myDef;
    const messages =
      def?.op === Op.INTERFACE ? (def as Interface).selectorMapping : null;
    for (const node of messages?.values() ?? []) {
      if (!cl.selectorMapping?.findInTopScope(node.selector)) {
        const head = signatureOf(withArguments(node, arg.type));
        missing.set(node.selector, {
          ...{ node, keyword: "", end: undefined },
          head: head.replace(/^method /, ""),
        });
      }
    }
  }
  return [...missing.values()];
}

/** As it is written, which keeps the names of constants in types. */
function headOf(node: FunctionProto | MethodProto, analysis: Analysis): string {
  const { name } = analysis.state.files[extractFileIndex(node.tokn)];
  const source = sourceTokens(analysis, name);
  let first = source.indexOf(node.tokn);
  const head = endOfHead(source, first - 1, source.tokens.length);
  if (head === undefined) {
    return nameOf(node);
  }
  // "infix" and "prefix" come before the token of the node.
  first -= [Op.INFIX, Op.PREFIX].includes(source.type(first - 1)) ? 1 : 0;
  const last =
    source.type(head) === Op.RETURNS ? source.lineEnd(head) : head - 1;
  let text = source.textAt(first);
  for (let i = first + 1; i <= last; i++) {
    const between = source.text.slice(
      source.tokens[i - 1].end,
      source.tokens[i].start
    );
    // A line break, maybe with comments, becomes a space.
    text += (between.includes("\n") ? " " : between) + source.textAt(i);
  }
  return text;
}
