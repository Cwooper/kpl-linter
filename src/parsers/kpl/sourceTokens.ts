import type { Analysis } from "./analysis";
import { initScanner, Token, tokenize, tokenType } from "./compiler/lexer";
import { resetState } from "./compiler/state";
import { Op } from "./compiler/symbols";

/** What ends each thing that has an end, and how it is written. */
export const ENDS: ReadonlyMap<
  Op,
  { end: Op; opener: string; closer: string }
> = new Map<Op, { end: Op; opener: string; closer: string }>([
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

/** Before "function" when it is a type and has no "endFunction". */
const BEFORE_FUNCTION_TYPE = new Set([Op.TO, Op.OF, Op.COLON, Op.RETURNS]);

/** What cannot be inside of a routine, besides the next one. */
export const AFTER_ROUTINES: ReadonlySet<Op> = new Set([
  Op.BEHAVIOR,
  Op.END_BEHAVIOR,
  Op.END_CODE,
]);

export interface Block {
  /** Such as the "if". */
  readonly token: Token;
  /** Such as "endIf". */
  readonly closer: string;
  /** The place of "token" in the file's tokens. */
  readonly at: number;
  /** The block around it. */
  readonly outer: Block | undefined;
  /** The place of the token that ends it, if there is one. */
  end?: number;
}

/** A function or method, but not a closure. */
export interface Routine {
  /** The place of the "function" or "method". */
  readonly start: number;
  /** The place of what ends it, or else of what cannot be inside of it. */
  readonly end: number;
}

export interface Comment {
  readonly start: number;
  /** Without the white space at the end of the line, for a "--" comment. */
  readonly end: number;
}

/**
 * The tokens of one file, and what lies around and between them.  This makes
 * sense of files with errors as well, unlike the parser.
 */
export class SourceTokens {
  readonly tokens: readonly Token[];
  /** The innermost open block before each token and the end of the file. */
  private blocks: (Block | undefined)[] | undefined;

  /**
   * "text" is ASCII.  A caller replaces any other characters so that the
   * offsets are the ones it needs: in bytes, or as in the editor.
   * "functionTypes" are the offsets of the words "function" that are types; it
   * takes a parser to know them all.
   */
  constructor(
    readonly file: string,
    readonly text: string,
    private readonly functionTypes?: ReadonlySet<number>,
    /** The bytes of the file, if "text" is not all that is written there. */
    private readonly bytes = text
  ) {
    this.tokens = tokenize(file, text);
  }

  /** The place in "tokens" of a token of the compiler; EOF is past the end. */
  indexOf(token: Token): number {
    return token.type === Op.EOF
      ? this.tokens.length
      : this.firstFrom(token.start);
  }

  /**
   * The places of the token that starts at or before an offset in the text and
   * goes on after it, and of the one that ends there; -1 if there is none.
   */
  around(offset: number): { inside: number; before: number } {
    const i = this.tokens.findIndex(({ end }) => end > offset);
    const next = i < 0 ? this.tokens.length : i;
    return {
      inside: this.tokens[next]?.start <= offset ? next : -1,
      before: this.tokens[next - 1]?.end === offset ? next - 1 : -1,
    };
  }

  /** The first token at or after an offset. */
  firstFrom(offset: number): number {
    let low = 0;
    let high = this.tokens.length;
    while (low < high) {
      const middle = Math.floor((low + high) / 2);
      if (this.tokens[middle].start < offset) {
        low = middle + 1;
      } else {
        high = middle;
      }
    }
    return low;
  }

  type(i: number): Op {
    return this.tokens[i]?.type ?? Op.EOF;
  }

  /** As written; empty at the end of the file. */
  textAt(i: number): string {
    const token = this.tokens[i];
    return token ? this.text.slice(token.start, token.end) : "";
  }

  /** From one token to another with all characters, for use in an edit. */
  written(from: number, to: number): string {
    const { start } = this.tokens[from];
    const bytes = this.bytes.slice(start, this.tokens[to].end);
    return Buffer.from(bytes, "latin1").toString("utf8");
  }

  /** What is between a token, or the end of the file, and the one before. */
  spaceBefore(i: number): string {
    const start = this.tokens[i - 1]?.end ?? 0;
    return this.text.slice(start, this.tokens[i]?.start);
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
    const open: Block[] = [];
    for (let b = this.innermostBlock(before); b; b = b.outer) {
      open.push(b);
    }
    return open.reverse();
  }

  /** The last of "openBlocks". */
  innermostBlock(before: number): Block | undefined {
    this.blocks ??= this.findBlocks();
    return this.blocks[Math.min(before, this.tokens.length)];
  }

  /**
   * Whether the end of a block is missing.  One that is further out than its
   * start belongs to a block around it, which then has none.
   */
  lacksEnd({ at, end, closer, outer }: Block): boolean {
    if (end === undefined) {
      return true;
    }
    let other = outer;
    while (other && (other.closer !== closer || other.end !== undefined)) {
      other = other.outer;
    }
    return (
      !!other &&
      this.startsLine(end) &&
      this.indentAt(end) < this.indentAt(this.lineStart(at))
    );
  }

  /** The column of the first token on a line. */
  private indentAt(i: number): number {
    const { start } = this.tokens[i];
    const lineStart = this.text.lastIndexOf("\n", start - 1) + 1;
    let column = 0;
    for (let at = lineStart; at < start; at++) {
      column += this.text[at] === "\t" ? 8 - (column % 8) : 1;
    }
    return column;
  }

  private findBlocks(): (Block | undefined)[] {
    const blocks: (Block | undefined)[] = [undefined];
    let open: Block | undefined;
    /** How many blocks each token would end, to not look for one in vain. */
    const waiting = new Map<Op | undefined, number>();
    const count = (block: Block, by: 1 | -1) => {
      const end = ENDS.get(block.token.type)?.end;
      waiting.set(end, (waiting.get(end) ?? 0) + by);
      return end;
    };
    this.tokens.forEach((token, at) => {
      const { type } = token;
      const ends = ENDS.get(type);
      if (ends && !this.isFunctionType(at)) {
        if (
          this.isNamedFunction(at) ||
          [Op.CLASS, Op.INTERFACE, Op.BEHAVIOR].includes(type)
        ) {
          open = undefined; // It cannot be inside of anything.
          waiting.clear();
        } else if (type === Op.METHOD) {
          while (open && open.token.type !== Op.BEHAVIOR) {
            count(open, -1);
            open = open.outer;
          }
        }
        open = { token, closer: ends.closer, at, outer: open };
        count(open, 1);
      } else if (waiting.get(type)) {
        let ended: Op | undefined;
        while (open && ended !== type) {
          ended = count(open, -1);
          if (ended === type) {
            open.end = at;
          }
          open = open.outer;
        }
      }
      blocks.push(open);
    });
    return blocks;
  }

  /** Whether the word "function" is a type and has no "endFunction". */
  isFunctionType(i: number): boolean {
    return (
      this.type(i) === Op.FUNCTION &&
      (this.functionTypes?.has(this.tokens[i].start) ??
        BEFORE_FUNCTION_TYPE.has(this.type(i - 1)))
    );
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

  /**
   * Whether a token starts a function or method, and not a closure.  The name
   * may be a keyword by mistake.
   */
  startsRoutine(i: number): boolean {
    return (
      this.type(i) === Op.METHOD ||
      (this.type(i) === Op.FUNCTION && /^\w/.test(this.textAt(i + 1)))
    );
  }

  /**
   * The routine that a token is in.  The end may be the "endFunction" of a
   * closure that the token is in as well.
   */
  routineAt(i: number): Routine | undefined {
    let start = i;
    while (start >= 0 && !this.startsRoutine(start)) {
      start--;
    }
    if (start < 0) {
      return undefined;
    }
    const closer = ENDS.get(this.type(start))?.end;
    let end = i + 1;
    while (
      end < this.tokens.length &&
      this.type(end) !== closer &&
      !this.startsRoutine(end) &&
      !AFTER_ROUTINES.has(this.type(end))
    ) {
      end++;
    }
    return { start, end };
  }

  /** The comments between a token, or the end of the file, and the one before. */
  commentsBefore(i: number): Comment[] {
    const comments: Comment[] = [];
    const end = this.tokens[i]?.start ?? this.text.length;
    let at = this.tokens[i - 1]?.end ?? 0;
    while (at < end) {
      const start = at;
      if (this.text.startsWith("--", at)) {
        const lineEnd = this.text.indexOf("\n", at);
        at = lineEnd < 0 ? end : lineEnd;
        const { length } = this.text.slice(start, at).trimEnd();
        comments.push({ start, end: start + length });
      } else if (this.text.startsWith("/*", at)) {
        at = this.endOfBlockComment(at);
        comments.push({ start, end: at });
      } else {
        at++;
      }
    }
    return comments;
  }

  /** They nest. */
  private endOfBlockComment(start: number): number {
    let depth = 0;
    let at = start;
    do {
      if (this.text.startsWith("/*", at)) {
        depth++;
        at += 2;
      } else if (this.text.startsWith("*/", at)) {
        depth--;
        at += 2;
      } else {
        at++;
      }
    } while (depth > 0 && at < this.text.length);
    return at;
  }
}

/**
 * Whether the text of a ".h" file is KPL, not C.  This scans no further than
 * the first few tokens.
 */
export function isKplHeader(name: string, text: string): boolean {
  resetState();
  initScanner(name, text);
  return tokenType() === Op.HEADER;
}

const cache = new WeakMap<Analysis, Map<string, SourceTokens>>();

export function sourceTokens(analysis: Analysis, file: string): SourceTokens {
  const files = cache.get(analysis) ?? new Map<string, SourceTokens>();
  cache.set(analysis, files);
  let tokens = files.get(file);
  if (!tokens) {
    const bytes =
      analysis.state.files.find((f) => f.name === file)?.bytes ?? "";
    // The compiler ignores each byte of a character that is not ASCII.
    const text = bytes.replace(/[\x80-\xff]/g, " ");
    tokens = new SourceTokens(file, text, undefined, bytes);
    files.set(file, tokens);
  }
  return tokens;
}
