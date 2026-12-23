import { Op } from "./compiler/symbols";
import type { SourceTokens } from "./sourceTokens";

// Finds the call around a place from the tokens alone: while someone types its
// arguments, the parser can make little of it.

/** The braces of a constructor are "values", and those of "for (" are "steps". */
type LevelKind = "body" | "call" | "group" | "index" | "values" | "steps";

/** The code between two brackets, or in a function, up to the place. */
export interface Level {
  readonly kind: LevelKind;
  /** The place of the bracket, or -1. */
  readonly open: number;
  /** How many commas there are, or semicolons in a "for (". */
  commas: number;
  /** The place where the innermost expression or statement starts. */
  start: number;
  /** The places of the words of a message such as "x at: i put: v". */
  words: number[];
  /** In "x = y", the places of the first token of "x" and of the "=". */
  assigned?: { readonly start: number; readonly end: number };
  /** The names in "{ a = 1, b = 2 }". */
  readonly fields: string[];
  /** Whether there is an "of" since the last comma. */
  hasCount: boolean;
  /** For a body: whether it is still at its variables. */
  inVariables: boolean;
  /** For a body: which part of "for x = a to b by c" is at the place. */
  loopPart?: number;
}

const STATEMENTS = new Set<Op>([
  ...[Op.IF, Op.ELSE, Op.ELSE_IF, Op.WHILE, Op.FOR, Op.SWITCH, Op.CASE],
  ...[Op.DEFAULT, Op.TRY, Op.CATCH, Op.THROW, Op.DO, Op.UNTIL, Op.BREAK],
  ...[Op.CONTINUE, Op.RETURN, Op.FREE, Op.DEBUG, Op.VAR, Op.CONST, Op.ENUM],
  ...[Op.END_IF, Op.END_WHILE, Op.END_FOR, Op.END_SWITCH, Op.END_TRY],
]);

/** After these there are only declarations until the next function or "var". */
const DECLARATIONS = new Set<Op>([
  ...[Op.END_METHOD, Op.FUNCTIONS, Op.METHODS, Op.ERRORS, Op.MESSAGES],
  ...[Op.FIELDS, Op.CLASS, Op.INTERFACE, Op.TYPE, Op.BEHAVIOR],
  ...[Op.HEADER, Op.CODE, Op.USES, Op.END_BEHAVIOR, Op.END_CODE],
]);

const VALUES = [
  ...[Op.ID, Op.SELF, Op.SUPER, Op.TRUE, Op.FALSE, Op.NULL_KEYWORD],
  ...[Op.INT_CONST, Op.DOUBLE_CONST, Op.CHAR_CONST, Op.STRING_CONST],
];

/** What an expression or type can start with, but for "(" and operators. */
const STARTS = new Set<Op>([...VALUES, Op.NEW, Op.ALLOC, Op.SIZE_OF]);

const ENDS = new Set<Op>([
  ...[...VALUES, Op.R_PAREN, Op.R_BRACK, Op.R_BRACE, Op.END_FUNCTION],
  ...[Op.AS_INTEGER, Op.ARRAY_SIZE, Op.INT, Op.CHAR, Op.BOOL, Op.DOUBLE],
  ...[Op.VOID, Op.ANY_TYPE, Op.TYPE_OF_NULL, Op.END_RECORD],
]);

/** Whether an expression can end with this token. */
export function endsExpression(type: Op): boolean {
  return ENDS.has(type);
}

const CLOSED_BY = new Map<Op, readonly LevelKind[]>([
  [Op.R_PAREN, ["call", "group", "steps"]],
  [Op.R_BRACK, ["index"]],
  [Op.R_BRACE, ["values"]],
]);

const BEFORE_FUNCTION_TYPE = new Set<Op>([Op.TO, Op.OF, Op.RETURNS]);

/**
 * What is open after the first "count" tokens, the innermost last.  Undefined
 * outside of code, such as in the parameters of a declaration.
 */
export function levelsAt(
  source: SourceTokens,
  count: number
): Level[] | undefined {
  const levels: Level[] = [];
  const innermost = () => levels[levels.length - 1];
  const push = (kind: LevelKind, open: number) => {
    levels.push({
      ...{ kind, open, commas: 0, start: open + 1, words: [], fields: [] },
      ...{ hasCount: false, inVariables: false },
    });
    return innermost();
  };
  /** Leaves what is not of these kinds, for example since a ")" is missing. */
  const backTo = (...kinds: LevelKind[]) => {
    while (levels.length > 1 && !kinds.includes(innermost().kind)) {
      levels.pop();
    }
    return innermost();
  };
  const startAt = (level: Level, i: number) => {
    level.start = i;
    level.words = [];
  };
  const startStatement = (i: number) => {
    const level = backTo("body", "steps");
    startAt(level, i);
    level.assigned = undefined;
    level.loopPart = undefined;
    return level;
  };

  let i = source.routineAt(count - 1)?.start ?? 0;
  push("body", -1).start = i;
  let isCode = false;
  for (; i < count; i++) {
    const type = source.type(i);
    const previous = source.type(i - 1);
    const next = i + 1 < count ? source.type(i + 1) : Op.EOF;
    let level = innermost();

    if (DECLARATIONS.has(type)) {
      levels.length = 1;
      startStatement(i + 1);
      isCode = false;
      continue;
    } else if (type === Op.END_FUNCTION) {
      backTo("body");
      isCode = levels.length > 1;
      if (isCode) {
        levels.pop();
      }
      continue;
    } else if (type === Op.METHOD || type === Op.FUNCTION) {
      if (
        BEFORE_FUNCTION_TYPE.has(previous) ||
        (previous === Op.COLON && level.inVariables)
      ) {
        continue;
      }
      if (source.startsRoutine(i)) {
        levels.length = 1;
      } else {
        push("body", i);
      }
      const end = endOfHead(source, i, count);
      if (end === undefined) {
        return undefined;
      }
      isCode = true;
      startStatement(end).inVariables = false;
      i = end - 1;
      continue;
    } else if (STATEMENTS.has(type)) {
      level = backTo("body");
      startStatement(i + 1);
      level.inVariables = [Op.VAR, Op.CONST, Op.ENUM].includes(type);
      isCode ||= level.inVariables;
      if (type === Op.FOR && next === Op.L_PAREN) {
        push("steps", ++i);
      } else if (type === Op.FOR) {
        level.loopPart = 0;
      }
      continue;
    } else if (!isCode) {
      continue;
    }

    const isDeclared = next === Op.COLON || next === Op.COMMA;
    if (ENDS.has(previous) && i > level.start) {
      const isWord = type === Op.ID && next === Op.COLON;
      const isVariable = level.inVariables && isDeclared;
      if (isWord && !isVariable) {
        level.words.push(i++);
        continue;
      }
      // Statements have no separator but, by convention, a line break.
      const canStart =
        STARTS.has(type) ||
        type === Op.L_PAREN ||
        (type === Op.OPERATOR && source.textAt(i) === "*");
      if (canStart && source.startsLine(i)) {
        level = startStatement(i);
        level.inVariables &&= isVariable;
      }
    }

    switch (type) {
      case Op.L_PAREN: {
        const isCall = previous === Op.ID && !source.startsLine(i);
        push(isCall ? "call" : "group", i);
        break;
      }
      case Op.L_BRACK:
        push("index", i);
        break;
      case Op.L_BRACE:
        push("values", i);
        break;
      case Op.R_PAREN:
      case Op.R_BRACK:
      case Op.R_BRACE: {
        const kinds = CLOSED_BY.get(type)!;
        if (levels.some(({ kind }) => kinds.includes(kind))) {
          const isLoop = backTo(...kinds).kind === "steps";
          levels.pop();
          if (isLoop) {
            startStatement(i + 1);
          }
        }
        break;
      }
      case Op.COMMA:
        level.commas += level.kind === "steps" ? 0 : 1;
        level.hasCount = false;
        level.assigned = undefined;
        startAt(level, i + 1);
        break;
      case Op.SEMI_COLON:
        level = startStatement(i + 1);
        level.commas++;
        break;
      case Op.COLON:
        startAt(level, i + 1);
        break;
      case Op.EQUAL:
        if (level.kind === "values") {
          level.fields.push(source.textAt(i - 1));
        } else if (source.startsLine(level.start)) {
          // Not "f (a = 1", which was meant to be "==".
          level = backTo("body", "steps", "values");
        }
        level.assigned = { start: level.start, end: i };
        startAt(level, i + 1);
        advance(level, 1);
        break;
      case Op.TO:
        if (previous !== Op.PTR) {
          startAt(level, i + 1);
          advance(level, 2);
        }
        break;
      case Op.BY:
        startAt(level, i + 1);
        advance(level, 3);
        break;
      case Op.OF:
        if (level.kind === "values") {
          level.hasCount = true;
          startAt(level, i + 1);
        }
        break;
    }
  }
  return isCode ? levels : undefined;
}

function advance(level: Level, loopPart: number): void {
  if (level.loopPart !== undefined) {
    level.loopPart = loopPart;
  }
}

/**
 * The place after the name and parameters of a function, method, or closure;
 * undefined if that is not before "limit".
 */
export function endOfHead(
  source: SourceTokens,
  start: number,
  limit: number
): number | undefined {
  let i = start + 1;
  while ([Op.INFIX, Op.PREFIX, Op.OPERATOR, Op.ID].includes(source.type(i))) {
    i++;
  }
  if (source.type(i) !== Op.COLON) {
    return afterParentheses(source, i, limit);
  }
  // ": (a: int) put: (b: int)" after "at"
  for (;;) {
    const end = afterParentheses(source, i + 1, limit);
    if (
      end === undefined ||
      source.type(end) !== Op.ID ||
      source.type(end + 1) !== Op.COLON
    ) {
      return end;
    }
    i = end + 1;
  }
}

/**
 * The place after what is in parentheses, or of the statement that starts
 * before they end; undefined if neither is before "limit".
 */
export function afterParentheses(
  source: SourceTokens,
  open: number,
  limit: number
): number | undefined {
  let depth = 0;
  for (let i = open; i < limit; i++) {
    const type = source.type(i);
    if (STATEMENTS.has(type)) {
      return i;
    }
    depth += [Op.L_PAREN, Op.L_BRACK].includes(type) ? 1 : 0;
    depth -= [Op.R_PAREN, Op.R_BRACK].includes(type) ? 1 : 0;
    if (depth <= 0) {
      return i + 1;
    }
  }
  return undefined;
}
