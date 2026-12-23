import {
  Abstract,
  AssignStmt,
  AstNode,
  CallExpr,
  ClassDef,
  Constructor,
  DynamicCheck,
  FieldInit,
  ForStmt,
  FunctionProto,
  IfStmt,
  Local,
  Method,
  MethodProto,
  MethOrFunction,
  SendExpr,
  VarDecl,
} from "./compiler/ast";
import type { CompilerState } from "./compiler/state";
import { Op } from "./compiler/symbols";
import {
  getClassDef,
  getPtrType,
  isObjectType,
  isVoidType,
} from "./compiler/typeQueries";
import {
  classOfReceiver,
  holderOf,
  isLocal,
  isPrimitive,
  lastName,
  partsOf,
  Path,
  Places,
  seenByCaller,
  variableOf,
} from "./places";

// What each function and method of a package does, for its callers.

/** A call that locks or unlocks a mutex, or waits for or signals a condition. */
export interface LockCall {
  readonly does: "lock" | "unlock" | "wait" | "signal";
  /** Undefined if it is not clear which one it is, as in "locks[i + 1]". */
  readonly mutex: Path | undefined;
  /** Of the variable or field that has the mutex. */
  readonly name: string;
  readonly node: SendExpr;
  /** Whether it is in an "if", "switch", or "catch". */
  readonly isConditional?: boolean;
}

export interface Call {
  readonly to: Routine;
  /** The object that a method is sent to, if that is a place. */
  readonly receiver: Path | undefined;
  /** Not so on a condition, or for a method that only a subclass may have. */
  readonly isCertain: boolean;
}

export interface Routine {
  readonly node: MethOrFunction;
  /**
   * The variables that can change through a pointer.  An object is not one just
   * because its address is taken: "* p = new C" needs an object at "p" already.
   */
  readonly addressed: ReadonlySet<string>;
  /** The variables and fields that it gives a value. */
  readonly assigned: ReadonlySet<string>;
  /** In the order of the source. */
  readonly lockCalls: readonly LockCall[];
  readonly calls: readonly Call[];
  readonly assignments: readonly AssignStmt[];
  /** The parameters in assignments whose value is never read. */
  readonly lost: readonly AstNode[];
  /** For it alone; see "Routines" for what it calls. */
  readonly mayNotReturn: boolean;
  readonly restoresInterrupts: boolean;
  /**
   * In bytes.  An object with initial values is made next to its variable and
   * then copied, so the largest one counts twice.
   */
  readonly frameSize: number;
}

/** The functions of the course that do not come back to their caller. */
export const NEVER_RETURN = new Set([
  ...["FatalError", "RuntimeExit", "ThreadFinish", "BecomeUserThread"],
  ...["ProcessFinish", "Sys_Exit", "Sys_Shutdown"],
]);

const SET_INTERRUPTS = "SetInterruptsTo";

/** Whether a call disables or restores interrupts, if it does either. */
export function interruptCall({
  id,
  argList,
}: CallExpr): "disabled" | "restored" | undefined {
  if (id !== SET_INTERRUPTS || !argList) {
    return undefined;
  }
  return argList.expr.usedAt?.value === "DISABLED" ? "disabled" : "restored";
}

/**
 * Whether a class is a mutex or a condition is told by the names and types of
 * its methods: the course gives them, and leaves their bodies to the student.
 */
const LOCK_AND_UNLOCK = [
  ["Lock", "Unlock"],
  ["Acquire", "Release"],
] as const;

const LOOPS = new Set([Op.WHILE_STMT, Op.DO_STMT, Op.FOR_STMT]);

export class Routines {
  readonly all: Routine[] = [];
  private readonly byNode = new Map<AstNode, Routine>();
  private readonly lockWords = new Map<
    Abstract,
    readonly [string, string] | undefined
  >();
  private readonly unevenOf = new Map<Routine, ReadonlySet<string>>();
  /** The classes of this package that are or extend a class or interface. */
  private readonly subclasses = new Map<Abstract, ClassDef[]>();
  /** For a method, what its class extends from other packages. */
  private readonly above = new Map<AstNode, readonly Abstract[]>();
  private readonly callers = new Map<Routine, Set<Routine>>();
  /** Those that can throw an error, or end the thread or the program. */
  readonly mayNotReturn: ReadonlySet<Routine>;
  /** Those that enable interrupts that a caller may have disabled. */
  readonly restoring: ReadonlySet<Routine>;

  constructor(
    state: CompilerState,
    readonly places: Places
  ) {
    const { functions, closures, classes } = state.mainHeader;
    const nodes: MethOrFunction[] = [];
    for (const first of [functions, closures]) {
      for (let node = first; node; node = node.next) {
        nodes.push(node);
      }
    }
    for (let cl = classes; cl; cl = cl.next) {
      const here = cl.superAbstractsInThisPackage?.values() ?? [];
      const elsewhere = [
        ...(cl.supersAbstractsInOtherPackages?.values() ?? []),
      ];
      for (let node = cl.methods; node; node = node.next) {
        nodes.push(node);
        this.above.set(node, elsewhere);
      }
      for (const one of [...here, ...elsewhere]) {
        this.subclasses.set(one, [...(this.subclasses.get(one) ?? []), cl]);
      }
    }
    const drafts = nodes.map((node) => new Draft(node, this));
    drafts.forEach((draft) => {
      this.all.push(draft);
      this.byNode.set(draft.node, draft);
    });
    drafts.forEach((draft) => draft.scan(draft.node));
    for (const caller of this.all) {
      for (const { to } of caller.calls) {
        this.callers.set(to, (this.callers.get(to) ?? new Set()).add(caller));
      }
    }
    this.mayNotReturn = this.reaching((one) => one.mayNotReturn);
    this.restoring = this.reaching((one) => one.restoresInterrupts);
  }

  /**
   * What a call can run in this package: also the methods of the subclasses, or
   * of the classes that implement an interface.
   */
  allCalled(call: CallExpr | SendExpr): ReadonlySet<Routine> {
    const found = new Set<Routine>();
    const add = (body: AstNode | null | undefined) => {
      const routine = body && this.byNode.get(body);
      if (routine) {
        found.add(routine);
      }
    };
    add(this.called(call)?.node);
    if (call.op === Op.SEND_EXPR) {
      const { receiver, selector } = call as SendExpr;
      const cl =
        receiver.op !== Op.SUPER_EXPR && classOfReceiver(call as SendExpr);
      for (const one of (cl && this.subclasses.get(cl)) || []) {
        add(one.selectorMapping?.find(selector)?.myMethod);
      }
    }
    return found;
  }

  callersOf(routine: Routine): ReadonlySet<Routine> {
    return this.callers.get(routine) ?? new Set();
  }

  /** Those that are as "test" says, their callers, and so on. */
  private reaching(test: (one: Routine) => boolean): ReadonlySet<Routine> {
    // Grows in the loop.
    const found = new Set(this.all.filter(test));
    for (const one of found) {
      this.callersOf(one).forEach((caller) => found.add(caller));
    }
    return found;
  }

  /** Whether another package declares the method, and may call it. */
  isDeclaredElsewhere({ node }: Routine): boolean {
    const { selector } = node as Method;
    return (this.above.get(node) ?? []).some(
      ({ selectorMapping }) => !!selectorMapping?.find(selector)
    );
  }

  /** What a call runs, if it is a function or method of this package. */
  called(call: CallExpr | SendExpr): Routine | undefined {
    const body =
      call.op === Op.SEND_EXPR
        ? ((call as SendExpr).myProto as MethodProto | null)?.myMethod
        : ((call as CallExpr).myDef as FunctionProto | null)?.myFunction;
    return body && this.byNode.get(body);
  }

  lockCall(node: SendExpr): LockCall | undefined {
    const { selector, argList, receiver } = node;
    const cl = classOfReceiver(node);
    if (!cl) {
      return undefined;
    }
    const words = this.lockWordsOf(cl);
    const word = argList ? -1 : (words?.indexOf(selector) ?? -1);
    if (word >= 0) {
      return this.callOn(receiver, word ? "unlock" : "lock", node);
    }
    if (argList && ["Wait", "Signal", "Broadcast"].includes(selector)) {
      const parameter = node.myProto?.parmList?.type;
      const mutexClass = getClassDef(getPtrType(parameter)?.baseType);
      return mutexClass && this.lockWordsOf(mutexClass)
        ? this.callOn(
            argList.expr,
            selector === "Wait" ? "wait" : "signal",
            node
          )
        : undefined;
    }
    return undefined;
  }

  private callOn(
    mutex: AstNode,
    does: LockCall["does"],
    node: SendExpr
  ): LockCall | undefined {
    const def = holderOf(mutex);
    return (
      def && {
        ...{ does, node, name: this.places.nameOf(def) },
        mutex: this.places.of(mutex),
      }
    );
  }

  private lockWordsOf(cl: Abstract): readonly [string, string] | undefined {
    if (!this.lockWords.has(cl)) {
      const isPlain = (selector: string) => {
        const proto = cl.selectorMapping?.find(selector);
        return !!proto && !proto.parmList && isVoidType(proto.retType);
      };
      this.lockWords.set(
        cl,
        LOCK_AND_UNLOCK.find((words) => words.every(isPlain))
      );
    }
    return this.lockWords.get(cl);
  }

  /**
   * The mutexes that a routine locks without unlocking them or the other way
   * around, itself or in what it calls, by name.
   */
  uneven(routine: Routine): ReadonlySet<string> {
    const known = this.unevenOf.get(routine);
    if (known) {
      return known;
    }
    const names = new Set<string>();
    this.unevenOf.set(routine, names);
    for (const { does, mutex, name } of routine.lockCalls) {
      const opposite = does === "lock" ? "unlock" : "lock";
      const isEven =
        !["lock", "unlock"].includes(does) ||
        (mutex !== undefined &&
          routine.lockCalls.some(
            (other) => other.does === opposite && other.mutex === mutex
          ));
      if (!isEven) {
        names.add(name);
      }
    }
    for (const { to } of routine.calls) {
      this.uneven(to).forEach((name) => names.add(name));
    }
    return names;
  }

  /** The mutexes that a routine locks as they are for its caller. */
  locksIn(
    { to, receiver }: Pick<Call, "to" | "receiver">,
    seen = new Set<Routine>()
  ): { mutex: Path; node: SendExpr }[] {
    if (seen.has(to)) {
      return [];
    }
    seen.add(to);
    const uneven = this.uneven(to);
    const first = new Map<Path, LockCall>();
    for (const call of to.lockCalls) {
      // A caller that has locked it may be why there is a condition.
      const mayNotLock = call.does === "lock" && call.isConditional;
      if (call.mutex !== undefined && !mayNotLock && !first.has(call.mutex)) {
        first.set(call.mutex, call);
      }
    }
    // One that it unlocks first is locked again on behalf of the caller.
    const own = [...first].flatMap(([mutex, { does, node }]) =>
      does === "lock" ? [{ mutex, node }] : []
    );
    const inner = to.calls
      .filter(({ isCertain }) => isCertain)
      .flatMap((call) => this.locksIn(call, seen));
    return [...own, ...inner].flatMap(({ mutex, node }) => {
      const path = seenByCaller(mutex, receiver);
      return path && !uneven.has(lastName(mutex))
        ? [{ mutex: path, node }]
        : [];
    });
  }
}

class Draft implements Routine {
  readonly addressed = new Set<string>();
  readonly assigned = new Set<string>();
  readonly lockCalls: LockCall[] = [];
  readonly calls: Call[] = [];
  readonly assignments: AssignStmt[] = [];
  mayNotReturn = false;
  private disables = false;
  private restores = false;
  private readonly reads = new Map<string, number>();
  private readonly changes: {
    parameter: AstNode;
    /** Whether it is read after this, or in the next turn of a loop. */
    isRead: () => boolean;
  }[] = [];
  private readonly variablesSize: number;
  private largestObject = 0;
  /** Counts the nodes, to tell what comes first. */
  private position = 0;
  private outerLoop: number | undefined;
  private conditions = 0;

  constructor(
    readonly node: MethOrFunction,
    private readonly routines: Routines
  ) {
    let size = 0;
    for (let local = node.locals; local; local = local.next as Local) {
      size += Math.max(local.sizeInBytes, 0);
    }
    this.variablesSize = size;
  }

  get frameSize(): number {
    return this.variablesSize + this.largestObject;
  }

  get restoresInterrupts(): boolean {
    return this.restores && !this.disables;
  }

  get lost(): AstNode[] {
    return this.changes
      .filter(({ isRead }) => !isRead())
      .map(({ parameter }) => parameter);
  }

  scan(node: AstNode): void {
    this.position++;
    const outerLoop = this.outerLoop;
    if (LOOPS.has(node.op)) {
      this.outerLoop ??= this.position;
    }
    const target =
      node.op === Op.ASSIGN_STMT ? (node as AssignStmt).lvalue : undefined;
    for (const part of partsOf(node)) {
      // To assign to a variable is not to read it.
      if (part !== target || part.op !== Op.VARIABLE_EXPR) {
        const isConditional = isOnCondition(part, node);
        this.conditions += isConditional ? 1 : 0;
        this.scan(part);
        this.conditions -= isConditional ? 1 : 0;
      }
    }
    this.note(node);
    this.outerLoop = outerLoop;
  }

  private note(node: AstNode): void {
    switch (node.op) {
      case Op.VARIABLE_EXPR:
        this.addRead(variableOf(node));
        return;
      case Op.CALL_EXPR:
        this.addRead((node as CallExpr).myDef);
        this.addCall(node as CallExpr);
        this.mayNotReturn ||= NEVER_RETURN.has((node as CallExpr).id);
        this.disables ||= interruptCall(node as CallExpr) === "disabled";
        this.restores ||= interruptCall(node as CallExpr) === "restored";
        return;
      case Op.THROW_STMT:
        this.mayNotReturn = true;
        return;
      case Op.SEND_EXPR:
        if (isPrimitive(node, Op.PRIMITIVE_ADDRESS_OF)) {
          const def = variableOf(node.receiver);
          if (def && !isObjectType(def.type)) {
            this.addressed.add(this.routines.places.nameOf(def));
          }
        }
        this.addCall(node as SendExpr);
        return;
      case Op.AS_PTR_TO_EXPR:
      case Op.AS_INTEGER_EXPR: {
        const [value] = partsOf(node);
        const def =
          isPrimitive(value, Op.PRIMITIVE_ADDRESS_OF) &&
          variableOf(value.receiver);
        if (def) {
          this.addressed.add(this.routines.places.nameOf(def));
        }
        return;
      }
      case Op.LOCAL:
        this.addObject(node as Local, (node as Local).initExpr);
        return;
      case Op.FOR_STMT:
        this.addAssigned(variableOf((node as ForStmt).lvalue));
        return;
      case Op.FIELD_INIT:
        this.addAssigned((node as FieldInit).myDef);
        return;
      case Op.ASSIGN_STMT:
        this.addAssignment(node as AssignStmt);
        return;
      default:
    }
  }

  private addRead(def: AstNode | null | undefined): void {
    if (def?.op === Op.PARAMETER) {
      this.reads.set(this.routines.places.nameOf(def), this.position);
    }
  }

  private addAssigned(def: VarDecl | undefined): void {
    if (def) {
      this.assigned.add(this.routines.places.nameOf(def));
    }
  }

  private addAssignment(stmt: AssignStmt): void {
    const { lvalue, expr } = stmt;
    this.assignments.push(stmt);
    const def = variableOf(lvalue);
    this.addAssigned(def);
    if (def && isLocal(def)) {
      this.addObject(def, expr);
    }
    // The compiler wants the result of a call to go somewhere, used or not.
    if (def?.op === Op.PARAMETER && !isCall(withoutCheck(expr))) {
      const name = this.routines.places.nameOf(def);
      const from = this.outerLoop ?? this.position + 1;
      this.changes.push({
        parameter: lvalue,
        isRead: () =>
          this.addressed.has(name) || (this.reads.get(name) ?? 0) >= from,
      });
    }
  }

  private addObject({ sizeInBytes }: VarDecl, value: AstNode | null): void {
    const made = value && withoutCheck(value);
    if (made?.op !== Op.CONSTRUCTOR) {
      return;
    }
    const { allocKind, countValueList, fieldInits } = made as Constructor;
    if (allocKind === Op.NEW && (countValueList || fieldInits)) {
      this.largestObject = Math.max(this.largestObject, sizeInBytes);
    }
  }

  private addCall(node: SendExpr | CallExpr): void {
    if (node.primitiveSymbol) {
      return;
    }
    const isSend = node.op === Op.SEND_EXPR;
    const lockCall = isSend && this.routines.lockCall(node as SendExpr);
    if (lockCall) {
      this.lockCalls.push({ ...lockCall, isConditional: !!this.conditions });
    }
    const receiver = isSend
      ? this.routines.places.of((node as SendExpr).receiver)
      : undefined;
    const usual = this.routines.called(node);
    for (const to of this.routines.allCalled(node)) {
      const isCertain = to === usual && !this.conditions;
      this.calls.push({ to, receiver, isCertain });
    }
  }
}

function isOnCondition(part: AstNode, node: AstNode): boolean {
  const isBranch = node.op === Op.IF_STMT || node.op === Op.SWITCH_STMT;
  return part.op === Op.CATCH || (isBranch && part !== (node as IfStmt).expr);
}

function withoutCheck(value: AstNode): AstNode {
  return value.op === Op.DYNAMIC_CHECK ? (value as DynamicCheck).expr : value;
}

/** Whether it calls a function or method, as opposed to an operator. */
export function isCall(node: AstNode): node is CallExpr | SendExpr {
  return (
    (node.op === Op.CALL_EXPR || node.op === Op.SEND_EXPR) &&
    !(node as CallExpr | SendExpr).primitiveSymbol
  );
}
