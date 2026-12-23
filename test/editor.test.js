const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const KPL = "../out/parsers/kpl";
const { Analysis } = require(`${KPL}/analysis`);
const { blockPartsAt } = require(`${KPL}/blockParts`);
const { optionsFromMakefile } = require(`${KPL}/buildOptions`);
const { completionsAt } = require(`${KPL}/completion`);
const { diagnosticsOf } = require(`${KPL}/diagnostics`);
const { definitionAt, hoverAt, outlineOf } = require(`${KPL}/features`);
const { parameterNamesIn } = require(`${KPL}/parameterNames`);
const { signatureAt } = require(`${KPL}/signature`);
const { SourceText } = require("../out/parsers/shared/sourceText");
const { classifyNames } = require(`${KPL}/semanticTokens`);
const { SourceTokens } = require(`${KPL}/sourceTokens`);
const { syntaxWording } = require(`${KPL}/syntaxWording`);
const { closestName } = require("../out/parsers/shared/spelling");
const { allCases } = require("./compiler/cases");
const { mutateCase } = require("./compiler/mutate");

const ZOO = {};
for (const name of fs.readdirSync(path.join(__dirname, "fixtures"))) {
  const file = path.join(__dirname, "fixtures", name);
  ZOO[name] = fs.readFileSync(file, "utf8");
}

/** The zoo with one piece of a file replaced. */
function edited(file, from, to) {
  assert.ok(ZOO[file].includes(from), `${file} has "${from}"`);
  return { ...ZOO, [file]: ZOO[file].replace(from, () => to) };
}

function analyze(files, unsafe = false) {
  return new Analysis({
    packageName: "Zoo",
    unsafe,
    readFile: (name) => files[name],
  });
}

/** Each error as [text under it, ...lines of the message]. */
function errors(files, unsafe) {
  return diagnosticsOf(analyze(files, unsafe)).map(({ span, message }) => [
    files[span.file].slice(span.start, span.end),
    ...message.split("\n"),
  ]);
}

/** Calls "ask" where the "|" is in "marked", a piece of a file. */
function at(file, marked, ask) {
  const offset =
    ZOO[file].indexOf(marked.replace("|", "")) + marked.indexOf("|");
  return ask(analyze(ZOO), file, offset);
}

/** The names offered at the "|" in one of the files. */
function offered(file, files) {
  const text = files[file].replace("|", "");
  const analysis = analyze({ ...files, [file]: text });
  const offset = files[file].indexOf("|");
  const { context, names } = completionsAt(analysis, file, offset);
  return { context, names: names.map(({ name }) => name) };
}

/** The names offered at the "|" that replaces a piece of Zoo.k. */
function complete(from, to) {
  return offered("Zoo.k", edited("Zoo.k", from, to));
}

test("a correct program has no errors", () => {
  assert.deepEqual(errors(ZOO), []);
});

test("a type error shows both types and where they come from", () => {
  const files = edited("Zoo.k", "countLegs (a)", "countLegs (total)");
  const [{ message, related }] = diagnosticsOf(analyze(files));
  assert.equal(
    message,
    "This argument must be 'ptr to Animal', but this is 'int'"
  );
  assert.deepEqual(
    related.map(({ span }) => span.file),
    ["Zoo.k", "Zoo.h"]
  );
});

test("the links of an array that does not fit are the right way around", () => {
  const files = edited("Zoo.h", "feed ()", "feed (food: array [3] of int)");
  files["Zoo.k"] = files["Zoo.k"]
    .replace("feed ()", "feed (food: array [3] of int)")
    .replace("total: int", "total: int\n x: array [3] of char")
    .replace("a = a.init (4)", "a.feed (x)");
  const [{ message, related }] = diagnosticsOf(analyze(files));
  assert.equal(
    message,
    "This argument must be 'array [3] of int', but this is 'array [3] of char'"
  );
  assert.deepEqual(
    related.map((r) => `${r.span.file}: ${r.message}`),
    [
      "Zoo.h: The expected type comes from here",
      "Zoo.k: The type comes from here",
    ]
  );
});

test("a misspelled name comes with the name that was meant", () => {
  const cases = [
    ["Zoo.k", "sum = sum", "sum = smu", "Did you mean 'sum'?"],
    ["Zoo.k", "alloc Animal", "alloc Aminal", "Did you mean 'Animal'?"],
    [
      "Zoo.k",
      "first.legs",
      "first.lges",
      "Did you mean 'legs'?  Its fields are: legs, next",
    ],
    // Those that do not follow a period, such as "at:put:", are listed too.
    [
      "Zoo.k",
      "a.init (4)",
      "a.innit (4)",
      "Did you mean 'init'?  Its methods are: init, feed, at:put:",
    ],
  ];
  for (const [file, from, to, hint] of cases) {
    const [first] = errors(edited(file, from, to));
    assert.ok(first.includes(hint), `${to}: ${first}`);
  }
});

test("an error about a constant is shown where the constant is used", () => {
  const files = edited("Zoo.k", "total > MAX_ANIMALS", "MAX_ANIMALS");
  const [{ span, related }] = diagnosticsOf(analyze(files));
  const text = (s) => files[s.file].slice(s.start, s.end);
  assert.equal(`${span.file}: ${text(span)}`, "Zoo.k: MAX_ANIMALS");
  assert.ok(
    related.some((r) => `${r.span.file}: ${text(r.span)}` === "Zoo.h: 10")
  );
});

test("a missing end refers back to what it should end", () => {
  const files = edited("Zoo.k", "endIf\n", "\n");
  const [missing] = diagnosticsOf(analyze(files));
  assert.equal(missing.message, "Expected 'endIf', but found 'endFunction'");
  const [{ span, message }] = missing.related;
  assert.equal(message, "The 'if' starts here");
  assert.equal(files["Zoo.k"].slice(span.start, span.end), "if");
});

/** The first line of the first error after replacing a piece of a file. */
function firstError(file, from, to) {
  return errors(edited(file, from, to))[0]?.[1];
}

test("an end that does not fit is told from one too many", () => {
  const cases = [
    ["return sum", "endIf", "This 'endIf' has no matching 'if'"],
    // The wrong word reads the same as a missing one.
    ["endIf", "endFunction", "Expected 'endIf', but found 'endFunction'"],
    ["endIf", "endWhile", "Expected 'endIf', but found 'endWhile'"],
    [
      "endMethod",
      "endFunction",
      "Expected 'endMethod', but found 'endFunction'",
    ],
    // The "if" is around the loop that is not closed.
    [
      "throw ZooFull (total)",
      "while a",
      "Expected 'endWhile', but found 'endIf'",
    ],
    [
      "return self\n      endMethod",
      "return self",
      "Expected 'endMethod', but found 'method'",
    ],
    [
      "return sum\n    endFunction",
      "return sum",
      "Expected 'endFunction', but found 'behavior'",
    ],
    [
      "return sum\n",
      "return sum\n endFunction\n",
      "This 'endFunction' has no matching 'function'",
    ],
    ["return sum", "else", "This 'else' has no matching 'if'"],
    ["throw ZooFull (total)", "else else", "This 'if' already has an 'else'"],
    ["legs = n", "legs = n)", "This ')' has no matching '('"],
    [
      "throw ZooFull (total)",
      "a = null else if a a = null",
      "Expected 'endIf', but found 'endFunction'",
    ],
  ];
  for (const [from, to, expected] of cases) {
    assert.equal(firstError("Zoo.k", from, to), expected, to);
  }
});

test("nothing is said to be unmatched after an earlier syntax error", () => {
  const files = edited("Zoo.k", "a = a.init (4)", "a = a.init (4");
  files["Zoo.k"] = files["Zoo.k"].replace("return sum", "endIf");
  assert.deepEqual(
    errors(files).map(([, message]) => message),
    ["Expected ',' or ')', but found 'a'", "'endIf' is not expected here"]
  );
});

test("the words depend on what is around an error", () => {
  const cases = [
    ["total: int", "total int", "Missing ':' between the name and its type"],
    ["total: int", "int total", "Write the name before its type"],
    [
      "init (n: int)",
      "init (n)",
      "This parameter needs a type, as in 'n: int'",
    ],
    ["endCode", "x = 5\nendCode", "Statements must be inside a function"],
    ["> MAX_ANIMALS", "= MAX_ANIMALS", "Use '==' to compare"],
    ["> MAX_ANIMALS", ">", "Expected a value after '>', but found 'throw'"],
    [
      "> MAX_ANIMALS",
      "> ) MAX_ANIMALS",
      "Expected a value after '>', but found ')'",
    ],
    ["legs = n", "legs == n", "Use '=' to assign a value"],
    [
      "a at: 1 put: 'x'",
      "countLegs",
      "'countLegs' is not a statement by itself",
    ],
    [
      "total: int",
      "type: int",
      "'type' is a KPL keyword, so it cannot be a name",
    ],
    ["total = countLegs (a)", "return 1", "This function has no 'returns'"],
    ["return sum", "return sum sum", "This is not a statement"],
    [
      "countLegs (first: ptr to Animal) returns int\n    var\n      sum: int = 0",
      "countLegs (first: ptr to Animal)\n      return 1",
      "Expected 'returns' and a type, but found 'return'",
    ],
    // It is the parser that decides whether a keyword was meant.
    ["endIf", "endif", "'endif' is not a keyword"],
    ["first: ptr", "first: prt", "'prt' is not a keyword"],
    ["a at: 1 put: 'x'", "cast 5", "This is not a statement"],
    // Types
    [
      "total > MAX_ANIMALS",
      "total",
      "An 'if' condition must be 'bool', but this is 'int'",
    ],
    [
      "a = a.init (4)",
      "a = a.feed ()",
      "The left side is 'ptr to Animal', but this returns nothing",
    ],
    [
      "a = a.init (4)",
      "a = a.init (null)",
      "This argument must be 'int', but this is null",
    ],
    [
      "legs = n",
      "legs = 1 + (n == 1)",
      "The right side of '+' must be 'char', 'int', or 'double', but it is 'bool'",
    ],
    ["total > MAX_ANIMALS", "cages == cages", "'array [10] of Cage' has no"],
    ["total > MAX_ANIMALS", "a.feed () == 3", "'==' cannot be used on"],
    ["a = a.init (4)", "a = a ++ a", "KPL has no '++'"],
    ["a = a.init (4)", "for (total = 0; true; total++) endFor", "KPL has no"],
    ["legs = n", "legs = -2000000000 - 2000000000", "The result does not fit"],
    ["return sum\n", "", "'countLegs' can end without returning a value"],
  ];
  for (const [from, to, expected] of cases) {
    const message = firstError("Zoo.k", from, to);
    assert.ok(message?.startsWith(expected), `${to}: ${message}`);
  }
});

/** What was found cannot also be what was expected. */
function assertNoContradiction(message) {
  const [, expected, found] =
    /^Expected (.*), but found (.*)$/.exec(message) ?? [];
  const wanted = expected?.replace(/( after |, as in ).*$/, "") ?? "";
  assert.ok(!(wanted.match(/'[^']+'/g) ?? []).includes(found), message);
}

test("the words about a header are true for where they are", () => {
  const cases = [
    [
      "class Animal",
      "interface Pet\n legs () returns int\n endInterface\n class Animal",
      "Methods must be listed after 'messages'",
    ],
    [
      "class Animal",
      "interface Pet\n legs: int\n endInterface\n class Animal",
      "Expected 'messages' or 'endInterface', but found 'legs'",
    ],
    [
      "class Animal",
      "interface Pet\n fields\n legs: int\n endInterface\n class Animal",
      "Expected 'messages' or 'endInterface', but found 'fields'",
    ],
    [
      "    methods\n",
      "    fields\n",
      "Expected 'methods' or 'endClass', but found 'fields'",
    ],
    [
      "    fields\n",
      "    superclass Object\n    fields\n",
      "Expected 'fields', 'methods', or 'endClass', but found 'superclass'",
    ],
    [
      "    fields\n",
      "    methods\n      age ()\n    fields\n",
      "'fields' must come before 'methods'",
    ],
    [
      "  endClass",
      "    fields\n      age: int\n  endClass",
      "Expected a method or 'endClass', but found 'fields'",
    ],
    [
      "class Animal",
      "interface Pet\n messages\n go ()\n fields\n endInterface\n class Animal",
      "Expected a method or 'endInterface', but found 'fields'",
    ],
  ];
  for (const [from, to, expected] of cases) {
    assert.equal(firstError("Zoo.h", from, to), expected, to);
  }
});

test("a word in its place is not blamed when the parser has lost its block", () => {
  const text =
    "switch i\n i = 1\n break\n case 1: i = 2\n default: case 2:\n endSwitch";
  const source = new SourceTokens("T.k", text);
  const none = new Set();
  const context = {
    source,
    isFirst: false,
    types: none,
    functions: none,
    operators: none,
  };
  const wordingAt = (word, message) => {
    const token = { ...source.tokens[0], start: text.indexOf(word) };
    return syntaxWording({ message, token }, context).message;
  };
  const noBreak =
    "This BREAK is not within a WHILE, DO, FOR, or SWITCH statement";
  assert.equal(wordingAt("break", noBreak), "'break' is not expected here");
  const end = "Expecting 'endFunction'";
  assert.equal(wordingAt("endSwitch", end), "'endSwitch' is not expected here");
  assert.equal(wordingAt("case 1", end), "'case' is not expected here");
  assert.equal(
    wordingAt("case 2", end),
    "'case' must come before the 'default'"
  );
});

test("an operator that a class defines is not called unknown to KPL", () => {
  const files = edited(
    "Zoo.h",
    "      feed ()",
    "      infix ++ (n: int) returns int\n      feed ()"
  );
  files["Zoo.k"] = files["Zoo.k"]
    .replace("total = countLegs (a)", "total = (a ++ )")
    .replace(
      "    method feed",
      "    method infix ++ (n: int) returns int\n return n\n endMethod\n    method feed"
    );
  assert.deepEqual(errors(files), [
    [")", "Expected a value after '++', but found ')'"],
  ]);
});

test("a name from a used package is not said to be in this one", () => {
  const files = edited(
    "Zoo.h",
    "MAX_ANIMALS = 10",
    "MAX_ANIMALS = 10\n    A = 1"
  );
  files["Base.h"] = files["Base.h"].replace("class", "const A = 2\n  class");
  assert.deepEqual(errors(files), [
    ["A", "'A' is already defined in the package 'Base'"],
  ]);
  files["Zoo.h"] = files["Zoo.h"]
    .replace("uses Base", "uses Base renaming A to B")
    .replace("    A = 1", "    B = 1\n    B = 2");
  assert.deepEqual(errors(files), [
    ["B", "'B' gets the same name as 'A' in the package 'Base'"],
    ["B", "'B' gets the same name as 'A' in the package 'Base'"],
  ]);
});

test("no error has the compiler's names for tokens and grammar", () => {
  const jargon =
    /\b(?!CRLF|KPL|LF)[A-Z]{2,}\b|\b(ID|\w+List|Expr\d?|[Ll]-[Vv]alue|receiver|prototype|message|super[- ]\w+)\b/;
  for (const testCase of allCases()) {
    for (let seed = 0; seed < 8; seed++) {
      const { files, unsafe } = mutateCase(testCase, seed);
      const analysis = new Analysis({
        packageName: "T",
        unsafe,
        readFile: (name) => files[name],
      });
      const raw = new Set(analysis.state.reports.map((r) => r.message));
      for (const { message, related } of diagnosticsOf(analysis)) {
        const [first] = message.split("\n");
        assert.ok(!raw.has(first), message);
        assertNoContradiction(first);
        for (const text of [message, ...related.map((r) => r.message)]) {
          const words = text.replace(/'[^']*'/g, "").replace(/: .*$/m, "");
          assert.doesNotMatch(words, jargon, text);
        }
      }
    }
  }
});

test("one mistake is one error, at the place the compiler names first", () => {
  const cases = [
    // Without the end of a routine, the rest of the file makes no sense.
    ["Zoo.k", "return sum\n    endFunction", "return sum", "behavior"],
    ["Zoo.k", "return self\n      endMethod", "return self", "method"],
    ["Zoo.k", "endWhile", "endwhile", "endwhile"],
    ["Zoo.k", "endIf", "end if", "end"],
    ["Zoo.k", "endIf", "endWhile", "endWhile"],
    ["Zoo.k", "while first", "whlie first", "whlie"],
    ["Zoo.k", "total > MAX_ANIMALS", "total = MAX_ANIMALS", "="],
    ["Zoo.k", "total: int", "total int", "total"],
    ["Zoo.k", ") returns int", ") returs int", "returs"],
    ["Zoo.k", "init (n: int)", "init n: int)", "init"],
    ["Zoo.h", "\n  functions\n", "\n", "("],
    // Past an error in an expression, its type is not known.
    ["Zoo.k", "first.legs", "first.lges", "lges"],
    ["Zoo.k", "cages [0]", "cagse [0]", "cagse"],
    ["Zoo.k", "[MAX_ANIMALS]", "[MAX_ANIMLAS]", "MAX_ANIMLAS"],
    // The declaration is misspelled, or a parameter has the wrong type.
    ["Zoo.k", "sum: int = 0", "smu: int = 0", "sum"],
    ["Zoo.k", "method feed", "method fede", "fede"],
    ["Zoo.k", "init (n: int)", "init (n: bool)", "n"],
    ["Zoo.h", "      feed ()\n", "", "feed"],
    // Without a repair for these, the parser trips over what follows.
    ["Zoo.k", ") returns int", ") int", "int"],
    [
      "Zoo.k",
      "legs = n\n",
      "for (legs = n; legs < 3; legs++)\n legs = n\n endFor\n",
      ")",
    ],
    [
      "Zoo.k",
      "total = countLegs (a)",
      "switch total\n total = 1\n break\n case 2: break\n default: break\n endSwitch\n total = 1",
      "total",
    ],
    // A type that contains itself, in any way.
    ["Zoo.h", "legs: int", "legs: int\n cub: Animal", "cub"],
    ["Zoo.h", "legs: int", "legs: int\n cubs: array [3] of Animal", "cubs"],
    [
      "Zoo.h",
      "legs: int",
      "legs: int\n cub: record a: Animal endRecord",
      "cub",
    ],
    ["Zoo.h", "number: int", "number: int\n inner: Cage", "inner"],
    // A value or a type that is not known is not compared to others.
    [
      "Zoo.k",
      "total = countLegs (a)",
      "switch total\n case 0: break\n case zork: break\n endSwitch\n total = 1",
      "zork",
    ],
    // The compiler reads a character that is not ASCII as more than one.
    ["Zoo.k", "'x'", "'\u00e9'", "\u00e9"],
    ["Zoo.k", "'x'", "'\u{1f600}'", "\u{1f600}"],
    ["Zoo.k", "'x'", "'xy'", "'x"],
    ["Zoo.k", "'x'", '"x\n\t\t\t', '"x'],
  ];
  for (const [file, from, to, at] of cases) {
    const files = edited(file, from, to);
    const found = errors(files).map(([text]) => text);
    assert.deepEqual(found, [at], `${from} -> ${to}`);
  }
});

test("types that contain each other are one error", () => {
  const files = edited("Zoo.h", "legs: int", "legs: int\n      cage: Cage");
  files["Zoo.h"] = files["Zoo.h"].replace(
    "animal: ptr to Animal",
    "animal: Animal"
  );
  const found = errors(files).filter(([, message]) => /itself/.test(message));
  assert.deepEqual(found, [["animal", "This type contains itself"]]);
});

test("a cast to an unknown type is not called unnecessary", () => {
  for (const type of ["zork", "ptr to zork"]) {
    const files = edited("Zoo.k", "a = a.init (4)", `a = a asPtrTo ${type}`);
    const found = errors(files, true).map(([, message]) => message);
    assert.equal(found[0], "There is no type 'zork'");
    assert.ok(!found.some((message) => /not needed/.test(message)), type);
  }
});

test("a string of more than one line has its error once", () => {
  const files = edited(
    "Zoo.k",
    "total: int",
    'total: ptr to array of char = "a\n\tb\n\tc"'
  );
  const found = errors(files).filter(([text]) => text === '"a');
  assert.deepEqual(found, [['"a', "A string cannot have the character 0x09"]]);
});

test("a file full of errors does not hold up the editor", () => {
  const timed = (body) => {
    const analysis = analyze(edited("Zoo.k", "total = countLegs (a)", body));
    const start = performance.now();
    diagnosticsOf(analysis);
    return performance.now() - start;
  };
  assert.ok(timed("\0\n".repeat(5000)) < 1000);
  assert.ok(timed(`a = "\n${"\t\ta\n".repeat(5000)}`) < 1000);

  const nested = new SourceTokens(
    "T.k",
    "if a + b > c\n".repeat(20000) + "endWhile\n".repeat(20000)
  );
  const start = performance.now();
  assert.equal(nested.openBlocks(nested.tokens.length).length, 20000);
  assert.ok(performance.now() - start < 500);
});

test("a method where it belongs is no error after a broken one", () => {
  const files = edited(
    "Zoo.k",
    "legs = legs + place\n      endMethod",
    "if place > 1\n legs = place\n endMethod\n endIf"
  );
  assert.deepEqual(errors(files), [
    ["endMethod", "Expected 'endIf', but found 'endMethod'"],
  ]);
});

test("a name that is wrong again in a function is part of the first error", () => {
  const files = edited("Zoo.k", "sum: int = 0", "legCount: int = 0");
  files["Zoo.k"] = files["Zoo.k"].replace("legs = n", "legs = sum");
  const undefinedNames = diagnosticsOf(analyze(files)).filter(
    ({ span }) => files["Zoo.k"].slice(span.start, span.end) === "sum"
  );
  // Another function is another mistake.
  assert.equal(undefinedNames.length, 2);
  assert.equal(undefinedNames[0].related.length, 2);
  assert.equal(undefinedNames[1].related.length, 0);
});

test("separate mistakes are all shown", () => {
  const cases = [
    // In two functions: one that is taken for the end of the other's block,
    // one that is before a missing end, and one after it.
    [
      ["endIf\n", "\n"],
      ["endWhile\n", "\n"],
      ["endFunction", "endFunction"],
    ],
    [
      ["a = a.init", "a = = a.init"],
      ["endWhile\n", "\n"],
      ["=", "endFunction"],
    ],
    [
      ["throw ZooFull (total)", "throw"],
      ["legs = n", "legs n"],
      ["endIf", "legs"],
    ],
    // In one function.
    [
      ["a = a.init", "a a.init"],
      ["endIf\n", "\n"],
      ["a", "endFunction"],
    ],
    [
      ["sum = sum +", "sum = sum + +) "],
      ["return sum", "return"],
      [")", "endFunction"],
    ],
    [
      ["countLegs (a)", "countLegs ()"],
      ["throw ZooFull (total)", "smu = 1"],
      ["countLegs", "smu"],
    ],
  ];
  for (const [[from, to], [from2, to2], expected] of cases) {
    const files = edited("Zoo.k", from, to);
    files["Zoo.k"] = files["Zoo.k"].replace(from2, to2);
    const found = errors(files).map(([text]) => text);
    assert.deepEqual(found.sort(), expected.sort(), `${to}, ${to2}`);
  }
});

test("separate mistakes show whatever is between them", () => {
  const correct = "var f: ptr to function () = function () endFunction\n f ()";
  const bodies = Array.from({ length: 24 }, () => correct);
  bodies[4] = "return = 1";
  bodies[5] = "var x: int\n if x == 1 x = 2";
  bodies[13] = "while true endIf";
  // The compiler takes an operator for a name once it is in a string.
  bodies[9] = 'var s: ptr to array of char = "@@"\n s = s';
  bodies[17] = "var i: int\n i = 1 @@ 2";
  bodies[23] = "return )";
  const code = bodies.map((body, i) => `function f${i} () ${body} endFunction`);
  const text = `code Zoo\n${code.join("\n-- between\n")}\nendCode\n`;
  const found = diagnosticsOf(analyze({ ...ZOO, "Zoo.k": text }))
    .filter(({ span }) => span.file === "Zoo.k")
    .map(({ span }) => /.*function f(\d+) /s.exec(text.slice(0, span.end))[1]);
  assert.deepEqual(found, ["4", "5", "13", "17", "23"]);
});

// Each of these alone, as [file, from, to].  They are in different places and
// not about the same names, so none is the result of another.  The names that
// they add are not close to each other.
const UNRELATED = [
  ["Zoo.k", "method feed", "method fede"],
  ["Zoo.k", "a = a.init (4)", "a.zork ()"],
  ["Zoo.k", "total: int", "total: int\n      extra: int"],
  ["Zoo.k", "a at: 1 put: 'x'", "a at: 1 put: 'x'\n      quux = 1"],
  ["Zoo.k", "endCode", "  behavior Plant\n  endBehavior\nendCode"],
  [
    "Zoo.h",
    "endHeader",
    "  class Rock\n superclass Object\n methods\n roll ()\n endClass\nendHeader",
  ],
  ["Zoo.h", "countLegs (first", "count (n: int)\n    countLegs (first"],
  ["Zoo.k", "init (n: int)", "init (n: bool)"],
  ["Zoo.k", "place: int", "spot: int"],
  ["Zoo.h", "number: int", "number: int\n inner: Cage"],
  ["Zoo.k", "sum: int = 0", "sum: int = true"],
  ["Zoo.k", "throw ZooFull (total)", "throw ZooFull ()"],
  ["Zoo.k", "total = countLegs (a)", "total = countLegs (total)"],
  [
    "Zoo.k",
    "      endWhile",
    "      switch sum\n case 7: break\n case 7: break\n endSwitch\n      endWhile",
  ],
  ["Zoo.k", "var\n    cages", "var\n    big: array [first] of int\n    cages"],
];

test("two mistakes that have nothing to do with each other both show", () => {
  const edit = (files, [file, from, to]) => {
    assert.ok(files[file].includes(from), from);
    return { ...files, [file]: files[file].replace(from, () => to) };
  };
  const shown = (files) =>
    errors(files).map(([text, line]) => `${text}: ${line}`);
  UNRELATED.forEach((one, i) => {
    const alone = shown(edit(ZOO, one));
    assert.ok(alone.length > 0, one[2]);
    for (const other of UNRELATED.slice(i + 1)) {
      const both = shown(edit(edit(ZOO, one), other));
      for (const error of [...alone, ...shown(edit(ZOO, other))]) {
        assert.ok(both.includes(error), `${one[2]} + ${other[2]}: ${error}`);
      }
    }
  });
});

test("a header without a code file is checked too", () => {
  const { "Zoo.k": _, ...files } = ZOO;
  assert.deepEqual(errors(files), []);
  files["Zoo.h"] = files["Zoo.h"].replace("legs: int", "legs: Zork");
  assert.deepEqual(errors(files), [["Zork", "There is no type 'Zork'"]]);
});

test("a program with errors never looks correct", () => {
  for (const testCase of allCases().filter(({ files }) => files["T.k"])) {
    for (let seed = 0; seed < 8; seed++) {
      const { files, unsafe } = mutateCase(testCase, seed);
      const analysis = new Analysis({
        packageName: "T",
        unsafe,
        readFile: (name) => files[name],
      });
      assert.equal(
        diagnosticsOf(analysis).length > 0,
        analysis.state.reports.length > 0,
        `${testCase.name}, seed ${seed}`
      );
    }
  }
});

test("a syntax error does not hide errors in other functions", () => {
  const files = edited("Zoo.k", "total > MAX_ANIMALS", "total >");
  files["Zoo.k"] = files["Zoo.k"].replace("legs = n", "legs = 'n' && 1");
  const found = errors(files).map(([text]) => text);
  assert.equal(found[0], "throw");
  assert.ok(found.includes("&&"));
  // Nothing about the function with the syntax error but that error.
  assert.equal(found.length, 2);
});

test("a syntax error in a first statement does not either", () => {
  for (const first of [";", "1", "endWhile", "continue"]) {
    const files = edited("Zoo.k", "method feed ()", `method feed ()\n${first}`);
    files["Zoo.k"] = files["Zoo.k"].replace("legs = n", "legs = true");
    const found = errors(files).map(([text]) => text);
    assert.deepEqual(found, [first, "true"]);
  }
  // The parser takes the variables after this one for global variables.
  const early = edited("Zoo.k", "function main ()", "function main ()\n;");
  early["Zoo.k"] = early["Zoo.k"].replace("legs = n", "legs = true");
  assert.deepEqual(
    errors(early).map(([text]) => text),
    [";"]
  );
  // Here it takes the result type away, which others need.
  const files = edited("Zoo.k", ") returns int", ") int");
  files["Zoo.k"] = files["Zoo.k"].replace("legs = n", "legs = true");
  assert.deepEqual(
    errors(files).map(([text]) => text),
    ["int"]
  );
});

test("an error that comes from a broken function is not shown elsewhere", () => {
  const files = {
    "Base.h": ZOO["Base.h"],
    "Zoo.h":
      "header Zoo\n  uses Base\n  class Box [T: Object]\n    superclass Object\n" +
      "    methods\n      open ()\n  endClass\nendHeader\n",
    "Zoo.k":
      "code Zoo\n  behavior Box\n    method open ()\n      var q: ptr to function T\n" +
      "      endMethod\n  endBehavior\nendCode\n",
  };
  const found = diagnosticsOf(analyze(files)).map(({ span }) => span.file);
  assert.deepEqual(found, ["Zoo.k"]);
});

test("a syntax error outside of a function hides what may follow from it", () => {
  const files = edited("Zoo.h", "legs: int", "legs int");
  const found = errors(files);
  assert.equal(found.length, 1);
  assert.match(found[0][1], /as in 'legs: int'$/);
});

test("a byte order mark in a header stops the packages that use it", () => {
  const files = { ...ZOO, "Base.h": "\ufeff" + ZOO["Base.h"] };
  assert.deepEqual(
    diagnosticsOf(analyze(files)).map(({ span, severity }) => [
      span.file,
      severity,
    ]),
    [
      ["Base.h", "error"],
      ["Zoo.h", "warning"],
    ]
  );
});

test("errors in a header are referred to from the package that uses it", () => {
  const files = edited("Base.h", "endClass", "");
  const found = diagnosticsOf(analyze(files));
  assert.ok(found.some(({ span }) => span.file === "Base.h"));
  const { span, severity } = found[found.length - 1];
  assert.equal(files["Zoo.h"].slice(span.start, span.end), "Base");
  assert.equal(severity, "warning");
});

test("errors in a header that is used indirectly are referred to", () => {
  const files = edited("Base.h", "header Base", "header Base\n  uses Deep");
  files["Deep.h"] = "header Deep\n  uses Base\n  const A int\nendHeader\n";
  const [, warning] = diagnosticsOf(analyze(files)).filter(
    ({ span, severity }) => span.file === "Deep.h" || severity === "warning"
  );
  const { file, start, end } = warning.span;
  assert.equal(files[file].slice(start, end), "Base");
  assert.match(warning.message, /^'Base' needs Deep\.h, which has errors/);
  assert.equal(warning.related[0].span.file, "Deep.h");
});

test("a hint for a header has only names that the header can use", () => {
  const files = edited(
    "Base.h",
    "endClass",
    "endClass\n  type T = ptr to Cagge"
  );
  files["Zoo.h"] = files["Zoo.h"]
    .replace("ptr to Animal ", "ptr to Anmal ")
    .replace("legs: int", "legs: Zork");
  files["Zoo.k"] = files["Zoo.k"].replace("  var", "  type Zorks = int\n  var");
  assert.deepEqual(
    errors(files).filter(([, message]) => /^There is no type/.test(message)),
    [
      ["Cagge", "There is no type 'Cagge'"],
      ["Zork", "There is no type 'Zork'"],
      ["Anmal", "There is no type 'Anmal'", "Did you mean 'Animal'?"],
    ]
  );
});

test("a missing package is reported where it is used", () => {
  const { "Base.h": _, ...files } = ZOO;
  const [[text, message]] = errors(files);
  assert.equal(text, "Base");
  assert.equal(message, "There is no file 'Base.h'");
});

test("a character that is not ASCII is one error, at that character", () => {
  const files = edited("Zoo.k", "'x'", "\u201cx\u201d");
  assert.deepEqual(errors(files), [
    ["\u201c", "Use a plain '\"', not '\u201c'"],
    ["\u201d", "Use a plain '\"', not '\u201d'"],
  ]);
});

test("a string that is never closed is marked to the end of its line", () => {
  const [[text]] = errors(edited("Zoo.k", "put: 'x'", 'put: "x'));
  assert.equal(text, '"x');
});

test("a string that is never closed is found however long the file is", () => {
  const rest = "\t\t\tsum = sum + 1\n".repeat(400);
  const files = edited("Zoo.k", "a at: 1 put: 'x'", 'a at: 1 put: "x');
  files["Zoo.k"] = files["Zoo.k"].replace("return sum", `${rest}return sum`);
  assert.deepEqual(errors(files)[0], ['"x', "This string has no closing '\"'"]);
});

test("a wrong escape is one error, whatever follows it", () => {
  for (const wrong of ["'\\u00e9'", "'\\qab'", "'\\q'"]) {
    const found = errors(edited("Zoo.k", "'x'", wrong));
    assert.equal(found.length, 1, wrong);
    assert.match(found[0][1], /^This escape does not exist/, wrong);
  }
});

test("a mistake in the heading of a method gives no error in the header", () => {
  for (const to of ["put (food: char)", "put( (food: char)"]) {
    const found = errors(edited("Zoo.k", "put: (food: char)", to));
    assert.deepEqual(
      found.map(([text]) => text),
      [":"],
      to
    );
  }
});

test("a hint in a header goes by the new name of what is renamed", () => {
  const files = edited("Zoo.h", "uses Base", "uses Base renaming Cat to Tiger");
  files["Base.h"] = ZOO["Base.h"].replace(
    /endHeader/,
    "type Cat = int\nendHeader"
  );
  const hintFor = (type) => {
    const header = files["Zoo.h"].replace("number: int", `number: ${type}`);
    return errors({ ...files, "Zoo.h": header })[0].slice(1);
  };
  assert.deepEqual(hintFor("Tigr"), [
    "There is no type 'Tigr'",
    "Did you mean 'Tiger'?",
  ]);
  assert.deepEqual(hintFor("Catt"), ["There is no type 'Catt'"]);
});

test("CRLF line endings are one error, and positions stay right", () => {
  const files = edited("Zoo.k", "legs = n\n", "legs = m\n");
  files["Zoo.k"] = files["Zoo.k"].replace(/\n/g, "\r\n");
  const found = errors(files);
  assert.equal(found[0][0], "m");
  assert.match(found[1][1], /^This file has CRLF line endings/);
  assert.equal(found.length, 2);
});

test("offsets map back through CRLF and longer characters", () => {
  const source = new SourceText("a\r\n\u201cb\u{1f600}c");
  assert.equal(source.forCompiler, "a\n\u201cb\u{1f600}c");
  // Bytes: a, \n, 3 for the quote, b, 4 for the emoji, c.
  assert.deepEqual(
    [0, 1, 2, 4, 5, 6, 9, 10, 11].map((byte) => source.offsetOf(byte)),
    [0, 1, 3, 3, 4, 5, 5, 7, 8]
  );
  assert.deepEqual(source.positionAt(4), { line: 1, character: 1 });
});

test("hover shows the declaration, where it is, and its comment", () => {
  const init = at("Zoo.k", "a.in|it (4)", hoverAt);
  assert.equal(init.signature, "method init (n: int) returns ptr to Animal");
  assert.equal(init.comment, "Sets the number of legs.");
  assert.equal(init.declaredAt.file, "Zoo.h");

  const legs = at("Zoo.k", "count|Legs (a)", hoverAt);
  assert.equal(legs.comment, "Counts the legs of every animal in the list.");
  const max = at("Zoo.k", "total > MAX|_ANIMALS", hoverAt);
  assert.equal(max.signature, "const MAX_ANIMALS = 10");
  assert.equal(max.kind, "constant");
  const send = at("Zoo.k", "a a|t: 1 put", hoverAt);
  assert.equal(send.signature, "method at: (place: int) put: (food: char)");
  const local = at("Zoo.k", "if to|tal", hoverAt);
  assert.equal(local.signature, "total: int");
  assert.equal(local.kind, "local variable");
});

test("a name is found from its start to its end", () => {
  const files = edited("Zoo.k", "sum + first.legs", "sum+first.legs");
  const start = files["Zoo.k"].indexOf("sum+first");
  const signatureAt = (offset) =>
    hoverAt(analyze(files), "Zoo.k", start + offset)?.signature;
  assert.equal(signatureAt("sum+".length), "first: ptr to Animal");
  assert.equal(signatureAt("sum+first".length), "first: ptr to Animal");
  assert.equal(signatureAt("sum".length), "+: int");
});

test("a comment is only about the names that start the line below it", () => {
  assert.equal(at("Zoo.h", "countLegs (fir|st", hoverAt).comment, "");
  const files = edited("Zoo.h", "legs: int", "-- How many.\n legs, eyes: int");
  for (const name of ["legs, eyes", "eyes: int"]) {
    const offset = files["Zoo.h"].indexOf(name);
    const { comment } = hoverAt(analyze(files), "Zoo.h", offset);
    assert.equal(comment, "How many.", name);
  }
  const states = edited(
    "Zoo.h",
    "  errors",
    "  -- What it does.\n  enum READY = 1, RUNNING\n  errors"
  );
  const offset = states["Zoo.h"].indexOf("RUNNING");
  const { comment } = hoverAt(analyze(states), "Zoo.h", offset);
  assert.equal(comment, "What it does.");
});

test("definition goes to the body, and from the body to the header", () => {
  const target = (marked) => {
    const span = at("Zoo.k", marked, definitionAt);
    const before = ZOO[span.file].slice(0, span.start);
    return `${span.file}:${before.split("\n").length}`;
  };
  const line = (file, text) =>
    `${file}:${ZOO[file].slice(0, ZOO[file].indexOf(text)).split("\n").length}`;
  assert.equal(target("a.in|it (4)"), line("Zoo.k", "method init"));
  assert.equal(target("method in|it"), line("Zoo.h", "init (n: int)"));
  assert.equal(target("sum + first.le|gs"), line("Zoo.h", "legs: int"));
  assert.equal(target("while fir|st"), line("Zoo.k", "function countLegs"));
  assert.equal(target("behavior An|imal"), line("Zoo.h", "class Animal"));
  assert.equal(target("throw Zoo|Full"), line("Zoo.h", "ZooFull"));
});

test("the definition of a package is its header, and from there the code", () => {
  const files = edited("Zoo.h", "uses Base", "uses Base, Broken, Missing");
  files["Broken.h"] = "header Broken\n  functions\n    = (\nendHeader\n";
  const target = (file, marked) => {
    const offset = files[file].indexOf(marked.replace("|", ""));
    const at = offset + marked.indexOf("|");
    const span = definitionAt(analyze(files), file, at);
    return span && [span.file, files[span.file].slice(span.start, span.end)];
  };
  assert.deepEqual(target("Zoo.k", "code Zo|o"), ["Zoo.h", "Zoo"]);
  assert.deepEqual(target("Zoo.h", "header |Zoo"), ["Zoo.k", "Zoo"]);
  assert.deepEqual(target("Zoo.h", "uses Ba|se"), ["Base.h", "Base"]);
  assert.deepEqual(target("Zoo.h", "Brok|en"), ["Broken.h", "Broken"]);
  assert.equal(target("Zoo.h", "Miss|ing"), undefined);
});

test("the outline nests methods and fields", () => {
  const names = (items) =>
    items.map((i) =>
      i.children.length ? { [i.name]: names(i.children) } : i.name
    );
  const analysis = analyze(ZOO);
  assert.deepEqual(names(outlineOf(analysis, "Zoo.k")), [
    "cages",
    "main",
    "countLegs",
    { Animal: ["init", "at:put:", "feed"] },
  ]);
  assert.deepEqual(names(outlineOf(analysis, "Zoo.h")), [
    ...["MAX_ANIMALS", "ZooFull", "Cage", "main", "countLegs"],
    { Animal: ["legs", "next", "init", "at:put:", "feed"] },
  ]);
});

test("completion after a period offers the members", () => {
  const animal = ["legs", "next", "init", "feed"];
  const closure = "f = function (n: int)\n n = 1\n endFunction";
  for (const [from, to] of [
    ["a = a.init (4)", "a.|"],
    ["a = a.init (4)", "a = a.in|"],
    ["a = a.init (4)", "a = a.init (4).next.|"],
    ["a = a.init (4)", "a = cages [0].animal.|"],
    ["a = a.init (4)", "(a.next).|"],
    // The rest of the function is broken too.
    ["if total > MAX_ANIMALS\n", "if a.|\n while ( \n"],
    ["self.next = null", "self.|"],
    // So broken that only the types of the variables are left.
    ["a = a.init (4)", "endWhile\n a.|"],
    ["a = a.init (4)", "endWhile\n a.init (4).next.|"],
    ["a = a.init (4)", "endWhile\n cages [0].animal.|"],
    ["a = a.init (4)", `${closure}\n endWhile\n a.|`],
    ["a = a.init (4)", `endWhile\n a.|\n ${closure}`],
  ]) {
    assert.deepEqual(
      complete(from, to),
      { context: "member", names: animal },
      to
    );
  }
  assert.deepEqual(complete("a = a.init (4)", "cages [1].|").names, [
    "number",
    "animal",
  ]);
});

test("completion offers the names that fit the place", () => {
  const inMain = complete("a = a.init (4)", "|");
  assert.equal(inMain.context, "any");
  for (const name of ["a", "total", "cages", "countLegs", "MAX_ANIMALS"]) {
    assert.ok(inMain.names.includes(name), name);
  }
  assert.ok(!inMain.names.includes("sum"));
  assert.ok(complete("legs = n", "|").names.includes("legs"));

  const type = complete("total: int", "total: |");
  assert.equal(type.context, "type");
  assert.deepEqual(type.names.sort(), ["Animal", "Cage", "Object"]);
  assert.equal(complete("total: int", "total: int\n x: |").context, "type");
  assert.equal(complete("a at: 1", "a at: |").context, "any");
  assert.equal(complete("a at: 1 put", "a at: 1\n put: |").context, "any");
  assert.equal(complete("a at: 1", "a\n at: |").context, "any");
  assert.deepEqual(complete("throw ZooFull", "throw |").names, ["ZooFull"]);
  assert.equal(complete("function main", "function |").context, "none");
  assert.equal(complete("-- Sets", "-- |").context, "none");
});

test("completion looks at the right place after longer characters", () => {
  const locals = complete("return sum", "return |");
  const members = ["legs", "next", "init", "feed"];
  for (const dashes of [1, 40, 150]) {
    const above = `-- ${"\u2014".repeat(dashes)}\r\n`;
    const below = (to) => {
      const files = edited("Zoo.k", "return sum", to);
      return offered("Zoo.k", { ...files, "Zoo.k": above + files["Zoo.k"] });
    };
    for (const to of ["first.|", "first.le|", "endWhile first.|"]) {
      const expected = { context: "member", names: members };
      assert.deepEqual(below(to), expected, `${to} after ${dashes}`);
    }
    assert.deepEqual(below("return |"), locals);
  }
});

test("the parameters of a catch are known in its body", () => {
  const program = (body, inCatch, after) =>
    `try\n ${body}\n catch ZooFull (count: int):\n ${inCatch}\n endTry\n ${after}`;
  const isOffered = (...parts) =>
    complete("a = a.init (4)", program(...parts)).names.includes("count");
  assert.ok(!isOffered("|", "", ""));
  assert.ok(isOffered("", "|", ""));
  assert.ok(!isOffered("", "", "|"));
  assert.ok(isOffered("", program("", "", "|"), ""));

  const misspelled = program("", "total = cuont", "");
  const [error] = errors(edited("Zoo.k", "a = a.init (4)", misspelled));
  assert.ok(error.includes("Did you mean 'count'?"), `${error}`);
});

test("type parameters are offered in the class that declares them", () => {
  const typesIn = (field, parameter, after) =>
    offered(
      "Zoo.h",
      edited(
        "Zoo.h",
        "class Animal",
        `class List [T: Object]
           superclass Object
           fields
             x: ptr to ${field}
           methods
             add (p: ptr to ${parameter})
         endClass
         type Other = ptr to ${after}
         class Animal`
      )
    ).names;
  const others = ["Animal", "Cage", "List", "Object", "Other"];
  assert.deepEqual(typesIn("|", "T", "int").sort(), [...others, "T"]);
  assert.deepEqual(typesIn("T", "|", "int").sort(), [...others, "T"]);
  assert.ok(!typesIn("T", "T", "|").includes("T"));
});

test("super offers the methods that the class overrides", () => {
  const { "Zoo.h": header } = edited(
    "Zoo.h",
    "endHeader",
    `class Bird
       superclass Animal
       fields
         wings: int
       methods
         feed ()
         fly ()
     endClass
     endHeader`
  );
  const { "Zoo.k": code } = edited(
    "Zoo.k",
    "endCode",
    `behavior Bird
       method feed ()
           super.|
         endMethod
       method fly ()
         endMethod
     endBehavior
     endCode`
  );
  const files = { ...ZOO, "Zoo.h": header, "Zoo.k": code };
  assert.deepEqual(offered("Zoo.k", files).names, ["feed"]);
});

test("a renamed declaration goes by its new name", () => {
  const base = `header Base
    errors
      Overflow ()
    functions
      Foo (n: int)
    class Object
    endClass
  endHeader
  `;
  const renaming = "uses Base renaming Foo to Bar, Overflow to Full";
  const { "Zoo.h": header } = edited("Zoo.h", "uses Base", renaming);
  const namesAt = (to) =>
    offered("Zoo.k", {
      ...edited("Zoo.k", "a = a.init (4)", to),
      "Base.h": base,
      "Zoo.h": header,
    }).names;
  assert.ok(namesAt("|").includes("Bar"));
  assert.ok(!namesAt("|").includes("Foo"));
  assert.deepEqual(namesAt("throw |").sort(), ["Full", "ZooFull"]);
});

test("the command in a makefile can be written in many ways", () => {
  const unsafe = { unsafe: true, searchPrefix: undefined };
  const safe = { unsafe: false, searchPrefix: undefined };
  for (const [makefile, expected] of [
    ["KPLFLAGS = -unsafe # for now\nZoo.s:\n\tkpl Zoo $(KPLFLAGS)", unsafe],
    ["\tkpl Zoo ${A}\nA := $(B)\nB = -g\nB += -unsafe", unsafe],
    ["\tkpl Zoo \\\n\t  -unsafe", unsafe],
    ["\tkpl Zoo \\\r\n\t  -unsafe\r\n", unsafe],
    ["\tkpl Zoo -unsafe; asm Zoo.s", unsafe],
    ["\tkpl Zoo -unsafe&& asm Zoo.s", unsafe],
    ["\tkpl Zoo && kpl Other -unsafe", safe],
    ["\tkpl Zoo # not -unsafe", safe],
    ["\tkpl Zoo -o $@", safe],
    [
      "LIB = ../lib\n\tkpl Zoo -d $(LIB)/",
      { ...safe, searchPrefix: "../lib/" },
    ],
    ["\tkpl Zoo > $@.log", safe],
    // What only make knows does not take away what is known.
    ["\tkpl Zoo $(KPLFLAGS)", { ...safe, unsafe: undefined }],
    ["A = $(A) $(A)\n\tkpl Zoo $(A)", { ...safe, unsafe: undefined }],
    ["\tkpl Zoo -d $(shell pwd)/", safe],
    [
      "\tkpl Zoo -d lib/ -unsafe $(EXTRA)",
      { unsafe: true, searchPrefix: "lib/" },
    ],
  ]) {
    assert.deepEqual(optionsFromMakefile(makefile, "Zoo"), expected, makefile);
  }
});

test("only a close name is suggested", () => {
  assert.equal(closestName("cuont", ["amount", "count"]), "count");
  assert.equal(closestName("thread", ["Thread", "threads"]), "Thread");
  assert.equal(closestName("x", ["foo", "bar"]), undefined);
  // Names that differ on purpose.
  assert.equal(closestName("j", ["i", "k", "ij"]), undefined);
  assert.equal(closestName("x2", ["x1", "y2", "x"]), undefined);
  assert.equal(closestName("buffer12", ["buffer3"]), undefined);
  assert.equal(closestName("N", ["n"]), "n");
  assert.equal(closestName("bufer2", ["buffer2"]), "buffer2");
});

test("a file that ends anywhere can be asked anything", () => {
  for (const file of ["Zoo.h", "Zoo.k"]) {
    for (let end = 0; end < ZOO[file].length; end += 7) {
      const files = { ...ZOO, [file]: ZOO[file].slice(0, end) };
      const analysis = analyze(files);
      diagnosticsOf(analysis);
      outlineOf(analysis, file);
      classifyNames(analysis, file);
      for (let offset = 0; offset <= end; offset += 41) {
        hoverAt(analysis, file, offset);
        definitionAt(analysis, file, offset);
        blockPartsAt(analysis, file, offset);
      }
      completionsAt(analysis, file, end);
      signatureAt(analysis, file, end);
      parameterNamesIn(analysis, file);
    }
  }
});
