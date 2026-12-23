import { SourceText } from "../shared/sourceText";
import { assemble, Assembly } from "./assembler/assembler";
import { Token, tokenize } from "./assembler/lexer";
import type { Span } from "./assembler/reporting";

/**
 * In characters.  An analysis can need 400 times as much memory in bytes, and
 * the editor opens binary files of up to 50 MB.
 */
const MAX_LENGTH = 4_000_000;

/** What there is to know about a text.  All spans are in the assembler's bytes. */
export class Analysis {
  readonly source: SourceText;
  readonly assembly: Assembly;
  /** Whether the text is so long that only the lines at its start are here. */
  readonly isCut: boolean;
  private allTokens: readonly Token[] | undefined;

  /** The text can start with a byte order mark, which is an error. */
  constructor(text: string) {
    this.isCut = text.length > MAX_LENGTH;
    const checked = this.isCut
      ? text.slice(0, text.lastIndexOf("\n", MAX_LENGTH - 1) + 1)
      : text;
    this.source = new SourceText(checked, "asIs");
    this.assembly = assemble(this.source.text, { keepGoing: true });
  }

  /** The last one is the "endOfFile". */
  get tokens(): readonly Token[] {
    this.allTokens ??= tokenize(this.source.text).tokens;
    return this.allTokens;
  }

  /** The place in "tokens" of the first one that starts at an offset or later. */
  indexAt(offset: number): number {
    return firstIndex(this.tokens, ({ start }) => start >= offset);
  }

  /** From an offset on, without the line break. */
  restOfLine(offset: number): string {
    const { source } = this;
    const [line] = /[^\r\n]*/.exec(source.text.slice(source.offsetOf(offset)))!;
    return line;
  }

  /** As written. */
  textOf({ start, end }: Span): string {
    const { source } = this;
    return source.text.slice(source.offsetOf(start), source.offsetOf(end));
  }
}

/**
 * The first place in a list for which something holds, given that it holds for
 * all after it as well; the last place if there is none.
 */
export function firstIndex<T>(
  list: readonly T[],
  holds: (item: T) => boolean
): number {
  let low = 0;
  let high = list.length - 1;
  while (low < high) {
    const middle = Math.floor((low + high) / 2);
    if (holds(list[middle])) {
      high = middle;
    } else {
      low = middle + 1;
    }
  }
  return low;
}
