import { Token, TokenKind } from "../parsers/blitz/assembler/lexer";

/** A "+" or a "-" is one of these only behind a value, and else a sign. */
const INFIX = new Set<TokenKind>([
  ...(["+", "-", "*", "/", "%"] as const),
  ...(["<<", ">>", ">>>", "&", "|", "^"] as const),
]);
const PREFIX = new Set<TokenKind>(["+", "-", "~", "--"]);

const ENDS_VALUE = new Set<TokenKind>([
  ...(["name", "operation", "register", "floatRegister"] as const),
  ...(["reserved", "integer", "real", "string", ")", "]"] as const),
]);

/** Next to another of the same, these can be read as a longer one. */
const CAN_GROW = new Set(["+", "-", "<", ">"]);

/**
 * The spaces in front of each of the operands' tokens but the first: 0 or 1.
 * There are none after a comma, in brackets, right behind a "(", or in front of
 * a ")".  Around an operator there is one on both sides or on none, as the author
 * had it, since that can show what belongs together, as in "(x*23) << (y+1)".
 */
export function spacesInOperands(operands: readonly Token[]): (0 | 1)[] {
  const spaces: (0 | 1)[] = [];
  const hasSpace = (i: number) => operands[i - 1].end < operands[i].start;
  const isInfix = (i: number) =>
    i > 0 &&
    INFIX.has(operands[i].kind) &&
    ENDS_VALUE.has(operands[i - 1].kind);
  let isInBrackets = false;

  /** For a place without a rule, and one where a space can be necessary. */
  const asItIs = (i: number) => (hasSpace(i) ? 1 : 0);
  const aroundInfix = (i: number) =>
    !isInBrackets &&
    (hasSpace(i) || (i + 1 < operands.length && hasSpace(i + 1)))
      ? 1
      : 0;

  for (let i = 1; i < operands.length; i++) {
    const before = operands[i - 1].kind;
    const { kind } = operands[i];
    if (before === "[" || before === "]") {
      isInBrackets = before === "[";
    }
    if (CAN_GROW.has(kind[0]) && before.endsWith(kind[0])) {
      spaces.push(asItIs(i));
    } else if (
      ["(", "[", ","].includes(before) ||
      [")", "]", ",", "++"].includes(kind)
    ) {
      spaces.push(0);
    } else if (isInfix(i)) {
      spaces.push(aroundInfix(i));
    } else if (isInfix(i - 1)) {
      spaces.push(aroundInfix(i - 1));
    } else if (PREFIX.has(before)) {
      spaces.push(0);
    } else {
      spaces.push(asItIs(i));
    }
  }
  return spaces;
}
