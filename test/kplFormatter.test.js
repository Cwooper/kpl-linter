const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const { applyEdits, formatKpl } = require("../out/formatters/kplFormatter");
const { compile } = require("../out/parsers/kpl/compiler/compiler");
const {
  BLOCK_STATEMENTS,
  SPECIAL_STATEMENTS,
} = require("../out/constants/kplStatements");
const { allCases } = require("./compiler/cases");
const { mutateCase } = require("./compiler/mutate");

const SPACES = { tabSize: 2, insertSpaces: true };
const TABS = { tabSize: 4, insertSpaces: false };

const format = (text, options = SPACES) =>
  applyEdits(text, formatKpl(text, options));

/** The text without the margin that it has in this file. */
function dedent([text]) {
  const lines = text.replace(/^\n/, "").trimEnd().split("\n");
  const margin = Math.min(
    ...lines.filter((l) => l.trim()).map((l) => l.search(/\S/))
  );
  return lines.map((l) => l.slice(margin) + "\n").join("");
}

/** Checks how the lines of a function come out. */
function inFunction(before, after) {
  const wrap = (body, margin) =>
    `code T\n\n  function f ()\n${body.replace(
      /^(?=.)/gm,
      margin
    )}  endFunction\n\nendCode\n`;
  assert.equal(format(wrap(before, "      ")), wrap(after, "    "));
  assert.equal(format(wrap(after, "    ")), wrap(after, "    "));
}

test("blocks go in one level, and their ends line up with them", () => {
  const before = dedent`
    code T
    -----  Counter  -----
      behavior Counter
          ----------  Counter . Count  ----------
          method Count (to: int) returns int
            --
            -- Counts.
            --
              var i: int
                  sum: int = 0
              for i = 1 to to2
                if i == 3
                  sum = 0
                elseIf i == 4
                  sum = 1
                else
                    sum = sum + i
                endIf
              endFor
              switch sum
              case 1:
              case 2:
                return 1
              default: debug
              endSwitch
              try
                  throw Bad (1)
                catch Bad (n: int):
                  sum = n
              endTry
              do
              sum = sum - 1
              until sum < 0
              return sum
            endMethod
        endBehavior
    endCode
  `;
  const after = dedent`
    code T
    -----  Counter  -----
      behavior Counter
        ----------  Counter . Count  ----------
        method Count (to: int) returns int
          --
          -- Counts.
          --
          var i: int
              sum: int = 0
          for i = 1 to to2
            if i == 3
              sum = 0
            elseIf i == 4
              sum = 1
            else
              sum = sum + i
            endIf
          endFor
          switch sum
            case 1:
            case 2:
              return 1
            default: debug
          endSwitch
          try
            throw Bad (1)
          catch Bad (n: int):
            sum = n
          endTry
          do
            sum = sum - 1
          until sum < 0
          return sum
        endMethod
      endBehavior
    endCode
  `;
  const fix = (text) => text.replace(/\bto\b(?=:)/, "n").replace("to2", "n");
  assert.equal(format(fix(before)), fix(after));
});

test("declarations go below the word that starts their list", () => {
  const before = dedent`
    header T
    uses System,
       List
    const MAX = 3
     MIN = 1
    enum ONE,
    TWO, -- not a pair
      THREE
    type
      PAIR = record
               a,b: int   -- both
               next: ptr to PAIR
             endRecord
    functions
      external go (x: int)
    class Stack [ T: Object ]
     superclass Object
     fields
      items: array[10] of T
     methods
      Push (item: ptr to T)
      infix + (other: Stack[T]) returns bool
    endClass
    endHeader
  `;
  const after = dedent`
    header T
      uses System,
           List
      const MAX = 3
            MIN = 1
      enum ONE,
           TWO, -- not a pair
           THREE
      type
        PAIR = record
          a, b: int   -- both
          next: ptr to PAIR
        endRecord
      functions
        external go (x: int)
      class Stack [T: Object]
        superclass Object
        fields
          items: array [10] of T
        methods
          Push (item: ptr to T)
          infix + (other: Stack [T]) returns bool
      endClass
    endHeader
  `;
  assert.equal(format(before), after);
});

test("tokens have one space between them, or none", () => {
  const lines = {
    "foo(a,b)": "foo (a, b)",
    "p . foo( )": "p.foo ()",
    "x=a [i+1]* - 2": "x = a[i + 1] * -2",
    "* p = & q": "*p = &q",
    "if ! a&&b debug endIf": "if !a && b debug endIf",
    "x = new List[T] {2 of new List [T]}":
      "x = new List [T] { 2 of new List [T] }",
    "x = (p asPtrTo array[3] of int) [i]":
      "x = (p asPtrTo array [3] of int)[i]",
    "t at :1 put: 'x'": "t at: 1 put: 'x'",
    "for(i=1;i<3;i=i+1)debug endFor":
      "for (i = 1; i < 3; i = i + 1) debug endFor",
    'print ("a  b")   nl ()': 'print ("a  b") nl ()',
  };
  for (const [before, after] of Object.entries(lines)) {
    inFunction(`${before}\n`, `${after}\n`);
  }
});

test("no space goes away that keeps two tokens apart", () => {
  for (const line of ["x = - -y", "x = * *p", "x = 1 .next", "x = ! -1"]) {
    inFunction(`${line}\n`, `${line}\n`);
  }
});

test("a line that starts with a '(' or a '*' stays a line", () => {
  inFunction(
    dedent`
      x = y
      *p = 3
      x = y
      (p.next).go ()
    `,
    dedent`
      x = y
      *p = 3
      x = y
      (p.next).go ()
    `
  );
});

test("the rest of a statement stays where it is aligned", () => {
  inFunction(
    dedent`
      foo(a,
          b,
          -- the last one
          c)
      if a ||
         b
        debug
      endIf
      if a
          || b
        debug
      endIf
      p = new Pair {a = 1,
      b = 2}
      x =
      3
      f = function (n: int)
            debug
          endFunction
    `,
    dedent`
      foo (a,
           b,
           -- the last one
           c)
      if a ||
         b
        debug
      endIf
      if a
          || b
        debug
      endIf
      p = new Pair { a = 1,
                     b = 2 }
      x =
          3
      f = function (n: int)
        debug
      endFunction
    `
  );
});

test("comments behind code stay aligned with each other", () => {
  inFunction(
    dedent`
      foo(1)       -- one
      if a+b       -- two
        bar ()
        foo (2)    --   and three
                   --   to be exact
      endIf
      x = 1  -- alone
      y = 2--close
    `,
    dedent`
      foo (1)      -- one
      if a + b     -- two
        bar ()
        foo (2)    --   and three
                   --   to be exact
      endIf
      x = 1  -- alone
      y = 2 --close
    `
  );
});

test("tables stay tables, and other spaces go", () => {
  const before = dedent`
    code T
      const
        A        = 1
        LONG     = 2
        B =    3
      var  x  :   int
    endCode
  `;
  const after = dedent`
    code T
      const
        A        = 1
        LONG     = 2
        B = 3
      var x: int
    endCode
  `;
  assert.equal(format(before), after);
});

test("a comment goes with the code it was level with", () => {
  inFunction(
    dedent`
      if a
        x = 1
        -- about x
      -- about the rest
      else
        -- nothing to do
      endIf
      switch x
        case 1:
          break
          -- about the break
        -- about the default
        default:
          break
          -- at the end
      endSwitch
    `,
    dedent`
      if a
        x = 1
        -- about x
      -- about the rest
      else
        -- nothing to do
      endIf
      switch x
        case 1:
          break
          -- about the break
        -- about the default
        default:
          break
          -- at the end
      endSwitch
    `
  );
});

test("what is commented out moves as a whole or not at all", () => {
  const before = dedent`
    code T
      function f ()
          /*
             +---+
             | é |  /* nested */
             +---+
          */
          debug
    /*
          debug
    */
    -- debug
          debug
        endFunction
    endCode
  `;
  const after = dedent`
    code T
      function f ()
        /*
           +---+
           | é |  /* nested */
           +---+
        */
        debug
    /*
          debug
    */
    -- debug
        debug
      endFunction
    endCode
  `;
  assert.equal(format(before), after);
});

test("there is at most one blank line, and none at the ends", () => {
  assert.equal(
    format("\n\ncode T   \n\n \t\n\n  -- x\t \n\nendCode\n\n\n"),
    "code T\n\n  -- x\n\nendCode\n"
  );
});

test("line endings, tabs, and a missing last line break", () => {
  const text = 'code T\r\n\r\n\r\nvar s: String = "a\n\r\n  b"\r\nendCode';
  assert.equal(
    format(text.replace("a\n", "a")),
    'code T\r\n\r\n  var s: String = "a\r\n  b"\r\nendCode\r\n'
  );
  assert.equal(
    format("code T\nvar x: int\n    y: int\nendCode -- é", TABS),
    "code T\n\tvar x: int\n\t\ty: int\nendCode -- é\n"
  );
});

test("a file with a syntax error, or in C, stays as it is", () => {
  for (const text of [
    "code T\n  function f ()\n  if a\n    x=1\n  endFunction\nendCode\n",
    'code T\n  var s: String =   "é"\nendCode\n',
    "code T\n  var x:   int  \u00e9\nendCode\n",
    "code T\nendCode\nmore   more\n",
    "code T /* never closed\nendCode\n",
    "#include <stdio.h>\n  int   main ();\n",
    "header   \n",
    "",
  ]) {
    assert.deepEqual(formatKpl(text, SPACES), []);
  }
});

test("only what differs is replaced", () => {
  const clean = "code T\n\n  var x: int\n      y: int\n\nendCode\n";
  assert.deepEqual(formatKpl(clean, SPACES), []);
  assert.deepEqual(formatKpl(clean.replace("x: int", "x:   int"), SPACES), [
    { start: 17, end: 19, text: "" },
  ]);
});

test("the snippets are laid out in the same way", () => {
  const statements =
    /^(if|while|for|switch|try|do|else|elseIf|catch|case|default|var)$/;
  const fill = (snippet) =>
    snippet
      .replace(/\t/g, "  ")
      .replace("${1:initialization}", "x = 1 to 2")
      .replace("function ${1:name} ($2) $3", "function f ()")
      .replace("method ${1:name} ($2) $3", "method m ()")
      .replace("${1:name} ($2) $0", "m ()")
      .replace("(${2:error}", "(")
      .replace(/\$\{\d:(\w+)\}: \$0/, "$1: int")
      .replace(/\$\{\d:(\w+)\}/g, "$1")
      .replace(/\((\$\d)\)/, "()")
      .replace(/ *\$\d\n/g, "")
      .replace(/ *\$\d$/, "");
  const indent = (text, by) => text.replace(/^(?=.)/gm, " ".repeat(by));
  const inBody = (text) =>
    `code T\n  function f ()\n${indent(text, 4)}\n  endFunction\nendCode\n`;
  const inFile = (text) => `code T\n${indent(text, 2)}\nendCode\n`;
  const around = {
    else: (text) => inBody(`if a\n${text}\nendIf`),
    elseIf: (text) => inBody(`if a\n${text}\nendIf`),
    catch: (text) => inBody(`try\n${text}\nendTry`),
    case: (text) => inBody(`switch a\n${indent(text, 2)}\nendSwitch`),
    default: (text) => inBody(`switch a\n${indent(text, 2)}\nendSwitch`),
    code: (text) => `${text}\n`,
    header: (text) => `${text}\n`,
    method: (text) => inFile(`behavior B\n${indent(text, 2)}\nendBehavior`),
    record: (text) => inFile(`type R = ${text}`),
    fields: (text) =>
      inFile(`class C\n  superclass D\n${indent(text, 2)}\nendClass`),
    methods: (text) =>
      inFile(`class C\n  superclass D\n${indent(text, 2)}\nendClass`),
    class: (text) => inFile(text.replace("\n", "\n  superclass D\n")),
  };
  const snippets = [
    ...BLOCK_STATEMENTS.map(({ start, snippet }) => [start, snippet]),
    ...SPECIAL_STATEMENTS.map(({ keyword, snippet }) => [keyword, snippet]),
  ];
  for (const [word, snippet] of snippets) {
    const place = around[word] ?? (statements.test(word) ? inBody : inFile);
    const text = place(fill(snippet));
    const messy = text.replace(/^ +/gm, "");
    assert.notEqual(
      format(`${messy}\n`),
      `${messy}\n`,
      `${word} is KPL:\n${text}`
    );
    assert.equal(format(text), text);
  }
});

/** The tokens and comments of a text, found in another way than usual. */
function wordsOf(text) {
  const WORDS =
    /--.*|\/\*[^]*?\*\/|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|\w+|[-+*/\\!@#$%^&~`|?<>=]+|\S/g;
  return text
    .match(WORDS)
    ?.map((word) =>
      /^(--|\/\*)/.test(word) ? word.replace(/\s+/g, " ").trim() : word
    );
}

function reportsOf(files, unsafe) {
  const readFile = (name) => files[name];
  const { reports } = compile({ packageName: "T", unsafe, readFile });
  return reports.map(({ kind, message }) => [kind, message]);
}

/** Changes the spaces and line breaks in a program. */
function scramble(text, seed) {
  let state = seed;
  const below = (n) => {
    state = (Math.imul(state, 1103515245) + 12345) & 0x7fffffff;
    return (state >> 8) % n;
  };
  return text.replace(
    /(--.*|"(?:\\.|[^"\\])*")|\n[ \t]*|[ \t]+/g,
    (gap, keep) => {
      if (keep || below(3)) {
        return gap;
      } else if (gap.startsWith("\n")) {
        return (
          "\n".repeat(1 + below(3)) + ["\t", "", " "][below(3)].repeat(below(9))
        );
      }
      return below(9) ? " ".repeat(1 + below(4)) : "\n" + " ".repeat(below(9));
    }
  );
}

test("programs keep their tokens, comments, and errors", () => {
  const cases = allCases();
  let formatted = 0;
  for (let seed = 0; seed < 1500; seed++) {
    const { files, unsafe } = mutateCase(cases[seed % cases.length], seed);
    const options = seed % 2 ? SPACES : TABS;
    const before = {};
    const after = {};
    for (const [name, text] of Object.entries(files)) {
      before[name] = scramble(text, seed);
      after[name] = format(before[name], options);
      const where = `${name} of seed ${seed}`;
      assert.deepEqual(wordsOf(after[name]), wordsOf(before[name]), where);
      assert.equal(format(after[name], options), after[name], where);
      formatted += after[name] !== before[name];
    }
    // A line break at the end is what these errors ask for.
    const reports = reportsOf(before, unsafe);
    if (!reports.some(([, message]) => /in a -- comment/.test(message))) {
      assert.deepEqual(reportsOf(after, unsafe), reports, `seed ${seed}`);
    }
  }
  assert.ok(formatted > 500);
});

test("the indentation while typing agrees with the formatter", () => {
  const { indentationRules, folding } = JSON.parse(
    fs.readFileSync(
      path.join(__dirname, "..", "language-configuration-kpl.json"),
      "utf8"
    )
  );
  const [goesIn, goesOut, starts, ends] = [
    indentationRules.increaseIndentPattern,
    indentationRules.decreaseIndentPattern,
    folding.markers.start,
    folding.markers.end,
  ].map((pattern) => new RegExp(pattern));
  const text = dedent`
    code T
      enum ONE, TWO
      function f (x: int)
        if x == 1
          x = 2
        elseIf x == 2
          debug
        else
          try
            debug
          catch Bad ():
            while x < 3
              x = 3
            endWhile
          endTry
        endIf
        if x > 3 debug endIf
        do
          x = x - 1
        until x < 0
      endFunction
      type
        R = record
          a: int
        endRecord
  `;
  let depth = 0;
  let expected = 0;
  // Not "endCode": the end of a list such as "type" is not marked.
  assert.equal(format(`${text}endCode\n`), `${text}endCode\n`);
  for (const line of text.trimEnd().split("\n")) {
    expected -= goesOut.test(line) ? 2 : 0;
    assert.equal(line.search(/\S/), expected, line);
    expected += goesIn.test(line) ? 2 : 0;
    depth += starts.test(line) - ends.test(line);
    assert.ok(depth > 0, line);
  }
  assert.equal(depth, 1);
});
