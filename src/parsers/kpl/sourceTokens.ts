import type { Analysis } from "./analysis";
import { Token, tokenize } from "./compiler/lexer";
import { Op } from "./compiler/symbols";

/** What ends each thing that has an end, and how it is written. */
const ENDS = new Map<Op, { end: Op; opener: string; closer: string }>([
  [Op.IF, { end: Op.END_IF, opener: "if", closer: "endIf" }],
  [Op.WHILE, { end: Op.END_WHILE, opener: "while", closer: "endWhile" }],
  [Op.FOR, { end: Op.END_FOR, opener: "for", closer: "endFor" }],
  [Op.DO, { end: Op.UNTIL, opener: "do", closer: "until" }],
  [Op.SWITCH, { end: Op.END_SWITCH, opener: "switch", closer: "endSwitch" }],
  [Op.TRY, { end: Op.END_TRY, opener: "try", closer: "endTry" }],
  [
    Op.FUNCTION,
    { end: Op.END_FUNCTION, opener: "function", closer: "endFunction" },
  ],
  [Op.METHOD, { end: Op.END_METHOD, opener: "method", closer: "endMethod" }],
  [Op.RECORD, { end: Op.END_RECORD, opener: "record", closer: "endRecord" }],
  [Op.CLASS, { end: Op.END_CLASS, opener: "class", closer: "endClass" }],
  [
    Op.INTERFACE,
    { end: Op.END_INTERFACE, opener: "interface", closer: "endInterface" },
  ],
  [
    Op.BEHAVIOR,
    { end: Op.END_BEHAVIOR, opener: "behavior", closer: "endBehavior" },
  ],
]);

/** Such as "if" for the token "endIf". */
export const OPENERS = new Map(
  [...ENDS.values()].map(({ end, opener }) => [end, opener])
);

const CLOSERS = new Set([...ENDS.values()].map(({ end }) => end));

/** Before "function" when it is a type and has no "endFunction". */
const BEFORE_FUNCTION_TYPE = new Set([Op.TO, Op.OF, Op.COLON, Op.RETURNS]);

export interface Block {
  /** Such as the "if". */
  readonly token: Token;
  /** Such as "endIf". */
  readonly closer: string;
}

/** The tokens of one file, for looking around an error. */
export class SourceTokens {
  readonly tokens: readonly Token[];

  /** "text" has one character per byte, as the compiler counts them. */
  constructor(readonly file: string, readonly text: string) {
    this.tokens = tokenize(file, text);
  }

  /** The place in "tokens" of a token of the compiler; EOF is past the end. */
  indexOf(token: Token): number {
    const i = this.tokens.findIndex((t) => t.start >= token.start);
    return i < 0 || token.type === Op.EOF ? this.tokens.length : i;
  }

  type(i: number): Op {
    return this.tokens[i]?.type ?? Op.EOF;
  }

  /** As written; empty at the end of the file. */
  textAt(i: number): string {
    const token = this.tokens[i];
    return token ? this.text.slice(token.start, token.end) : "";
  }

  /** Whether a line ends between the token and the one before it. */
  startsLine(i: number): boolean {
    const [previous, token] = [this.tokens[i - 1], this.tokens[i]];
    return (
      !previous ||
      !token ||
      this.text.slice(previous.end, token.start).includes("\n")
    );
  }

  /** The first token on the line of another. */
  lineStart(i: number): number {
    while (i > 0 && !this.startsLine(i)) {
      i--;
    }
    return i;
  }

  /** The last token on the line of another. */
  lineEnd(i: number): number {
    while (i + 1 < this.tokens.length && !this.startsLine(i + 1)) {
      i++;
    }
    return i;
  }

  /** The blocks that are open before a token, the innermost last. */
  openBlocks(before: number): Block[] {
    const open: (Block & { end: Op })[] = [];
    const closeDownTo = (type: Op) => {
      while (open.length && open[open.length - 1].token.type !== type) {
        open.pop();
      }
    };
    for (let i = 0; i < before; i++) {
      const token = this.tokens[i];
      const block = ENDS.get(token.type);
      if (block) {
        if (token.type === Op.FUNCTION) {
          if (BEFORE_FUNCTION_TYPE.has(this.type(i - 1))) {
            continue;
          } else if (this.isNamedFunction(i)) {
            open.length = 0; // It cannot be inside of anything.
          }
        } else if (token.type === Op.METHOD) {
          closeDownTo(Op.BEHAVIOR);
        } else if ([Op.CLASS, Op.INTERFACE, Op.BEHAVIOR].includes(token.type)) {
          open.length = 0;
        }
        open.push({ token, closer: block.closer, end: block.end });
      } else if (CLOSERS.has(token.type)) {
        for (let n = open.length - 1; n >= 0; n--) {
          if (open[n].end === token.type) {
            open.length = n;
            break;
          }
        }
      }
    }
    return open;
  }

  /** Whether a block has a part such as "else" before a token. */
  hasPart({ token }: Block, part: Op, before: number): boolean {
    for (let i = this.indexOf(token) + 1; i < before; i++) {
      if (this.type(i) === part && this.openBlocks(i).pop()?.token === token) {
        return true;
      }
    }
    return false;
  }

  /** Tells "function foo ()" from a closure and from a type. */
  isNamedFunction(i: number): boolean {
    return (
      this.type(i) === Op.FUNCTION &&
      this.type(i + 1) === Op.ID &&
      this.startsLine(i)
    );
  }
}

const cache = new WeakMap<Analysis, Map<string, SourceTokens>>();

export function sourceTokens(analysis: Analysis, file: string): SourceTokens {
  const files = cache.get(analysis) ?? new Map<string, SourceTokens>();
  cache.set(analysis, files);
  let tokens = files.get(file);
  if (!tokens) {
    const bytes = analysis.state.files.find((f) => f.name === file)?.bytes;
    // The compiler ignores each byte of a character that is not ASCII.
    const text = (bytes ?? "").replace(/[\x80-\xff]/g, " ");
    tokens = new SourceTokens(file, text);
    files.set(file, tokens);
  }
  return tokens;
}
