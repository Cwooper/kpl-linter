import {
  illegalCharacter,
  illegalInString,
  LEXICAL as SHARED,
} from "../shared/lexicalWording";
import type { Report } from "./compiler/reporting";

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
