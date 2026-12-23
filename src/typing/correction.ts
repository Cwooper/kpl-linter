import { Edit, EditList, Span } from "../formatters/edits";
import type { FormatOptions } from "../formatters/kplLayout";

/** A line that Enter started, which can have been typed on since. */
export interface NewLine {
  readonly line: number;
  /** Whether Enter was in the middle of a line, and this is the rest of it. */
  readonly isRest: boolean;
}

/** What was typed.  Lines are counted from 0. */
export interface Typed {
  readonly newLines: readonly NewLine[];
  /** Lines that may have to start at another column now. */
  readonly changed: readonly number[];
  /** All lines that were typed as a whole, and not indented by hand. */
  readonly fresh: ReadonlySet<number>;
  /** Lines with nothing but the end of a block that was inserted for it. */
  readonly closers: readonly number[];
  /** Tabs that were typed at the end of a line, by where they are in it. */
  readonly tabs: readonly (Span & { readonly line: number })[];
  /** Whether the editor also indents lines by what is on them. */
  readonly isIndented: boolean;
}

export interface Correction {
  /** In the order of the text. */
  readonly edits: readonly Edit[];
  /** Lines to insert, each below another. */
  readonly closers: readonly { readonly below: number; readonly text: string }[];
}

/** What the editor does with the text of one language while it is typed. */
export interface TypingRules {
  /**
   * Whether a line has just come to say where it belongs.  That is "always" if
   * it does not matter that it was indented by hand.
   */
  tells(line: string): "always" | "if fresh" | undefined;
  /** Whether completion inserted a text of several lines. */
  isSnippet(text: string): boolean;
  correct(text: string, typed: Typed, options: FormatOptions): Correction;
}

/** Combines edits in any order; those with a "mark" put the cursor behind it. */
export function sortedEdits(
  text: string,
  edits: readonly (Edit & { readonly hasMark?: boolean })[]
): Edit[] {
  const list = new EditList(text);
  for (const { start, end, text: by, hasMark } of [...edits].sort(
    (a, b) => a.start - b.start
  )) {
    if (hasMark) {
      list.replaceAll(start, end, by);
    } else {
      list.replace(start, end, by);
    }
  }
  return list.edits;
}

/** The text by lines, without the line breaks. */
export class Lines {
  /** Where each line starts. */
  readonly starts: readonly number[];

  constructor(readonly text: string) {
    this.starts = [
      0,
      ...[...text.matchAll(/\r\n|\n/g)].map(
        ({ index, 0: { length } }) => index + length
      ),
    ];
  }

  get count(): number {
    return this.starts.length;
  }

  at(line: number): string {
    const { starts, text } = this;
    return text.slice(starts[line], starts[line + 1]).replace(/\r?\n$/, "");
  }

  /** Where a line ends, without the line break. */
  end(line: number): number {
    return this.starts[line] + this.at(line).length;
  }

  /** The line that an offset is in. */
  lineOf(offset: number): number {
    let low = 0;
    let high = this.count - 1;
    while (low < high) {
      const middle = Math.ceil((low + high) / 2);
      if (this.starts[middle] <= offset) {
        low = middle;
      } else {
        high = middle - 1;
      }
    }
    return low;
  }
}

/** The spaces and tabs at the start of a line. */
export function indentOf(line: string): string {
  return /^[ \t]*/.exec(line)?.[0] ?? "";
}
