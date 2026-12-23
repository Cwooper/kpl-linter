const assert = require("node:assert/strict");
const test = require("node:test");
const { Analysis } = require("../out/parsers/kpl/analysis");
const { runtimeWarnings } = require("../out/parsers/kpl/runtimeWarnings");

/** What the course gives, as far as it matters here. */
const SYNCH = `header Synch
  enum ENABLED, DISABLED
  functions
    SetInterruptsTo (newStatus: int) returns int
    Sys_Exit (status: int)
    FatalError (message: ptr to array of char)
    StrEqual (a, b: ptr to array of char) returns bool
    Work ()
    HandOver (mutex: ptr to Mutex)
  class Object
  endClass
  class Mutex
    superclass Object
    methods
      Init ()
      Lock ()
      Unlock ()
  endClass
  class Condition
    superclass Object
    methods
      Init ()
      Wait (mutex: ptr to Mutex)
      Signal (mutex: ptr to Mutex)
      Broadcast (mutex: ptr to Mutex)
  endClass
  class HoareCondition
    superclass Condition
  endClass
  class Thread
    superclass Object
    fields
      systemStack: array [1000] of int
  endClass
endHeader
`;

const HEADER = `header T
  uses Synch
  errors
    Empty ()
  functions
    main ()
  class Item
    superclass Object
    fields
      next: ptr to Item
      count: int
    methods
      Touch ()
  endClass
  class Buffer
    superclass Object
    fields
      lock, spare: Mutex
      full: Condition
      hoare: HoareCondition
      size: int
      items: array [10] of int
    methods
      Init ()
      Take () returns int
      Clear ()
  endClass
endHeader
`;

const ITEM = `
  behavior Item
    method Touch ()
        count = count + 1
        next = null
      endMethod
  endBehavior
`;

/** Creates all of the fields. */
const INIT = `
    method Init ()
        lock = new Mutex
        spare = new Mutex
        full = new Condition
        hoare = new HoareCondition
        items = new array of int {10 of 0}
      endMethod
    method Clear ()
        lock.Lock ()
        size = 0
        lock.Unlock ()
      endMethod
`;

function files(functions, methods, init = INIT) {
  return {
    "Synch.h": SYNCH,
    "T.h": HEADER,
    "T.k": `code T
  ${functions}
  ${ITEM}
  behavior Buffer
    ${init}
    ${methods}
  endBehavior
endCode
`,
  };
}

function warnings(texts, nextToIt) {
  const analysis = new Analysis({
    packageName: "T",
    unsafe: true,
    readFile: (name) => texts[name],
  });
  assert.deepEqual(
    analysis.state.reports.map(({ text }) => text),
    []
  );
  const textAt = ({ file, start, end }) => texts[file].slice(start, end);
  return runtimeWarnings(analysis, nextToIt).map(
    ({ span, message, related }) => ({
      at: textAt(span),
      message: message.split("\n")[0],
      more: message.split("\n")[1],
      links: related.map((r) => `${textAt(r.span)}: ${r.message}`),
    })
  );
}

/** The warnings for the body of the method "Take", as "words: message". */
function inTake(body, variables = "", functions = "") {
  const method = `method Take () returns int
      ${variables && `var ${variables}`}
      ${body}
      endMethod`;
  const main = "function main ()\n endFunction\n";
  return warnings(files(main + functions, method)).map(
    ({ at, message }) => `${at}: ${message}`
  );
}

/** The warnings for the body of a function "f (n: int, p: ptr to Item)". */
function inFunction(body, variables = "", functions = "") {
  const code = `function f (n: int, p: ptr to Item)
      ${variables && `var ${variables}`}
      ${body}
      endFunction
      function main ()
      endFunction
      ${functions}`;
  const take = "method Take () returns int\n return size\n endMethod";
  return warnings(files(code, take)).map(
    ({ at, message }) => `${at}: ${message}`
  );
}

const LOCKED = "return: 'lock' is still locked at this 'return'";

test("a return with a mutex locked that another way out unlocks", () => {
  const early = `lock.Lock ()
    if size == 0
      return 0
    endIf
    lock.Unlock ()
    return 1`;
  assert.deepEqual(inTake(early), [LOCKED]);
  const [{ more, links }] = warnings(
    files(
      "function main ()\n endFunction",
      `method Take () returns int\n ${early}\n endMethod`
    )
  );
  assert.match(more, /may wait forever$/);
  assert.deepEqual(links, [
    "lock.Lock: It is locked here",
    "lock.Unlock: Another way out unlocks it here",
  ]);
  // Every way out unlocks it, in a loop, a "switch", and an "else".
  assert.deepEqual(
    inTake(`while true
      lock.Lock ()
      switch size
        case 0:
          lock.Unlock ()
          return 0
        case 1:
          lock.Unlock ()
          break
        default:
          if size > 5
            lock.Unlock ()
          else
            lock.Unlock ()
            return 1
          endIf
      endSwitch
    endWhile`),
    []
  );
  assert.deepEqual(
    inTake(`lock.Lock ()
      while size > 0
        size = size - 1
        if size == 3
          return 3
        elseIf size == 4
          break
        endIf
      endWhile
      lock.Unlock ()
      return 1`),
    [LOCKED]
  );
  // Whether it is locked depends on the same condition as the return.
  assert.deepEqual(
    inTake(`if size == 0
        lock.Lock ()
      endIf
      if size == 0
        lock.Unlock ()
      endIf
      return 1`),
    []
  );
});

test("a mutex that a routine is meant to leave locked", () => {
  const keep = `lock.Lock ()
    if size == 0
      lock.Unlock ()
      return 0
    endIf
    return 1`;
  // Nothing else unlocks it, so this is an unlock that was forgotten.
  assert.deepEqual(inTake(keep), [
    "lock.Lock: 'lock' is locked here, but not every way out unlocks it",
  ]);
  assert.deepEqual(inTake("lock.Lock ()\n return size"), [
    "lock.Lock: 'lock' is locked here, but may never be unlocked",
  ]);
  // Another package may unlock what it gets.
  assert.deepEqual(inTake("lock.Lock ()\n HandOver (& lock)\n return size"), []);
  const release = `function Release (b: ptr to Buffer)
      b.lock.Unlock ()
    endFunction`;
  assert.deepEqual(inTake(keep, "", release), []);
  // One that counts only locks and unlocks it the first and last time.
  const again = "if size == 0\n lock.Lock ()\n endIf\n return 1";
  const letGo = release.replace(/b.lock.*/, "if b.size == 0\n $&\n endIf");
  assert.deepEqual(inTake(again, "", letGo), []);
  assert.deepEqual(inTake("return 1", "", letGo), [
    "b.lock.Unlock: Nothing locks 'b.lock' before it is unlocked here",
  ]);
  // The other mutex says nothing about this one.
  assert.deepEqual(
    inTake(keep, "", release.replace("lock", "spare")).length,
    2
  );
});

test("locking and unlocking in the wrong order", () => {
  assert.deepEqual(
    inTake(`lock.Lock ()
      spare.Lock ()
      lock.Lock ()
      spare.Unlock ()
      lock.Unlock ()
      lock.Unlock ()
      return 1`),
    [
      "lock.Lock: This thread has already locked 'lock'",
      "lock.Unlock: 'lock' is already unlocked here",
    ]
  );
  assert.deepEqual(inTake("lock.Unlock ()\n return 1"), [
    "lock.Unlock: Nothing locks 'lock' before it is unlocked here",
  ]);
  // Another object, and the same variable for another object.
  assert.deepEqual(
    inFunction(
      `a.lock.Lock ()
      b.lock.Lock ()
      b.lock.Unlock ()
      a.lock.Unlock ()
      a.lock.Lock ()
      b = a
      a = null
      b.lock.Unlock ()`,
      "a: ptr to Buffer = alloc Buffer\n b: ptr to Buffer = alloc Buffer"
    ),
    []
  );
});

test("a mutex that goes by another name", () => {
  const code = (first, second) => `var
      locks: array [5] of Mutex = new array of Mutex {5 of new Mutex}
    function First (i: int)
      ${first}
    endFunction
    function Second (i: int, m: ptr to Mutex)
      ${second}
    endFunction
    function main ()
    endFunction`;
  const found = (first, second) =>
    warnings(
      files(
        code(first, second),
        "method Take () returns int\n return 1\n endMethod"
      )
    ).map(({ message }) => message);
  // It is not clear which one "i + 1" is.
  assert.deepEqual(found("locks[i].Lock ()", "locks[i+1].Unlock ()"), []);
  assert.deepEqual(found("locks[i+1].Lock ()", "locks[i].Unlock ()"), []);
  // A function that gets a mutex can be given any.
  assert.deepEqual(found("locks[i].Lock ()", "m.Unlock ()"), []);
  assert.deepEqual(found("locks[i].Unlock ()", "m.Lock ()"), []);
  assert.deepEqual(found("locks[i].Lock ()", "m.Unlock ()\n m.Lock ()"), [
    "'locks[i]' is locked here, but may never be unlocked",
  ]);
  assert.deepEqual(found("locks[i].Lock ()\n locks[i].Lock ()", ""), [
    "This thread has already locked 'locks[i]'",
    "'locks[i]' is locked here, but may never be unlocked",
  ]);
});

test("a call that locks or unlocks a mutex", () => {
  const twice = (body) => `lock.Lock ()\n ${body}\n lock.Unlock ()\n return 1`;
  const found = "'Clear' may lock 'lock', which this thread has already locked";
  assert.deepEqual(inTake(twice("self.Clear ()")), [`self.Clear: ${found}`]);
  const wrap = `function Wrap (b: ptr to Buffer)
      b.Clear ()
    endFunction
    function Other ()
        buffer.Clear ()
      endFunction
    var buffer: Buffer = new Buffer`;
  const [vars, functions] = [wrap.split("var ")[1], wrap.split("var ")[0]];
  assert.deepEqual(
    warnings(
      files(
        `var ${vars}
        ${functions}
        function main ()
          buffer.lock.Lock ()
          Other ()
          buffer.lock.Unlock ()
        endFunction`,
        "method Take () returns int\n return 1\n endMethod"
      )
    ).map(({ links }) => links),
    [
      [
        "buffer.lock.Lock: It is locked here",
        "lock.Lock: 'Other' may lock it again here",
      ],
    ]
  );
  // It unlocks the mutex for a while, so it needs it to be locked.
  const pause = `function Pause (b: ptr to Buffer)
      b.lock.Unlock ()
      Work ()
      b.lock.Lock ()
    endFunction`;
  assert.deepEqual(inTake(twice("Pause (self)"), "", pause), []);
  // It may only lock the mutex for those that have not.
  const inClear = (body) =>
    warnings(
      files(
        "function main ()\n endFunction",
        `method Take () returns int\n ${twice("self.Clear ()")}\n endMethod`,
        INIT.replace(/lock.Lock \(\)[^]*lock.Unlock \(\)/, body)
      )
    ).map(({ message }) => message);
  const only = (body) => `if items[0] == 0\n ${body}\n endIf`;
  assert.deepEqual(inClear("lock.Lock ()\n size = 1\n lock.Unlock ()"), [
    found,
  ]);
  assert.deepEqual(
    inClear(`${only("lock.Lock ()")}\n size = 1\n ${only("lock.Unlock ()")}`),
    []
  );
  // Once it is given to something else, anything can happen to it.
  const unlock = `function Unlock (m: ptr to Mutex)
      m.Unlock ()
    endFunction`;
  assert.deepEqual(
    inTake("lock.Lock ()\n Unlock (& lock)\n return 1", "", unlock),
    []
  );
});

test("waiting for a condition", () => {
  const wait = (body) => `lock.Lock ()
    ${body}
    size = size - 1
    lock.Unlock ()
    return size`;
  const early = "This may go on too early, because the 'Wait' is not in a loop";
  const test = (loop) =>
    wait(loop.replace("*", "size == 0\n full.Wait (& lock)"));
  assert.deepEqual(inTake(test("while * endWhile")), []);
  assert.deepEqual(inTake(test("if * endIf")), [`full.Wait: ${early}`]);
  assert.deepEqual(inTake(test("if * endIf").replace("full", "hoare")), []);
  const needs = (name) =>
    `full.${name}: '${name}' needs 'lock' to be locked, but it may not be`;
  assert.deepEqual(inTake("size = 1\n full.Signal (& lock)\n return 1"), [
    needs("Signal"),
  ]);
  assert.deepEqual(
    inTake(`lock.Lock ()
      size = 1
      lock.Unlock ()
      full.Signal (& lock)
      return 1`),
    [needs("Signal")]
  );
  // The caller of the caller has locked it.
  const helpers = `function A (b: ptr to Buffer)
      B (b)
    endFunction
    function B (b: ptr to Buffer)
      b.full.Signal (& b.lock)
    endFunction`;
  assert.deepEqual(inTake(wait("A (self)"), "", helpers), []);
  assert.deepEqual(inTake("A (self)\n return 1", "", helpers).length, 1);
});

test("a method that a subclass or another class has", () => {
  const code = (sent, body, before = "lock.Lock ()") => `
    interface Job
      messages
        Body ()
    endInterface
    class Base
      implements Job
      superclass Object
      fields
        lock: Mutex
        cond: Condition
        size: int
      methods
        Run (job: ptr to Job)
        Body ()
    endClass
    class Derived
      superclass Base
      methods
        Body ()
    endClass
    behavior Base
      method Run (job: ptr to Job)
          lock = new Mutex
          cond = new Condition
          ${before}
          ${sent}.Body ()
          lock.Unlock ()
        endMethod
      method Body ()
        endMethod
    endBehavior
    behavior Derived
      method Body ()
          ${body}
        endMethod
    endBehavior
    function main ()
    endFunction`;
  const found = (...args) =>
    warnings(
      files(code(...args), "method Take () returns int\n return 1\n endMethod")
    ).map(({ at, message }) => `${at}: ${message}`);
  const wait = `while size == 0
      cond.Wait (& lock)
    endWhile`;
  const needs =
    "cond.Wait: 'Wait' needs 'lock' to be locked, but it may not be";
  assert.deepEqual(found("self", wait), []);
  assert.deepEqual(found("job", wait), []);
  const late = "Work ()\n lock.Lock ()\n lock.Unlock ()";
  assert.deepEqual(found("self", wait, late).slice(0, 1), [
    "lock.Unlock: 'lock' is already unlocked here",
  ]);
  assert.ok(found("self", wait, late).includes(needs));
  // One of them unlocks the mutex for a while.
  const pause = "lock.Unlock ()\n Work ()\n lock.Lock ()";
  assert.deepEqual(found("self", pause), []);
  assert.deepEqual(found("self", "lock.Unlock ()"), []);
});

test("a wait that is not in a loop", () => {
  const early =
    "full.Wait: This may go on too early, because the 'Wait' is not in a loop";
  const take = (body) => inTake(`lock.Lock ()\n ${body}\n return 1`);
  const wait = "full.Wait (& lock)";
  const cases = [
    // The last one to arrive wakes the others.
    `size = size + 1
    if size == 5
      full.Broadcast (& lock)
    else
      ${wait}
    endIf
    lock.Unlock ()`,
    `size = size + 1
    if size < 5
      ${wait}
    endIf
    full.Signal (& lock)
    size = size - 1
    lock.Unlock ()`,
    // A semaphore whose count says how many wait.
    `size = size - 1
    if size < 0
      ${wait}
    endIf
    lock.Unlock ()`,
    // The one that signals leaves it taken.
    `if size == 0
      size = 1
    else
      ${wait}
    endIf
    lock.Unlock ()`,
  ];
  for (const body of cases) {
    assert.deepEqual(take(body), [], body);
  }
  const wrong = [
    `if size > 5\n ${wait}\n endIf\n size = size + 1`,
    `if size > 5\n ${wait}\n endIf\n items[size] = 1`,
    // The one that waited does not say that it is there now.
    `if size > 5\n ${wait}\n else\n size = 6\n endIf\n items[0] = 1`,
    // It only signals others.
    `if size > 5\n ${wait}\n endIf\n size = 1\n hoare.Signal (& lock)`,
  ];
  for (const body of wrong) {
    assert.deepEqual(take(`${body}\n lock.Unlock ()`), [early], body);
  }
});

test("interrupts that stay disabled", () => {
  const off = "old = SetInterruptsTo (DISABLED)";
  const on = "old = SetInterruptsTo (old)";
  const never = "Interrupts are disabled here, but may never be restored";
  const both = `${off}\n if n == 0\n return\n endIf\n Work ()\n ${on}`;
  assert.deepEqual(inFunction(both, "old: int"), [
    "return: Interrupts are still disabled at this 'return'",
  ]);
  assert.deepEqual(inFunction(`${off}\n Work ()\n ${on}`, "old: int"), []);
  assert.deepEqual(inFunction(`${off}\n Work ()`, "old: int"), [
    `SetInterruptsTo: ${never}`,
  ]);
  // What comes after a fatal error does not matter, and the caller restores
  // them if it gets the status.
  assert.deepEqual(
    inFunction(
      `${off}\n if n == 0\n FatalError ("")\n endIf\n ${on}`,
      "old: int"
    ),
    []
  );
  assert.deepEqual(inFunction(`${off}\n FatalError ("")`, "old: int"), []);
  const disable = `function Disable () returns int
      var old: int
      ${off}
      return old
    endFunction`;
  assert.deepEqual(
    inFunction(
      "n = Disable ()\n Work2 (n)",
      "",
      `${disable}
    function Work2 (n: int)
    endFunction`
    ),
    []
  );
  const old = "old: int";
  // Something that gets the status, or that enables them, does it.
  const restore =
    "function Restore (s: int)\n s = SetInterruptsTo (s)\n endFunction";
  const enable =
    "function Enable ()\n var s: int\n s = SetInterruptsTo (ENABLED)\n endFunction";
  const work = `${off}\n Work ()\n`;
  assert.deepEqual(inFunction(`${work} Restore (old)`, old, restore), []);
  assert.deepEqual(inFunction(`${work} Enable ()`, old, enable), []);
  assert.deepEqual(
    inFunction(
      `${work} Balanced ()`,
      old,
      `function Balanced ()
      var ${old}
      ${off}
      Work ()
      ${on}
    endFunction`
    ),
    [`SetInterruptsTo: ${never}`]
  );
  // It is there to disable them.
  assert.deepEqual(inFunction(off, old), []);
});

test("interrupts whose status is kept for another routine", () => {
  const off = "size = SetInterruptsTo (DISABLED)\n Work ()";
  const leave = (from) => `function Leave (b: ptr to Buffer)
      ${from} = SetInterruptsTo (${from})
    endFunction`;
  const never =
    "SetInterruptsTo: Interrupts are disabled here, but may never be restored";
  assert.deepEqual(inTake(`${off}\n return 1`, "", leave("b.size")), []);
  assert.deepEqual(inTake(`${off}\n return 1`, "", leave("b.items[1]")), [
    never,
  ]);
  // By way of a local variable, and only on one way out.
  const enter = `old = SetInterruptsTo (DISABLED)
    if items[0] == 0
      size = old
      return 1
    endIf
    old = SetInterruptsTo (old)
    return 0`;
  assert.deepEqual(inTake(enter, "old: int", leave("b.size")), []);
  assert.deepEqual(inTake(enter, "old: int"), [
    "return: Interrupts are still disabled at this 'return'",
  ]);
  const save = `function Enter (place: ptr to int)
      *place = SetInterruptsTo (DISABLED)
      Work ()
    endFunction`;
  assert.deepEqual(inFunction("Work ()", "", save), []);
});

test("an error that is thrown while something is locked", () => {
  assert.deepEqual(
    inTake(`lock.Lock ()
      if size == 0
        throw Empty ()
      endIf
      lock.Unlock ()
      return 1`),
    ["Empty: 'lock' is still locked at this 'throw'"]
  );
  assert.deepEqual(
    inTake(`try
        lock.Lock ()
        if size == 0
          throw Empty ()
        endIf
        lock.Unlock ()
      catch Empty ():
        lock.Unlock ()
        return 0
      endTry
      return 1`),
    []
  );
});

test("an object or array that is never created", () => {
  const without = (field) => INIT.replace(new RegExp(`${field} = new.*`), "");
  const take = (body) => `method Take () returns int\n ${body}\n endMethod`;
  const found = (field, body) =>
    warnings(
      files("function main ()\n endFunction", take(body), without(field))
    );
  const [{ at, message, more, links }] = found("items", "return items[2]");
  assert.equal(
    `${at}: ${message}`,
    "items: Nothing in this package creates 'items' with 'new'"
  );
  assert.match(more, /'items = new array of int { ... }'$/);
  assert.deepEqual(links, ["items: It is declared here"]);
  // To take the address of an object does not create it, or use it.
  assert.deepEqual(
    found("lock", "full.Signal (& lock)\n return 1").map((w) => w.at),
    ["lock", "full.Signal"]
  );
  assert.deepEqual(
    found("full", "return 1").map((w) => w.at),
    []
  );
  // This sets the size of an array without "new", as the course does.
  assert.deepEqual(
    found("items", "*((& items) asPtrTo int) = 10\n return items[2]"),
    []
  );
  // The rest of a method that is not finished counts too.
  const unfinished = `FatalError ("Unimplemented method")
    items = new array of int {10 of 0}
    return 1`;
  const other = "function f (b: ptr to Buffer)\n b.items[1] = 2\n endFunction";
  assert.deepEqual(
    warnings(
      files(
        `${other}\n function main ()\n endFunction`,
        take(unfinished),
        without("items")
      )
    ),
    []
  );
});

test("a variable that is used before it has a value", () => {
  const name = "it: Item";
  assert.deepEqual(inFunction("it.Touch ()\n it = new Item", name), [
    "it: 'it' is used before it is created with 'new'",
  ]);
  // A field of an object without "new" works, and so does a copy.
  assert.deepEqual(inFunction("it.count = 1\n p.next = & it", name), []);
  assert.deepEqual(
    inFunction("if n > 0\n it = new Item\n endIf\n it.Touch ()", name),
    []
  );
  assert.deepEqual(
    inFunction(
      "while n > 0\n if q\n q.Touch ()\n endIf\n q = p\n n = n - 1\n endWhile",
      "q: ptr to Item"
    ),
    []
  );
  assert.deepEqual(
    inFunction("q.Touch ()\n g ()", "q: ptr to Item\n g: ptr to function ()"),
    [
      "q: 'q' has no value yet, so it is null",
      "g: 'g' has no value yet, so it is null",
    ]
  );
});

test("a pointer that is certainly null", () => {
  const isNull = (name) => `${name}: '${name}' is null here`;
  const cases = [
    ["if p == null\n p.count = 1\n endIf", [isNull("p")]],
    ["if p != null && p.count == 1\n Work ()\n endIf", []],
    ["if p != null || p.count == 1\n Work ()\n endIf", [isNull("p")]],
    ["if ! p\n return\n endIf\n p.count = 1", []],
    ["while p\n p = p.next\n endWhile\n p.count = 1", [isNull("p")]],
    ["while p && p.count > 0\n p = p.next\n endWhile\n p.count = 1", []],
    ["p.next = null\n p.next.count = 1", [isNull("p.next")]],
    // A call can change a field, but not a variable of this function.
    ["p.next = null\n p.Touch ()\n p.next.count = 1", []],
    ["p = null\n Work ()\n p.count = 1", [isNull("p")]],
    // The check cannot find anything else.
    ["p = & it\n if p == null\n p.count = 1\n endIf", []],
    ["p = null\n if ! p\n p = & it\n endIf\n p.count = 1", []],
    ["p = null\n if p\n p = & it\n endIf\n p.count = 1", [isNull("p")]],
    [
      "try\n p = null\n g ()\n p = & it\n catch Empty ():\n endTry\n p.count = 1",
      [],
    ],
  ];
  const variables = "it: Item = new Item\n g: ptr to function () = Work";
  for (const [body, found] of cases) {
    const all = `it.Touch ()\n g ()\n ${String(body)}`;
    assert.deepEqual(inFunction(all, variables), found, all);
  }
});

test("a field that another package can set", () => {
  const texts = files(
    "",
    "method Take () returns int\n return items[2]\n endMethod",
    "method Init ()\n endMethod\n method Clear ()\n endMethod"
  );
  texts["T.k"] = texts["T.k"].replace("next = null", "next.count = 1");
  const inLibrary = {
    ...texts,
    "T.h": HEADER.replace("functions\n    main ()", ""),
  };
  const inProgram = {
    ...texts,
    "T.k": texts["T.k"].replace(
      "code T",
      "code T\n function main ()\n endFunction"
    ),
  };
  const both = [
    "'next' may be null: nothing in this package gives it a value",
    "Nothing in this package creates 'items' with 'new'",
  ];
  const found = (all, ...nextToIt) =>
    warnings(all, () => nextToIt).map(({ message }) => message);
  assert.deepEqual(found(inProgram), both);
  const use = "header Main\n uses T\n endHeader";
  assert.deepEqual(found(inLibrary, use), both);
  assert.deepEqual(found(inLibrary, use, "b.next == null"), both);
  assert.deepEqual(found(inLibrary, use, "b.items = c"), [both[0]]);
  assert.deepEqual(found(inLibrary, use, "Set (& b.next)"), [both[1]]);
  // Whatever uses it is somewhere else.
  assert.deepEqual(found(inLibrary, "b.items == c"), []);
});

test("a pointer in an array", () => {
  const variables = `t: array [3] of ptr to Item = new array of ptr to Item {3 of p}
    h: int = 1
    i: int = 2`;
  const isNull = ["t[h].next: 't[h].next' is null here"];
  const cases = [
    ["t[h].next = null\n t[h].next.count = 1", isNull],
    ["t[h].next = null\n t[h] = p\n t[h].next.count = 1", []],
    ["t[h].next = null\n t[i] = p\n t[h].next.count = 1", []],
    [
      "t[h].next.count = 1\n t[h] = p\n if t[h].next == null\n i = 1\n endIf",
      [],
    ],
    // Another array.
    ["t[h].next = null\n numbers[h] = 1\n t[h].next.count = 1", isNull],
  ];
  const numbers = "\n numbers: array [3] of int = new array of int {3 of 0}";
  for (const [body, found] of cases) {
    const use = "\n p.count = numbers[0] + i";
    assert.deepEqual(inFunction(body + use, variables + numbers), found, body);
  }
});

test("a pointer that is checked after it was used", () => {
  const late = ["p: 'p' is only checked for null after it was used"];
  const use = "p.count = 1";
  const check = "if p == null\n Work ()\n endIf";
  assert.deepEqual(inFunction(`${use}\n ${check}`), late);
  assert.deepEqual(inFunction(`${check}\n ${use}`), []);
  assert.deepEqual(inFunction(`${use}\n p = p.next\n ${check}`), []);
  // Only one of the ways to the check uses it.
  assert.deepEqual(inFunction(`if n == 0\n ${use}\n endIf\n ${check}`), []);
});

test("an index outside of the array", () => {
  const loop = (range, body) => `for i = ${range}\n ${body}\n endFor`;
  const get = "n = n + a[i]";
  const cases = [
    [
      loop("0 to 3", get),
      "i: The index can get to 3, but 'a' only has elements 0 to 2",
    ],
    [loop("0 to 2", get)],
    [
      loop("0 to 4 by 3", "n = n + a[i-1]"),
      "i-1: The index can get to -1, but 'a' only has elements 0 to 2",
    ],
    [
      loop("0 to 5 by 3", get),
      "i: The index can get to 3, but 'a' only has elements 0 to 2",
    ],
    [loop("0 to 4 by 2", "n = n + a[i/2]")],
    [
      loop("n to 3", get),
      "i: The index can get to 3, but 'a' only has elements 0 to 2",
    ],
    // Something in the loop can keep the index in the array.
    [loop("0 to 3", `if i < 3\n ${get}\n endIf`)],
    [loop("0 to 3", `if i == 3\n break\n endIf\n ${get}`)],
    [loop("0 to 3", `i = i / 2\n ${get}`)],
    [
      loop("0 to 3", `if n == 7\n ${get}\n endIf`),
      "i: The index can get to 3, but 'a' only has elements 0 to 2",
    ],
    [`${loop("0 to 3", "Work ()")}\n i = 0\n ${get}`],
    [loop("0 to 3", `isIn = i < 3\n if isIn\n ${get}\n endIf`)],
    // A loop in it may not run for each of its values.
    [loop("0 to 3", `for j = i to 2\n ${get}\n endFor`)],
    [loop("0 to 3", `for j = 0 to i - 1\n n = n + a[i-1]\n endFor`)],
    [
      loop("0 to 3", `for j = 0 to 9\n ${get}\n endFor`),
      "i: The index can get to 3, but 'a' only has elements 0 to 2",
    ],
    [
      loop("0 to 3", `for j = 0 to i\n Work ()\n endFor\n ${get}`),
      "i: The index can get to 3, but 'a' only has elements 0 to 2",
    ],
    ["n = a[2]"],
    ["n = a[3]", "3: 'a' has no element 3, only 0 to 2"],
    [
      loop("0 to s arraySize", "s[i] = 'x'"),
      "i: The index can get to s arraySize, but 's' only has elements 0 to s arraySize - 1",
    ],
    [loop("0 to s arraySize - 1", "s[i] = 'x'")],
    [
      loop("0 to s arraySize - 1", "s[i+1] = 'x'"),
      "i+1: The index can get to s arraySize, but 's' only has elements 0 to s arraySize - 1",
    ],
  ];
  const variables = `i, j: int = 0
    isIn: bool = false
    a: array [3] of int = new array of int {3 of 1}
    s: ptr to array of char = "abc"`;
  for (const [body, ...expected] of cases) {
    const found = inFunction(
      `${body}\n p.count = n + i + j + a[0] + s[0]\n g (isIn)`,
      variables,
      "function g (b: bool)\n endFunction"
    );
    assert.deepEqual(found, expected, body);
  }
});

test("a long function with many variables takes no long time", () => {
  const names = Array.from({ length: 50 }, (_, i) => `v${i}`);
  const lines = Array.from({ length: 1000 }, (_, i) => {
    const [to, from] = [names[(i * i) % 47], names[(i * 7) % 50]];
    return `${to} = ${from} + 1\n if ${to} > 1\n n = n + 1\n endIf`;
  });
  const start = performance.now();
  inFunction(
    `for i = 0 to 9\n v0 = i\n ${lines.join("\n")}\n endFor
    p.count = n${names.map((name) => ` + ${name}`).join("")}`,
    `i, ${names.join(", ")}: int = 0`
  );
  assert.ok(performance.now() - start < 1000);
});

test("a loop that never runs or never ends", () => {
  const never = "Once it starts, this loop may never end";
  const cases = [
    [
      "for i = 9 to 0\n Work ()\n endFor",
      "for: This loop never runs, because 9 is more than 0",
    ],
    ["for i = 0 to -1\n Work ()\n endFor"],
    ["for i = 0 to -1\n q = null\n q.Touch ()\n endFor"],
    ["while i < n\n Work ()\n endWhile", `while: ${never}`],
    ["do\n Work ()\n until i > n", `do: ${never}`],
    ["while i < n\n if n == 3\n i = i + 1\n endIf\n endWhile"],
    ["while i < n\n for i = 1 to 3\n Work ()\n endFor\n endWhile"],
    ["while i < n\n if p.count == 1\n break\n endIf\n endWhile"],
    ["while i < n\n if p.count == 1\n return\n endIf\n endWhile"],
    ['while i < n\n FatalError ("")\n endWhile'],
    ["while i < n\n if p.count == 1\n Sys_Exit (0)\n endIf\n endWhile"],
    ["while i < n\n Next (p)\n endWhile"],
    ["while i < n\n p.Touch ()\n endWhile", `while: ${never}`],
    // What another package runs can throw an error too.
    ["try\n while i < n\n Work ()\n endWhile\n catch Empty ():\n endTry"],
    // Another thread can change it.
    ["while p.count < n\n Work ()\n endWhile"],
    ["while true\n Work ()\n endWhile"],
  ];
  for (const [body, ...expected] of cases) {
    const after = /true/.test(body) ? "" : "p.count = i";
    assert.deepEqual(
      inFunction(
        `q = p.next\n i = 1\n ${body}\n ${after}`,
        "i: int\n q: ptr to Item",
        `function Next (q: ptr to Item)
          Check (q)
        endFunction
        function Check (q: ptr to Item)
          if ! q
            throw Empty ()
          endIf
        endFunction`
      ),
      expected,
      body
    );
  }
});

test("a comparison with a string", () => {
  const variables = 's: ptr to array of char = "a"';
  const warning =
    "This compares where the strings are in memory, not their characters";
  const compare = (what) =>
    inFunction(`if ${what}\n Work ()\n endIf`, variables);
  assert.deepEqual(compare('s == "abc"'), [`s == "abc": ${warning}`]);
  assert.deepEqual(compare("s == null"), []);
  assert.deepEqual(compare('StrEqual (s, "abc")'), []);
});

test("a pointer to a variable that is gone", () => {
  const get = (value) =>
    inFunction(
      "Work ()",
      "",
      `function Get (q: ptr to Item) returns ptr to Item
        var it: Item = new Item
        it.Touch ()
        return ${value}
      endFunction`
    );
  const gone = "'it' is gone after this 'return', so the pointer is of no use";
  assert.deepEqual(get("& it"), [`it: ${gone}`]);
  assert.deepEqual(get("it.next"), []);
  assert.deepEqual(get("& (*q)"), []);
});

test("a change to a parameter that is lost", () => {
  const lost = "n: Nothing uses this new value of 'n'";
  assert.deepEqual(inFunction("n = n + 1"), [lost]);
  assert.deepEqual(inFunction("n = 1\n p.count = n"), []);
  assert.deepEqual(inFunction("p.count = n\n n = 1"), [lost]);
  // The compiler does not let the result of a call go.
  assert.deepEqual(inFunction("n = SetInterruptsTo (n)"), []);
  // The next turn of the loop reads it.
  assert.deepEqual(
    inFunction("while p\n p.count = n\n n = n + 1\n p = p.next\n endWhile"),
    []
  );
});

test("variables that do not fit on the stack of a thread", () => {
  const variables = (n) =>
    `i: int = 0\n a: array [${n}] of char = new array of char {${n} of ' '}`;
  const use = "p.count = i + a[0]";
  // The array is made next to the variable, so it is there twice.
  assert.deepEqual(inFunction(use, variables(1900)), []);
  const [found, ...more] = inFunction(use, variables(2100));
  assert.match(found, /^a: This needs 42\d\d bytes of the stack/);
  assert.deepEqual(more, []);
  // An object without values is made in the variable.
  const large = `class Large
      superclass Object
      fields
        data: array [600] of int
    endClass`;
  const object = (value) =>
    inFunction("o.data[0] = 1", `o: Large = new Large ${value}`, large);
  assert.deepEqual(object(""), []);
  assert.match(
    object("{ data = new array of int { 600 of 0 } }")[0],
    /^o: This needs 48\d\d bytes/
  );
  // "main" runs on another stack.
  const main = `function main ()
      Fill ()
    endFunction
    function Fill ()
      var ${variables(2100)}
      a[i] = 'x'
    endFunction`;
  const take = "method Take () returns int\n return 1\n endMethod";
  assert.deepEqual(warnings(files(main, take)), []);
});

test("errors in the package hide the warnings, but unused variables do not", () => {
  const count = (more, variable) => {
    const texts = files(
      `function main ()
        var it: Item ${variable}
        it.Touch ()
        ${more}
      endFunction`,
      "method Take () returns int\n return 1\n endMethod"
    );
    const analysis = new Analysis({
      packageName: "T",
      unsafe: true,
      readFile: (name) => texts[name],
    });
    return runtimeWarnings(analysis).length;
  };
  assert.equal(count("", ""), 1);
  assert.equal(count("", "\n unused: int"), 1);
  assert.equal(count("it.count = true", ""), 0);
  assert.equal(count("it.", ""), 0);
});
