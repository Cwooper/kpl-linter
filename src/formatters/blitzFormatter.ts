import { Lexer, Token } from "../parsers/blitz/assembler/lexer";
import { Message, Span } from "../parsers/blitz/assembler/reporting";
import { SourceText } from "../parsers/shared/sourceText";
import { BlitzLayout, SourceLine } from "./blitzLayout";
import { applyEdits, Edit, EditList, IsSelected } from "./edits";
import type { FormatOptions } from "./kplLayout";

/** Errors that leave no doubt about where each token ends. */
const HARMLESS = new Set<Message>([
  "End-of-file encountered within a comment",
  "Unexpected period within identifier",
]);

/**
 * What to change so that a BLITZ assembly file looks as it should.  Only spaces
 * and tabs change.  The line breaks stay, since the numbers of the lines are a
 * part of what the assembler writes, and so do lines with something in them that
 * it cannot read or that does not look like a statement.
 *
 * If only some lines are selected, those get the columns of the others.
 */
export function formatBlitz(
  text: string,
  options: FormatOptions,
  isSelected?: IsSelected
): Edit[] {
  const source = new SourceText(text);
  const { bytes, lines } = readLines(source.forCompiler);
  const list = new EditList(source.text);
  const replace = (start: number, end: number, by: string) =>
    list.replace(source.offsetOf(start), source.offsetOf(end), by);

  // Offsets in the text of the source are without the mark.
  const mark = source.hasByteOrderMark ? 1 : 0;
  const canMove = (i: number) =>
    !isSelected ||
    isSelected(
      source.offsetOf(lines[i].start) + mark,
      source.offsetOf(lines[i].end) + mark
    );
  const layout = new BlitzLayout(
    bytes,
    lines,
    options,
    isSelected && canMove
  );
  layout.placed().forEach((pieces, i) => {
    if (pieces && canMove(i)) {
      let end = lines[i].start;
      for (const piece of pieces) {
        replace(end, piece.start, piece.blanks);
        end = piece.end;
      }
      replace(end, lines[i].end, "");
    }
  });

  const { edits } = list;
  if (!edits.length) {
    return edits;
  }
  const result = new SourceText(applyEdits(source.text, edits));
  if (!isSameProgram({ bytes, lines }, readLines(result.forCompiler))) {
    console.error("kpl-linter: formatting would have changed the program");
    return [];
  }
  return mark
    ? edits.map(({ start, end, text }) => ({
        ...{ start: start + mark, end: end + mark, text },
      }))
    : edits;
}

/** Where the last part of a line belongs, if only some lines can move. */
export function lastColumn(
  text: string,
  line: number,
  options: FormatOptions,
  moving: ReadonlySet<number>
): number | undefined {
  const { bytes, lines } = readLines(new SourceText(text).forCompiler);
  const layout = new BlitzLayout(bytes, lines, options, (i) => moving.has(i));
  const pieces = layout.placed()[line];
  return pieces?.[pieces.length - 1]?.column;
}

interface Lines {
  /** The text with one character for each byte. */
  readonly bytes: string;
  readonly lines: readonly SourceLine[];
}

/**
 * The lines as the assembler sees them, which after some errors goes on with the
 * next line of the text as if there was no line break.  "tokenize" does not, and
 * does not tell where the errors are.
 */
function readLines(text: string): Lines {
  let isReadable = true;
  // Reports are not kept: a binary file has one for almost every byte.
  const error = (message: Message) => {
    isReadable &&= HARMLESS.has(message);
  };
  const lexer = new Lexer(text, { reports: [], error }, false);
  const { bytes, comments } = lexer;
  const lines: SourceLine[] = [];
  let tokens: Token[] = [];
  let start = 0;
  let commentsBefore = 0;
  for (;;) {
    const token = lexer.next();
    if (token.kind !== "endOfLine" && token.kind !== "endOfFile") {
      tokens.push(token);
      continue;
    }
    const end = token.start;
    const hasBreak = /[\r\n]/.test(bytes.slice(start, end));
    lines.push({
      ...{ start, end, tokens },
      comment:
        comments.length > commentsBefore && !hasBreak
          ? withoutBlanks(bytes, comments[commentsBefore])
          : undefined,
      isReadable: isReadable && !hasBreak,
    });
    if (token.kind === "endOfFile") {
      return { bytes, lines };
    }
    tokens = [];
    start = token.end;
    commentsBefore = comments.length;
    isReadable = true;
  }
}

function withoutBlanks(text: string, { start, end }: Span): Span {
  while (text[end - 1] === " " || text[end - 1] === "\t") {
    end--;
  }
  return { start, end };
}

/** Whether two texts are the same but for the blanks between their parts. */
function isSameProgram(a: Lines, b: Lines): boolean {
  const parts = ({ bytes, lines }: Lines, i: number) => {
    const { tokens, comment, isReadable, start, end } = lines[i];
    return isReadable
      ? [...tokens, ...(comment ? [comment] : [])].map((part) =>
          bytes.slice(part.start, part.end)
        )
      : [bytes.slice(start, end)];
  };
  return (
    a.lines.length === b.lines.length &&
    a.lines.every((_, i) => {
      const [before, after] = [parts(a, i), parts(b, i)];
      return (
        before.length === after.length &&
        before.every((part, j) => part === after[j])
      );
    })
  );
}
