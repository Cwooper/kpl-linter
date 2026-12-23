/** One replacement of a part of the text. */
export interface Edit {
  readonly start: number;
  readonly end: number;
  readonly text: string;
}

/** Collects edits, in the order of the text, that are as small as possible. */
export class EditList {
  readonly edits: Edit[] = [];

  constructor(private readonly text: string) {}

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
      this.edits.push({ start, end, text: by.slice(from, to) });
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
