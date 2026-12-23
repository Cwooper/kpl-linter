import type { Fix } from "../shared/fixes";
import type { Analysis } from "./analysis";
import type { Token } from "./assembler/lexer";
import type { Span } from "./assembler/reporting";

// The changes that the hints suggest.  All offsets are in the assembler's bytes.

export function change(span: Span, text: string, title?: string): Fix {
  const lines = text.trim().split(/\s*\n\s*/);
  const shown = lines.map((line) => `'${line.replace(/\s+/g, " ")}'`);
  return {
    title: title ?? `Change to ${shown.join(" and ")}`,
    edits: [{ start: span.start, end: span.end, text }],
  };
}

export function insert(at: number, text: string, title: string): Fix {
  return change({ start: at, end: at }, text, title);
}

/** The tokens from one on to the end of its line. */
export function restOfTokens({ tokens }: Analysis, i: number): Token[] {
  const rest: Token[] = [];
  for (; !/^endOf/.test(tokens[i]?.kind ?? "endOfFile"); i++) {
    rest.push(tokens[i]);
  }
  return rest;
}

export function lineStart({ tokens }: Analysis, i: number): number {
  while (i > 0 && tokens[i - 1].kind !== "endOfLine") {
    i--;
  }
  return i > 0 ? tokens[i - 1].end : 0;
}

/** The place in the tokens of what ends the line of another. */
export function lineEnd(analysis: Analysis, i: number): number {
  return i + restOfTokens(analysis, i).length;
}

/** Where the line after that of a token starts. */
export function nextLine(analysis: Analysis, i: number): number {
  const at = lineEnd(analysis, i);
  const [end, next] = analysis.tokens.slice(at, at + 2);
  // The assembler takes a CRLF for two ends.
  const isPair = analysis.textOf(end) === "\r" && next?.start === end.end;
  return isPair && analysis.textOf(next) === "\n" ? next.end : end.end;
}

/** Without what is on the line after a token, but for a comment. */
export function removeFrom(analysis: Analysis, i: number, title: string): Fix {
  const rest = restOfTokens(analysis, i);
  const start = analysis.tokens[i - 1].end;
  const { end } = rest[rest.length - 1] ?? { end: start };
  return change({ start, end }, "", title);
}

/**
 * Another directive for the operands after a token, or the same.  Each operand
 * after the first gets a line of its own, and a string always ".ascii".
 */
export function withDirective(
  analysis: Analysis,
  i: number,
  name: string,
  title: string,
  addsZero = false
): Fix {
  const operands = restOfTokens(analysis, i + 1);
  const directiveOf = (token: Token | undefined) => {
    const isData = /^\.(ascii|byte|word)$/.test(name);
    const isText = token?.kind === "string" && token.text.length !== 4;
    return isData && token?.kind === "string" && (name !== ".word" || isText)
      ? ".ascii"
      : name === ".ascii" && token
      ? ".byte"
      : name;
  };
  const { tokens } = analysis;
  const edits = [
    {
      start: tokens[i].start,
      end: tokens[i].end,
      text: directiveOf(operands[0]),
    },
  ];
  operands.forEach((token, n) => {
    const next = operands[n + 1];
    if (token.kind === "," && next) {
      const text = `\n\t${directiveOf(next)}\t`;
      edits.push({ start: token.start, end: next.start, text });
    } else if (token.kind === "string" && addsZero) {
      const end = token.end - 1;
      edits.push({ start: end, end, text: "\\0" });
    }
  });
  return { title, edits };
}
