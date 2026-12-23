import type { Fix } from "./fixes";
import type { SourceText } from "./sourceText";

/** What the KPL compiler and the BLITZ assembler say in the same words. */
export const LEXICAL = {
  "Expecting closing quote in character constant":
    "Single quotes hold one character, as in 'a'; use \"...\" for a string",
  "Expecting exponent numerals": "Missing a digit in the exponent, as in '1e5'",
  "Exponent is out of range": "The exponent of this number is out of range",
  "Real number is out of range": "This number is out of range",
  "Must have a hex digit after 0x": "Missing a hex digit after '0x'",
  "Hex constants must be 8 or fewer digits":
    "A hex number has at most 8 digits after '0x'",
  "Illegal escape (only \\0, \\a, \\b, \\t, \\n, \\v, \\f, \\r, \\\", \\', \\\\, and \\xHH allowed)":
    "This escape does not exist; the escapes are \\0 \\a \\b \\t \\n \\v \\f \\r \\\" \\' \\\\ and \\xHH",
  "Must have a hex digit after \\x": "Missing two hex digits after '\\x'",
  "Must have two hex digits after \\x": "Missing two hex digits after '\\x'",
} as const;

const PLAIN: Record<string, string | undefined> = {
  "\u201c": '"',
  "\u201d": '"',
  "\u201e": '"',
  "\u2018": "'",
  "\u2019": "'",
  "\u2013": "-",
  "\u2014": "-",
};

const PLAIN_NAMES: Record<string, string> = {
  '"': `'"'`,
  "'": `"'"`,
  "-": "'-'",
  " ": "space",
};

function plainFor(char: string): string | undefined {
  return /[^\S\ufeff]/.test(char) && char > "\x7f" ? " " : PLAIN[char];
}

/** "code" is how it is reported, for a character that cannot be shown. */
export function illegalCharacter(char: string, code: string): string {
  const plain = plainFor(char);
  return plain
    ? `Use a plain ${PLAIN_NAMES[plain]}, not ${shown(char, code)}`
    : `The character ${shown(char, code)} is not allowed here`;
}

export function illegalInString(char: string, code: string): string {
  return `A string cannot have the character ${shown(char, code)}`;
}

/**
 * What to do about a character at an offset in a text, and about the others
 * like it on the line or in the string: of two quotes, one cannot stay.  The
 * string and the edits are in bytes.
 */
export function characterFixes(
  source: SourceText,
  offset: number,
  string?: { readonly start: number; readonly end: number }
): Fix[] {
  const { text } = source;
  const char = String.fromCodePoint(text.codePointAt(offset) ?? 0);
  const start = string
    ? source.offsetOf(string.start)
    : text.lastIndexOf("\n", offset - 1) + 1;
  const around = string
    ? text.slice(start, source.offsetOf(string.end))
    : /[^\n]*/.exec(text.slice(start))![0];
  const change = (
    title: string,
    changed: (other: string) => string | undefined
  ): Fix[] => {
    let at = start;
    const edits = Array.from(around).flatMap((other) => {
      const by = changed(other);
      const from = source.byteOffsetOf(at);
      at += other.length;
      const end = from + Buffer.byteLength(other, "utf8");
      return by === undefined ? [] : [{ start: from, end, text: by }];
    });
    return [{ title, edits }];
  };
  const changeSame = (title: string, by: string) =>
    change(title, (other) => (other === char ? by : undefined));

  const plain = plainFor(char);
  if (plain === "'" || plain === '"') {
    return change("Change to plain quotes", (other) => {
      const quote = PLAIN[other];
      return string && quote === '"'
        ? '\\"'
        : quote === "-"
        ? undefined
        : quote;
    });
  } else if (plain) {
    return changeSame(
      plain === " " ? "Change to a plain space" : "Change to '-'",
      plain
    );
  } else if (string && char === "\t") {
    return changeSame("Change to '\\t'", "\\t");
  }
  return char !== "\ufeff" && /[\p{Cc}\p{Cf}]/u.test(char)
    ? changeSame("Remove the character", "")
    : [];
}

function shown(char: string, code: string): string {
  if (char > "\x7f" && /[\s\p{Cc}\p{Cf}]/u.test(char)) {
    const hex = char.codePointAt(0)!.toString(16).toUpperCase();
    return `U+${hex.padStart(4, "0")}`;
  }
  return /^[^\x00-\x20\x7f]/.test(char) ? `'${char}'` : code;
}

export function byteOrderMark(program: "compiler" | "assembler"): string {
  return (
    `This file starts with a byte order mark.  The ${program} reports ` +
    "'Illegal character 0xef ignored' for it; save the file with the " +
    "encoding 'UTF-8', not 'UTF-8 with BOM'"
  );
}

/** A string can be long, or go on for many lines if its end is missing. */
export function quoted(text: string): string {
  const short = text.split("\n")[0].slice(0, 30);
  return short === text ? `'${text}'` : `'${short}...'`;
}
