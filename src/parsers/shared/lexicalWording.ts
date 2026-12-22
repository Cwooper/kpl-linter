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

/** "code" is how it is reported, for a character that cannot be shown. */
export function illegalCharacter(char: string, code: string): string {
  const plain = PLAIN[char];
  return plain
    ? `Use a plain ${plain === "'" ? `"'"` : `'${plain}'`}, not '${char}'`
    : `The character ${shown(char, code)} is not allowed here`;
}

export function illegalInString(char: string, code: string): string {
  return `A string cannot have the character ${shown(char, code)}`;
}

function shown(char: string, code: string): string {
  return /^[^\x00-\x20\x7f]/.test(char) ? `'${char}'` : code;
}

export function byteOrderMark(program: "compiler" | "assembler"): string {
  return (
    `This file starts with a byte order mark.  The ${program} reports ` +
    "'Illegal character 0xef ignored' for it; save the file with the " +
    "encoding 'UTF-8', not 'UTF-8 with BOM'"
  );
}
