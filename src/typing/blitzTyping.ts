import { lastColumn } from "../formatters/blitzFormatter";
import { blanks, Edit } from "../formatters/edits";
import { FormatOptions, OLD_TAB_WIDTH } from "../formatters/kplLayout";
import { tokenize } from "../parsers/blitz/assembler/lexer";
import { SourceText } from "../parsers/shared/sourceText";
import {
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
    const edits: (Edit & { hasMark?: boolean })[] = [];
    const indent = (line: number, text: string, hasMark = false) => {
      const start = lines.starts[line];
      const end = start + indentOf(lines.at(line)).length;
      edits.push({ start, end, text, hasMark });
    };
    for (const line of isIndented ? changed : []) {
      const [first, second] = tokenize(lines.at(line)).tokens;
      if (ONLY_LABEL.test(lines.at(line))) {
        indent(line, "");
      } else if (
        first.kind === "operation" &&
        first.start === 0 &&
        second.kind !== ":" &&
        second.kind !== "="
      ) {
        indent(line, this.usualIndent());
      }
    }
    for (const { line, isRest } of newLines) {
      const start = isRest
        ? this.startOfRest(line)
        : this.startOfNew(lines.at(line - 1));
      if (start !== undefined && (isRest || isIndented)) {
        indent(line, start, isRest);
      }
    }
    for (const { line, start, end } of tabs) {
      const at = lines.starts[line] + end;
      const code = lines.at(line).slice(0, start);
      const from = this.width(lines.at(line).slice(0, end));
      edits.push({ start: at, end: at, text: this.toNext(line, code, from) });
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
  private toNext(line: number, before: string, column: number): string {
    const { lines, options } = this;
    const code = before.trimEnd();
    const operation = OPERATION.exec(`${code} `)?.[0];
    if (!operation || commentIn(code) !== undefined || IS_OPEN.test(code)) {
      return "";
    }
    const [start, end] = [lines.starts[line], lines.end(line)];
    const next = [...(code === operation ? ["x"] : []), "! x"]
      .map((part) => {
        const { text } = lines;
        const whole = `${text.slice(0, start)}${code} ${part}${text.slice(end)}`;
        return lastColumn(whole, line, options) ?? 0;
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
