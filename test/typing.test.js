const assert = require("node:assert/strict");
const test = require("node:test");
const { applyEdits } = require("../out/formatters/edits");
const { formatBlitz } = require("../out/formatters/blitzFormatter");
const { formatKpl } = require("../out/formatters/kplFormatter");
const { allCases: blitzCases } = require("./assembler/cases");
const { allCases: kplCases } = require("./compiler/cases");
const { configure, open } = require("./typingEditor");

/** The text without the margin that it has in this file. */
function dedent([text]) {
  const lines = text.replace(/^\n/, "").trimEnd().split("\n");
  const margin = Math.min(
    ...lines.filter((l) => l.trim()).map((l) => l.search(/\S/))
  );
  return lines.map((l) => l.slice(margin) + "\n").join("");
}

/** Types something where the "|" is. */
async function typed(marked, keys, { language, atOnce } = {}) {
  const editor = open(marked, language);
  await editor.type(keys, atOnce);
  return editor.show();
}

const inFunction = (...lines) =>
  ["code T", "  function f ()", ...lines, "  endFunction", "endCode", ""].join(
    "\n"
  );

test("Enter inserts the end of a block below the cursor", async () => {
  const cases = [
    ["if x == 1", "endIf"],
    ["while x", "endWhile"],
    ["for i = 1 to 3 -- all", "endFor"],
    ["for (i = 1; i < 3; i = i + 1)", "endFor"],
    ["switch x", "endSwitch"],
    ["do", "until"],
    ["try", "endTry"],
    ["f = function (a: int)", "endFunction"],
  ];
  for (const [line, end] of cases) {
    assert.equal(
      await typed(inFunction(`    ${line}|`), "\n"),
      inFunction(`    ${line}`, "      |", `    ${end}`)
    );
  }
  for (const [start, end] of [
    ["class A", "endClass"],
    ["interface A", "endInterface"],
    ["behavior A", "endBehavior"],
    ["type R = record", "endRecord"],
    ["function f (a: int) returns int", "endFunction"],
  ]) {
    assert.equal(
      await typed(`code T\n  ${start}|\nendCode\n`, "\n"),
      `code T\n  ${start}\n    |\n  ${end}\nendCode\n`
    );
  }
  assert.equal(
    await typed("code T\n  behavior A\n    method m ()|\n  endBehavior\n", "\n"),
    "code T\n  behavior A\n    method m ()\n      |\n    endMethod\n  endBehavior\n"
  );
  for (const [start, end] of [
    ["code T", "endCode"],
    ["header T", "endHeader"],
  ]) {
    assert.equal(await typed(`${start}|`, "\n"), `${start}\n  |\n${end}`);
  }
});

test("only a missing end is inserted, and the one of the right block", async () => {
  const nested = inFunction(
    "    if a",
    "      if b|",
    "      x = 1",
    "    endIf"
  );
  assert.equal(
    await typed(nested, "\n"),
    inFunction(
      ...["    if a", "      if b", "        |", "      endIf"],
      ...["      x = 1", "    endIf"]
    )
  );
  for (const body of [
    ["    if a|", "    endIf"],
    ["    if a|", "      x = 1", "    else", "    endIf"],
    ["    if a x = 1 endIf|"],
    ["    if a| x = 1"],
    ["    if a &&|"],
    ["    x = 1 -- if a|"],
    ["    -- if a|"],
    ["    /*", "    if a|", "    */"],
    ['    print ("', "    if a|", '    ")'],
  ]) {
    const text = await typed(inFunction(...body), "\n");
    const count = (all) => all.split("endIf").length;
    assert.equal(count(text), count(body.join("\n")), text);
  }
  // Types of functions, and what has no body.
  for (const text of [
    "code T\n  type F = function (int)|\nendCode\n",
    "code T\n  var g: ptr to function (int)|\nendCode\n",
    "header T\n  functions\n    f ()|\nendHeader\n",
    "header T\n  function f ()|\nendHeader\n",
    "header T\n  class A\n    methods\n      m ()|\n  endClass\nendHeader\n",
  ]) {
    assert.doesNotMatch(await typed(text, "\n"), /endFunction|endMethod/);
  }
});

test("the end is not inserted if the setting is off", async () => {
  configure("kpl-linter.autoCloseBlocks", false);
  const text = await typed(inFunction("    if a|"), "\n");
  configure("kpl-linter.autoCloseBlocks", undefined);
  assert.equal(text, inFunction("    if a", "      |"));
});

test("there is one end if somebody types it, too", async () => {
  const start = inFunction("    |");
  const result = inFunction("    if a", "      x = 1", "    endIf|");
  for (const atOnce of [1, 2, 3, 5, 8, 100]) {
    const text = await typed(start, "if a\nx = 1\nendIf", { atOnce });
    assert.equal(text, result, `${atOnce} at once`);
  }
  assert.equal(
    await typed(start, "do\nx = 1\nuntil x > 1"),
    inFunction("    do", "      x = 1", "    until x > 1|")
  );
  // The end of the outer block is still needed.
  assert.equal(
    await typed(start, "if a\nif b\nendIf"),
    inFunction("    if a", "      if b", "      endIf|", "    endIf")
  );
  const editor = open(start);
  await editor.type("if a\n");
  const at = editor.cursor();
  await editor.replace({ start: at, end: at, text: "x = 1\n    endIf\n" });
  assert.equal(editor.show().split("endIf").length, 2);
});

test("a typed end is the only one inside of an unfinished block", async () => {
  const start = inFunction("    if x", "      |");
  const body = ["      if a", "        y = 1", "      endIf|"];
  const nested = [
    ...["      while a", "        if b", "          y = 1"],
    ...["        endIf", "      endWhile", "    endIf|"],
  ];
  for (const lines of [body, nested]) {
    const result = inFunction("    if x", ...lines);
    const keys = withoutIndent(lines.join("\n")).replace("|", "");
    for (const atOnce of [1, 2, 3, 5]) {
      assert.equal(await typed(start, keys, { atOnce }), result);
    }
  }
  // Also if the block has moved since.
  const editor = open(start);
  await editor.type("if a\n");
  const at = editor.show().indexOf("    if x");
  await editor.replace({ start: at, end: at, text: "    z = 1\n" });
  await editor.type("y = 1\nendIf");
  assert.equal(editor.show(), inFunction("    z = 1", "    if x", ...body));
});

test("ends that are typed fast leave no other ones behind", async () => {
  const start = inFunction("    while x", "      |", "    endWhile");
  for (const keys of [
    "while b\ny\nendWhile",
    "if ax\nif bx\nendIf\nendIf",
    "while b\nif a\nendIf\nendWhile",
  ]) {
    for (const atOnce of [1, 2, 3, 4, 5]) {
      const text = await typed(start, keys, { atOnce });
      assert.equal(
        withoutIndent(text),
        withoutIndent(start.replace("|", `${keys}|`)),
        `${atOnce} at once`
      );
    }
  }
});

test("an end stays while its block needs it, wherever that starts", async () => {
  const editor = open(inFunction("    |"));
  await editor.type("if a\n");
  const at = editor.cursor() - "    if a\n      ".length;
  await editor.replace({ start: at, end: at + 2, text: "" });
  await editor.type("if b\nx = 1\nendIf");
  assert.match(editor.show(), /x = 1\n +endIf\|\n {4}endIf\n/);
});

test("undo and redo are left alone", async () => {
  const start = inFunction("    if a|");
  const editor = open(start);
  await editor.type("\n");
  const closed = editor.show();
  assert.equal(closed, inFunction("    if a", "      |", "    endIf"));
  // The end belongs to the Enter, and goes and comes with it.
  await editor.undo();
  assert.equal(editor.show(), start);
  await editor.redo();
  assert.equal(editor.show(), closed);

  // Without the end, and then without the line break as well.
  const [end] = /\n +endIf/.exec(closed);
  const at = closed.replace("|", "").indexOf(end);
  await editor.replace({ start: at, end: at + end.length, text: "" });
  const opened = editor.show();
  await editor.replace({ start: at - "\n      ".length, end: at, text: "" });
  assert.equal(editor.show(), start);
  await editor.undo();
  assert.equal(editor.show(), opened);
});

test("each cursor gets its own end", async () => {
  // Only the last line gets none, as the cursor there would end up behind it.
  for (const atOnce of [1, 2, 3, 4]) {
    assert.equal(
      await typed(
        "code T\n  function f ()\n    if a|\n    while b|\n  endFunction\n  function g ()|",
        "\nxyz",
        { atOnce }
      ),
      "code T\n  function f ()\n    if a\n      xyz|\n    endIf\n    while b\n      xyz|\n    endWhile\n  endFunction\n  function g ()\n    xyz|",
      `${atOnce} at once`
    );
  }
});

const PROGRAM = dedent`
  code T
    uses System

    const
      A = 1
      B = 2

    -- What it does
    function main ()
      var
        x: int
        y: int
      x = 1
      if x == 1
        y = foo (x,
                 y)
      elseIf x == 2
        y = 2
      else
        y = 3
      endIf
      switch x
        case 1:
          return
        case 2:
          while y
            y = y - 1
          endWhile
          break
        default:
          return
      endSwitch
      try
        throw Bad ()
      catch Bad ():
        x = 2
      endTry
      do
        x = x + 1
      until x > 3
    endFunction

    class C
      superclass Object
      fields
        a: int
      methods
        m ()
    endClass

    behavior C
      method m ()
        var i: int
        for i = 1 to 3
          a = i
        endFor
      endMethod

      method n ()
        -- Nothing yet
      endMethod
    endBehavior
  endCode
`;

const withoutIndent = (text) => text.replace(/^[ \t]+/gm, "").trimEnd();

test("a program lands where the formatter would put it", async () => {
  const code = PROGRAM.replace("  uses System\n\n", "");
  const format = (text) =>
    applyEdits(text, formatKpl(text, { tabSize: 2, insertSpaces: true }));
  assert.equal(format(code), code);
  for (const atOnce of [1, 2, 3, 7, 20]) {
    const text = await typed("|", withoutIndent(code), { atOnce });
    assert.equal(text, `${code.trimEnd()}|`, `${atOnce} at once`);
  }
});

test("code takes on the style of the code around it", async () => {
  const start = (more) => dedent`
    code T
      function g ()
        var a: int
          a = 1
          if a == 1
            a = 2
          endIf
        endFunction
    MORE
    endCode
  `.replace("MORE\n", more);
  assert.equal(
    await typed(
      start("|\n"),
      "function f ()\nvar b: int\nb = 1\nif b == 2\nb = 3\nendIf\nendFunction"
    ),
    start(
      "  function f ()\n    var b: int\n      b = 1\n      if b == 2\n        b = 3\n      endIf\n    endFunction|\n"
    )
  );
});

test("a completed function takes on that style as well", async () => {
  const start =
    "code T\n  function f ()\n    var a: int\n      a = 1\n    endFunction\n";
  for (const [before, inserted] of [
    ["  ", "function g ()"],
    ["  function ", "g ()"],
  ]) {
    const editor = open(`${start}${before}|\nendCode\n`);
    const at = editor.cursor();
    const text = `${inserted}\n    \n  endFunction`;
    await editor.replace({ start: at, end: at, text });
    assert.equal(
      editor.show(),
      `${start}  function g ()\n      \n    endFunction|\nendCode\n`
    );
  }
});

test("a snippet does not move a line that was there before", async () => {
  const inserted = "record\n  name: int\nendRecord";
  const line = "        var r: ";
  const editor = open(inFunction(`${line}|`));
  const at = editor.cursor();
  await editor.replace({ start: at, end: at, text: inserted });
  assert.ok(editor.show().includes(`\n${line}record\n`), editor.show());
  // Nor one that was moved before it had anything on it.
  const moved = open(inFunction("    x = 1|"));
  await moved.type("\n  ");
  const cursor = moved.cursor();
  const text = "if a\n  x = 1\nendIf";
  await moved.replace({ start: cursor, end: cursor, text });
  assert.match(moved.show(), /\n {6}if a\n/);
});

test("a file can get another language while it is open", async () => {
  const editor = open("code T\n|", "kpl");
  await editor.type("if");
  editor.changeLanguage("blitz-asm");
  await editor.type("\n\tfoo:");
  assert.match(editor.show(), /\nfoo:/);
});

test("nothing that is typed gets lost, whatever it is", async (t) => {
  const complaints = t.mock.method(console, "error", () => {});
  const visible = (text) => text.replace(/\s/g, "");
  const kpl = kplCases().flatMap(({ files }) => Object.values(files));
  const programs = [
    ...kpl.map((text) => [text, "kpl"]),
    ...blitzCases().map(({ text }) => [text, "blitz-asm"]),
  ];
  for (const [i, [text, language]] of programs.entries()) {
    // In the middle of the rest, and with broken lines.
    const lines = text.replace(/[|\r]/g, "").split("\n");
    const from = (i * 7) % lines.length;
    const keys = lines.slice(from, from + 20).join("\n").slice(3);
    const marked = [...lines.slice(0, from), "|", ...lines.slice(from)];
    const editor = open(marked.join("\n"), language);
    await editor.type(keys, 1 + (i % 4));
    let found = 0;
    const all = visible(keys);
    for (const char of visible(editor.show())) {
      found += Number(char === all[found]);
    }
    assert.equal(found, all.length, `${i}: ${keys}`);
  }
  assert.equal(complaints.mock.callCount(), 0);
});

test("a line that was indented by hand stays there", async () => {
  const editor = open(inFunction("    x = 1|"));
  await editor.type("\n");
  const at = editor.cursor();
  await editor.replace({ start: at - 2, end: at, text: "" });
  await editor.type("y = 2\n");
  assert.match(editor.show(), /\n {2}y = 2\n/);
});

test("a line that was cleared and typed again lines up", async () => {
  const start = inFunction("    if a", "      |x = 1", "    endIf");
  const editor = open(start);
  const at = editor.cursor();
  for (const _ of "x = 1") {
    await editor.replace({ start: at, end: at + 1, text: "" });
  }
  await editor.type("else");
  assert.equal(editor.show(), start.replace("  |x = 1", "else|"));
  // But not one that was indented by hand while it was blank.
  const moved = open(inFunction("    if a|", "    endIf"));
  await moved.type("\n  x");
  const { length } = moved.show().split("|")[0];
  await moved.replace({ start: length - 1, end: length, text: "" });
  await moved.type("else");
  assert.match(moved.show(), /\n {8}else\|\n/);
});

test("a line that was there before can be indented by hand", async () => {
  const before = ["    if a", "      x = 1", "    endIf"];
  const lineStart = (text, line) =>
    text.split("\n").slice(0, line).join("\n").length + 1;
  const text = inFunction(...before);
  for (const by of ["  ", "\t", " "]) {
    const editor = open(`|${text}`);
    const [x, endIf, endFunction] = [3, 4, 5].map((n) => lineStart(text, n));
    // One line after another, and several at once.
    await editor.replace({ start: endFunction, end: endFunction, text: by });
    await editor.replace(
      { start: x, end: x, text: by },
      { start: endIf, end: endIf, text: by }
    );
    assert.equal(
      editor.show(),
      `|${text
        .replace("      x", `${by}      x`)
        .replace("    endIf", `${by}    endIf`)
        .replace("  endFunction", `${by}  endFunction`)}`
    );
  }
  assert.equal(
    await typed("\tret\n|foo:\n", "\t", { language: "blitz-asm" }),
    "\tret\n\t|foo:\n"
  );
});

test("a blank line in the first column is no obstacle", async () => {
  for (const atOnce of [1, 2, 3]) {
    assert.equal(
      await typed("code T\nfunction f ()|\nendCode\n", "\n\nx = 1", {
        atOnce,
      }),
      "code T\nfunction f ()\n\n  x = 1|\nendFunction\nendCode\n",
      `${atOnce} at once`
    );
  }
});

test("Enter in the middle of a comment continues it", async () => {
  assert.equal(
    await typed(inFunction("    x = 1   -- one |two"), "\n"),
    inFunction("    x = 1   -- one ", "            -- |two")
  );
  assert.equal(
    await typed(inFunction("    -- one| two"), "\n"),
    inFunction("    -- one", "    -- |two")
  );
  assert.equal(
    await typed("\tadd\tr1,r2,r3\t! one |two\n", "\n", {
      language: "blitz-asm",
    }),
    "\tadd\tr1,r2,r3\t! one \n\t\t\t\t! |two\n"
  );
  assert.equal(
    await typed('\t.ascii\t"! |x"\n', "\n", { language: "blitz-asm" }),
    '\t.ascii\t"! \n\t|x"\n'
  );
});

test("Blitz code lands in its columns", async () => {
  const code = dedent`
    main:
    	set	10,r1			! count
    loop:
    	cmp	r1,0
    	sub	r1,1,r1			! down
    	ret
    x:	.word	1
    y:	.word	2
  `;
  const options = { tabSize: 8, insertSpaces: false };
  assert.equal(applyEdits(code, formatBlitz(code, options)), code);
  const keys = withoutIndent(code).replace(/\t+/g, "\t");
  for (const atOnce of [1, 2, 3, 7]) {
    assert.equal(
      await typed("|", keys, { language: "blitz-asm", atOnce }),
      `${code.trimEnd()}|`,
      `${atOnce} at once`
    );
  }
  assert.equal(
    await typed("\tadd\tr1,r2,r3\n\t|", "foo:", { language: "blitz-asm" }),
    "\tadd\tr1,r2,r3\nfoo:|"
  );
});
