const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const { applyEdits } = require("../out/formatters/edits");
const { formatKpl } = require("../out/formatters/kplFormatter");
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

/** Formats only some lines, which are counted from 1. */
function formatLines(text, first, last, options = SPACES) {
  const ends = [...text.matchAll(/\n|$/g)].map(({ index }) => index);
  const [start, end] = [first > 1 ? ends[first - 2] + 1 : 0, ends[last - 1]];
  const edits = formatKpl(text, options, (a, b) => start <= a && b <= end);
  for (const edit of edits) {
    assert.ok(start <= edit.start && edit.end <= end, "outside of the lines");
  }
  return applyEdits(text, edits);
}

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
    "x=self!=y": "x = self != y",
    "x=a arraySize!=b asInteger-1": "x = a arraySize != b asInteger - 1",
    'x="a\\n"*2': 'x = "a\\n" * 2',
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

test("a '*' after a string that spans lines starts a statement", () => {
  const before = 'code T\nfunction f ()\nx="a\nb" *p=1\nendFunction\nendCode\n';
  assert.match(format(before), /\nb" \*p = 1\n/);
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

test("the rest of a statement moves with what it is aligned with", () => {
  inFunction(
    dedent`
      total=total+a+
            b
      ok=a==1&&
         b==2
      foo(a,
          b+c+
            d)
      x=a+(b+
           c)+
        d
    `,
    dedent`
      total = total + a +
              b
      ok = a == 1 &&
           b == 2
      foo (a,
           b + c +
               d)
      x = a + (b +
               c) +
          d
    `
  );
});

test("a value may start below its 'return', if there has to be one", () => {
  const before = dedent`
    code T
      function f () returns bool
        return
          a == 1 ||
          b == 2
      endFunction
      function g ()
        debug
        return
          x = 1
      endFunction
    endCode
  `;
  const after = before.replace("      x = 1", "    x = 1");
  assert.equal(format(before), after);
});

test("a method with keywords can go on in the next line", () => {
  const before = dedent`
    header T
      class C
        superclass Object
        methods
          at: (x: int)
             put: (y: int) returns int
          foo (x: ptr to function (int))
             at: (x: int) returns ptr to function (int)
             baz: (x: int)
      endClass
      interface I
        messages
          at: (x: ptr to function (int))
             put: (y: int)
      endInterface
    endHeader
  `;
  const after = before
    .replace("         at: (x: int) returns", "      at: (x: int) returns")
    .replace("         baz:", "      baz:");
  assert.equal(format(before), after);
});

test("packages line up, and so do the names that one gets", () => {
  const before = dedent`
    header T
      uses List renaming Add to ListAdd,
             Remove to ListRemove,
         System renaming
             a to b,
           c to d,
         Thread
    endHeader
  `;
  const after = dedent`
    header T
      uses List renaming Add to ListAdd,
                         Remove to ListRemove,
           System renaming
             a to b,
             c to d,
           Thread
    endHeader
  `;
  assert.equal(format(before), after);
});

test("a record on the line of a 'var' is level with what follows", () => {
  const before = dedent`
    code T
      type A = record
        x: int
      endRecord
           B = record
        x: int
      endRecord
      type C = record
             x: int
           endRecord
      function f ()
        var g: ptr to function () = function ()
            debug
          endFunction
            y: int
        y = 1
      endFunction
    endCode
  `;
  const after = dedent`
    code T
      type A = record
             x: int
           endRecord
           B = record
             x: int
           endRecord
      type C = record
        x: int
      endRecord
      function f ()
        var g: ptr to function () = function ()
              debug
            endFunction
            y: int
        y = 1
      endFunction
    endCode
  `;
  assert.equal(format(before), after);
});

test("lists hold more than one name in a line, and types of functions", () => {
  const before = dedent`
    header T
      class C
        superclass Object
        fields
         a, b: int
         c: int
        methods
         each (f: ptr to function (ptr to T))
         next ()
      endClass
    endHeader
  `;
  assert.equal(format(before), before.replace(/^ {5}(?=\w)/gm, "      "));
  inFunction(
    dedent`
      var
       i, j: int
       k: int
      debug
    `,
    dedent`
      var
        i, j: int
        k: int
      debug
    `
  );
});

test("the statements of a 'case' go below it", () => {
  inFunction(
    dedent`
      switch x
      case 1:
      debug
      default:
            debug
      endSwitch
    `,
    dedent`
      switch x
        case 1:
          debug
        default:
          debug
      endSwitch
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

      foo(1)    -- in a paragraph
      z = 3

      x=1+2     -- in another one
      debug --  -- why
                -- and why not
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

      foo (1)    -- in a paragraph
      z = 3

      x = 1 + 2     -- in another one
      debug --  -- why
                -- and why not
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
      type
        A= record
          id     : int
          name   :char
          longest: ptr to   int
          a : int
        endRecord
    endCode
  `;
  const after = dedent`
    code T
      const
        A        = 1
        LONG     = 2
        B = 3
      var x: int
      type
        A = record
          id     : int
          name   : char
          longest: ptr to int
          a: int
        endRecord
    endCode
  `;
  assert.equal(format(before), after);
});

test("aligned colons that end up with one space in front lose it", () => {
  const before = "code T\nvar a,b  : int\n    abcd : int\nendCode\n";
  const after = "code T\n  var a, b: int\n      abcd: int\nendCode\n";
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

test("a comment goes with a list whose last record is further in", () => {
  const text = dedent`
    header T
      type
        A = int
        B =
            record
              x: int
            endRecord
        -- about the types
      class C
        superclass D
        methods
          foo (a: int,
               b: record
                 x: int
               endRecord) returns ptr to
            int
          -- about the methods
      endClass
    endHeader
  `;
  assert.equal(format(text), text);
});

test("a comment goes in below a block that ends behind other code", () => {
  const text = dedent`
    switch x
      case 1:
        switch y
          case 1: debug
          default: endSwitch
        -- about the rest of case 1
    endSwitch
  `;
  inFunction(text, text);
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

test("what is below code after a long comment moves along with it", () => {
  assert.equal(
    format("code T\nvar /* a\n*/ x: int\n y: int\nendCode\n"),
    "code T\n  var /* a\n  */ x: int\n     y: int\nendCode\n"
  );
});

test("a comment in the first column stays unless the code is there", () => {
  assert.equal(
    format(
      "code T\n-- x\nvar x: int\n-- f\n function f ()\nendFunction\nendCode\n"
    ),
    "code T\n  -- x\n  var x: int\n-- f\n  function f ()\n  endFunction\nendCode\n"
  );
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
  // With spaces, a tab in the file counts as 8.
  assert.equal(
    format("code T\n  const A = 1 +\n\t    2\n /* a\n\t*/\nendCode\n"),
    "code T\n  const A = 1 +\n            2\n  /* a\n         */\nendCode\n"
  );
});

test("a file with a syntax error, or in C, stays as it is", () => {
  for (const text of [
    "code T\n  function f ()\n  if a\n    x=1\n  endFunction\nendCode\n",
    'code T\n  var s: String =   "é"\nendCode\n',
    "code T\n  var x:   int  \u00e9\nendCode\n",
    "code T\n  var c: char =   'é'\nendCode\n",
    "code T\nendCode\nmore   more\n",
    "code T /* never closed\nendCode\n",
    "#include <stdio.h>\n  int   main ();\n",
    "header   \n",
    "",
  ]) {
    assert.deepEqual(formatKpl(text, SPACES), []);
  }
});

test("the longest lines, lists, and comments are no problem", () => {
  const inBody = (body) =>
    `code T\nfunction f ()\n${body}endFunction\nendCode\n`;
  const line = `${"debug  ".repeat(50000)}-- c\n`;
  const start = performance.now();
  for (const text of [
    inBody(line + line),
    inBody(`x =\n${"    a +\n".repeat(20000)}    a\n`),
    `code T\n/*\n${"  x\n".repeat(200000)}*/\nendCode\n`,
  ]) {
    assert.notEqual(format(text), text);
  }
  // Seconds more if the time grows with the square of the length.
  assert.ok(performance.now() - start < 2500);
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

test("a formatted file stays the same when formatted in pieces", () => {
  const cases = allCases();
  let count = 0;
  for (let seed = 0; seed < 300; seed++) {
    const { files } = mutateCase(cases[seed % cases.length], seed);
    for (const [name, text] of Object.entries(files)) {
      const scrambled = scramble(text, seed);
      const lines = scrambled.split("\n").length;
      const first = 1 + (seed % lines);
      const last = Math.min(lines, first + (seed % 7));
      formatLines(scrambled, first, last);

      const formatted = format(scrambled);
      const end = formatted.split("\n").length;
      for (let n = 1; n <= end; n += 5) {
        const where = `${name} of seed ${seed}, line ${n}`;
        const upTo = Math.min(n + 4, end);
        assert.equal(formatLines(formatted, n, upTo), formatted, where);
        count++;
      }
    }
  }
  assert.ok(count > 1000);
});

const LANGUAGE = JSON.parse(
  fs.readFileSync(
    path.join(__dirname, "..", "language-configuration-kpl.json"),
    "utf8"
  )
);

/**
 * Which lines of a text end up at another level than theirs when typed.  VS
 * Code indents a line when Enter is pressed, and again when it starts to match
 * "decreaseIndentPattern".  Each is put right before the next one is typed.  On
 * a blank line the rules for Enter see only that line and the one above it.
 */
function wrongWhileTyping(text) {
  const { indentationRules, onEnterRules } = LANGUAGE;
  const goesIn = new RegExp(indentationRules.increaseIndentPattern);
  const goesOut = new RegExp(indentationRules.decreaseIndentPattern);
  const levelOf = (line) => line.search(/\S/) / 2;
  const typed = [];
  const wrong = [];
  const afterEnter = () => {
    const [previous = "", current] = typed.slice(-2);
    const above = typed.length > 1 ? current : previous;
    if (!typed.length) {
      return 0;
    }
    const rule = onEnterRules.find(
      ({ beforeText, previousLineText = "" }) =>
        new RegExp(beforeText).test(above) &&
        new RegExp(previousLineText).test(previous)
    );
    if (rule) {
      const by = { indent: 1, none: 0, outdent: -1 }[rule.action.indent];
      return above.match(/^ */)[0].length / 2 + by;
    }
    const last = typed.findLast((l) => l.trim());
    return levelOf(last) + Number(goesIn.test(last));
  };
  /** From the closest line that goes in or out, whatever is in between. */
  const forCloser = () => {
    const from = typed.findLast((l) => goesIn.test(l) || goesOut.test(l));
    return levelOf(from) - Number(!goesIn.test(from));
  };
  for (const line of text.trimEnd().split("\n")) {
    const words = line.trim();
    let level = afterEnter();
    for (let n = 1; n <= words.length; n++) {
      if (
        goesOut.test(words.slice(0, n)) &&
        !goesOut.test(words.slice(0, n - 1))
      ) {
        level = forCloser();
      }
    }
    if (words && level !== levelOf(line)) {
      wrong.push(words);
    }
    typed.push(words ? line : "  ".repeat(level));
  }
  return wrong;
}

test("selected lines get the indentation of the others", () => {
  const original = dedent`
    code T
      function f ()
        -- What it does
        var x: int
          x = 1
          if x == 2
            x = 3
          endIf
        endFunction

      function g ()
        -- What it does
        var x: int
          while x < 3
            x = x + 1
          endWhile
        endFunction
    endCode
  `;
  // Each line on its own, all together, and a function without the other one.
  const count = original.trimEnd().split("\n").length;
  const flat = original.replace(/^ +/gm, "");
  for (let n = 1; n <= count; n++) {
    assert.equal(formatLines(original, n, n), original);
  }
  assert.equal(formatLines(original, 11, 17), original);
  const half = [
    ...original.split("\n").slice(0, 10),
    ...flat.split("\n").slice(10, 17),
    ...original.split("\n").slice(17),
  ].join("\n");
  assert.equal(formatLines(half, 11, 17), original);
  assert.equal(formatLines(flat, 1, count), format(flat));
  assert.notEqual(format(original), original);
});

test("selected comments and columns stay in line with the others", () => {
  const text = dedent`
    code T
      const
        A      = 1      -- one
        LONGER   =   22     -- two
        B      = 3      -- three
    endCode
  `;
  assert.equal(
    formatLines(text, 4, 4),
    text.replace("LONGER   =   22     --", "LONGER = 22     --")
  );
});

test("only selected blank lines go", () => {
  const text = "code T\n\n\n\n  const A = 1  \n\n\n\nendCode\n";
  assert.equal(formatLines(text, 3, 3), text);
  assert.equal(
    formatLines(text, 2, 3),
    "code T\n\n\n  const A = 1  \n\n\n\nendCode\n"
  );
  assert.equal(
    formatLines(text, 5, 8),
    "code T\n\n\n\n  const A = 1\n\nendCode\n"
  );
});

test("a value goes under an operator only by chance", () => {
  const text = (condition, value) =>
    `code T\n  function f ()\n    ${condition}\n        ${value}\n      z = 1\n    endIf\n  endFunction\nendCode\n`;
  assert.equal(
    format(text("if x==1||", "y==2")),
    text("if x == 1 ||", "y == 2")
  );
});

test("the indentation while typing agrees with the formatter", () => {
  const code = dedent`
    code T
      enum ONE, TWO
      function f (x: int)
        var
          y: int
        if x == 1 -- wait until ready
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
        switch x
          case 1:
            debug
            break
          default:
            debug
        endSwitch
      endFunction
      function g ()
        var -- one
          x: int
          y: int
      endFunction
      behavior C
        method m ()
          var
            x: int
        endMethod
      endBehavior
      type
        R = record
          a: int
        endRecord
  `;
  const header = dedent`
    header T
      class C
        superclass Object
        fields
          x: int
        methods
          m ()
      endClass
      const
        A = 1
      functions
        f ()
    endHeader
  `;
  // Without "endCode", which VS Code would put next to the "type".
  assert.equal(format(`${code}endCode\n`), `${code}endCode\n`);
  assert.equal(format(header), header);
  // Nothing tells the end of these lists while typing.
  assert.deepEqual(wrongWhileTyping(code), ["if x == 1 -- wait until ready"]);
  assert.deepEqual(wrongWhileTyping(header), ["methods", "functions"]);
  for (const above of ["functions", "var -- one", "case 1:", "while x"]) {
    assert.deepEqual(wrongWhileTyping(`${above}\n\n  x\n`), [], above);
  }

  const { start, end } = LANGUAGE.folding.markers;
  let depth = 0;
  for (const line of code.trimEnd().split("\n")) {
    depth += new RegExp(start).test(line) - new RegExp(end).test(line);
    assert.ok(depth > 0, line);
  }
  assert.equal(depth, 1);
});

test("a long line of spaces does not hold up the indentation", () => {
  const { indentationRules, onEnterRules, folding } = LANGUAGE;
  const patterns = [
    indentationRules.increaseIndentPattern,
    indentationRules.decreaseIndentPattern,
    ...onEnterRules.map(({ beforeText }) => beforeText),
    folding.markers.start,
    folding.markers.end,
  ];
  const line = `${" ".repeat(100000)}x`;
  const start = performance.now();
  patterns.forEach((pattern) => new RegExp(pattern).test(line));
  assert.ok(performance.now() - start < 500);
});
