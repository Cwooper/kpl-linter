import type { FormatOptions } from "./kplLayout";

export interface Span {
  readonly start: number;
  readonly end: number;
}

/** One replacement of a part of the text. */
export interface Edit extends Span {
  readonly text: string;
}

/** Whether a part of the text can change, given by its offsets. */
export type IsSelected = (start: number, end: number) => boolean;

/** Collects edits, in the order of the text, that are as small as possible. */
export class EditList {
  readonly edits: Edit[] = [];

  constructor(private readonly text: string) {}

  /** For a cursor that has to end up behind all of the new text. */
  replaceAll(start: number, end: number, text: string): void {
    this.edits.push({ start, end, text });
  }

  /** Leaves out what stays the same, so that the cursor does not move. */
  replace(start: number, end: number, by: string): void {
    const { text } = this;
    let from = 0;
    let to = by.length;
    while (start < end && from < to && text[start] === by[from]) {
      start++;
      from++;
    }
    while (start < end && from < to && text[end - 1] === by[to - 1]) {
      end--;
      to--;
    }
    if (start < end || from < to) {
      const last = this.edits[this.edits.length - 1];
      const text = by.slice(from, to);
      if (last?.end === start) {
        this.edits.pop();
        this.edits.push({ start: last.start, end, text: last.text + text });
      } else {
        this.edits.push({ start, end, text });
      }
    }
  }
}

export function applyEdits(text: string, edits: readonly Edit[]): string {
  let result = "";
  let at = 0;
  for (const edit of edits) {
    result += text.slice(at, edit.start) + edit.text;
    at = edit.end;
  }
  return result + text.slice(at);
}

/** The tabs and spaces up to a column, from the start of the line if not told. */
export function blanks(
  column: number,
  { tabSize, insertSpaces }: FormatOptions,
  from = 0
): string {
  const stops = (end: number) => Math.floor(end / tabSize);
  const tabs = insertSpaces ? 0 : stops(column) - stops(from);
  const spaces = column - (tabs ? stops(column) * tabSize : from);
  return "\t".repeat(tabs) + " ".repeat(spaces);
}
