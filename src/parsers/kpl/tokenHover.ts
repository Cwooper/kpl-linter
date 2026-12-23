import { describeNumber, isOutOfRange } from "../shared/numbers";
import type { Analysis } from "./analysis";
import { blockOf } from "./blockParts";
import type { AstNode, Expression, SendExpr } from "./compiler/ast";
import { extractFileIndex } from "./compiler/lexer";
import { Op } from "./compiler/symbols";
import type { HoverInfo } from "./features";
import { describeWord } from "./keywordHelp";
import { typeName } from "./program";
import { SourceTokens } from "./sourceTokens";

/** What to say about a token that is not a name: a number or a keyword. */
export function hoverOfToken(
  analysis: Analysis,
  tokens: SourceTokens,
  i: number
): HoverInfo | undefined {
  const token = tokens.tokens[i];
  const source = analysis.source(tokens.file);
  if (!token || !source) {
    return undefined;
  }
  let first = token;
  let said: Pick<HoverInfo, "signature" | "kind" | "comment"> | undefined;
  if (token.type === Op.INT_CONST || token.type === Op.CHAR_CONST) {
    const value = token.value as number;
    const written = tokens.textAt(i);
    if (isOutOfRange(written, value)) {
      return undefined;
    }
    const isNegative = token.type === Op.INT_CONST && isMinus(i - 1);
    first = isNegative ? tokens.tokens[i - 1] : token;
    const { code, kind, text } = isNegative
      ? describeNumber(`-${written}`, -value | 0)
      : describeNumber(written, value);
    said = { signature: code, kind, comment: text };
  } else {
    said = describeElseOrEnd(tokens, i) ?? describeKeyword(i);
  }
  const start = source.offsetOf(first.start);
  const span = { file: tokens.file, start, end: source.offsetOf(token.end) };
  return said && { span, declaredAt: undefined, facts: "", ...said };

  function isMinus(at: number): boolean {
    const node = nodeAt(at, Op.SEND_EXPR) as SendExpr | undefined;
    return node?.selector === "_prefix_-";
  }

  function describeKeyword(at: number) {
    const help = /^\w/.test(tokens.textAt(at))
      ? describeWord(tokens.textAt(at))
      : undefined;
    const isObject = token.type === Op.SELF || token.type === Op.SUPER;
    const self = isObject
      ? (nodeAt(at, Op.SELF_EXPR) ?? nodeAt(at, Op.SUPER_EXPR))
      : undefined;
    const type = (self as Expression | undefined)?.checkedType;
    return (
      help && {
        signature: type ? `${tokens.textAt(at)}: ${typeName(type)}` : help.code,
        kind: "keyword",
        comment: help.text,
      }
    );
  }

  function nodeAt(at: number, op: Op): AstNode | undefined {
    const { state } = analysis;
    return state.parsedNodes.find(
      ({ op: other, tokn }) =>
        other === op &&
        tokn.start === tokens.tokens[at]?.start &&
        state.files[extractFileIndex(tokn)]?.name === tokens.file
    );
  }
}

/** The start of its block can be far away, so show that. */
function describeElseOrEnd(tokens: SourceTokens, i: number) {
  const word = tokens.textAt(i);
  const block = /^(end|else$)/.test(word) ? blockOf(tokens, i) : undefined;
  if (!block) {
    return undefined;
  }
  const { start } = block.token;
  const { text } = tokens;
  const line = text.slice(0, start).split("\n").length;
  const signature = text.slice(start).split("\n")[0].trimEnd();
  const opener = tokens.textAt(block.at);
  const what = word === "else" ? "belongs to" : "ends";
  return {
    signature,
    kind: `${what} the '${opener}' in line ${line}`,
    comment: "",
  };
}
