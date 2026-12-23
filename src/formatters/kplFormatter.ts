import { ReturnStmt } from "../parsers/kpl/compiler/ast";
import { extractLineNumber, initScanner } from "../parsers/kpl/compiler/lexer";
import { parseCode, parseHeader } from "../parsers/kpl/compiler/parser";
import { CompilerStopped } from "../parsers/kpl/compiler/reporting";
import { g, resetState } from "../parsers/kpl/compiler/state";
import { Op } from "../parsers/kpl/compiler/symbols";
import { SourceTokens } from "../parsers/kpl/sourceTokens";
import { applyEdits, Edit, EditList } from "./edits";
import { FormatOptions, Layout, Program } from "./kplLayout";

const MAX_BLANK_LINES = 1;

/**
 * What to change so that a KPL file looks as it should.  Only the spaces and
 * the blank lines change: every token and comment stays on a line of its own or
 * with the ones it shares a line with, since to the compiler a "(" or a "*" can
 * mean something else on the next line.
 *
 * Changes nothing in a file with syntax errors, where nobody knows what belongs
 * to what, nor in one that is not KPL, such as a C header.
 */
export function formatKpl(text: string, options: FormatOptions): Edit[] {
  const program = parse(text);
  if (!program) {
    return [];
  }
  const edits = editsFor(text, new Layout(program, options), options);
  const result = new SourceTokens("", plainText(applyEdits(text, edits)));
  if (g.reports.length || !isSameProgram(program.source, result)) {
    console.error("kpl-linter: formatting would have changed the program");
    return [];
  }
  return edits;
}

/**
 * The text for the lexer, with one character for each in the editor, so that
 * offsets are the same.  The characters that KPL does not have are fine in
 * comments; between the tokens and in a string they stay errors, but not in a
 * character constant.  The line break is for a comment at the very end.
 */
function plainText(text: string): string {
  return text.replace(/\r\n/g, " \n").replace(/[^\x00-\x7f]/g, "\x7f") + "\n";
}

/** Undefined if the compiler would not get past the syntax. */
function parse(text: string): Program | undefined {
  const plain = plainText(text);
  const state = resetState();
  state.maxErrors = 1;
  try {
    initScanner("", plain);
    if (state.token.type === Op.HEADER) {
      parseHeader();
    } else if (state.token.type === Op.CODE) {
      parseCode();
    } else {
      return undefined;
    }
  } catch (e) {
    // It can also run out of stack.
    if (!(e instanceof CompilerStopped) && !(e instanceof RangeError)) {
      throw e;
    }
    return undefined;
  }
  const offsetsOf = (op: Op) =>
    new Set(
      state.parsedNodes
        .filter((node) => node.op === op)
        .map(({ tokn }) => tokn.start)
    );
  const valueReturns = new Set(
    state.parsedNodes
      .filter((node) => node.op === Op.RETURN_STMT && (node as ReturnStmt).expr)
      .map(({ tokn }) => tokn.start)
  );
  const typeNames = new Set([
    ...offsetsOf(Op.NAMED_TYPE),
    ...offsetsOf(Op.CLASS_DEF),
    ...offsetsOf(Op.INTERFACE),
  ]);
  const functionTypes = offsetsOf(Op.FUNCTION_TYPE);
  const source = new SourceTokens("", plain, functionTypes);
  const hasBadCharacter = source.tokens.some(({ start, end }) =>
    /[^\x00-\x7f]/.test(text.slice(start, end))
  );
  // The parser does not look at what follows the end of the program.
  return state.reports.length || g.reports.length || hasBadCharacter
    ? undefined
    : { source, typeNames, valueReturns };
}

function editsFor(
  text: string,
  layout: Layout,
  { tabSize, insertSpaces }: FormatOptions
): Edit[] {
  const list = new EditList(text);
  const indentation = (columns: number) => {
    const tabs = insertSpaces ? 0 : Math.floor(columns / tabSize);
    return "\t".repeat(tabs) + " ".repeat(columns - tabs * tabSize);
  };

  let end = 0;
  for (const line of layout.lines) {
    for (const piece of line.pieces) {
      let space: string;
      if (piece.previous) {
        space = " ".repeat(layout.gapBefore(piece));
      } else {
        const breaks = text.slice(end, piece.start).match(/\r?\n/g) ?? [];
        const kept = breaks.slice(0, line.above ? MAX_BLANK_LINES + 1 : 0);
        space = kept.join("") + indentation(layout.columnOf(piece));
      }
      list.replace(end, piece.start, space);
      const margins = layout.movingLines(piece);
      const shift = margins.length ? layout.shiftOf(piece) : 0;
      if (shift !== 0) {
        margins.forEach(({ start, end, width }) =>
          list.replace(start, end, indentation(width + shift))
        );
      }
      end = piece.end;
    }
  }
  list.replace(end, text.length, text.includes("\r\n") ? "\r\n" : "\n");
  return list.edits;
}

/** Whether the parser and the reader see the same things in two texts. */
function isSameProgram(a: SourceTokens, b: SourceTokens): boolean {
  const comments = (source: SourceTokens, i: number) =>
    source
      .commentsBefore(i)
      .map(({ start, end }) => source.text.slice(start, end))
      .join("\n")
      .replace(/\n[ \t]+/g, "\n");
  const line = (source: SourceTokens, i: number) =>
    extractLineNumber(source.tokens[i]);
  return (
    a.tokens.length === b.tokens.length &&
    a.tokens.every(
      ({ type }, i) =>
        type === b.type(i) &&
        a.textAt(i) === b.textAt(i) &&
        comments(a, i) === comments(b, i) &&
        // All that the parser asks about lines.
        (i === 0 ||
          (line(a, i) === line(a, i - 1)) === (line(b, i) === line(b, i - 1)))
    ) &&
    comments(a, a.tokens.length) === comments(b, b.tokens.length)
  );
}
