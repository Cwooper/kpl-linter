import { lastColumn } from "../formatters/blitzFormatter";
import { blanks, Edit } from "../formatters/edits";
import { FormatOptions, OLD_TAB_WIDTH } from "../formatters/kplLayout";
import { tokenize } from "../parsers/blitz/assembler/lexer";
import { SourceText } from "../parsers/shared/sourceText";
import {
  continueComment,
  Correction,
  indentOf,
  Lines,
  sortedEdits,
  Typed,
  TypingRules,
} from "./correction";

const ONLY_LABEL = /^[ \t]*[A-Za-z_]\w*:$/;
/** Behind the label of data there is often another one. */
const LABEL_OF_CODE = /^[ \t]*[A-Za-z_]\w*:[ \t]*([a-z]|!|$)/;
/** What can be an op-code in the column of the labels. */
const FIRST_WORD = /^\.?[a-z]\w*[ \t]$/;
const OPERATION = /^[ \t]+[a-z.]\w*(?=[ \t])/;
/** More operands or the rest of one have to follow. */
const IS_OPEN = /[-+*/%&|^~<>=,([]$/;

/** Puts labels, op-codes, operands, and comments in their columns. */
export const blitzTyping: TypingRules = {
  tells: (line) =>
    ONLY_LABEL.test(line)
      ? "always"
      : FIRST_WORD.test(line)
      ? "if fresh"
      : undefined,
  isSnippet: () => false,
  correct: (text, typed, options) =>
    new BlitzCorrector(text, options).correct(typed),
};

class BlitzCorrector {
  private readonly lines: Lines;

  constructor(text: string, private readonly options: FormatOptions) {
    this.lines = new Lines(text);
  }

  correct({ newLines, changed, tabs, isIndented }: Typed): Correction {
    const { lines } = this;
    const edits: Edit[] = [];
    const indents = new Map<number, string>();
    for (const line of isIndented ? changed : []) {
      const [first, second] = tokenize(lines.at(line)).tokens;
      if (ONLY_LABEL.test(lines.at(line))) {
        indents.set(line, "");
      } else if (
        first.kind === "operation" &&
        first.start === 0 &&
        second.kind !== ":" &&
        second.kind !== "="
      ) {
        indents.set(line, this.usualIndent());
      }
    }
    for (const { line, isRest } of newLines) {
      const start = isRest
        ? this.startOfRest(line)
        : this.startOfNew(lines.at(line - 1));
      if (start !== undefined && isRest) {
        edits.push(...continueComment(lines, line, start));
      } else if (start !== undefined && isIndented) {
        indents.set(line, start);
      }
    }
    indents.forEach((text, line) => {
      const start = lines.starts[line];
      const end = start + indentOf(lines.at(line)).length;
      edits.push({ start, end, text });
    });
    const tabbed = new Set(tabs.map(({ line }) => line));
    for (const { line, start, end } of tabs) {
      const at = lines.starts[line] + end;
      const text = lines.at(line);
      const { length } = indentOf(text);
      const indent = indents.get(line) ?? text.slice(0, length);
      const code = indent + text.slice(length, start);
      const from = this.width(indent + text.slice(length, end));
      const by = this.toNext(line, code, from, tabbed);
      edits.push({ start: at, end: at, text: by });
    }
    return { edits: sortedEdits(lines.text, edits), closers: [] };
  }

  /** The rest of a comment stays one, under the start of the first part. */
  private startOfRest(line: number): string | undefined {
    const above = this.lines.at(line - 1);
    const comment = commentIn(above);
    return comment === undefined || /^\s*!/.test(this.lines.at(line))
      ? undefined
      : `${blanks(this.width(above.slice(0, comment)), this.options)}! `;
  }

  /** Undefined if the line is right where the editor put it. */
  private startOfNew(above: string): string | undefined {
    const usual = this.usualIndent();
    const comment = commentIn(above);
    const isFurtherIn =
      !!comment &&
      comment === indentOf(above).length &&
      this.width(above.slice(0, comment)) > this.width(usual);
    return isFurtherIn || LABEL_OF_CODE.test(above) ? usual : undefined;
  }

  /** Of the op-codes. */
  private usualIndent(): string {
    const { lines, options } = this;
    const first = /^[ \t]+(?=[a-z])/m.exec(lines.text)?.[0];
    return first ?? blanks(options.tabSize, options);
  }

  /** What is missing between a tab and the column for the next part. */
  private toNext(
    line: number,
    before: string,
    column: number,
    tabbed: ReadonlySet<number>
  ): string {
    const { lines, options } = this;
    const code = before.trimEnd();
    const operation = OPERATION.exec(`${code} `)?.[0];
    if (!operation || commentIn(code) !== undefined || IS_OPEN.test(code)) {
      return "";
    }
    const { text } = lines;
    const [start, end] = [lines.starts[line], lines.end(line)];
    const next = [...(code === operation ? ["x"] : []), "! x"]
      .map((part) => {
        const [above, below] = [text.slice(0, start), text.slice(end)];
        const whole = `${above}${code} ${part}${below}`;
        return lastColumn(whole, line, options, tabbed) ?? 0;
      })
      .find((c) => c > this.width(before));
    return next !== undefined && next > column
      ? blanks(next, options, column)
      : "";
  }

  private width(text: string): number {
    const { insertSpaces, tabSize } = this.options;
    const tabWidth = insertSpaces ? OLD_TAB_WIDTH : tabSize;
    let column = 0;
    for (const char of text) {
      column += char === "\t" ? tabWidth - (column % tabWidth) : 1;
    }
    return column;
  }
}

/** Where the comment in a line starts. */
function commentIn(line: string): number | undefined {
  const [comment] = tokenize(line).comments;
  return comment && new SourceText(line, "asIs").offsetOf(comment.start);
}
