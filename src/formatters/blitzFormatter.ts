import { Lexer, Token } from "../parsers/blitz/assembler/lexer";
import { Message, Reporter, Span } from "../parsers/blitz/assembler/reporting";
import { SourceText } from "../parsers/kpl/sourceText";
import { BlitzLayout, SourceLine } from "./blitzLayout";
import { applyEdits, Edit, EditList } from "./edits";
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
 */
export function formatBlitz(text: string, options: FormatOptions): Edit[] {
  const source = new SourceText(text);
  const { bytes, lines } = readLines(source.forCompiler);
  const list = new EditList(source.text);
  const replace = (start: number, end: number, by: string) =>
    list.replace(source.offsetOf(start), source.offsetOf(end), by);

  const layout = new BlitzLayout(bytes, lines, options);
  layout.placed().forEach((pieces, i) => {
    if (pieces) {
      let end = lines[i].start;
      for (const piece of pieces) {
        replace(end, piece.start, piece.blanks);
        end = piece.end;
      }
      replace(end, lines[i].end, "");
    }
  });

  const { edits } = list;
  const result = new SourceText(applyEdits(source.text, edits));
  if (!isSameProgram({ bytes, lines }, readLines(result.forCompiler))) {
    console.error("kpl-linter: formatting would have changed the program");
    return [];
  }
  return edits;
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
  const reporter = new Reporter();
  const lexer = new Lexer(text, reporter, false);
  const { bytes, comments } = lexer;
  const { reports } = reporter;
  const lines: SourceLine[] = [];
  let tokens: Token[] = [];
  let start = 0;
  let commentsBefore = 0;
  let reportsBefore = 0;
  for (;;) {
    const token = lexer.next();
    if (token.kind !== "endOfLine" && token.kind !== "endOfFile") {
      tokens.push(token);
      continue;
    }
    const end = token.start;
    lines.push({
      ...{ start, end, tokens },
      comment:
        comments.length > commentsBefore
          ? withoutBlanks(bytes, comments[commentsBefore])
          : undefined,
      isReadable:
        reports
          .slice(reportsBefore)
          .every(({ message }) => HARMLESS.has(message)) &&
        !/[\r\n]/.test(bytes.slice(start, end)),
    });
    if (token.kind === "endOfFile") {
      return { bytes, lines };
    }
    tokens = [];
    start = token.end;
    commentsBefore = comments.length;
    reportsBefore = reports.length;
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
