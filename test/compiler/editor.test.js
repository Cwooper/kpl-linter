// What the port does for the editor and the compiler does not: it goes on after
// an error, survives any size of input, and knows where tokens end.

const assert = require("node:assert/strict");
const test = require("node:test");
const { Analysis } = require("../../out/parsers/kpl/analysis");
const { compile } = require("../../out/parsers/kpl/compiler/compiler");
const { tokenize } = require("../../out/parsers/kpl/compiler/lexer");
const { diagnosticsOf } = require("../../out/parsers/kpl/diagnostics");
const { allCases } = require("./cases");

const INCOMPLETE = /^This package could not be checked completely/;

function pack(header, code) {
  return {
    "T.h": `header T\n${header}\nendHeader\n`,
    "T.k": `code T\n${code}\nendCode\n`,
  };
}

/** Each error as "file:line text: message", with the text under it. */
function shown(files) {
  const analysis = new Analysis({
    packageName: "T",
    unsafe: false,
    readFile: (name) => files[name],
  });
  return diagnosticsOf(analysis).map(({ span, message }) => {
    const text = files[span.file];
    const line = text.slice(0, span.start).split("\n").length;
    const at = text.slice(span.start, span.end);
    return `${span.file}:${line} ${at}: ${message}`;
  });
}

function messages(files) {
  return shown(files).map((line) => line.replace(/^.*?: /, ""));
}

const repeat = (n, text) => Array.from({ length: n }, (_, i) => text(i));

test("lists of thousands are checked to the end", () => {
  const n = 20000;
  const last = (i, wrong, right) => (i === n - 1 ? wrong : right);
  const lists = {
    statements: pack(
      "",
      `function f (i: int)
        ${repeat(n, (i) => `f (${last(i, "true", "1")})`).join("\n")}
        endFunction`
    ),
    functions: pack(
      "",
      repeat(
        n,
        (i) => `function f${i} () returns int
          return ${last(i, "true", "1")}
          endFunction`
      ).join("\n")
    ),
    constants: pack(
      `const
        ${repeat(n, (i) => `C${i} = ${i}`).join("\n")}
      var
        ${repeat(n, (i) => `v${i}: int = ${last(i, "true", `C${i}`)}`).join(
          "\n"
        )}`,
      ""
    ),
    values: pack(
      `var a: array [${n}] of int = new array of int
        {${repeat(n, (i) => last(i, "true", "1")).join(", ")}}`,
      ""
    ),
    parameters: pack(
      "",
      `function f (${repeat(n, (i) => `p${i}: int`).join(", ")})
          f (${repeat(n, (i) => last(i, "true", "1")).join(", ")})
        endFunction`
    ),
    "type arguments": pack(
      "",
      `function f (g: ptr to function (${repeat(n, () => "int").join(", ")}))
          g (${repeat(n, (i) => last(i, "true", "1")).join(", ")})
        endFunction`
    ),
    "a substituted type": pack(
      `class Object
      endClass
      class C [T: anyType]
        superclass Object
        methods
          m (${repeat(n, (i) => `p${i}: int`).join(", ")}, last: ptr to T)
      endClass
      class D
        superclass C [int]
      endClass`,
      `behavior C
        method m (${repeat(n, (i) => `p${i}: int`).join(", ")}, last: ptr to T)
        endMethod
      endBehavior
      function f (d: ptr to D)
          d.m (${repeat(n, (i) => last(i, "true", "1")).join(", ")}, null)
        endFunction`
    ),
  };
  for (const [name, files] of Object.entries(lists)) {
    const found = shown(files);
    assert.equal(found.length, 1, name);
    assert.match(found[0], /^T\.[hk]:\d+ true: .*'int'.*'bool'/, name);
  }
  // This one comes from the last of the checks.
  const functions = repeat(
    n,
    (i) => `function f${i} () returns int
      ${last(i, "", "return 1")}
      endFunction`
  );
  const [found, ...more] = shown(pack("", functions.join("\n")));
  assert.match(found, new RegExp(`^T.k:\\d+ f${n - 1}: `));
  assert.deepEqual(more, []);
});

test("a program that is nested too deeply does not look correct", () => {
  const n = 20000;
  const sum = `x = 1${" + x".repeat(n)}`;
  const code = (body) => `function f (x: int)\n${body}\nx = true\nendFunction`;
  const deep = {
    parentheses: pack("", code(`x = ${"(".repeat(n)}1${")".repeat(n)}`)),
    sum: pack("", code(sum)),
    // Nothing after it is known, so there is no class to be found.
    type: pack(
      `type P = ${"ptr to ".repeat(n)}int\nclass C\nendClass`,
      "function f (c: ptr to C)\nendFunction"
    ),
  };
  for (const [name, files] of Object.entries(deep)) {
    const found = messages(files);
    assert.equal(found.length, 1, name);
    assert.match(found[0], INCOMPLETE, name);
  }
  // Only what is found before that is certain.
  const both = pack("", code(`var y: Nope\n${sum}`));
  assert.deepEqual(messages(both), ["There is no type 'Nope'"]);
});

/** Each of two interfaces extends both of the level before. */
function diamonds(levels, body) {
  const level = (i) => (name) =>
    `interface ${name}${i}
    ${i > 0 ? `extends A${i - 1}, B${i - 1}` : body}
    endInterface`;
  const interfaces = repeat(levels, (i) => ["A", "B"].map(level(i)));
  return pack(
    `interface Other\nendInterface\n${interfaces.flat().join("\n")}`,
    `function f (a: ptr to A${levels - 1}, other: ptr to Other)
        other = a
      endFunction`
  );
}

test("many ways to inherit from an interface do not take forever", () => {
  const start = performance.now();
  const [found, ...more] = shown(diamonds(60, ""));
  assert.match(found, /^T.k:3 a: .*'ptr to Other'.*'ptr to A59'/);
  assert.deepEqual(more, []);
  // A copy of the message for each way would not fit in memory.
  const [incomplete] = messages(diamonds(60, "messages m ()"));
  assert.match(incomplete, INCOMPLETE);
  assert.ok(performance.now() - start < 2000);
});

test("a binary file does not take all memory", () => {
  const files = pack("", "\0".repeat(100000));
  const options = { packageName: "T", unsafe: false };
  const readFile = (name) => files[name];
  const { reports } = compile({ ...options, readFile, keepGoing: true });
  assert.equal(reports.length, 1000);
  assert.equal(compile({ ...options, readFile }).reports.length, 100000);
});

/** The places in T.k with an error, for one of the recorded cases. */
function placesIn(name) {
  const { files } = allCases().find((c) => c.name === name);
  return shown(files)
    .filter((line) => line.startsWith("T.k"))
    .map((line) => line.split(": ")[0]);
}

test("errors are found past the bugs of the compiler", () => {
  // It crashes at the first use of a field, in line 6.
  assert.deepEqual(placesIn("type-parameter-in-record.txt"), [
    "T.k:7 first",
    "T.k:8 third",
    "T.k:10 true",
    "T.k:11 true",
    "T.k:16 n",
  ]);
  // It stops with an internal error, without a place, instead of the first.
  assert.deepEqual(placesIn("type-parameter-not-subtype.txt"), [
    "T.k:4 first",
    "T.k:7 true",
  ]);
});

test("a character without its closing quote ends with the line", () => {
  for (const [constant, message] of [
    ["'", "This character has no closing quote"],
    ["'\\", "Missing a character after '\\'"],
    ["'\\x", "Missing two hex digits after '\\x'"],
    ["'\\x4", "Missing two hex digits after '\\x'"],
  ]) {
    const line = `x = ${constant}`;
    const files = pack("", `function f ()\n${line}\nfoo\nendFunction`);
    const [first, second, ...more] = shown(files);
    assert.equal(first, `T.k:3 ${constant}: ${message}`);
    assert.equal(tokenize("T.k", `${constant}\nfoo`)[0].end, constant.length);
    // The next line has a mistake of its own.
    assert.match(second, /^T.k:4 foo: /);
    assert.deepEqual(more, []);
  }
});

test("only names, keywords, and constants have a value", () => {
  const values = (text) => tokenize("T.k", text).map(({ value }) => value);
  assert.deepEqual(values("foo ( if )"), ["foo", null, "if", null]);
  assert.deepEqual(values("( 1"), [null, 1]);
});
