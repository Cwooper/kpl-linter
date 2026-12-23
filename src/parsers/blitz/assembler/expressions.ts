// Ported from asm.c, the BLITZ Assembler.
//
// Copyright 2000-2007, Harry H. Porter III
//
// This file may be freely copied, modified and compiled, on the sole
// condition that if you modify it...
//   (1) Your name and the date of modification is added to this comment
//       under "Modifications by", and
//   (2) Your name and the date of modification is added to the printHelp()
//       routine under "Modifications by".
//
// Original Author:
//   11/12/00 - Harry H. Porter III
//
// Modifications by:
//   03/15/06 - Harry H. Porter III
//   04/25/07 - Harry H. Porter III - Support for little endian added
//   12/22/26 - Cooper Morgan - Ported to TypeScript for the kpl-linter extension

import type { Message, Reporter, Span } from "./reporting";
import type { Statement } from "./parser";

export type Segment = ".text" | ".data" | ".bss";

/**
 * What an offset is relative to: nothing if "absolute", the start of a segment
 * in this file, or a symbol from another file.
 */
export type Base = "absolute" | Segment | AsmSymbol;

export interface AsmSymbol {
  readonly name: string;
  /** Undefined until it has a value; an imported symbol never gets one. */
  base: Base | undefined;
  /** Its value, relative to the base. */
  offset: number;
  imported: boolean;
  exported: boolean;
  /**
   * The label or equate that its value is from.  Of several equates it is the
   * first that can be evaluated, and the others have no effect; of several
   * labels, which is an error, it is the last.
   */
  definition: Statement | undefined;
  /** In the order of the text. */
  readonly references: Reference[];
}

/** A place where a symbol is named. */
export interface Reference extends Span {
  readonly symbol: AsmSymbol;
  /**
   * "unknown" is a name in the place of an op-code: a label without a colon, or
   * a misspelled op-code.
   */
  readonly role: "label" | "equate" | "import" | "export" | "use" | "unknown";
  readonly statement: Statement;
}

export type BinaryOperator =
  | ("|" | "^" | "&" | "<<" | ">>" | ">>>")
  | ("+" | "-" | "*" | "/" | "%");
export type UnaryOperator = "+" | "-" | "~";

/** The spans are without the parentheses around the expression, if any. */
interface ExpressionBase extends Span {
  /** Undefined if it cannot be evaluated, or not yet. */
  base: Base | undefined;
  /** Relative to the base. */
  value: number;
}

/** A number, a character, or a string of 4 characters. */
export interface NumberExpression extends ExpressionBase {
  readonly kind: "number";
}

export interface SymbolExpression extends ExpressionBase {
  readonly kind: "symbol";
  readonly reference: Reference;
}

export interface UnaryExpression extends ExpressionBase {
  readonly kind: "unary";
  readonly operator: UnaryOperator;
  readonly operand: Expression;
  /**
   * Set for a "-" whose operand had no value: the result is 0, without an
   * error, even if the operand gets a value later.
   */
  ignoresOperand: boolean;
}

export interface BinaryExpression extends ExpressionBase {
  readonly kind: "binary";
  readonly operator: BinaryOperator;
  readonly left: Expression;
  readonly right: Expression;
}

export type Expression =
  | NumberExpression
  | SymbolExpression
  | UnaryExpression
  | BinaryExpression;

/**
 * An expression and all in it, each before its own parts.  Not recursive, since
 * "1+1+1+..." can be deeper than the stack.
 */
export function partsOf(expression: Expression | undefined): Expression[] {
  const parts = expression ? [expression] : [];
  for (let i = 0; i < parts.length; i++) {
    const part = parts[i];
    if (part.kind === "unary") {
      parts.push(part.operand);
    } else if (part.kind === "binary") {
      parts.push(part.left, part.right);
    }
  }
  return parts;
}

/**
 * Evaluates what has no value yet, and keeps the results in the expression.
 * Without a reporter, no errors are reported.
 */
export function evaluate(expression: Expression, reporter?: Reporter): void {
  if (expression.base !== undefined) {
    return;
  } else if (expression.kind === "symbol") {
    evaluateSymbol(expression, reporter);
    return;
  }
  // Not recursive, since "1+1+1+..." can be deeper than the stack.  In reverse,
  // this has the left operand, the right one, and then the operator.
  const order: Expression[] = [];
  const pending: Expression[] = [expression];
  for (let next = pending.pop(); next; next = pending.pop()) {
    if (next.base !== undefined) {
      continue;
    }
    order.push(next);
    if (next.kind === "unary") {
      pending.push(next.operand);
    } else if (next.kind === "binary") {
      pending.push(next.left, next.right);
    }
  }
  for (const next of order.reverse()) {
    if (next.kind === "symbol") {
      evaluateSymbol(next, reporter);
    } else if (next.kind === "unary") {
      evaluateUnary(next, reporter);
    } else if (next.kind === "binary") {
      evaluateBinary(next, reporter);
    }
  }
}

function evaluateSymbol(
  expression: SymbolExpression,
  reporter: Reporter | undefined
): void {
  const { reference } = expression;
  const { symbol } = reference;
  if (symbol.base !== undefined) {
    expression.base = symbol.base;
    expression.value = symbol.offset;
  } else if (symbol.imported) {
    expression.base = symbol;
  } else {
    reporter?.error("Undefined symbol: %s", reference, symbol.name);
  }
}

function evaluateUnary(
  expression: UnaryExpression,
  reporter: Reporter | undefined
): void {
  const { operator, operand } = expression;
  const { base, value } = operand;
  if (operator === "+") {
    expression.base = base;
    expression.value = value;
  } else if (base === "absolute") {
    expression.base = base;
    expression.value = operator === "-" ? -value | 0 : ~value;
  } else if (base !== undefined) {
    const report = reporter?.error(
      operator === "-"
        ? "The unary - operator requires operand to be an absolute value"
        : "The ~ operator requires its operand to be an absolute value",
      operand
    );
    if (report) {
      report.operator = expression;
    }
  } else if (operator === "-") {
    expression.base = "absolute";
    expression.ignoresOperand = true;
  }
}

function evaluateBinary(
  expression: BinaryExpression,
  reporter: Reporter | undefined
): void {
  const { operator, left, right } = expression;
  const error = (message: Message, span: Span, inserted?: string) => {
    const report = reporter?.error(message, span, inserted);
    if (report) {
      report.operator = expression;
    }
  };

  if (left.base === "absolute" && right.base === "absolute") {
    const [a, b] = [left.value, right.value];
    switch (operator) {
      case "/":
      case "%":
        if (a < 0 || b <= 0) {
          const wrong = a < 0 ? left : right;
          error("Operands to %s must be positive", wrong, operator);
          return;
        }
        break;
      case "<<":
      case ">>":
      case ">>>":
        if (b < 0 || b > 31) {
          error("Shift amount must be within 0..31", right);
          return;
        }
        break;
    }
    expression.value = calculate(operator, a, b);
    expression.base = "absolute";
    return;
  }

  if (operator !== "+" && operator !== "-") {
    for (const operand of [left, right]) {
      if (operand.base !== "absolute" && operand.base !== undefined) {
        error(
          "The %s operator requires operands to be absolute values",
          operand,
          operator
        );
      }
    }
    return;
  }
  if (left.base === undefined || right.base === undefined) {
    return;
  }
  expression.base = baseOf(operator, left.base, right.base);
  if (expression.base === undefined) {
    error(
      operator === "+"
        ? "Both operands to binary + may not be relative"
        : "Operands to binary - are relative to different symbols",
      expression
    );
    return;
  }
  expression.value = calculate(operator, left.value, right.value);
}

/** What the result is relative to; undefined if the assembler has an error. */
export function baseOf(
  operator: BinaryOperator,
  left: Base,
  right: Base
): Base | undefined {
  if (right === "absolute" && (left === "absolute" || /[+-]/.test(operator))) {
    return left;
  } else if (operator === "+" && left === "absolute") {
    return right;
  }
  return operator === "-" && left === right ? "absolute" : undefined;
}

/** In 32 bits. */
function calculate(operator: BinaryOperator, a: number, b: number): number {
  switch (operator) {
    case "+":
      return (a + b) | 0;
    case "-":
      return (a - b) | 0;
    case "*":
      return Math.imul(a, b);
    case "/":
      return (a / b) | 0;
    case "%":
      return a % b;
    case "<<":
      return a << b;
    // The other way around from JavaScript: ">>>" keeps the sign.
    case ">>":
      return (a >>> b) | 0;
    case ">>>":
      return a >> b;
    case "&":
      return a & b;
    case "|":
      return a | b;
    case "^":
      return a ^ b;
  }
}
