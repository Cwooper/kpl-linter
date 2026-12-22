const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const KPL = "../out/parsers/kpl";
const { Analysis } = require(`${KPL}/analysis`);
const { optionsFromMakefile } = require(`${KPL}/buildOptions`);
const { completionsAt } = require(`${KPL}/completion`);
const { diagnosticsOf } = require(`${KPL}/diagnostics`);
const { definitionAt, hoverAt, outlineOf } = require(`${KPL}/features`);
const { SourceText } = require(`${KPL}/sourceText`);
const { closestName } = require(`${KPL}/spelling`);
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

function analyze(files) {
  return new Analysis({
    packageName: "Zoo",
    unsafe: false,
    readFile: (name) => files[name],
  });
}

/** Each error as [text under it, ...lines of the message]. */
function errors(files) {
  return diagnosticsOf(analyze(files)).map(({ span, message }) => [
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
    ["return sum\n", "", "'countLegs' can end without returning a value"],
  ];
  for (const [from, to, expected] of cases) {
    const message = firstError("Zoo.k", from, to);
    assert.ok(message?.startsWith(expected), `${to}: ${message}`);
  }
});

test("no error has the compiler's names for tokens and grammar", () => {
  const jargon =
    /\b(?!CRLF|KPL|LF)[A-Z]{2,}\b|\b(ID|\w+List|Expr\d?|[Ll]-[Vv]alue|receiver|prototype)\b/;
  for (const testCase of allCases()) {
    for (let seed = 0; seed < 8; seed++) {
      const { files, unsafe } = mutateCase(testCase, seed);
      const analysis = new Analysis({
        packageName: "T",
        unsafe,
        readFile: (name) => files[name],
      });
      for (const { message } of diagnosticsOf(analysis)) {
        const words = message.replace(/'[^']*'/g, "").replace(/: .*$/m, "");
        assert.doesNotMatch(words, jargon, message);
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
  ];
  for (const [file, from, to, at] of cases) {
    const files = edited(file, from, to);
    const found = errors(files).map(([text]) => text);
    assert.deepEqual(found, [at], `${from} -> ${to}`);
  }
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

test("a syntax error outside of a function hides what may follow from it", () => {
  const files = edited("Zoo.h", "legs: int", "legs int");
  const found = errors(files);
  assert.equal(found.length, 1);
  assert.match(found[0][1], /as in 'legs: int'$/);
});

test("errors in a header are referred to from the package that uses it", () => {
  const files = edited("Base.h", "endClass", "");
  const found = diagnosticsOf(analyze(files));
  assert.ok(found.some(({ span }) => span.file === "Base.h"));
  const { span, severity } = found[found.length - 1];
  assert.equal(files["Zoo.h"].slice(span.start, span.end), "Base");
  assert.equal(severity, "warning");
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
  assert.equal(at("Zoo.k", "e|ndIf", hoverAt), undefined);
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
  assert.equal(complete("a at: 1", "a at: |").context, "any");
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
    // Only make knows.
    ["\tkpl Zoo $(KPLFLAGS)", undefined],
    ["\tkpl Zoo -d $(shell pwd)/", undefined],
    ["A = $(A) $(A)\n\tkpl Zoo $(A)", undefined],
  ]) {
    assert.deepEqual(optionsFromMakefile(makefile, "Zoo"), expected, makefile);
  }
});

test("only a close name is suggested", () => {
  assert.equal(closestName("cuont", ["amount", "count"]), "count");
  assert.equal(closestName("thread", ["Thread", "threads"]), "Thread");
  assert.equal(closestName("x", ["foo", "bar"]), undefined);
});

test("a file that ends anywhere can be asked anything", () => {
  for (const file of ["Zoo.h", "Zoo.k"]) {
    for (let end = 0; end < ZOO[file].length; end += 7) {
      const files = { ...ZOO, [file]: ZOO[file].slice(0, end) };
      const analysis = analyze(files);
      diagnosticsOf(analysis);
      outlineOf(analysis, file);
      for (let offset = 0; offset <= end; offset += 41) {
        hoverAt(analysis, file, offset);
        definitionAt(analysis, file, offset);
      }
      completionsAt(analysis, file, end);
    }
  }
});
