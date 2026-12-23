const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const { Analysis: Assembly } = require("../out/parsers/blitz/analysis");
const { signatureAt: operandsAt } = require("../out/parsers/blitz/features");
const { Analysis } = require("../out/parsers/kpl/analysis");
const { completionsAt } = require("../out/parsers/kpl/completion");
const { signatureAt } = require("../out/parsers/kpl/signature");

const ZOO = {};
for (const name of fs.readdirSync(path.join(__dirname, "fixtures"))) {
  const file = path.join(__dirname, "fixtures", name);
  ZOO[name] = fs.readFileSync(file, "utf8");
}

/** Each signature, the best one first, with the current parameter in "<>". */
function shown(help) {
  if (!help) {
    return undefined;
  }
  const labels = help.signatures.map(({ label, parameters, active }) => {
    const { start, end } = parameters[active] ?? {};
    return start === undefined
      ? label
      : `${label.slice(0, start)}<${label.slice(start, end)}>${label.slice(
          end
        )}`;
  });
  return [labels[help.best], ...labels.filter((_, i) => i !== help.best)].join(
    " | "
  );
}

/** Asks about the "|" in one of the files. */
function askIn(files, file, ask) {
  const offset = files[file].indexOf("|");
  assert.ok(offset >= 0);
  const texts = { ...files, [file]: files[file].replace("|", "") };
  const analysis = new Analysis({
    packageName: "Zoo",
    unsafe: false,
    readFile: (name) => texts[name],
  });
  return ask(analysis, file, offset);
}

const helpIn = (files, file = "Zoo.k") => askIn(files, file, signatureAt);

/** The hint at the "|" in statements that start the function "main". */
function hint(statements, header = ZOO["Zoo.h"]) {
  const first = "a = a.init (4)";
  assert.ok(ZOO["Zoo.k"].includes(first));
  return helpIn({
    ...ZOO,
    "Zoo.h": header,
    "Zoo.k": ZOO["Zoo.k"].replace(first, `${statements}\n      ${first}`),
  });
}

const COUNT = "countLegs (<first: ptr to Animal>) returns int";
const INIT = "init (<n: int>) returns ptr to Animal";

test("the call that is being written is shown, however little there is", () => {
  const cases = [
    ["total = countLegs (|", COUNT],
    ["total = countLegs (|)", COUNT],
    ["if countLegs (|", COUNT],
    ["total = 5 + countLegs (a.next|", COUNT],
    ["a = a.init (|", INIT],
    ["a.next.next = a.next.init (3 * (4 + |", INIT],
    ["(alloc Animal).init (|", INIT],
    ["cages [countLegs (a)].animal.init (|", INIT],
    ["a.init (cages [|", INIT],
    ["a.feed (|", "feed ()"],
    ["throw ZooFull (|", "ZooFull (<count: int>)"],
    ["try\n catch ZooFull (|", "ZooFull (<count: int>)"],
    ["total = charToInt (|", "charToInt (<c: char>) returns int"],
    // The one inside, and then the one around it.
    ["a.init (countLegs (|", COUNT],
    ["a.init (countLegs (a), |", "init (n: int) returns ptr to Animal"],
    ["a.init (countLegs (a) + |", INIT],
    // Only one of the two is in the text.
    ['a.init ("(, )" + |', INIT],
    ["a.init (',' + |", INIT],
    ["a.init (-- one, (two\n |", INIT],
    ["a.init (/* , */ |", INIT],
    ["a.init (\n\n  5\n    + |", INIT],
  ];
  for (const [statements, expected] of cases) {
    assert.equal(shown(hint(statements)), expected, statements);
  }
});

test("there is no hint where no arguments are written", () => {
  for (const statements of [
    ...["countLegs|", "countLegs (a)|", "total = (|", "cages [|"],
    ...["nothing (|", "a.nothing (|", "nothing.init (|"],
    ...["a.init (4 -- |", "a.init (/* | */ 4)", "a.init (4)\n |"],
    // The next statement makes clear that the ")" is missing.
    ...["a.init (4\n total = |", "a.init (4\n a|", "a.init (4\n if |"],
    ...["a.init (4\n total = (|", "a at: 1 put: 'x'\n |"],
  ]) {
    assert.equal(shown(hint(statements)), undefined, statements);
  }
  const inFile = (from, to, file) => {
    assert.ok(ZOO[file].includes(from));
    const files = { ...ZOO, [file]: ZOO[file].replace(from, to) };
    return shown(helpIn(files, file));
  };
  assert.equal(
    inFile("MAX_ANIMALS = 10", "MAX_ANIMALS = charToInt (|", "Zoo.h"),
    "charToInt (<c: char>) returns int"
  );
  assert.equal(inFile("countLegs (first", "countLegs (|", "Zoo.k"), undefined);
  assert.equal(inFile("put: (food", "put: (|", "Zoo.k"), undefined);
  assert.equal(inFile("init (n", "init (|", "Zoo.h"), undefined);
  assert.equal(inFile("ZooFull (count", "ZooFull (|", "Zoo.h"), undefined);
});

test("the words of a keyword method count as its arguments", () => {
  const header = ZOO["Zoo.h"].replace(
    "feed ()",
    "feed () returns int\n at: (place: int) returns int\n look ()"
  );
  const AT = "at: (<place: int>)";
  const PUT = "at: (place: int) put: (<food: char>)";
  for (const [statements, expected] of [
    ["a at: |", `${AT} returns int | ${AT} put: (food: char)`],
    ["a at: 1|", `${AT} returns int | ${AT} put: (food: char)`],
    ["a at: | put: 'x'", `${AT} put: (food: char) | ${AT} returns int`],
    ["a at: 1 put: |", PUT],
    ["a at: countLegs (a) put: |", PUT],
    ["a at: countLegs (|", COUNT],
    ["(a) at: 1\n put: |", PUT],
    ["total = a.init (a.next at: 1 + 2 put: |", PUT],
  ]) {
    assert.equal(shown(hint(statements, header)), expected, statements);
  }
  assert.equal(shown(hint("switch 1\n case total: |")), undefined);
});

test("calls in a closure are apart from those around it", () => {
  const code = (body) => `a.init (function (x: int) ${body}`;
  assert.equal(shown(hint(code("countLegs (|"))), COUNT);
  assert.equal(shown(hint(code("total = 1 |"))), undefined);
  assert.equal(shown(hint(code("var y: int\n total = 1 endFunction |"))), INIT);
  assert.equal(shown(hint("a.init (function (x: |")), undefined);
});

test("a pointer to a function shows the types of its parameters", () => {
  const header = ZOO["Zoo.h"]
    .replace("type\n", "type\n Visitor = ptr to function (int, char)\n")
    .replace("legs: int", "legs: int\n visit: Visitor");
  const files = {
    ...ZOO,
    "Zoo.h": header,
    "Zoo.k": ZOO["Zoo.k"].replace("legs = n", "visit (n, |"),
  };
  assert.equal(shown(helpIn(files)), "visit: ptr to function (int, <char>)");
});

test("the type parameters of a class are replaced by its arguments", () => {
  const list = `class List [T: Object]
      superclass Object
      fields
        x: ptr to T
      methods
        add (p: ptr to T, n: int)
    endClass
    class Animal`;
  const header = ZOO["Zoo.h"]
    .replace("class Animal", list)
    .replace("animal: ptr to Animal", "animal: ptr to List [Animal]");
  assert.equal(
    shown(hint("cages [1].animal.add (|", header)),
    "add (<p: ptr to Animal>, n: int)"
  );
  assert.equal(
    shown(hint("cages [1].animal = new List [Animal] { |", header)),
    "List [Animal] { <x: ptr to Animal> }"
  );
});

test("the values of a constructor are shown like arguments", () => {
  const cage = (values) => shown(hint(`cages [1] = new Cage { ${values}`));
  const [NUMBER, ANIMAL] = [
    "Cage { <number: int>, animal: ptr to Animal }",
    "Cage { number: int, <animal: ptr to Animal> }",
  ];
  assert.equal(cage("|"), NUMBER);
  assert.equal(cage("animal = |"), ANIMAL);
  assert.equal(cage("animal = null, |"), NUMBER);
  assert.equal(cage("number = 5, |"), ANIMAL);
  assert.equal(cage("number = countLegs (|"), COUNT);
  const array = (values) => shown(hint(`x = new array of int { ${values}`));
  const COUNTED = "array of int { <count> of value: int, ... }";
  const VALUE = "array of int { count of <value: int>, ... }";
  assert.equal(array("|"), COUNTED);
  assert.equal(array("5 of |"), VALUE);
  assert.equal(array("5 of 0, |"), COUNTED);
});

test("a function can call itself before it has an end", () => {
  const code = `code Zoo\n function f (n: int)\n if n > 0\n f (|`;
  assert.equal(shown(helpIn({ ...ZOO, "Zoo.k": code })), "f (<n: int>)");
});

test("the comment of the declaration comes with it", () => {
  const { signatures } = hint("a.init (|");
  assert.equal(signatures[0].text, "Sets the number of legs.");
  // From a function further down, which the parser loses here.
  const code = ZOO["Zoo.k"]
    .replace("a = a.init (4)", "helper (|")
    .replace(
      "behavior",
      "function helper (n: int)\n-- Helps.\nendFunction\n$&"
    );
  // Nor can it see past a string that is open.
  const inString = helpIn({ ...ZOO, "Zoo.k": code.replace("(|", '("a, |') });
  assert.equal(shown(inString), "helper (<n: int>)");
  for (const line of ['print ("a)', 'print ("', 'print ("\\n']) {
    const below = code.replace("helper (|", () => `${line}\n helper (|`);
    const help = helpIn({ ...ZOO, "Zoo.k": below });
    assert.equal(shown(help), "helper (<n: int>)", line);
  }
  const help = helpIn({ ...ZOO, "Zoo.k": code });
  assert.equal(shown(help), "helper (<n: int>)");
  assert.equal(help.signatures[0].text, "Helps.");
});

test("a 'for' is known as a statement, up to the end of its line", () => {
  const RANGE = (part) =>
    "for variable = first to last by step".replace(part, `<${part}>`);
  for (const [statements, expected] of [
    ["for |", RANGE("variable")],
    ["for total = |", RANGE("first")],
    ["for total = 1 + 2 to |", RANGE("last")],
    ["for total = 1 to 9 by |", RANGE("step")],
    ["for (total = 1; |", "for (start; <condition>; step)"],
    ["for (total = 1, |", "for (<start>; condition; step)"],
  ]) {
    const help = hint(statements);
    assert.equal(shown(help), expected, statements);
    assert.ok(help.isStatement);
  }
  assert.equal(shown(hint("for total = 1 to 9\n |")), undefined);
  assert.equal(
    shown(hint("for (total = 1; total < 5; total = 6) |")),
    undefined
  );
  assert.equal(shown(hint("for (total = countLegs (|")), COUNT);
  assert.ok(!hint("for total = countLegs (|").isStatement);
});

test("the operands of an instruction are shown in the form that fits", () => {
  const operands = (line) => {
    const before = "\t.text\n";
    const text = `${before}${line.replace("|", "")}\n`;
    const offset = before.length + line.indexOf("|");
    return shown(operandsAt(new Assembly(text), offset));
  };
  const [REGISTER, VALUE] = ["add Ra,<Rb>,Rc", "add Ra,<data16>,Rc"];
  for (const [line, expected] of [
    ["\tadd |", "add <Ra>,Rb,Rc | add <Ra>,data16,Rc"],
    ["\tadd r1,|", `${REGISTER} | ${VALUE}`],
    // Not yet a register, but it will be one.
    ["\tadd r1,r|", `${REGISTER} | ${VALUE}`],
    ["\tadd r1,SIZE|", `${VALUE} | ${REGISTER}`],
    ["\tadd r1,|5,r2", `${VALUE} | ${REGISTER}`],
    ["\tadd r1,5,|", "add Ra,data16,<Rc>"],
    ["\tadd r1,5,r2,|", "add Ra,Rb,Rc | add Ra,data16,Rc"],
    ["main:\tstore r1,[r2+4|]", "store Rc,<[Ra+data16]> | store Rc,<[Ra+Rb]>"],
    ["\tpush r1,|", "push Rc,<[--Ra]>"],
    ['\t.ascii "a, |b"', ".ascii <string>"],
    ["\t.word 1 + |", ".word <expression>"],
    ["\tadd|", undefined],
    ["\tret |", undefined],
    ["\tadd r1,r2,r3 |", undefined],
    ["\tadd r1, ! r2,|", undefined],
    ["SIZE = |", undefined],
    ["|", undefined],
  ]) {
    assert.equal(operands(line), expected, line);
  }
});

/** The heads that are offered in a file, with one piece of it replaced. */
function missingIn(file, from, to, others = {}) {
  const files = { ...ZOO, ...others };
  assert.ok(files[file].includes(from), from);
  files[file] = files[file].replace(from, () => to);
  const { missing } = askIn(files, file, completionsAt);
  return missing.map(({ keyword, head, end }) =>
    [keyword + head, end].join(" ").trim()
  );
}

test("a method that is still to be written is offered in its behavior", () => {
  const at = `method at: (place: int) put: (food: char)
        legs = legs + place
      endMethod`;
  const feed = `method feed ()
        legs = legs + 1
      endMethod`;
  const offered = (from, to) => missingIn("Zoo.k", from, to);
  assert.deepEqual(offered(feed, "|"), ["method feed () endMethod"]);
  assert.deepEqual(offered(feed, "method fe|"), ["feed () endMethod"]);
  // The rest of the methods are there, though the parser does not see them.
  assert.deepEqual(offered(at, "method |"), [
    "at: (place: int) put: (food: char) endMethod",
  ]);
  assert.deepEqual(offered(feed, `${feed}\n |`), []);
  assert.deepEqual(offered(feed, "function |"), []);
  assert.deepEqual(offered(feed, "method feed ()\n |\n endMethod"), []);
  assert.deepEqual(offered("endBehavior", "endBehavior\n |"), []);
});

test("a function that is still to be written is offered between others", () => {
  const header = ZOO["Zoo.h"].replace(
    "main ()",
    `main ()
    external leave ()
    enter (cages: array [MAX_ANIMALS]  -- All of them
           of Cage) returns ptr to
             Cage`
  );
  const offered = (from, to) =>
    missingIn("Zoo.k", from, to, { "Zoo.h": header });
  // With the name of the constant and not with its value.
  const head = "enter (cages: array [MAX_ANIMALS] of Cage) returns ptr to Cage";
  const between = "\n\n  function countLegs";
  assert.deepEqual(offered(between, `\n |${between}`), [
    `function ${head} endFunction`,
  ]);
  assert.deepEqual(offered(between, `\n function en|${between}`), [
    `${head} endFunction`,
  ]);
  assert.deepEqual(offered(between, ` |${between}`), []);
  assert.deepEqual(offered("total = ", "\n |\n total = "), []);
});

test("a class is offered what its interfaces ask for", () => {
  const header = ZOO["Zoo.h"].replace(
    "class Animal",
    `interface Eater [T: anyType]
        messages
          feed ()
          eat (food: ptr to T) returns int
      endInterface
      class Animal implements Eater [Cage]`
  );
  const offered = (from, to) =>
    missingIn("Zoo.h", from, to, { "Zoo.h": header });
  assert.deepEqual(offered("feed ()\n  endClass", "feed ()\n |\n  endClass"), [
    "eat (food: ptr to Cage) returns int",
  ]);
  assert.deepEqual(offered("legs: int", "legs: int\n |"), []);
});

test("a call that is not finished does not spoil the next function", () => {
  const code = ZOO["Zoo.k"].replace("a = a.init (4)", "a = a.init (");
  const later = (to) =>
    code.replace("sum = sum +", () => `first.init (${to}\n sum = sum +`);
  const help = helpIn({ ...ZOO, "Zoo.k": later("countLegs (first), |") });
  assert.equal(shown(help), "init (n: int) returns ptr to Animal");
  assert.equal(help.signatures[0].text, "Sets the number of legs.");
  const offered = askIn(
    { ...ZOO, "Zoo.k": later("first.|") },
    ...["Zoo.k", completionsAt]
  );
  assert.ok(offered.names.some(({ name }) => name === "legs"));
  const locals = askIn(
    { ...ZOO, "Zoo.k": later("|") },
    ...["Zoo.k", completionsAt]
  );
  assert.ok(locals.names.some(({ name }) => name === "sum"));
});

test("functions below a line that is not finished are still offered", () => {
  const code = ZOO["Zoo.k"]
    .replace("a = a.init (4)", "total = 5 + (|")
    .replace(
      "behavior",
      "function helper () returns ptr to\n Animal\nendFunction\n$&"
    );
  const { names } = askIn({ ...ZOO, "Zoo.k": code }, "Zoo.k", completionsAt);
  assert.ok(names.some(({ name }) => name === "helper"));
});
