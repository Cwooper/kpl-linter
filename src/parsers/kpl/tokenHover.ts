import { describeNumber, isOutOfRange } from "../shared/numbers";
import type { SourceText } from "../shared/sourceText";
import type { Analysis } from "./analysis";
import { blockOf } from "./blockParts";
import type { Expression, SendExpr } from "./compiler/ast";
import { extractFileIndex } from "./compiler/lexer";
import { Op } from "./compiler/symbols";
import type { HoverInfo } from "./features";
import { describeWord } from "./keywordHelp";
import { typeName } from "./program";
import { SourceTokens } from "./sourceTokens";

type Description = Pick<HoverInfo, "signature" | "kind" | "comment">;

/** What to say about a token that is not a name: a number or a keyword. */
export function hoverOfToken(
  analysis: Analysis,
  tokens: SourceTokens,
  i: number
): HoverInfo | undefined {
  const token = tokens.tokens[i];
  const source = analysis.source(tokens.file);
  if (!token || !source || token.type === Op.ID) {
    return undefined;
  }
  let first = token;
  const value = token.value as number;
  let description: Description | undefined;
  if (token.type === Op.INT_CONST && hasMinusSign(analysis, tokens, i)) {
    first = tokens.tokens[i - 1];
    description = numberHover(`-${tokens.textAt(i)}`, -value | 0);
  } else if (token.type === Op.INT_CONST || token.type === Op.CHAR_CONST) {
    description = numberHover(tokens.textAt(i), value);
  } else {
    description =
      elseOrEndHover(source, tokens, i) ??
      objectHover(analysis, tokens, i) ??
      keywordHover(tokens.textAt(i));
  }
  const start = source.offsetOf(first.start);
  const span = { file: tokens.file, start, end: source.offsetOf(token.end) };
  return (
    description && { span, declaredAt: undefined, facts: "", ...description }
  );
}

function numberHover(written: string, value: number): Description | undefined {
  if (isOutOfRange(written, value)) {
    return undefined;
  }
  const { code, kind, text } = describeNumber(written, value);
  return { signature: code, kind, comment: text };
}

function keywordHover(word: string): Description | undefined {
  const help = describeWord(word);
  return help && { signature: help.code, kind: "keyword", comment: help.text };
}

/** For "self" and "super", which have a type. */
function objectHover(
  analysis: Analysis,
  tokens: SourceTokens,
  i: number
): Description | undefined {
  const op = tokens.type(i) === Op.SELF ? Op.SELF_EXPR : Op.SUPER_EXPR;
  const { checkedType } = nodeAt<Expression>(analysis, tokens, i, op) ?? {};
  const word = tokens.textAt(i);
  const help = keywordHover(word);
  return checkedType && help
    ? { ...help, signature: `${word}: ${typeName(checkedType)}` }
    : undefined;
}

/** The start of its block can be far away, so show that. */
function elseOrEndHover(
  source: SourceText,
  tokens: SourceTokens,
  i: number
): Description | undefined {
  const word = tokens.textAt(i);
  const block = /^(end|else$)/.test(word) ? blockOf(tokens, i) : undefined;
  if (!block) {
    return undefined;
  }
  const start = source.offsetOf(block.token.start);
  const { line } = source.positionAt(start);
  const what = word === "else" ? "belongs to" : "ends";
  return {
    signature: source.text.slice(start).split("\n", 1)[0].trimEnd(),
    kind: `${what} the '${tokens.textAt(block.at)}' in line ${line + 1}`,
    comment: "",
  };
}

function hasMinusSign(
  analysis: Analysis,
  tokens: SourceTokens,
  i: number
): boolean {
  const node = nodeAt<SendExpr>(analysis, tokens, i - 1, Op.SEND_EXPR);
  return node?.selector === "_prefix_-";
}

function nodeAt<T>(
  { state }: Analysis,
  { file, tokens }: SourceTokens,
  i: number,
  op: Op
): T | undefined {
  return state.parsedNodes.find(
    (node) =>
      node.op === op &&
      node.tokn.start === tokens[i]?.start &&
      state.files[extractFileIndex(node.tokn)]?.name === file
  ) as T | undefined;
}
