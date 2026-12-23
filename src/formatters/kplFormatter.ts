import { ReturnStmt } from "../parsers/kpl/compiler/ast";
import { extractLineNumber, initScanner } from "../parsers/kpl/compiler/lexer";
import { parseCode, parseHeader } from "../parsers/kpl/compiler/parser";
import { CompilerStopped } from "../parsers/kpl/compiler/reporting";
import { g, resetState } from "../parsers/kpl/compiler/state";
import { Op } from "../parsers/kpl/compiler/symbols";
import { SourceTokens } from "../parsers/kpl/sourceTokens";
import { applyEdits, Edit, EditList, IsSelected } from "./edits";
import { FormatOptions, Layout, Line, Program } from "./kplLayout";

const MAX_BLANK_LINES = 1;

/**
 * What to change so that a KPL file looks as it should.  Only the spaces and
 * the blank lines change: every token and comment stays on a line of its own or
 * with the ones it shares a line with, since to the compiler a "(" or a "*" can
 * mean something else on the next line.
 *
 * Changes nothing in a file with syntax errors, where nobody knows what belongs
 * to what, nor in one that is not KPL, such as a C header.
 *
 * If only some lines are selected, those get the indentation of the others.
 */
export function formatKpl(
  text: string,
  options: FormatOptions,
  isSelected?: IsSelected
): Edit[] {
  const program = parse(text);
  if (!program) {
    return [];
  }
  const layout = new Layout(program, options, isSelected);
  const edits = editsFor(text, layout, options, isSelected);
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
  { tabSize, insertSpaces }: FormatOptions,
  isSelected: IsSelected = () => true
): Edit[] {
  const list = new EditList(text);
  const indentation = (columns: number) => {
    const tabs = insertSpaces ? 0 : Math.floor(columns / tabSize);
    return "\t".repeat(tabs) + " ".repeat(columns - tabs * tabSize);
  };

  /**
   * Removes the spaces at the end of a line and the blank lines below that are
   * too many.  Returns where the next line that is not blank starts.
   */
  const trimLines = (above: Line | undefined, to: number, most: number) => {
    const from = above ? above.pieces[above.pieces.length - 1].end : 0;
    /** Where each line ends, and where the next one starts. */
    const breaks = [...text.slice(from, to).matchAll(/\r?\n/g)].map(
      ({ index, 0: { length } }) => ({
        end: from + index,
        next: from + index + length,
      })
    );
    if (above && breaks.length && !above.isFixed) {
      list.replace(from, breaks[0].end, "");
    }
    const starts = [from, ...breaks.map(({ next }) => next)];
    const first = above ? 1 : 0;
    const isFree = breaks.map(
      ({ end }, i) => i >= first && isSelected(starts[i], end)
    );
    let room = most - isFree.slice(first).filter((free) => !free).length;
    for (let i = first; i < breaks.length; i++) {
      if (!isFree[i]) {
        continue;
      } else if (room > 0) {
        room--;
        list.replace(starts[i], breaks[i].end, "");
        continue;
      }
      let last = i;
      while (isFree[last + 1]) {
        last++;
      }
      // One line break goes as well, if there is a selected one.
      const { end, next } = breaks[last];
      const before = breaks[i - 1]?.end;
      if (isSelected(starts[i], next)) {
        list.replace(starts[i], next, "");
      } else if (before !== undefined && isSelected(before, end)) {
        list.replace(before, end, "");
      } else {
        list.replace(starts[i], end, "");
      }
      i = last;
    }
    return starts[breaks.length];
  };

  for (const line of layout.lines) {
    const { above, isFixed } = line;
    let end = trimLines(above, line.pieces[0].start, above ? MAX_BLANK_LINES : 0);
    for (const piece of isFixed ? [] : line.pieces) {
      const space = piece.previous
        ? " ".repeat(layout.gapBefore(piece))
        : indentation(layout.columnOf(piece));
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
  const last = layout.lines[layout.lines.length - 1];
  const end = trimLines(last, text.length, 0);
  if (isSelected(end, text.length)) {
    const hasBreak = text[end - 1] === "\n";
    const lineBreak = text.includes("\r\n") ? "\r\n" : "\n";
    list.replace(end, text.length, hasBreak ? "" : lineBreak);
  }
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
