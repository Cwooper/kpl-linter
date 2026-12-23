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

import {
  AsmSymbol,
  BinaryOperator,
  evaluate,
  Expression,
  Reference,
  Segment,
  UnaryOperator,
} from "./expressions";
import { Lexer, Token, TokenKind } from "./lexer";
import type { Operation } from "./operations";
import { Message, Reporter, Span } from "./reporting";

/**
 * A label, or an operation or equate with its operands.  A label and the
 * operation after it on the same line are two statements.
 */
export interface Statement extends Span {
  /**
   * "unknown" is one that starts with a name that is no op-code, and one that
   * starts with something else, such as a number.
   */
  kind: "label" | "equate" | "operation" | "unknown";
  /** Up to the last token on the line; comments are not included. */
  end: number;
  /** The line as the assembler counts; see "Report". */
  readonly line: number;
  /** The first token: the label, the equate's name, or the op-code. */
  readonly token: Token;
  readonly operation: Operation | undefined;
  /** The name that a label, an equate, an .import, or an .export is about. */
  reference: Reference | undefined;
  expression: Expression | undefined;
  /** The bits that the expression has to fit in; checked at the very end. */
  limit: 16 | 24 | undefined;
  /** Where it is; undefined before the first segment directive. */
  segment: Segment | undefined;
  /** The offset in the segment. */
  address: number;
  /** In bytes. */
  size: number;
  /**
   * Whether the assembler has it in its program.  If not, there is an error in
   * it, and it takes up no space and defines nothing.
   */
  complete: boolean;
}

interface Program {
  readonly statements: readonly Statement[];
  /**
   * The complete statements that the later checks go over.  A "set" is in it
   * twice, since the assembler makes two instructions of it, and reports an
   * undefined symbol in both.
   */
  readonly instructions: readonly Statement[];
  readonly equates: readonly Statement[];
  readonly symbols: ReadonlyMap<string, AsmSymbol>;
}

const PRECEDENCE: { readonly [K in TokenKind]?: number } & {
  readonly [K in BinaryOperator]: number;
} = {
  "|": 1,
  "^": 2,
  "&": 3,
  "<<": 4,
  ">>": 4,
  ">>>": 4,
  "+": 5,
  "-": 5,
  "*": 6,
  "/": 6,
  "%": 6,
};
const UNARY_PRECEDENCE = 7;

/** An operator or "(" whose operand is not complete. */
type PendingOperator =
  | { readonly kind: "("; readonly precedence: 0; readonly start: number }
  | {
      readonly kind: "unary";
      readonly operator: UnaryOperator;
      readonly precedence: number;
      readonly start: number;
    }
  | {
      readonly kind: "binary";
      readonly operator: BinaryOperator;
      readonly precedence: number;
    };

/** With the span of the parentheses around it, for the operators outside. */
interface Operand extends Span {
  readonly expression: Expression;
}

/** Pass 1: reads the statements, and gives each label an address. */
export function parse(
  lexer: Lexer,
  reporter: Reporter,
  keepGoing: boolean
): Program {
  const parser = new Parser(lexer, reporter, keepGoing);
  parser.parseAll();
  return parser;
}

class Parser implements Program {
  readonly statements: Statement[] = [];
  readonly instructions: Statement[] = [];
  readonly equates: Statement[] = [];
  readonly symbols = new Map<string, AsmSymbol>();

  private token: Token;
  /** The end of the last token before "token", other than a line end. */
  private lastEnd = 0;
  /** The reports made while "token" was read are from here... */
  private firstReport = 0;
  /** ...up to here. */
  private endOfReports: number;
  private segment: Segment | undefined;
  private readonly sizes = { ".text": 0, ".data": 0, ".bss": 0 };

  constructor(
    private readonly lexer: Lexer,
    private readonly reporter: Reporter,
    private readonly keepGoing: boolean
  ) {
    this.token = lexer.next();
    this.endOfReports = reporter.reports.length;
  }

  parseAll(): void {
    while (!this.at("endOfFile")) {
      this.line();
    }
  }

  // ---------------------------------------------------------------- Tokens

  /**
   * Whether the next token is of a kind.  It is a function because TypeScript
   * would otherwise assume that "scan" does not change "token.kind".
   */
  private at(kind: TokenKind): boolean {
    return this.token.kind === kind;
  }

  private scan(): void {
    const { kind, end } = this.token;
    if (kind === "endOfFile") {
      return;
    } else if (kind === "endOfLine") {
      this.reporter.line++;
      this.reporter.statement = undefined;
    } else {
      this.lastEnd = end;
    }
    const { reports } = this.reporter;
    this.firstReport = reports.length;
    this.token = this.lexer.next();
    this.endOfReports = reports.length;
  }

  private skipLine(): void {
    while (!this.at("endOfLine") && !this.at("endOfFile")) {
      this.scan();
    }
    this.scan();
  }

  /** An error at the next token, or after the last one if the line ends. */
  private unexpected(message: Message, inserted?: string) {
    const { token, lastEnd } = this;
    const span =
      this.at("endOfLine") || this.at("endOfFile")
        ? { start: lastEnd, end: lastEnd }
        : token;
    return this.reporter.error(message, span, inserted, token);
  }

  // These return whether it was there.  If not, the rest of the line is skipped.

  private expect(
    kind: TokenKind,
    message: Message,
    inserted?: string
  ): boolean {
    if (this.at(kind)) {
      this.scan();
      return true;
    }
    this.unexpected(message, inserted);
    this.skipLine();
    return false;
  }

  private expectEndOfLine(message: Message, inserted?: string): void {
    if (this.at("endOfLine")) {
      this.scan();
      return;
    }
    const report = this.unexpected(message, inserted);
    this.skipLine();
    report.end = this.lastEnd;
  }

  private expectRegister(role: string): boolean {
    return this.expect("register", "Expecting Register %s", role);
  }

  private expectFloatRegister(role: string): boolean {
    return this.expect("floatRegister", "Expecting Register %s", role);
  }

  // ------------------------------------------------------------ Statements

  private begin(kind: Statement["kind"]): Statement {
    const { token, reporter, segment } = this;
    const statement: Statement = {
      kind,
      start: token.start,
      end: token.end,
      line: reporter.line,
      token,
      operation: token.operation,
      reference: undefined,
      expression: undefined,
      limit: undefined,
      segment,
      address: segment ? this.sizes[segment] : 0,
      size: 0,
      complete: false,
    };
    this.statements.push(statement);
    // Those made while its first token was read are about this statement.
    for (let i = this.firstReport; i < this.endOfReports; i++) {
      reporter.reports[i].statement = statement;
    }
    reporter.statement = statement;
    return statement;
  }

  /** [ name ":" ] [ op-code operands ] end of line, or name "=" expression */
  private line(): void {
    let label: Statement | undefined;
    if (this.at("name")) {
      const statement = this.begin("unknown");
      this.scan();
      if (this.at(":")) {
        this.label(statement);
        label = statement;
      } else if (this.at("=")) {
        this.equate(statement);
        statement.end = this.lastEnd;
        return;
      } else {
        this.refer(statement, statement.token, "unknown");
        this.reporter.error(
          "Invalid op-code or missing colon after label",
          statement.token,
          "",
          this.token
        );
        this.skipLine();
        statement.end = this.lastEnd;
        return;
      }
    }
    if (this.at("endOfLine")) {
      this.scan();
      return;
    } else if (this.at("endOfFile")) {
      this.unexpected("Invalid or missing op-code");
      return;
    }

    const { operation } = this.token;
    const statement = this.begin(operation ? "operation" : "unknown");
    if (operation?.kind === "directive") {
      this.directive(statement, operation, label);
    } else {
      this.scan();
      if (operation) {
        this.instruction(statement, operation);
      } else {
        const { token } = statement;
        this.reporter.error("Invalid or missing op-code", token, "", token);
        this.skipLine();
      }
    }
    statement.end = this.lastEnd;
  }

  private label(statement: Statement): void {
    const { reporter, segment } = this;
    const { token } = statement;
    statement.kind = "label";
    const { symbol } = this.refer(statement, token, "label");
    if (!segment) {
      reporter.error("Not in .text, .data, or .bss segment", token);
    } else {
      if (symbol.base !== undefined) {
        reporter.error("This symbol is already defined", token);
      }
      symbol.base = segment;
      symbol.offset = this.sizes[segment];
      symbol.definition = statement;
      this.add(statement, 0);
      if (symbol.name === "_entry") {
        if (segment !== ".text") {
          reporter.error('"_entry" is not in the .text segment', token);
        } else if (symbol.offset !== 0) {
          reporter.error('"_entry" not at beginning of .text segment', token);
        }
      }
    }
    this.scan();
    statement.end = this.lastEnd;
  }

  private equate(statement: Statement): void {
    statement.kind = "equate";
    this.refer(statement, statement.token, "equate");
    this.scan();
    if (this.expression(statement)) {
      resolveEquate(statement);
      this.equates.push(statement);
      this.add(statement, 0);
      this.expectEndOfLine("Unexpected tokens after expression");
    }
  }

  /** Adds a statement to the program. */
  private add(statement: Statement, size: number): void {
    const { segment, instructions } = this;
    statement.complete = true;
    instructions.push(statement);
    if (size === 0) {
      return;
    }
    statement.size = (statement.size + size) | 0;
    if (segment) {
      this.sizes[segment] = (this.sizes[segment] + size) | 0;
    } else {
      this.notInSegment(statement);
    }
  }

  private notInSegment({ token }: Statement): void {
    this.reporter.error(
      "Not currently in a .text, .data, or .bss segment",
      token
    );
  }

  /** The offset in the segment; an error, and 0, if there is none. */
  private locationCounter(statement: Statement): number {
    if (!this.segment) {
      this.notInSegment(statement);
      return 0;
    }
    return this.sizes[this.segment];
  }

  private isInDataOrText({ token }: Statement): boolean {
    if (this.segment === ".text" || this.segment === ".data") {
      return true;
    }
    this.reporter.error(
      "We are not currently in the .text or .data segment",
      token
    );
    this.skipLine();
    return false;
  }

  private refer(
    statement: Statement,
    { text, start, end }: Token,
    role: Reference["role"]
  ): Reference {
    let symbol = this.symbols.get(text);
    if (!symbol) {
      symbol = {
        name: text,
        base: undefined,
        offset: 0,
        imported: false,
        exported: false,
        definition: undefined,
        references: [],
      };
      this.symbols.set(text, symbol);
    }
    const reference = { symbol, role, statement, start, end };
    symbol.references.push(reference);
    if (role !== "use") {
      statement.reference = reference;
    }
    return reference;
  }

  // ------------------------------------------------------------ Directives

  private directive(
    statement: Statement,
    { name, shape }: Operation,
    label: Statement | undefined
  ): void {
    const forbidLabel = () => {
      if (label) {
        this.reporter.error("A label is not allowed on %s", label.token, name);
      }
    };
    switch (name) {
      case ".text":
      case ".data":
      case ".bss":
        this.segment = name;
        statement.segment = name;
        statement.address = this.sizes[name];
        forbidLabel();
        this.scan();
        this.add(statement, 0);
        this.expectEndOfLine("%s takes no operands", name);
        return;
      case ".export":
      case ".import":
        forbidLabel();
        this.scan();
        this.exportOrImport(statement, name);
        return;
      case ".align": {
        forbidLabel();
        this.scan();
        const past = this.locationCounter(statement) % 4;
        if (past !== 0) {
          this.add(statement, 4 - past);
        } else {
          // Not a part of the program: one of only these has "no instructions".
          statement.complete = this.segment !== undefined;
        }
        this.expectEndOfLine("%s takes no operands", name);
        return;
      }
      case ".skip":
        this.scan();
        this.skipDirective(statement);
        return;
    }

    if (!this.isInDataOrText(statement)) {
      return;
    }
    this.scan();
    if (shape === "string") {
      this.string(statement);
    } else if (shape === "floatConstant") {
      this.floatConstant(statement);
    } else if (this.expression(statement)) {
      this.add(statement, name === ".byte" ? 1 : 4);
      this.expectEndOfLine("Unexpected tokens after expression");
    }
  }

  private exportOrImport(
    statement: Statement,
    name: ".export" | ".import"
  ): void {
    const { token } = this;
    if (!this.expect("name", "Expecting symbol after %s", name)) {
      return;
    }
    if (name === ".export") {
      this.refer(statement, token, "export").symbol.exported = true;
    } else {
      this.refer(statement, token, "import").symbol.imported = true;
    }
    this.add(statement, 0);
    this.expectEndOfLine("Unexpected tokens after symbol");
  }

  private string(statement: Statement): void {
    const { length } = this.token.text;
    if (this.expect("string", "Expecting string after .ascii")) {
      this.add(statement, length);
      this.expectEndOfLine("Unexpected tokens after string");
    }
  }

  private floatConstant(statement: Statement): void {
    if (this.at("+") || this.at("-")) {
      this.scan();
    }
    if (this.at("real")) {
      this.scan();
    } else {
      this.unexpected("Expecting a floating point constant");
    }
    this.add(statement, 8);
    this.expectEndOfLine("Unexpected tokens after floating constant");
  }

  private skipDirective(statement: Statement): void {
    this.locationCounter(statement); // For its error.
    const expression = this.expression(statement);
    if (!expression) {
      return;
    }
    const { reporter } = this;
    evaluate(expression, reporter);
    if (expression.base === undefined) {
      reporter.error(
        ".skip expression may not use symbols defined after it",
        expression
      );
    } else if (expression.base !== "absolute") {
      reporter.error(
        "The .skip expression must evaluate to an absolute value",
        expression
      );
      // The assembler does not skip the rest of the line here.
      return;
    }
    this.add(statement, expression.value);
    this.expectEndOfLine("Unexpected tokens after operands");
  }

  // ---------------------------------------------------------- Instructions

  private instruction(statement: Statement, { shape }: Operation): void {
    if (!this.isInDataOrText(statement)) {
      return;
    }
    if (statement.address % 4 !== 0) {
      this.reporter.warning(
        "Instruction not on aligned address",
        statement.token
      );
    }
    if (!this.operands(statement, shape)) {
      return;
    }
    this.add(statement, 4);
    if (shape === "set") {
      this.add(statement, 4);
    }
    switch (shape) {
      case "none":
        this.expectEndOfLine("Unexpected material after op-code");
        break;
      case "push":
        this.expectEndOfLine("Expecting either Rc or Rc,[--Ra]");
        break;
      case "pageTable":
        this.expectEndOfLine("Unexpected material after operand Rc");
        break;
      case "testAndSet":
        this.expectEndOfLine("Unexpected material after [Ra],Rc");
        break;
      default:
        this.expectEndOfLine("Unexpected material after operands");
    }
  }

  /** Reads the operands; returns false if they are not complete. */
  private operands(statement: Statement, shape: Operation["shape"]): boolean {
    const isRegister = this.at("register");
    const register = (role: string) => this.expectRegister(role);
    const float = (role: string) => this.expectFloatRegister(role);
    const comma = (form?: string) =>
      form
        ? this.expect(",", "Expecting comma in %s", form)
        : this.expect(",", "Expecting comma");
    const data = (limit?: 16 | 24) => {
      statement.limit = limit;
      return this.expression(statement) !== undefined;
    };
    const registerOrData = (role: string) =>
      this.at("register") ? register(role) : data(16);
    /** [Ra], [Ra+Rb], or [Ra+data16], after the "[" */
    const address = (plus: Message) => {
      if (!register("Ra")) {
        return false;
      } else if (this.at("]")) {
        this.scan();
        return true;
      }
      return (
        this.expect("+", plus) &&
        registerOrData("Rb") &&
        this.expect("]", "Expecting ]")
      );
    };

    switch (shape) {
      case "none":
        return true;
      case "arithmetic":
        return (
          register("Ra") &&
          comma() &&
          registerOrData("Rb") &&
          comma() &&
          register("Rc")
        );
      case "load":
      case "loadFloat":
        return (
          this.expect("[", "Expecting [ after op-code") &&
          address("Expecting + or ]") &&
          comma() &&
          (shape === "load" ? register("Rc") : float("Fc"))
        );
      case "store":
      case "storeFloat": {
        const role = shape === "store" ? "Rc" : "Fc";
        return (
          (shape === "store" ? register(role) : float(role)) &&
          this.expect(",", "Expecting comma after reg %s", role) &&
          this.expect("[", "Expecting [ after comma") &&
          address("Expecting + after reg Ra")
        );
      }
      case "setHalf":
        return (
          data() &&
          this.checkHalf(statement) &&
          this.expect(",", "Expecting comma after expression") &&
          register("Rc")
        );
      case "loadAddress":
        return (
          data() &&
          this.expect(",", "Expecting comma after expression") &&
          register("Rc")
        );
      case "set":
        return data() && comma("data32,Rc") && register("Rc");
      case "jump":
        if (!isRegister) {
          return data(24);
        }
        return (
          register("Ra") &&
          (this.at("endOfLine") ||
            (this.expect("+", "Expecting Ra or Ra+Rc") && register("Rc")))
        );
      case "syscall":
        if (!isRegister) {
          return data(16);
        }
        return (
          register("Rc") &&
          (this.at("endOfLine") ||
            (this.expect("+", "Expecting Rc or Rc+data16") && data(16)))
        );
      case "push": {
        const form = "Rc,[--Ra]";
        if (!register("Rc")) {
          return false;
        } else if (!this.at(",")) {
          return true;
        }
        this.scan();
        return (
          this.expect("[", "Expecting [ in %s", form) &&
          this.expect("--", "Expecting -- in Rc,[--Ra]") &&
          register("Ra") &&
          this.expect("]", "Expecting ] in %s", form)
        );
      }
      case "pop": {
        const form = "[Ra++],Rc";
        if (this.at("[")) {
          this.scan();
          const isComplete =
            register("Ra") &&
            this.expect("++", "Expecting ++ in [Ra++],Rc") &&
            this.expect("]", "Expecting ] in %s", form) &&
            comma(form);
          if (!isComplete) {
            return false;
          }
        }
        return register("Rc");
      }
      case "pageTable":
      case "clear":
        return register("Rc");
      case "testAndSet":
        return (
          this.expect("[", "Expecting [ in %s", "[Ra],Rc") &&
          register("Ra") &&
          this.expect("]", "Expecting ] in %s", "[Ra],Rc") &&
          comma("[Ra],Rc") &&
          register("Rc")
        );
      case "readUser":
        return (
          register("Rc") &&
          comma("Rc,Ra or Rc,[Ra+data16]") &&
          this.userOperand(statement, "Rc,[Ra+data16]", "Rc,[Ra...")
        );
      case "writeUser":
        return (
          this.userOperand(statement, "[Ra+data16],Ra", "[Ra...") &&
          comma("Ra,Rc or [Ra+data16],Rc") &&
          register("Rc")
        );
      case "move":
        return (
          (isRegister ? register("Ra") : data(16)) &&
          comma(isRegister ? "Ra,Rc" : "data16,Rc") &&
          register("Rc")
        );
      case "compare":
        return (
          register("Ra") && comma("Ra,Rb or Ra,data16") && registerOrData("Rb")
        );
      case "negate":
      case "not":
        if (!register("Rc")) {
          return false;
        } else if (!this.at(",")) {
          return true;
        }
        this.scan();
        return register("Rc");
      case "testBits":
        return isRegister
          ? register("Ra") && comma("Ra,Rb") && register("Rb")
          : data(16) && comma("data16,Rb") && register("Ra");
      case "changeBits":
        return isRegister
          ? register("Rb") && comma("Rb,Rc") && register("Rc")
          : data(16) && comma("data16,Rc") && register("Rc");
      // The original has the operands of "ftoi" and "itof" the wrong way around.
      case "floatToInt":
        return float("Fa") && comma("Fc,Ra") && register("Rc");
      case "intToFloat":
        return register("Ra") && comma("Fc,Ra") && float("Fc");
      case "floatArithmetic":
        return float("Fa") && comma() && float("Fb") && comma() && float("Fc");
      case "floatPair":
        return float("Fa") && comma() && float("Fc");
      default:
        return true; // The other shapes are those of directives.
    }
  }

  /** Ra, [Ra], or [Ra+data16] */
  private userOperand(
    statement: Statement,
    form: string,
    bracket: string
  ): boolean {
    if (!this.at("[")) {
      return this.expectRegister("Ra");
    }
    this.scan();
    if (!this.expectRegister("Ra")) {
      return false;
    } else if (!this.at("+")) {
      return this.expect("]", "Expecting ] or + after %s", bracket);
    }
    this.scan();
    statement.limit = 16;
    return (
      this.expression(statement) !== undefined &&
      this.expect("]", "Expecting ] in %s", form)
    );
  }

  /** Always true; what is wrong here is only a warning. */
  private checkHalf({ operation, expression }: Statement): true {
    // Before the expression is evaluated, so that only a number has a value.
    const { value } = expression!;
    if (operation?.name === "setlo") {
      if (value >>> 16 !== 0) {
        this.reporter.warning(
          "In SETLO, the data exceeds 16 bits in length",
          expression!
        );
      }
    } else if ((value & 0xffff) !== 0) {
      this.reporter.warning(
        "In SETHI, the data appears to be in the form 0x1234 instead of 0x12340000 as expected",
        expression!
      );
    }
    return true;
  }

  // ----------------------------------------------------------- Expressions

  /**
   * Reads the expression of a statement.  If there is an error, it skips the
   * rest of the line.
   */
  private expression(statement: Statement): Expression | undefined {
    statement.expression = this.parseExpression(statement);
    if (!statement.expression) {
      this.skipLine();
    }
    return statement.expression;
  }

  /**
   * By precedence, with stacks of its own: nested parentheses can be deeper than
   * the stack of JavaScript.  All binary operators are left associative.
   */
  private parseExpression(statement: Statement): Expression | undefined {
    const operators: PendingOperator[] = [];
    const operands: Operand[] = [];
    for (;;) {
      this.prefixes(operators);
      const operand = this.primary(statement);
      if (!operand) {
        return undefined;
      }
      operands.push({
        expression: operand,
        start: operand.start,
        end: operand.end,
      });

      for (;;) {
        const { kind } = this.token;
        const precedence = PRECEDENCE[kind] ?? 0;
        applyOperators(operators, operands, Math.max(precedence, 1));
        if (precedence > 0) {
          const operator = kind as BinaryOperator;
          operators.push({ kind: "binary", operator, precedence });
          this.scan();
          break;
        }
        const open = operators.pop();
        if (open?.kind !== "(") {
          return operands[0].expression;
        }
        if (!this.at(")")) {
          this.unexpected("Expecting ')' in expression");
          if (!this.keepGoing) {
            // The caller does it as well, and so the next line is lost.
            this.skipLine();
          }
          return undefined;
        }
        const { expression } = operands.pop()!;
        operands.push({ expression, start: open.start, end: this.token.end });
        this.scan();
      }
    }
  }

  private prefixes(operators: PendingOperator[]): void {
    for (;;) {
      const { kind, start } = this.token;
      if (kind === "(") {
        operators.push({ kind, precedence: 0, start });
      } else if (kind === "+" || kind === "-" || kind === "~") {
        const precedence = UNARY_PRECEDENCE;
        operators.push({ kind: "unary", operator: kind, precedence, start });
      } else {
        return;
      }
      this.scan();
    }
  }

  private primary(statement: Statement): Expression | undefined {
    const { token } = this;
    const { kind, text, start, end } = token;
    let expression: Expression;
    if (kind === "name") {
      const reference = this.refer(statement, token, "use");
      const [base, value] = [undefined, 0];
      expression = { kind: "symbol", base, value, start, end, reference };
    } else if (kind === "integer") {
      const { value } = token;
      expression = { kind: "number", base: "absolute", value, start, end };
    } else if (kind === "string") {
      if (text.length !== 4) {
        this.unexpected(
          "When strings are used in places expecting an integer, the string must be exactly 4 chars long"
        );
        return undefined;
      }
      let value = 0;
      for (let i = 0; i < 4; i++) {
        value = (value << 8) | text.charCodeAt(i);
      }
      expression = { kind: "number", base: "absolute", value, start, end };
    } else {
      this.unexpected("Expecting expression");
      return undefined;
    }
    this.scan();
    return expression;
  }
}

/** Applies the operators on top that bind at least as tightly as asked. */
function applyOperators(
  operators: PendingOperator[],
  operands: Operand[],
  precedence: number
): void {
  for (;;) {
    const operator = operators[operators.length - 1];
    if (
      !operator ||
      operator.kind === "(" ||
      operator.precedence < precedence
    ) {
      return;
    }
    operators.pop();
    const right = operands.pop()!;
    const { end } = right;
    const unknown = { base: undefined, value: 0, end };
    let expression: Expression;
    if (operator.kind === "unary") {
      expression = {
        kind: "unary",
        ...unknown,
        start: operator.start,
        operator: operator.operator,
        operand: right.expression,
        ignoresOperand: false,
      };
    } else {
      const left = operands.pop()!;
      expression = {
        kind: "binary",
        ...unknown,
        start: left.start,
        operator: operator.operator,
        left: left.expression,
        right: right.expression,
      };
    }
    operands.push({ expression, start: expression.start, end });
  }
}

/** Gives the name of an equate its value, if it has none and there is one. */
export function resolveEquate(
  { reference, expression }: Statement,
  reporter?: Reporter
): boolean {
  const symbol = reference!.symbol;
  if (symbol.base !== undefined) {
    return true;
  }
  evaluate(expression!, reporter);
  if (expression!.base === undefined) {
    return false;
  }
  symbol.base = expression!.base;
  symbol.offset = expression!.value;
  symbol.definition = reference!.statement;
  return true;
}
