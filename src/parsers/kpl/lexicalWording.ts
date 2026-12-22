import type { Report } from "./compiler/reporting";

const PLAIN: Record<string, string | undefined> = {
  "\u201c": '"',
  "\u201d": '"',
  "\u201e": '"',
  "\u2018": "'",
  "\u2019": "'",
  "\u2013": "-",
  "\u2014": "-",
};

/** By the exact words of the compiler. */
const LEXICAL: Record<string, string | undefined> = {
  "End-of-file encountered within a string": "This string has no closing '\"'",
  "End-of-file encountered within a /* comment":
    "This comment has no closing '*/'",
  "End-of-file encountered within a -- comment":
    "The last line of a file cannot be a comment; add an empty line after it",
  "End-of-file encountered within a char constant":
    "This character has no closing quote",
  "End-of-line encountered within a char constant":
    "This character has no closing quote",
  "Expecting closing quote in character constant":
    "Single quotes hold one character, as in 'a'; use \"...\" for a string",
  "Identifier exceeds maximum allowable length": "This name is too long",
  "Operator exceeds maximum allowable length": "This operator is too long",
  "Maximum string length exceeded": "This string is too long",
  "Integer out of range (0..2147483647); use 0x80000000 for -2147483648":
    "This number is too large; the largest 'int' is 2147483647",
  "At least one digit is required after decimal point":
    "Missing a digit after the decimal point, as in '1.0'",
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
  // A control character cannot be shown.
  const found = /^[^\x00-\x20\x7f]/.test(text) ? `'${text}'` : illegal[1];
  if (illegal[2]) {
    return `A string cannot have the character ${found}`;
  }
  const plain = PLAIN[text];
  return plain
    ? `Use a plain ${plain === "'" ? `"'"` : `'${plain}'`}, not ${found}`
    : `The character ${found} is not allowed here`;
}
