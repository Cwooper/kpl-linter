import { extractLineNumber } from "../parsers/kpl/compiler/lexer";
import { Op } from "../parsers/kpl/compiler/symbols";
import { SourceTokens } from "../parsers/kpl/sourceTokens";

/** What the last token of a value or a type can be. */
const ENDS_OPERAND = new Set([
  ...[Op.ID, Op.INT_CONST, Op.DOUBLE_CONST, Op.CHAR_CONST, Op.STRING_CONST],
  ...[Op.TRUE, Op.FALSE, Op.NULL_KEYWORD, Op.SELF, Op.SUPER],
  ...[Op.R_PAREN, Op.R_BRACK, Op.R_BRACE, Op.END_FUNCTION, Op.END_RECORD],
  ...[Op.AS_INTEGER, Op.ARRAY_SIZE],
  ...[Op.CHAR, Op.INT, Op.DOUBLE, Op.BOOL, Op.VOID],
  ...[Op.TYPE_OF_NULL, Op.ANY_TYPE],
]);

/** The type does not tell: the compiler takes some operators for names. */
const OPERATOR = /^[-+*/\\!@#$%^&~`|?<>=]/;

const NONE_AFTER = new Set([Op.L_PAREN, Op.L_BRACK, Op.PERIOD]);
const NONE_BEFORE = new Set([
  ...[Op.R_PAREN, Op.R_BRACK, Op.PERIOD],
  ...[Op.COMMA, Op.COLON, Op.SEMI_COLON],
]);

/**
 * Whether an operator stands between two values.  This is the parser's rule:
 * a "*" is a multiplication only on the line where the token before starts.
 */
export function isInfix(source: SourceTokens, i: number): boolean {
  const { tokens } = source;
  return (
    source.type(i) === Op.OPERATOR &&
    ENDS_OPERAND.has(source.type(i - 1)) &&
    (source.textAt(i) !== "*" ||
      extractLineNumber(tokens[i]) === extractLineNumber(tokens[i - 1]))
  );
}

/** Whether an operator belongs to the value after it, as in "*p" and "-1". */
function isPrefix(source: SourceTokens, i: number): boolean {
  return (
    source.type(i) === Op.OPERATOR &&
    !isInfix(source, i) &&
    // In "infix + (x: T)" it is a name.
    ![Op.INFIX, Op.PREFIX].includes(source.type(i - 1))
  );
}

/**
 * How many spaces go between a token and the one before it on the same line.
 * "typeNames" are the offsets of the names of classes and types, since
 * "List [T]" has a space and "list[i]" does not.
 */
export function spacesBefore(
  source: SourceTokens,
  i: number,
  typeNames: ReadonlySet<number>
): 0 | 1 {
  const [before, type] = [source.type(i - 1), source.type(i)];
  if (type === Op.PERIOD) {
    // "1 .foo ()" would become the number "1.".
    return [Op.INT_CONST, Op.DOUBLE_CONST].includes(before) ? 1 : 0;
  } else if (NONE_AFTER.has(before) || NONE_BEFORE.has(type)) {
    return 0;
  } else if (isPrefix(source, i - 1)) {
    // "- -x" would become a comment, and "* *p" the operator "**".
    return OPERATOR.test(source.textAt(i)) ? 1 : 0;
  } else if (type === Op.L_BRACK) {
    const isType =
      before === Op.ARRAY || typeNames.has(source.tokens[i - 1].start);
    return isType ? 1 : 0;
  }
  return 1;
}
