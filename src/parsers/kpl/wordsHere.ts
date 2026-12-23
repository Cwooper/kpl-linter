import { Op } from "./compiler/symbols";
import { Block, SourceTokens } from "./sourceTokens";

/** What a place is in; "start" is before the "code" or "header". */
type Level =
  | "start"
  | "header"
  | "code"
  | "class"
  | "interface"
  | "behavior"
  | "record"
  | "routine";

/** Where some keywords can be; the others are allowed everywhere. */
const LEVELS = new Map<string, readonly Level[]>([
  ...levelsOf("start", "code", "header"),
  ...levelsOf("header", "uses", "renaming", "functions", "external"),
  ...["const", "errors", "enum", "type", "class", "interface"].map(
    (word) => [word, ["header", "code"]] as const
  ),
  ["var", ["header", "code", "routine"]],
  ...levelsOf("code", "behavior"),
  ...levelsOf("class", "implements", "superclass", "fields", "methods"),
  ...levelsOf("interface", "extends", "messages"),
  ...levelsOf("behavior", "method"),
  ...["infix", "prefix"].map(
    (word) => [word, ["class", "interface", "behavior"]] as const
  ),
  ...levelsOf(
    "routine",
    ...["if", "while", "for", "switch", "do", "try", "return", "throw"],
    ...["free", "debug", "self", "super"]
  ),
]);

const LOOPS = [Op.WHILE, Op.FOR, Op.DO];

/** Words that need one of some blocks around them. */
const PARTS = new Map<string, readonly Op[]>([
  ["else", [Op.IF]],
  ["elseIf", [Op.IF]],
  ["case", [Op.SWITCH]],
  ["default", [Op.SWITCH]],
  ["catch", [Op.TRY]],
  ["break", [...LOOPS, Op.SWITCH]],
  ["continue", LOOPS],
]);

const BLOCK_LEVELS = new Map<Op, Level>([
  [Op.CLASS, "class"],
  [Op.INTERFACE, "interface"],
  [Op.BEHAVIOR, "behavior"],
  [Op.RECORD, "record"],
]);

export interface WordsHere {
  /** The end of the innermost block, if that is missing. */
  readonly missingEnd: string | undefined;
  /** Whether a keyword can be in this place at all. */
  allows(keyword: string): boolean;
}

/** Which keywords can be typed in front of a token. */
export function wordsBefore(source: SourceTokens, next: number): WordsHere {
  const blocks = source.openBlocks(next);
  const level = levelAt(source, blocks[blocks.length - 1]);
  const closers = new Set(blocks.map(({ closer }) => closer));
  const file = [
    { closer: "endCode", end: Op.END_CODE, level: "code" },
    { closer: "endHeader", end: Op.END_HEADER, level: "header" },
  ].find((f) => f.level === level);
  if (file) {
    closers.add(file.closer);
  }
  const innermost = blocks[blocks.length - 1];
  const lacksEnd = innermost
    ? source.lacksEnd(innermost)
    : file && !source.tokens.some(({ type }) => type === file.end);
  return {
    missingEnd: lacksEnd ? innermost?.closer ?? file?.closer : undefined,
    allows(keyword) {
      if (level === undefined) {
        return true;
      } else if (level === "start") {
        return LEVELS.get(keyword)?.includes(level) ?? false;
      } else if (/^(end[A-Z]\w*|until)$/.test(keyword)) {
        return closers.has(keyword);
      }
      const around = PARTS.get(keyword);
      return around
        ? blocks.some(({ token }) => around.includes(token.type))
        : LEVELS.get(keyword)?.includes(level) ?? true;
    },
  };
}

function levelsOf(level: Level, ...words: string[]) {
  return words.map((word) => [word, [level]] as const);
}

/** Undefined if the file does not start as it should. */
function levelAt(source: SourceTokens, block: Block | undefined) {
  if (block) {
    return BLOCK_LEVELS.get(block.token.type) ?? "routine";
  }
  switch (source.type(0)) {
    case Op.HEADER:
      return "header";
    case Op.CODE:
      return "code";
    default:
      return undefined;
  }
}
