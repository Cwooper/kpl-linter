import { Analysis, Span } from "./analysis";
import {
  ArrayAccess,
  AstNode,
  CallExpr,
  ClassDef,
  ForStmt,
  Global,
  Local,
  SendExpr,
  VarDecl,
  WhileStmt,
} from "./compiler/ast";
import type { Token } from "./compiler/lexer";
import { Op } from "./compiler/symbols";
import { getArrayType, getPtrType } from "./compiler/typeQueries";
import { KplDiagnostic, UNUSED } from "./diagnostics";
import {
  firstToken,
  intValue,
  lastToken,
  partsOf,
  Places,
  sizeOfArray,
  textOf,
  variableOf,
} from "./places";
import { functionNames, nameOf, typeName } from "./program";
import {
  Finding,
  FindingKind,
  IndexRange,
  needsCreation,
  PackageFacts,
  RoutineWalk,
} from "./routineWalk";
import { Routine, Routines } from "./routines";

/**
 * Mistakes that the compiler accepts and that only show when the program runs.
 * An error can hide what the program does, so with any there are none of these.
 */
export function runtimeWarnings(
  analysis: Analysis,
  /** The files of the other packages next to it. */
  textsNextToIt: () => readonly string[] = () => []
): KplDiagnostic[] {
  const { state } = analysis;
  const hasErrors = state.reports.some(({ message }) => !UNUSED.test(message));
  if (hasErrors || state.incompleteAt !== undefined || !state.mainHeader) {
    return [];
  }
  const places = new Places();
  const routines = new Routines(state, places);
  const inPackage = new PackageFacts();
  const findings: Finding[] = [];
  for (const routine of routines.all) {
    findings.push(...new RoutineWalk(routine, routines, inPackage).findings);
    for (const node of routine.lost) {
      findings.push({ kind: "lostChange", node });
    }
  }
  findings.push(
    ...neverGivenAValue(
      ...([analysis, inPackage, places, routines, textsNextToIt] as const)
    ),
    ...withoutLock(inPackage, routines),
    ...inPackage.keptLocks
      .filter(({ name }) => !inPackage.unlockedForOthers.has(name))
      .map(({ finding }) => finding),
    ...inPackage.keptDisabled
      .filter(({ names }) => !names.some((n) => inPackage.restoredFrom.has(n)))
      .map(({ finding }) => finding),
    ...tooLargeForStack(analysis, routines)
  );
  return findings
    .map((finding) => toDiagnostic(finding, analysis))
    .filter((found): found is KplDiagnostic => !!found);
}

/** Variables and fields of this package that it uses but never sets. */
function neverGivenAValue(
  { state }: Analysis,
  { needed }: PackageFacts,
  places: Places,
  { all }: Routines,
  textsNextToIt: () => readonly string[]
): Finding[] {
  // Nothing uses the package with "main".
  const isProgram = all.some(({ node }) => nameOf(node) === "main");
  const inHeader = new Set<VarDecl>();
  const variables: VarDecl[] = [];
  const { globals, classes } = state.mainHeader;
  for (let one = globals; one; one = one.next as Global) {
    // Another package can set one that is in the header.
    if (one.isPrivate && !one.initExpr) {
      variables.push(one);
    }
  }
  const isSet = new Set(
    all.flatMap(({ assigned, addressed }) => [...assigned, ...addressed])
  );
  for (let cl: ClassDef = classes; cl; cl = cl.next) {
    for (let one = cl.methods ? cl.fields : null; one; one = one.next) {
      // An inherited field can be set in the package that it comes from.
      if (!cl.superclassDef?.classMapping?.find(one.id)) {
        variables.push(one);
        if (!cl.isPrivate && !isProgram) {
          inHeader.add(one);
        }
      }
    }
  }
  let texts: readonly string[] | undefined;
  const isSetElsewhere = ({ id }: VarDecl) => {
    texts ??= textsNextToIt();
    const uses = new RegExp(`\\b${state.mainHeader.packageName}\\b`);
    const sets = new RegExp(`\\b${id}\\s*=(?!=)|&[^\\n]*\\b${id}\\b`);
    // If none uses the package, those that do are somewhere else.
    return (
      !texts.some((text) => uses.test(text)) ||
      texts.some((text) => sets.test(text))
    );
  };
  const findings: Finding[] = [];
  for (const cause of variables) {
    const name = places.nameOf(cause);
    const node = needed.get(name);
    if (
      node &&
      !isSet.has(name) &&
      !(inHeader.has(cause) && isSetElsewhere(cause))
    ) {
      if (needsCreation(cause)) {
        findings.push({ kind: "notCreated", node, cause });
      } else if (getPtrType(cause.type)) {
        findings.push({ kind: "isNull", node, cause });
      }
    }
  }
  return findings;
}

/** Leaves out routines that are called with the mutex locked. */
function withoutLock(
  { withoutLock: found, lockedAtCalls, lockedForOthers }: PackageFacts,
  routines: Routines
): Finding[] {
  const isLockedFor = (routine: Routine, name: string): boolean => {
    // Grows in the loop: the callers, their callers, and so on.
    const around = new Set([routine]);
    for (const one of around) {
      if (
        lockedAtCalls.get(one)?.has(name) ||
        routines.isDeclaredElsewhere(one)
      ) {
        return true;
      }
      routines.callersOf(one).forEach((caller) => around.add(caller));
    }
    return false;
  };
  const findings: Finding[] = [];
  for (const { call, routine } of found) {
    const { does, name, node } = call;
    const isHandedOver = does === "unlock" && lockedForOthers.has(name);
    if (!isHandedOver && !isLockedFor(routine, name)) {
      const kind = does === "unlock" ? "notLocked" : "waitsUnlocked";
      findings.push({ kind, node });
    }
  }
  return findings;
}

/**
 * Routines whose variables alone fill the stack that a "Thread" has.  Those
 * that "main" calls run on the stack that the program starts with.
 */
function tooLargeForStack({ state }: Analysis, { all }: Routines): Finding[] {
  const thread = state.mainHeader.packageMapping?.find("Thread");
  let stack = thread?.op === Op.CLASS_DEF ? (thread as ClassDef).fields : null;
  while (stack && stack.id !== "systemStack") {
    stack = stack.next;
  }
  const size = stack && getArrayType(stack.type)?.sizeInBytes;
  if (!stack || !size || size < 0) {
    return [];
  }
  const fromMain = new Set<Routine>();
  const add = (routine: Routine) => {
    if (!fromMain.has(routine)) {
      fromMain.add(routine);
      routine.calls.forEach(({ to }) => add(to));
    }
  };
  all.filter(({ node }) => nameOf(node) === "main").forEach(add);
  return all
    .filter((routine) => routine.frameSize > size && !fromMain.has(routine))
    .map(({ node, frameSize }) => {
      let largest: AstNode = node;
      let most = 0;
      for (let local = node.locals; local; local = local.next as Local) {
        if (local.sizeInBytes > most) {
          most = local.sizeInBytes;
          largest = local;
        }
      }
      const kind = "stackTooSmall";
      return { kind, node: largest, cause: stack, bytes: frameSize };
    });
}

interface Wording {
  /** A line that says what is wrong, and one with what happens. */
  readonly text: readonly string[];
  /** The first and last of the words that it is about. */
  readonly at?: readonly [Token, Token];
  readonly because?: string;
  readonly also?: string;
}

const FIELD_OR_GLOBAL = new Set([Op.CLASS_FIELD, Op.GLOBAL]);
const NULL_POINTER = "At run time: 'Attempt to use a null pointer!'";

function toDiagnostic(
  finding: Finding,
  analysis: Analysis
): KplDiagnostic | undefined {
  const { node, cause, other } = finding;
  const { text, at, because, also } = WORDINGS[finding.kind](finding, analysis);
  const [first, last] = at ?? [firstToken(node), node.tokn];
  const span = spanBetween(first, last, analysis);
  const related: { span: Span; message: string }[] = [];
  for (const [place, message] of [
    [cause, because],
    [other, also],
  ] as const) {
    const at = place && spanBetween(firstToken(place), place.tokn, analysis);
    if (at && message) {
      related.push({ span: at, message });
    }
  }
  return (
    span && {
      span,
      message: text.join("\n"),
      severity: "warning",
      unnecessary: false,
      related,
      fixes: [],
      hidesOthers: false,
    }
  );
}

function spanBetween(
  first: Token,
  last: Token,
  analysis: Analysis
): Span | undefined {
  const start = analysis.spanOf(first);
  const end = analysis.spanOf(last);
  return start && end && { ...start, end: end.end };
}

const WORDINGS: Record<
  FindingKind,
  (finding: Finding, analysis: Analysis) => Wording
> = {
  returnsLocked: ({ node, cause }) => ({
    at: [node.tokn, node.tokn],
    text: [
      `${mutexName(cause)} is still locked at this '${exitWord(node)}'`,
      "Other ways out unlock it.  A thread that locks it later may wait forever",
    ],
    because: "It is locked here",
    also: "Another way out unlocks it here",
  }),
  neverUnlocked: ({ node, other }) => ({
    text: [
      other
        ? `${mutexName(node)} is locked here, but not every way out unlocks it`
        : `${mutexName(node)} is locked here, but may never be unlocked`,
      "A thread that locks it later may wait forever",
    ],
    also: "Another way out unlocks it here",
  }),
  returnsDisabled: ({ node }) => ({
    at: [node.tokn, node.tokn],
    text: [
      `Interrupts are still disabled at this '${exitWord(node)}'`,
      "Other ways out restore them.  Without interrupts, other threads may not get to run",
    ],
    because: "They are disabled here",
    also: "Another way out restores them here",
  }),
  lockedTwice: ({ node }) => ({
    text: [
      `This thread has already locked ${mutexName(node)}`,
      "It may wait for itself forever, or stop with a fatal error",
    ],
    because: "It is locked here",
  }),
  lockedInCall: ({ node, cause }) => ({
    text: [
      `'${nameOf(node)}' may lock ${mutexName(cause)}, which this thread has already locked`,
      "It may wait for itself forever, or stop with a fatal error",
    ],
    because: "It is locked here",
    also: `'${nameOf(node)}' may lock it again here`,
  }),
  neverRestored: ({ other }) => ({
    text: [
      other
        ? "Interrupts are disabled here, but not every way out restores them"
        : "Interrupts are disabled here, but may never be restored",
      "Without interrupts, other threads may not get to run",
    ],
    also: "Another way out restores them here",
  }),
  notLocked: ({ node, cause }) => ({
    text: [
      cause
        ? `${mutexName(node)} is already unlocked here`
        : `Nothing locks ${mutexName(node)} before it is unlocked here`,
      "This may stop with a fatal error, or take it from another thread",
    ],
    because: "It is unlocked here",
  }),
  waitsUnlocked: ({ node, cause }) => ({
    text: [
      `'${nameOf(node)}' needs ${quotedName((node as SendExpr).argList.expr, "the mutex")} to be locked, but it may not be`,
      cause
        ? "This may stop with a fatal error"
        : "Nothing here locks it first, so this may stop with a fatal error",
    ],
    because: "It is unlocked here",
  }),
  waitsOnce: () => ({
    text: [
      "This may go on too early, because the 'Wait' is not in a loop",
      "Another thread can run first and change things again.  Check the condition with 'while', not 'if'",
    ],
  }),
  notCreated: ({ node, cause }) => {
    const { type, id } = cause as VarDecl;
    const isArray = !!getArrayType(type);
    const what = isArray ? "array" : "object";
    const example = isArray
      ? `new array of ${typeName(getArrayType(type).baseType)} { ... }`
      : `new ${typeName(type)}`;
    const isHere = cause?.op === Op.LOCAL;
    return {
      text: [
        isHere
          ? `'${textOf(node)}' is used before it is created with 'new'`
          : `Nothing in this package creates '${textOf(node) ?? id}' with 'new'`,
        `At run time: 'Attempt to use an uninitialized ${what}!'  Before this, there must be a '${id} = ${example}'`,
      ],
      because: "It is declared here",
    };
  },
  isNull: ({ node, cause }) => {
    const name = textOf(node) ?? nameOf(node);
    const def = variableOf(node) ?? (node as CallExpr).myDef;
    if (cause?.op === Op.LOCAL && cause === def) {
      return {
        text: [`'${name}' has no value yet, so it is null`, NULL_POINTER],
        because: "It is declared here",
      };
    } else if (cause && FIELD_OR_GLOBAL.has(cause.op)) {
      return {
        text: [
          `'${name}' may be null: nothing in this package gives it a value`,
          NULL_POINTER,
        ],
        because: "It is declared here",
      };
    }
    const reasons = new Map([
      [Op.NULL_CONST, "It is set to null here"],
      [Op.LOCAL, "It gets the value of this variable, which is null"],
    ]);
    return {
      text: [`'${name}' is null here`, NULL_POINTER],
      because:
        reasons.get(cause?.op ?? Op.NONE) ?? "This check finds that it is null",
    };
  },
  checkedLate: ({ node }) => ({
    text: [
      `'${textOf(node)}' is only checked for null after it was used`,
      "If it can be null, the program has already stopped: 'Attempt to use a null pointer!'",
    ],
    because: "It is used here",
  }),
  badIndex,
  neverRuns: ({ node }) => {
    const { expr1, expr2 } = node as ForStmt;
    return {
      text: [
        `This loop never runs, because ${intValue(expr1)} is more than ${intValue(expr2)}`,
        "A 'for' loop only counts up; use a 'while' loop to count down",
      ],
      at: [node.tokn, node.tokn],
    };
  },
  neverEnds: ({ node }) => {
    const { expr } = node as WhileStmt;
    const names = [...new Set(variablesIn(expr))].map(({ id }) => `'${id}'`);
    return {
      text: [
        "Once it starts, this loop may never end",
        `Nothing in it changes ${names.join(" or ")}`,
      ],
      at: [node.tokn, node.tokn],
    };
  },
  comparesAddress: ({ node }, { state }) => ({
    at: [firstToken(node), lastToken(node)],
    text: [
      "This compares where the strings are in memory, not their characters",
      functionNames(state).includes("StrEqual")
        ? "Use 'StrEqual' to compare the characters"
        : "Compare the characters one by one",
    ],
  }),
  returnsAddress: ({ cause }) => ({
    text: [
      `'${(cause as VarDecl).id}' is gone after this 'return', so the pointer is of no use`,
      "Other calls use the same memory.  Make the object with 'alloc' instead",
    ],
    because: "It is declared here",
  }),
  lostChange: ({ node }) => ({
    text: [
      `Nothing uses this new value of '${textOf(node)}'`,
      "A parameter is a copy, so the caller does not see the change",
    ],
  }),
  stackTooSmall: ({ bytes, cause }) => ({
    text: [
      `This needs ${bytes} bytes of the stack, but that of a thread may only have ${stackSize(cause as VarDecl)}`,
      "It then overwrites other data, which can look like any other error later",
    ],
    because: "This is the stack of a thread",
  }),
};

function badIndex({ node, range }: Finding): Wording {
  const { arrayExpr, indexExpr } = node as ArrayAccess;
  const name = textOf(arrayExpr);
  const array = name ? `'${name}'` : "the array";
  const size = sizeOfArray(arrayExpr);
  const { low, high, loop } = range as IndexRange;
  const wrong = typeof high === "number" && low < 0 ? low : high;
  const last = typeof wrong === "number" ? `${wrong}` : `${name} arraySize`;
  const past = typeof wrong === "number" ? 0 : wrong.past;
  const limit = size === undefined ? `${name} arraySize - 1` : `${size - 1}`;
  const value = past ? `${last} + ${past}` : last;
  return {
    at: [firstToken(indexExpr), lastToken(indexExpr)],
    text: [
      loop
        ? `The index can get to ${value}, but ${array} only has elements 0 to ${limit}`
        : `${array} has no element ${value}, only 0 to ${limit}`,
      `${loop ? "The loop also runs with its last value.  " : ""}At run time: 'the index is either less than 0 or greater than or equal to the array size'`,
    ],
    because: "This loop sets the index",
  };
}

function variablesIn(node: AstNode): VarDecl[] {
  const def = variableOf(node);
  return def ? [def] : [...partsOf(node)].flatMap(variablesIn);
}

function stackSize({ type }: VarDecl): number {
  return getArrayType(type)?.sizeInBytes;
}

function exitWord({ op }: AstNode): string {
  return op === Op.THROW_STMT ? "throw" : "return";
}

function mutexName(call: AstNode | undefined): string {
  return quotedName((call as SendExpr).receiver, "the mutex");
}

function quotedName(node: AstNode, otherwise: string): string {
  const name = textOf(node);
  return name ? `'${name}'` : otherwise;
}
