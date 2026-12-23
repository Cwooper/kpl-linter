import type { SourceText } from "../shared/sourceText";
import {
  characterFixes,
  illegalCharacter,
  illegalInString,
  LEXICAL as SHARED,
} from "../shared/wording";
import { addBefore, changeText, KplFix } from "./changes";
import type { Report } from "./compiler/reporting";
import type { SourceTokens } from "./sourceTokens";

const SHARED_QUOTE = "Expecting closing quote in character constant";

/** By the exact words of the compiler. */
const LEXICAL: Record<string, string | undefined> = {
  ...SHARED,
  "End-of-file encountered within a string": "This string has no closing '\"'",
  "End-of-file encountered within a /* comment":
    "This comment has no closing '*/'",
  "End-of-file encountered within a -- comment":
    "The last line of a file cannot be a comment; add an empty line after it",
  "End-of-file encountered within a char constant":
    "This character has no closing quote",
  "End-of-line encountered within a char constant":
    "This character has no closing quote",
  "Identifier exceeds maximum allowable length": "This name is too long",
  "Operator exceeds maximum allowable length": "This operator is too long",
  "Maximum string length exceeded": "This string is too long",
  "Integer out of range (0..2147483647); use 0x80000000 for -2147483648":
    "This number is too large; the largest 'int' is 2147483647",
  "At least one digit is required after decimal point":
    "Missing a digit after the decimal point, as in '1.0'",
  "End-of-line encountered after a \\ escape": "Missing a character after '\\'",
  "End-of-file encountered after a \\ escape": "Missing a character after '\\'",
  "End-of-line encountered after a \\x escape":
    "Missing two hex digits after '\\x'",
  "End-of-file encountered after a \\x escape":
    "Missing two hex digits after '\\x'",
};

/** "text" is the whole character, of which the compiler sees one byte. */
export function lexicalWording({ message }: Report, text: string): string {
  const illegal = /^Illegal character (\S+) (in string )?ignored$/.exec(
    message
  );
  if (!illegal) {
    return LEXICAL[message] ?? message;
  }
  return illegal[2]
    ? illegalInString(text, illegal[1])
    : illegalCharacter(text, illegal[1]);
}

/**
 * The changes for these errors.  "isFirst" is whether there is no error before
 * it: a quote that is missing also turns around what is inside of the strings
 * after it.
 */
export function lexicalFixes(
  { message, token }: Report,
  source: SourceTokens,
  text: SourceText,
  isFirst: boolean
): KplFix[] {
  const { file, tokens } = source;
  const { start, end } = token;
  const [line] = /^[^\n]*/.exec(source.text.slice(start))!;
  const change = (length: number, by: string) =>
    changeText(source, start, start + length, by, `Change to '${by}'`);
  switch (message) {
    case SHARED_QUOTE:
    case "End-of-line encountered within a char constant": {
      const lineStart = source.text.lastIndexOf("\n", start) + 1;
      if (source.text.slice(lineStart, start).includes("//")) {
        return []; // It is in what was meant to be a comment.
      }
      const [quoted] = /^'[^'"]{2,}'/.exec(line) ?? [];
      const [open] = /^'(\\?[^'\\])(?![\w'])/.exec(line) ?? [];
      return quoted
        ? [change(quoted.length, `"${quoted.slice(1, -1)}"`)]
        : open
        ? [change(open.length, `${open}'`)]
        : [];
    }
    case "At least one digit is required after decimal point": {
      const [number] = /^\d+\.(?![A-Za-z_])/.exec(line) ?? [];
      return number ? [change(number.length, `${number}0`)] : [];
    }
    case "End-of-file encountered within a -- comment":
      return [
        addBefore(source, tokens.length, "\n", "Add a line break at the end"),
      ];
    case "End-of-file encountered within a string": {
      const written = line.trimEnd();
      const [, inside] = /^(.*?)\s*\)+$/.exec(written) ?? [];
      return isFirst && !written.endsWith("\\")
        ? [inside, written]
            .filter((before) => before !== undefined)
            .map(({ length }) =>
              changeText(
                source,
                start + length,
                start + length,
                '"',
                `Add the closing '"'`
              )
            )
        : [];
    }
  }
  if (!/^Illegal character \S+ (in string )?ignored$/.test(message)) {
    return [];
  }
  const isInString = message.includes("in string");
  const string = tokens.find((t) => t.start <= start && start < t.end);
  return characterFixes(
    text,
    text.offsetOf(end - 1),
    isInString ? string ?? token : undefined
  ).map(({ title, edits }) => ({
    title,
    edits: edits.map((edit) => ({ ...edit, file })),
  }));
}
