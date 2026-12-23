import type { Token, TokenKind } from "./assembler/lexer";
import { FORMS, Shape } from "./assembler/operations";

/** Something that can come next; a value is an expression, and so is a label. */
export type Element =
  | ("register" | "floatRegister" | "value" | "label")
  | ("string" | "constant" | "name" | "endOfLine")
  | ("," | "[" | "]" | "+" | "++" | "--" | ")");

const PUNCTUATION = [",", "[", "]", "+", "++", "--"] as const;

const WORDS = new Map<string, Element>([
  ...["Ra", "Rb", "Rc"].map((name): [string, Element] => [name, "register"]),
  ...["Fa", "Fb", "Fc"].map((name): [string, Element] => [
    name,
    "floatRegister",
  ]),
  ...PUNCTUATION.map((text): [string, Element] => [text, text]),
  ["data16", "value"],
  ["data32", "value"],
  ["expression", "value"],
  ["data24", "label"],
  ["string", "string"],
  ["constant", "constant"],
  ["symbol", "name"],
]);

const elementsOf = (form: string): Element[] =>
  [...form.matchAll(/\w+|\+\+|--|\W/g)].map(([part]) => WORDS.get(part)!);

const ELEMENTS = new Map(
  Object.entries(FORMS).map(([shape, forms]) => [
    shape,
    (forms as readonly string[]).map(elementsOf),
  ])
);

/** These cannot be on a line with a label. */
export const NO_LABEL: ReadonlySet<string> = new Set([
  ...[".text", ".data", ".bss", ".align", ".export", ".import"],
]);

/** Whether a token is an operator that needs a value after it. */
const OPERATORS = new Set<TokenKind>([
  ...(["+", "-", "~", "*", "/", "%"] as const),
  ...(["<<", ">>", ">>>", "&", "|", "^"] as const),
]);

/**
 * What can come after the first operands of an operation, which are correct so
 * far.  Operators are left out, since they can come after any value.
 */
export function nextElements(
  shape: Shape,
  written: readonly Token[]
): Element[] {
  const found = new Set<Element>();
  for (const form of ELEMENTS.get(shape)!) {
    const next = nextInForm(form, written);
    if (next) {
      found.add(next);
    }
  }
  return [...found];
}

/** The forms that the first operands of an operation can still become. */
export function formsAfter(shape: Shape, written: readonly Token[]): string[] {
  const forms: readonly string[] = FORMS[shape];
  return forms.filter((_, i) => nextInForm(ELEMENTS.get(shape)![i], written));
}

/** Undefined if what is there is of another form. */
function nextInForm(
  form: readonly Element[],
  written: readonly Token[]
): Element | undefined {
  let i = 0;
  for (let n = 0; ; n++) {
    const element = form[n] ?? "endOfLine";
    if (i === written.length) {
      return element;
    }
    const { kind } = written[i];
    if (element === "value" || element === "label") {
      if (kind === "register") {
        return undefined;
      }
      const start = i;
      while (i < written.length && ![",", "]"].includes(written[i].kind)) {
        i++;
      }
      if (i === written.length) {
        const rest = inExpression(written.slice(start));
        return rest ?? form[n + 1] ?? "endOfLine";
      }
    } else if (element === "constant") {
      i += kind === "+" || kind === "-" ? 1 : 0;
      if (i === written.length) {
        return element;
      }
      i++;
    } else if (element === kind) {
      i++;
    } else {
      return undefined;
    }
  }
}

/** What an expression needs, or undefined if it is complete. */
export function inExpression(written: readonly Token[]): Element | undefined {
  const last = written[written.length - 1]?.kind;
  if (last === undefined || last === "(" || OPERATORS.has(last)) {
    return "value";
  }
  const count = (kind: TokenKind) =>
    written.filter((token) => token.kind === kind).length;
  return count("(") > count(")") ? ")" : undefined;
}
