import type { Analysis, Span } from "./analysis";
import { Op } from "./compiler/symbols";
import { Block, ENDS, SourceTokens, sourceTokens } from "./sourceTokens";

/** The words between the first and the last of a block that belong to it. */
const MIDDLES = new Map<Op, readonly Op[]>([
  [Op.IF, [Op.ELSE_IF, Op.ELSE]],
  [Op.SWITCH, [Op.CASE, Op.DEFAULT]],
  [Op.TRY, [Op.CATCH]],
  [Op.CLASS, [Op.IMPLEMENTS, Op.SUPER_CLASS, Op.FIELDS, Op.METHODS]],
  [Op.INTERFACE, [Op.EXTENDS, Op.MESSAGES]],
]);

const LOOPS = [Op.WHILE, Op.FOR, Op.DO];
const ROUTINES = [Op.FUNCTION, Op.METHOD];

/** What each of the words that leave a block can leave. */
const LEAVES = new Map<Op, readonly Op[]>([
  [Op.BREAK, [...LOOPS, Op.SWITCH]],
  [Op.CONTINUE, LOOPS],
  [Op.RETURN, ROUTINES],
]);

/**
 * All the words of the block that the one at an offset is a part of, such as
 * "if", "else", and "endIf", with those that leave it.  Undefined if the word
 * is not a part of any, such as a name.
 */
export function blockPartsAt(
  analysis: Analysis,
  file: string,
  offset: number
): Span[] | undefined {
  const source = analysis.source(file);
  if (!source) {
    return undefined;
  }
  const tokens = sourceTokens(analysis, file);
  const { inside, before } = tokens.around(source.byteOffsetOf(offset));
  const block = blockOf(tokens, inside) ?? blockOf(tokens, before);
  return (
    block &&
    partsOf(tokens, block).map((i) => {
      const { start, end } = tokens.tokens[i];
      return { file, start: source.offsetOf(start), end: source.offsetOf(end) };
    })
  );
}

/** The block that a word is a part of. */
export function blockOf(tokens: SourceTokens, i: number): Block | undefined {
  const type = tokens.type(i);
  if (ENDS.has(type)) {
    const opened = tokens.innermostBlock(i + 1);
    return opened?.at === i ? opened : undefined; // Not of a function type.
  }
  return ownerOf(type, tokens.innermostBlock(i));
}

/** The block that a word belongs to if it comes in the given one. */
export function ownerOf(
  type: Op,
  innermost: Block | undefined
): Block | undefined {
  const leaves = LEAVES.get(type);
  for (let b = innermost; b; b = b.outer) {
    const opener = b.token.type;
    if (
      leaves?.includes(opener) ||
      ENDS.get(opener)?.end === type ||
      MIDDLES.get(opener)?.includes(type)
    ) {
      return b;
    } else if (ROUTINES.includes(opener)) {
      return undefined;
    }
  }
  return undefined;
}

function partsOf(tokens: SourceTokens, block: Block): number[] {
  const parts = [block.at];
  const { length } = tokens.tokens;
  for (let i = block.at + 1; i < length; i++) {
    if (!isIn(block, tokens.innermostBlock(i))) {
      break;
    } else if (blockOf(tokens, i) === block) {
      parts.push(i);
    }
  }
  return parts;
}

function isIn(block: Block, inner: Block | undefined): boolean {
  while (inner && inner !== block) {
    inner = inner.outer;
  }
  return !!inner;
}
