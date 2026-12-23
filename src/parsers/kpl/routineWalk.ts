import {
  ArrayAccess,
  ArraySizeExpr,
  AssignStmt,
  AstNode,
  BoolConst,
  BreakStmt,
  CallExpr,
  Case,
  Expression,
  ForStmt,
  IfStmt,
  Local,
  ReturnStmt,
  SendExpr,
  Statement,
  SwitchStmt,
  TryStmt,
  VarDecl,
  WhileStmt,
} from "./compiler/ast";
import { Op } from "./compiler/symbols";
import { getArrayType, getPtrType, isObjectType } from "./compiler/typeQueries";
import {
  classOfReceiver,
  intValue,
  isLocal,
  isPrimitive,
  lastName,
  partsOf,
  Path,
  Places,
  sizeOfArray,
  variableOf,
} from "./places";
import { nameOf } from "./program";
import { LockCall, Routine, Routines } from "./routines";

// Follows every way through a function or method, and what is certain at each
// point of it: at a point that several ways reach, only what they agree on.

export type FindingKind =
  | "returnsLocked"
  | "neverUnlocked"
  | "returnsDisabled"
  | "neverRestored"
  | "lockedTwice"
  | "lockedInCall"
  | "notLocked"
  | "waitsUnlocked"
  | "waitsOnce"
  | "notCreated"
  | "isNull"
  | "checkedLate"
  | "badIndex"
  | "neverRuns"
  | "neverEnds"
  | "comparesAddress"
  | "returnsAddress"
  | "lostChange"
  | "stackTooSmall";

export interface Finding {
  readonly kind: FindingKind;
  readonly node: AstNode;
  /** What makes it so, such as where the mutex was locked. */
  readonly cause?: AstNode;
  /** Another place that matters, such as where another way unlocks it. */
  readonly other?: AstNode;
  /** For "badIndex". */
  readonly range?: IndexRange;
  /** For "stackTooSmall". */
  readonly bytes?: number;
}

type State =
  | "null"
  | "not null"
  | "not created"
  | "counts"
  | "locked"
  | "unlocked"
  | "disabled"
  | "restored";

interface Fact {
  readonly state: State;
  readonly since: AstNode;
  /** Known only because the pointer was used, and the program went on. */
  readonly wasUsed?: boolean;
}

/** By place, with a letter for what the fact is about. */
type Facts = Map<string, Fact>;

const INTERRUPTS = "i";
const SET_INTERRUPTS = "SetInterruptsTo";

/** A way out of a routine. */
interface Exit {
  readonly stmt: AstNode;
  readonly facts: Facts;
}

interface Jumps {
  toEnd?: Facts;
  toNextTurn?: Facts;
}

/** The functions of the course that do not come back to their caller. */
const NEVER_RETURN = new Set([
  ...["FatalError", "RuntimeExit", "ThreadFinish", "BecomeUserThread"],
]);

const COMPARISONS = new Set([Op.PRIMITIVE_I_EQ, Op.PRIMITIVE_I_NE]);
const OBJECT_COMPARISONS = new Set([
  Op.PRIMITIVE_OBJECT_EQ,
  Op.PRIMITIVE_OBJECT_NE,
]);

/** A routine that gets a mutex as a parameter can be given any. */
class MutexNames {
  private readonly names = new Set<string>();
  private hasAny = false;

  add(name: string, isAny = false): void {
    this.names.add(name);
    this.hasAny ||= isAny;
  }

  has(name: string): boolean {
    return this.hasAny || this.names.has(name);
  }
}

/** What the walks through all routines find out about the package. */
export class PackageFacts {
  /** The first use of a variable or field that needs a value. */
  readonly needed = new Map<string, AstNode>();
  /** Mutexes that a routine unlocks but may not have locked. */
  readonly unlockedForOthers = new MutexNames();
  /** Mutexes that a routine locks and may leave locked. */
  readonly lockedForOthers = new MutexNames();
  /** What needs a locked mutex but does not lock it; a caller may have. */
  readonly withoutLock: { call: LockCall; routine: Routine }[] = [];
  /** Routines that return with a mutex that they locked. */
  readonly keptLocks: { name: string; finding: Finding }[] = [];
  /** The mutexes that are locked at some call of a routine. */
  readonly lockedAtCalls = new Map<Routine, Set<string>>();
}

export class RoutineWalk {
  readonly findings: Finding[] = [];
  private readonly places: Places;
  /** Undefined where nothing gets to. */
  private facts: Facts | undefined = new Map();
  private exits: Exit[] = [];
  /** The variable that has the result of a call of "SetInterruptsTo". */
  private readonly savedIn = new Map<AstNode, string>();
  /** What was certain at the top of each loop the last time. */
  private readonly tops = new Map<Statement, Facts>();
  private readonly jumps = new Map<Statement, Jumps>();
  /** For each "try" around this point, what is certain in its "catch". */
  private readonly tries: { facts: Facts | undefined }[] = [];
  private loops = 0;
  /** How many "if" statements are around this point. */
  private branches = 0;
  /** How often something left the routine so far. */
  private departures = 0;

  constructor(
    private readonly routine: Routine,
    private readonly routines: Routines,
    private readonly inPackage: PackageFacts
  ) {
    this.places = routines.places;
    const { node } = routine;
    for (let local = node.locals; local; local = local.next as Local) {
      this.declare(local);
    }
    this.statements(node.stmts);
    this.checkExits();
  }

  private find(
    kind: FindingKind,
    node: AstNode,
    cause?: AstNode,
    other?: AstNode
  ): void {
    this.findings.push({ kind, node, cause, other });
  }

  private declare(local: Local): void {
    if (local.initExpr) {
      this.expression(local.initExpr);
      this.assign(local, this.places.ofVariable(local), local.initExpr);
    } else if (needsCreation(local)) {
      this.setValue(local, "not created", local);
    } else if (getPtrType(local.type)) {
      this.setValue(local, "null", local);
    }
  }

  private setValue(def: VarDecl, state: State, since: AstNode): void {
    if (!this.routine.addressed.has(this.places.nameOf(def))) {
      this.facts?.set(`v${this.places.ofVariable(def)}`, { state, since });
    }
  }

  // Statements

  private statements(first: Statement): void {
    for (let stmt = first; stmt && this.facts; stmt = stmt.next) {
      this.statement(stmt);
      this.mayThrow();
    }
  }

  private statement(stmt: Statement): void {
    switch (stmt.op) {
      case Op.IF_STMT: {
        const { expr, thenStmts, elseStmts } = stmt as IfStmt;
        const [ifTrue, ifFalse] = this.condition(expr);
        this.branches++;
        this.facts = ifTrue;
        this.statements(thenStmts);
        const afterThen = this.facts;
        this.facts = ifFalse;
        this.statements(elseStmts);
        this.branches--;
        this.facts = both(afterThen, this.facts);
        return;
      }
      case Op.ASSIGN_STMT:
        this.assignment(stmt as AssignStmt);
        return;
      case Op.WHILE_STMT:
      case Op.DO_STMT:
        this.whileOrDo(stmt as WhileStmt);
        return;
      case Op.FOR_STMT:
        this.forLoop(stmt as ForStmt);
        return;
      case Op.SWITCH_STMT:
        this.switch(stmt as SwitchStmt);
        return;
      case Op.TRY_STMT:
        this.try(stmt as TryStmt);
        return;
      case Op.BREAK_STMT:
      case Op.CONTINUE_STMT: {
        const jumps = this.jumps.get((stmt as BreakStmt).enclosingStmt);
        const key = stmt.op === Op.BREAK_STMT ? "toEnd" : "toNextTurn";
        if (jumps) {
          jumps[key] = both(jumps[key], this.facts);
        }
        this.facts = undefined;
        return;
      }
      case Op.RETURN_STMT: {
        const { expr } = stmt as ReturnStmt;
        this.parts(stmt);
        if (expr && isPrimitive(expr, Op.PRIMITIVE_ADDRESS_OF)) {
          this.checkReturnedAddress(expr);
        }
        this.leave(stmt);
        return;
      }
      case Op.THROW_STMT:
        this.parts(stmt);
        this.mayThrow();
        if (this.tries.length) {
          this.departures++;
          this.facts = undefined;
        } else {
          this.leave(stmt);
        }
        return;
      default:
        this.parts(stmt);
    }
  }

  private leave(stmt: AstNode): void {
    if (this.facts) {
      this.exits.push({ stmt, facts: this.facts });
    }
    this.departures++;
    this.facts = undefined;
  }

  /** Any statement in a "try" can be the last one before its "catch". */
  private mayThrow(): void {
    for (const around of this.tries) {
      around.facts = both(around.facts, this.facts);
    }
  }

  private assignment(stmt: AssignStmt): void {
    const { lvalue, expr } = stmt;
    this.expression(expr);
    // A variable itself is not used here, but "p.next = q" uses "p".
    const def = variableOf(lvalue);
    if (def) {
      this.parts(lvalue);
      this.assign(def, this.places.of(lvalue), expr);
    } else {
      this.expression(lvalue);
      if (isPrimitive(lvalue, Op.PRIMITIVE_DEREF)) {
        this.forgetShared();
      }
    }
  }

  private assign(def: VarDecl, path: Path | undefined, value: AstNode): void {
    const known = this.valueOf(value);
    if ((value as CallExpr).id === SET_INTERRUPTS) {
      this.savedIn.set(value, this.places.nameOf(def));
    }
    this.forget(def);
    if (known && path && !this.routine.addressed.has(this.places.nameOf(def))) {
      this.facts?.set(`v${path}`, known);
    }
  }

  /** What is certain about the value of an expression. */
  private valueOf(node: AstNode): Fact | undefined {
    switch (node.op) {
      case Op.NULL_CONST:
        return { state: "null", since: node };
      case Op.CONSTRUCTOR:
        return { state: "not null", since: node };
      case Op.SEND_EXPR:
        return isPrimitive(node, Op.PRIMITIVE_ADDRESS_OF)
          ? { state: "not null", since: node }
          : undefined;
      default: {
        const fact = this.known(node);
        return fact?.state === "null" ? fact : undefined;
      }
    }
  }

  /** What is certain about the value of a variable or field. */
  private known(node: AstNode): Fact | undefined {
    const key = this.keyOf(node);
    return key === undefined ? undefined : this.facts?.get(key);
  }

  private keyOf(node: AstNode): string | undefined {
    const def = variableOf(node);
    if (!def || this.routine.addressed.has(this.places.nameOf(def))) {
      return undefined;
    }
    const path = this.places.of(node);
    return path && `v${path}`;
  }

  /** After a variable gets a new value. */
  private forget(def: AstNode): void {
    for (const key of this.facts?.keys() ?? []) {
      if (this.places.isIn(key, def)) {
        this.facts?.delete(key);
      }
    }
  }

  /** After a call, which can change anything but the variables here. */
  private forgetShared(): void {
    for (const key of this.facts?.keys() ?? []) {
      if (key.startsWith("v") && !isOwn(key.slice(1))) {
        this.facts?.delete(key);
      }
    }
  }

  // Loops, "switch", and "try"

  /**
   * Follows a loop until another turn changes nothing.  "turn" goes from the
   * top of the loop to where the next turn starts.
   */
  private repeat(stmt: Statement, turn: (jumps: Jumps) => void): Facts {
    // In a loop around this one, what the turn before lost is lost again.
    // Starting without it keeps loops in loops from multiplying the work.
    let top = both(this.facts, this.tops.get(stmt)) ?? new Map();
    this.loops++;
    for (;;) {
      const found = this.findings.length;
      const exits = this.exits.length;
      const jumps: Jumps = {};
      this.jumps.set(stmt, jumps);
      this.facts = new Map(top);
      turn(jumps);
      const next = both(top, this.facts) ?? top;
      // It only ever gets smaller.
      if (next.size === top.size) {
        break;
      }
      top = next;
      this.findings.length = found;
      this.exits.length = exits;
    }
    this.loops--;
    this.tops.set(stmt, top);
    return top;
  }

  private whileOrDo(stmt: WhileStmt): void {
    const { expr, stmts } = stmt;
    const names = this.localsIn(expr);
    const unchanged = names?.map((name) => `u${stmt.tokn.tokenPos}.${name}.`);
    for (const key of unchanged ?? []) {
      this.facts?.set(key, { state: "counts", since: stmt });
    }
    const departures = this.departures;
    let after: Facts | undefined;
    let neverEnds = false;
    this.repeat(stmt, (jumps) => {
      const test = () => {
        const [ifTrue, ifFalse] = this.facts
          ? this.condition(expr)
          : [undefined, undefined];
        const isWhile = stmt.op === Op.WHILE_STMT;
        after = isWhile ? ifFalse : ifTrue;
        this.facts = isWhile ? ifTrue : ifFalse;
      };
      if (stmt.op === Op.WHILE_STMT) {
        test();
      }
      this.statements(stmts);
      this.facts = both(this.facts, jumps.toNextTurn);
      neverEnds =
        !jumps.toEnd && !!unchanged?.every((key) => this.facts?.has(key));
      if (stmt.op === Op.DO_STMT) {
        test();
      }
    });
    if (neverEnds && this.departures === departures) {
      this.find("neverEnds", stmt, expr);
    }
    this.facts = both(after, this.jumps.get(stmt)?.toEnd);
    unchanged?.forEach((key) => this.facts?.delete(key));
  }

  /**
   * The variables that a condition depends on, or undefined if there are none
   * or something outside of the routine can change it.
   */
  private localsIn(expr: Expression): string[] | undefined {
    const names: string[] = [];
    const isPlain = (node: AstNode): boolean => {
      const def = variableOf(node);
      if (def) {
        const name = this.places.nameOf(def);
        names.push(name);
        return isLocal(def) && !this.routine.addressed.has(name);
      }
      const isOperator =
        (node.op === Op.SEND_EXPR || node.op === Op.CALL_EXPR) &&
        (node as SendExpr).primitiveSymbol &&
        !isPrimitive(node, Op.PRIMITIVE_DEREF);
      const isPart = [Op.ARGUMENT, Op.INT_CONST, Op.CHAR_CONST, Op.BOOL_CONST];
      return (
        (!!isOperator || isPart.includes(node.op)) &&
        [...partsOf(node)].every(isPlain)
      );
    };
    return isPlain(expr) && names.length ? names : undefined;
  }

  private forLoop(stmt: ForStmt): void {
    const { lvalue, stmts, expr1, expr2, expr3 } = stmt;
    for (const part of [expr1, expr2, expr3]) {
      this.expression(part);
    }
    const from = intValue(expr1);
    const to = intValue(expr2);
    // "for i = 0 to N - 1" is fine for an N of 0.
    if (from !== undefined && to !== undefined && from > to + 1) {
      this.find("neverRuns", stmt);
    }
    this.expression(lvalue);
    const def = variableOf(lvalue);
    if (def) {
      this.forget(def);
    }
    const top = this.repeat(stmt, (jumps) => {
      if (def) {
        this.forget(def);
        if (isLocal(def)) {
          this.setValue(def, "counts", stmt);
        }
      }
      this.statements(stmts);
      this.facts = both(this.facts, jumps.toNextTurn);
      if (def) {
        this.forget(def);
      }
    });
    this.facts = both(top, this.jumps.get(stmt)?.toEnd);
  }

  private switch(stmt: SwitchStmt): void {
    const { expr, caseList, defaultStmts, defaultIncluded } = stmt;
    this.expression(expr);
    this.forgetCounts(expr);
    const before = this.facts;
    const jumps: Jumps = {};
    this.jumps.set(stmt, jumps);
    this.facts = undefined;
    for (let one: Case = caseList; one; one = one.next) {
      this.facts = both(before, this.facts);
      this.statements(one.stmts);
    }
    // Without a "default", other values go on after the "switch".
    this.facts = both(before, this.facts);
    if (defaultIncluded) {
      this.statements(defaultStmts);
    }
    this.facts = both(this.facts, jumps.toEnd);
  }

  private try({ stmts, catchList }: TryStmt): void {
    const around = { facts: copyOf(this.facts) };
    this.tries.push(around);
    this.statements(stmts);
    this.tries.pop();
    let after = this.facts;
    for (let one = catchList; one; one = one.next) {
      this.facts = copyOf(around.facts);
      this.statements(one.stmts);
      after = both(after, this.facts);
    }
    this.facts = after;
  }

  // Expressions

  private parts(node: AstNode): void {
    for (const part of partsOf(node)) {
      this.expression(part);
    }
  }

  private expression(node: AstNode | null): void {
    if (!node || !this.facts) {
      return;
    }
    if (
      isPrimitive(node, Op.PRIMITIVE_B_AND) ||
      isPrimitive(node, Op.PRIMITIVE_B_OR)
    ) {
      this.facts = both(...this.condition(node));
    } else if (isPrimitive(node, Op.PRIMITIVE_ADDRESS_OF)) {
      const { receiver } = node;
      if (variableOf(receiver)) {
        // "& p.next" uses "p" but not "p.next".
        this.parts(receiver);
      } else {
        this.expression(receiver);
      }
    } else {
      this.parts(node);
      this.use(node);
    }
  }

  private use(node: AstNode): void {
    switch (node.op) {
      case Op.SEND_EXPR:
        this.send(node as SendExpr);
        return;
      case Op.CALL_EXPR:
        this.call(node as CallExpr);
        return;
      case Op.ARRAY_ACCESS:
        this.useObject((node as ArrayAccess).arrayExpr);
        this.checkIndex(node as ArrayAccess);
        return;
      default:
    }
  }

  private send(node: SendExpr): void {
    const { primitiveSymbol, receiver, argList } = node;
    if (primitiveSymbol === Op.PRIMITIVE_DEREF) {
      this.usePointer(receiver);
    } else if (OBJECT_COMPARISONS.has(primitiveSymbol)) {
      this.useObject(receiver);
      this.useObject(argList.expr);
    } else if (COMPARISONS.has(primitiveSymbol)) {
      const sides = [receiver, argList.expr];
      if (sides.some(({ op }) => op === Op.STRING_CONST)) {
        this.find("comparesAddress", node);
      }
    }
    if (primitiveSymbol) {
      return;
    }
    this.useObject(receiver);
    const lockCall = this.routines.lockCall(node);
    if (lockCall) {
      this.lock(lockCall);
    }
    this.afterCall(node, lockCall);
  }

  private call(node: CallExpr): void {
    const { primitiveSymbol, id, argList } = node;
    if (primitiveSymbol) {
      return;
    }
    const def = node.myDef as AstNode | null;
    if (def && def.op !== Op.FUNCTION_PROTO) {
      const fact = this.facts?.get(`v${this.places.ofVariable(def)}`);
      if (fact?.state === "null") {
        this.find("isNull", node, fact.since);
      }
    }
    if (id === SET_INTERRUPTS && argList) {
      const state =
        argList.expr.usedAt?.value === "DISABLED" ? "disabled" : "restored";
      this.facts?.set(INTERRUPTS, { state, since: node });
    }
    this.afterCall(node);
    if (NEVER_RETURN.has(id)) {
      this.departures++;
      this.facts = undefined;
    }
  }

  private usePointer(pointer: AstNode): void {
    this.need(pointer);
    const fact = this.known(pointer);
    if (fact?.state === "null") {
      this.find("isNull", pointer, fact.since);
    }
    const key = this.keyOf(pointer);
    if (key && !fact) {
      const since = pointer;
      this.facts?.set(key, { state: "not null", since, wasUsed: true });
    }
  }

  private useObject(object: AstNode): void {
    this.need(object);
    const fact = this.known(object);
    if (fact?.state === "not created") {
      this.find("notCreated", object, fact.since);
    }
  }

  private need(node: AstNode): void {
    const def = variableOf(node);
    if (def && !isLocal(def)) {
      const name = this.places.nameOf(def);
      if (!this.inPackage.needed.has(name)) {
        this.inPackage.needed.set(name, node);
      }
    }
  }

  // Conditions

  /** What is certain if a condition is true, and if it is false. */
  private condition(node: Expression): [Facts | undefined, Facts | undefined] {
    if (!this.facts) {
      return [undefined, undefined];
    } else if (node.op === Op.BOOL_CONST) {
      return (node as BoolConst).ivalue
        ? [this.facts, undefined]
        : [undefined, this.facts];
    } else if (isPrimitive(node, Op.PRIMITIVE_B_NOT)) {
      const [ifTrue, ifFalse] = this.condition(node.receiver);
      return [ifFalse, ifTrue];
    }
    const isAnd = isPrimitive(node, Op.PRIMITIVE_B_AND);
    if (isAnd || isPrimitive(node, Op.PRIMITIVE_B_OR)) {
      const { receiver, argList } = node as SendExpr;
      const [leftTrue, leftFalse] = this.condition(receiver);
      this.facts = isAnd ? leftTrue : leftFalse;
      const [rightTrue, rightFalse] = this.condition(argList.expr);
      return isAnd
        ? [rightTrue, both(leftFalse, rightFalse)]
        : [both(leftTrue, rightTrue), rightFalse];
    }
    this.expression(node);
    this.forgetCounts(node);
    const test = nullTest(node);
    const key = test && this.keyOf(test.pointer);
    if (!test || !key || !this.facts) {
      return [this.facts, copyOf(this.facts)];
    }
    const since = test.pointer;
    const known = this.facts.get(key);
    if (known?.wasUsed) {
      this.find("checkedLate", since, known.since);
    }
    const ifNull = new Map(this.facts).set(key, { state: "null", since });
    const ifNot = new Map(this.facts).set(key, { state: "not null", since });
    return test.isTrueForNull ? [ifNull, ifNot] : [ifNot, ifNull];
  }

  /** After "if i < 9", the values of "i" are no longer all those of the loop. */
  private forgetCounts(node: AstNode): void {
    const key = this.keyOf(node);
    if (key && this.facts?.get(key)?.state === "counts") {
      this.facts.delete(key);
    }
    for (const part of partsOf(node)) {
      this.forgetCounts(part);
    }
  }

  // Mutexes

  private lock(call: LockCall): void {
    const { does, mutex, name, node } = call;
    const { unlockedForOthers, lockedForOthers } = this.inPackage;
    // Without an "if", a loop in a caller may check the condition.
    if (does === "wait" && this.branches && !this.loops && !isHoare(node)) {
      this.find("waitsOnce", node);
    }
    if (mutex === undefined) {
      if (does === "lock" || does === "unlock") {
        (does === "lock" ? lockedForOthers : unlockedForOthers).add(name);
        this.forgetMutexes(new Set([name]));
      }
      return;
    }
    const key = `l${mutex}`;
    const fact = this.facts?.get(key);
    if (does === "lock") {
      if (fact?.state === "locked") {
        this.find("lockedTwice", node, fact.since);
      }
      this.facts?.set(key, { state: "locked", since: node });
      return;
    }
    if (fact?.state === "unlocked") {
      const kind = does === "unlock" ? "notLocked" : "waitsUnlocked";
      this.find(kind, node, fact.since);
    } else if (!fact && !this.mayHaveLocked(call)) {
      this.inPackage.withoutLock.push({ call, routine: this.routine });
    }
    if (does === "unlock") {
      if (!fact) {
        unlockedForOthers.add(name, this.isForAny(mutex, name));
      }
      this.facts?.set(key, { state: "unlocked", since: node });
    }
  }

  /** Not so for "Condition.Wait", which locks what it unlocked again. */
  private isForAny(mutex: Path, name: string): boolean {
    return isOwn(mutex) && this.routines.uneven(this.routine).has(name);
  }

  private mayHaveLocked({ mutex, name }: LockCall): boolean {
    const { lockCalls, calls } = this.routine;
    return (
      // Where one that is itself a variable comes from is not known.
      (mutex !== undefined && isOwn(mutex)) ||
      lockCalls.some(
        (one) =>
          one.does === "lock" &&
          (one.name === name || !one.mutex || isOwn(one.mutex))
      ) ||
      calls.some(({ to }) => this.routines.uneven(to).has(name))
    );
  }

  private forgetMutexes(names: ReadonlySet<string>): void {
    for (const key of this.facts?.keys() ?? []) {
      if (key.startsWith("l") && names.has(lastName(key))) {
        this.facts?.delete(key);
      }
    }
  }

  private afterCall(node: CallExpr | SendExpr, lockCall?: LockCall): void {
    const { places, routines, inPackage } = this;
    this.forgetShared();
    if (lockCall || !this.facts) {
      return;
    }
    // Whatever gets a mutex can lock or unlock it.
    for (let arg = node.argList; arg; arg = arg.next) {
      const path = places.of(arg.expr);
      if (path) {
        this.facts.delete(`l${path}`);
      }
    }
    const to = routines.called(node);
    const mutexes = [...this.facts.keys()].filter((key) => key[0] === "l");
    if (!to || !mutexes.length) {
      return;
    }
    const isLocked = (key: string) => this.facts?.get(key)?.state === "locked";
    const locked = mutexes.filter(isLocked);
    if (locked.length) {
      const receiver =
        node.op === Op.SEND_EXPR
          ? places.of((node as SendExpr).receiver)
          : undefined;
      for (const { mutex, node: inside } of routines.locksIn({
        to,
        receiver,
      })) {
        const fact = this.facts.get(`l${mutex}`);
        if (fact?.state === "locked") {
          this.find("lockedInCall", node, fact.since, inside);
          break;
        }
      }
      const names = inPackage.lockedAtCalls.get(to) ?? new Set();
      locked.forEach((key) => names.add(lastName(key)));
      inPackage.lockedAtCalls.set(to, names);
    }
    this.forgetMutexes(routines.uneven(to));
  }

  // Ways out

  private checkExits(): void {
    const last = this.exits[this.exits.length - 1];
    const keys = new Set<string>();
    for (const { facts } of this.exits) {
      for (const [key, { state }] of facts) {
        if (state === "locked" || state === "disabled") {
          keys.add(key);
        }
      }
    }
    for (const key of keys) {
      const isLock = key !== INTERRUPTS;
      const open = isLock ? "locked" : "disabled";
      const closed = isLock ? "unlocked" : "restored";
      const isOpen = ({ facts }: Exit) => facts.get(key)?.state === open;
      const left = this.exits.filter(isOpen);
      const other = this.exits
        .map(({ facts }) => facts.get(key))
        .find((fact) => fact?.state === closed)?.since;
      if (!isOpen(last)) {
        const kind = isLock ? "returnsLocked" : "returnsDisabled";
        for (const { stmt, facts } of other ? left : []) {
          this.find(kind, stmt, facts.get(key)?.since, other);
        }
      } else {
        const since = last.facts.get(key)?.since as AstNode;
        if (isLock) {
          // This can be what the routine is for, as in "lock and return it".
          const finding: Finding = {
            kind: "neverUnlocked",
            node: since,
            other,
          };
          this.keep(key.slice(1), finding);
        } else if (
          !NEVER_RETURN.has(nameOf(this.routine.node)) &&
          !this.isStatusReturned(last.stmt, since)
        ) {
          this.find("neverRestored", since, undefined, other);
        }
      }
    }
  }

  private keep(mutex: Path, finding: Finding): void {
    const { lockedForOthers, keptLocks } = this.inPackage;
    const name = lastName(mutex);
    lockedForOthers.add(name, this.isForAny(mutex, name));
    // One that is itself a variable can have another name where it is unlocked.
    if (!isOwn(mutex)) {
      keptLocks.push({ name, finding });
    }
  }

  /** Whether the caller gets what it needs to restore the interrupts. */
  private isStatusReturned(node: AstNode, call: AstNode): boolean {
    const def = variableOf(node);
    return (
      node === call ||
      (!!def && this.places.nameOf(def) === this.savedIn.get(call)) ||
      [...partsOf(node)].some((part) => this.isStatusReturned(part, call))
    );
  }

  // Values

  private checkReturnedAddress({ receiver }: SendExpr): void {
    let object: AstNode = receiver;
    while (object.op === Op.FIELD_ACCESS || object.op === Op.ARRAY_ACCESS) {
      // Behind a pointer it is not in a variable of this routine.
      [object] = partsOf(object);
    }
    const def = variableOf(object);
    if (def && isLocal(def)) {
      this.find("returnsAddress", receiver, def);
    }
  }

  private checkIndex(node: ArrayAccess): void {
    const { arrayExpr, indexExpr } = node;
    const range = this.rangeOf(indexExpr);
    if (!range) {
      return;
    }
    const { low, high } = range;
    const size = sizeOfArray(arrayExpr);
    const isBad =
      typeof high === "number"
        ? size !== undefined && (low < 0 || high >= size)
        : high.past >= 0 && high.array === this.places.of(arrayExpr);
    if (isBad) {
      this.findings.push({ kind: "badIndex", node, range });
    }
  }

  /** The lowest and highest value of an index, if they are certain. */
  private rangeOf(index: AstNode): IndexRange | undefined {
    const value = intValue(index);
    if (value !== undefined) {
      return { low: value, high: value };
    }
    const isPlus = isPrimitive(index, Op.PRIMITIVE_I_ADD);
    if (isPlus || isPrimitive(index, Op.PRIMITIVE_I_SUB)) {
      const { receiver, argList } = index as SendExpr;
      const range = this.rangeOf(receiver);
      const by = intValue(argList.expr);
      return range && by !== undefined
        ? shifted(range, isPlus ? by : -by)
        : undefined;
    }
    const fact = this.known(index);
    return fact?.state === "counts"
      ? rangeOfLoop(fact.since as ForStmt, this.places)
      : undefined;
  }
}

export interface IndexRange {
  /** NaN if only the highest value is certain. */
  readonly low: number;
  /** Or how far it is past the last element of an array. */
  readonly high: number | { readonly array: Path; readonly past: number };
  readonly loop?: ForStmt;
}

function shifted(range: IndexRange, by: number): IndexRange {
  const { low, high } = range;
  return {
    ...range,
    low: low + by,
    high:
      typeof high === "number" ? high + by : { ...high, past: high.past + by },
  };
}

function rangeOfLoop(loop: ForStmt, places: Places): IndexRange | undefined {
  const low = intValue(loop.expr1) ?? NaN;
  const step = loop.expr3 ? intValue(loop.expr3) : 1;
  if (!step || (step !== 1 && isNaN(low))) {
    return undefined;
  }
  const to = intValue(loop.expr2);
  if (to !== undefined) {
    const high = step === 1 ? to : low + Math.floor((to - low) / step) * step;
    return high < low ? undefined : { low, high, loop };
  }
  let limit: AstNode = loop.expr2;
  let past = 0;
  const isPlus = isPrimitive(limit, Op.PRIMITIVE_I_ADD);
  if (isPlus || isPrimitive(limit, Op.PRIMITIVE_I_SUB)) {
    const by = intValue((limit as SendExpr).argList.expr) ?? NaN;
    past = isPlus ? by : -by;
    limit = (limit as SendExpr).receiver;
  }
  if (step !== 1 || limit.op !== Op.ARRAY_SIZE_EXPR) {
    return undefined;
  }
  const array = places.of((limit as ArraySizeExpr).expr);
  return array ? { low, high: { array, past }, loop } : undefined;
}

/** Whether a variable holds an object or array, which "new" has to make. */
export function needsCreation({ type }: VarDecl): boolean {
  return isObjectType(type) || !!getArrayType(type);
}

/** For a condition such as "p == null", "p", or "p != null". */
function nullTest(
  node: AstNode
): { pointer: AstNode; isTrueForNull: boolean } | undefined {
  if (node.op === Op.CALL_EXPR) {
    const { primitiveSymbol, argList } = node as CallExpr;
    const pointer = argList?.expr;
    if (primitiveSymbol === Op.PRIMITIVE_PTR_TO_BOOL) {
      return { pointer, isTrueForNull: false };
    }
    const isTrueForNull = primitiveSymbol === Op.PRIMITIVE_I_IS_ZERO;
    return (isTrueForNull || primitiveSymbol === Op.PRIMITIVE_I_NOT_ZERO) &&
      isPointer(pointer)
      ? { pointer, isTrueForNull }
      : undefined;
  }
  const isTrueForNull = isPrimitive(node, Op.PRIMITIVE_I_EQ);
  if (isTrueForNull || isPrimitive(node, Op.PRIMITIVE_I_NE)) {
    const { receiver, argList } = node as SendExpr;
    const sides = [receiver, argList.expr];
    const pointer = sides.find(isPointer);
    return pointer && sides.some((side) => intValue(side) === 0)
      ? { pointer, isTrueForNull }
      : undefined;
  }
  return undefined;
}

function isPointer(node: AstNode): boolean {
  const def = variableOf(node);
  return !!def && !!getPtrType(def.type);
}

/** Whether a place is a variable of the routine, not something behind it. */
function isOwn(path: Path): boolean {
  return /^\.%\d+\.$/.test(path);
}

function copyOf(facts: Facts | undefined): Facts | undefined {
  return facts && new Map(facts);
}

/** With Hoare semantics, nothing runs between a signal and the waiter. */
function isHoare(call: SendExpr): boolean {
  return /hoare/i.test(classOfReceiver(call)?.id ?? "");
}

/** What is certain after either of two ways. */
function both(a: Facts | undefined, b: Facts | undefined): Facts | undefined {
  if (!a || !b) {
    return copyOf(a ?? b);
  }
  const facts: Facts = new Map();
  for (const [key, fact] of a) {
    const other = b.get(key);
    if (other?.state !== fact.state) {
      continue;
    } else if (fact.wasUsed && !other.wasUsed) {
      facts.set(key, other);
    } else if (fact.state !== "counts" || other.since === fact.since) {
      facts.set(key, fact);
    }
  }
  return facts;
}
