// What the light bulb offers: each fix does what the message says, and leaves a
// program that the original compiler or assembler has less to say about.

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const { Analysis: BlitzAnalysis } = require("../out/parsers/blitz/analysis");
const { assemble } = require("../out/parsers/blitz/assembler/assembler");
const { FixableBlitz } = require("../out/parsers/blitz/fixes");
const { Analysis } = require("../out/parsers/kpl/analysis");
const { compile } = require("../out/parsers/kpl/compiler/compiler");
const { FixableKpl } = require("../out/parsers/kpl/fixes");
const {
  fixForAll,
  withEdits,
  workingFixes,
} = require("../out/parsers/shared/fixes");
const { allCases } = require("./assembler/cases");
const { randomNumbers } = require("./original");

const ZOO = {};
for (const name of ["Base.h", "Zoo.h", "Zoo.k"]) {
  ZOO[name] = fs.readFileSync(path.join(__dirname, "fixtures", name), "utf8");
}

const blitz = (text) => new FixableBlitz(new BlitzAnalysis(text));
const kpl = (files) =>
  new FixableKpl(
    new Analysis({
      packageName: "Zoo",
      unsafe: false,
      readFile: (name) => files[name],
    })
  );

const changed = (files, { edits }) =>
  Object.fromEntries(
    Object.entries(files).map(([name, text]) => [
      name,
      withEdits(
        text,
        edits.filter(({ file }) => file === name)
      ),
    ])
  );

/** Whether the original has nothing to say, which stops earlier than ours. */
const isAccepted = {
  blitz: (text) => assemble(text).reports.length === 0,
  kpl: (files) =>
    compile({
      packageName: "Zoo",
      unsafe: false,
      readFile: (name) => files[name],
    }).reports.length === 0,
};

const squeezed = (text) => text.replace(/[ \t]+/g, " ").replace(/^ | $/gm, "");

/** The one that needs no choice, as "Auto Fix" takes it. */
function sureFix(finding, program) {
  const fixes = workingFixes(finding, program);
  return fixes.length === 1 && !fixes[0].isGuess ? fixes[0] : undefined;
}

// ------------------------------------------------------------------- Blitz

// Each line, and what the first message about it leads to.
const BLITZ = [
  // Names of op-codes, directives, and registers.
  ["laod [r1],r2", "load [r1],r2"],
  ["ADD r1,r2,r3", "add r1,r2,r3"],
  ["bmi x", "bns x"],
  ["word 5", ".word 5"],
  [".globl x", ".export x"],
  [".extern foo", ".import foo"],
  ['.asciiz "a", "b"', '.ascii "a\\0"\n .ascii "b\\0"'],
  [".long 1,2", ".word 1\n .word 2"],
  [".p2align 2", ".align"],
  [".equ TWO, 1+1", "TWO = 1+1"],
  [".section .data", ".data"],
  ["add R1,r2,r3", "add r1,r2,r3"],
  ["store r1,[sp]", "store r1,[r15]"],
  ["add %r1,%r2,%r3", "add r1,r2,r3"],
  ["add $r1,$5,$r3 ! $5", "add r1,5,r3 ! $5"],
  ["mov SZE,r1\n mov SZE,r2", "mov SIZE,r1\n mov SIZE,r2"],

  // Operands in the order of other assemblers, if there is only one way.
  ["lw r1,4(r2)", "load [r2+4],r1"],
  ["sw r1,(r2)", "store r1,[r2]"],
  ["li r1,5", "set 5,r1"],
  ["addi r1,r2,5", "add r2,5,r1"],
  ["movl 5,r1", "mov 5,r1"],
  ["beq r1,r2,x", "cmp r1,r2\n be x"],
  ["store r1,4(r2)", "store r1,[r2+4]"],
  ["load [r2-4],r1", "load [r2+-4],r1"],
  ["set r1,r2", "mov r1,r2"],
  ["r1 = 5", "set 5,r1"],

  // Signs and lines.
  ["loop add r1,r2,r3", "loop: add r1,r2,r3"],
  ["loop.1 nop", "loop_1: nop"],
  ["jmp .L1\n.L1: nop", "jmp _L1\n_L1: nop"],
  ["add r1 r2 r3", "add r1,r2,r3"],
  ["load [r1),r2", "load [r1],r2"],
  ["mov 1Ah,r1", "mov 0x1A,r1"],
  ["x2: y2: nop", "x2:\ny2: nop"],
  ["x2: .data", ".data\nx2:"],
  ["nop; ret", "nop\n ret"],
  ["nop ret", "nop\n ret"],
  ["nop;", "nop"],
  [".word 1,2 ! a, b", ".word 1\n .word 2 ! a, b"],
  ['.byte 1,"hello"', '.byte 1\n .ascii "hello"'],
  ["SIZE2: = 5", "SIZE2 = 5"],
  ["#define SIZE2 5 ! \u00e9", "SIZE2 = 5 ! \u00e9"],

  // Comments, characters, and strings.
  ["nop // a comment", "nop ! a comment"],
  ["nop ; a comment", "nop ! a comment"],
  ["nop /* a comment */", "nop ! a comment"],
  ["nop \u2014 a comment", "nop ! a comment"],
  [".ascii \u201c\u00e9\u201d", '.ascii "\u00e9"', 0, "no fix"],
  [".ascii \u201cit\u2019s\u201d", '.ascii "it\'s"'],
  ['.ascii "a\tb\tc"', '.ascii "a\\tb\\tc"'],
  ["add\u00a0r1,r2,r3", "add r1,r2,r3"],
  ["\u200bnop", "nop"],
  ['.ascii "abc', '.ascii "abc"'],
  [".ascii 'abc'", '.ascii "abc"'],
  [".double .5", ".double 0.5"],
  [".double 1.e5", ".double 1.0e5"],

  // Values and places.
  ["mov 100000,r1", "set 100000,r1"],
  ["sethi 0x1234,r1", "sethi 0x12340000,r1"],
  ["set -2147483648,r1", "set 0x80000000,r1"],
  ['.ascii "abc"\nf:\nret', '.ascii "abc"\n .align\nf:\nret'],
  ["y = -z\nz = 5 ! Five", "z = 5 ! Five\ny = -z"],
];

test("each mistake in Blitz assembly has one sure fix", () => {
  const program = (line) => `\t.text\n${line}\n\t.align\nx:\tnop\nSIZE = 4\n`;
  for (const [line, wanted, which = 0, none] of BLITZ) {
    for (const lineEnd of ["\n", "\r\n"]) {
      const text = program(line).replace(/\n/g, lineEnd);
      const fixable = blitz(text);
      const fix = sureFix(fixable.findings[which], fixable);
      if (none) {
        assert.equal(fix, undefined, line);
        continue;
      }
      assert.ok(fix, `${line}: ${fixable.findings[which].diagnostic.message}`);
      const after = withEdits(text, fix.edits).replace(/\r/g, "");
      assert.equal(squeezed(after), squeezed(program(wanted)), line);
      if (fixable.findings.length === 1) {
        assert.ok(isAccepted.blitz(after), line);
      }
    }
  }
});

const titles = (finding, program) =>
  workingFixes(finding, program).map(
    ({ title, isGuess }) => `${title}${isGuess ? "?" : ""}`
  );

test("there is no sure fix in Blitz assembly if more than one may be meant", () => {
  for (const [line, ...wanted] of [
    ["rte", "Change to 'ret'", "Change to 'reti'"],
    ["bet 5,r1", "Change to 'set'", "Change to 'bset'"],
    ["y = 8 > 1", "Change to '>>'", "Change to '>>>'"],
    ["jmp nowhere", "Add '.import nowhere'?"],
    ["mov r1,[r2]", "Change to 'store'?"],
    // The operands are wrong as well.
    ["laod x,r1", "Change to 'load'?"],
    ["add R1,r2,x", "Change to 'r1'?"],
    ["y = (1+2*3", "Add ')'?"],
    // An op-code that is not close to any is taken for a label.
    ["\trt", "Add ':'?"],
    // Here the last operand may be the result, or the first one.
    ["addu r1,r2,r3"],
    ["mv r1,r2"],
    // The new error would be another one.
    ["load r1,r2"],
    ["add r1,r2"],
    ["/* Before */ nop"],
    [".half 5"],
  ]) {
    const program = blitz(`\t.text\n${line}\n\t.align\nx:\tnop\n`);
    assert.deepEqual(titles(program.findings[0], program), wanted, line);
  }
  const noSegment = blitz("\t.word\t5\n");
  assert.deepEqual(titles(noSegment.findings[0], noSegment), [
    "Add '.data' before it",
    "Add '.text' before it",
  ]);
  const similar = blitz("\t.text\n\tjmp\tErrorMess8\nErrorMess11a:\n\tnop\n");
  assert.deepEqual(titles(similar.findings[0], similar), [
    "Change to 'ErrorMess11a'?",
  ]);
});

test("an export and its label can both be what is misspelled", () => {
  for (const [name, label, more, ...wanted] of [
    [
      ...["Swich", "Switch", ""],
      ...["Change to 'Switch'?", "Change 'Switch' to 'Swich'?"],
    ],
    // The name that is there more often comes first.
    [
      ...["Switch", "Sitch", "\tjmp\tSwitch\n"],
      ...["Change 'Sitch' to 'Switch'?", "Change to 'Sitch' in 2 places?"],
    ],
    // Others may need the label by its name.
    ["Swich", "Switch", "\t.export\tSwitch\n", "Change to 'Switch'?"],
  ]) {
    const text = `\t.text\n\t.export\t${name}\n${more}${label}:\tret\n`;
    const program = blitz(text);
    const [finding] = program.findings;
    assert.deepEqual(titles(finding, program), wanted);
    for (const { edits } of workingFixes(finding, program)) {
      assert.ok(isAccepted.blitz(withEdits(text, edits)));
    }
  }
});

test("a file without a line break at the end can get one", () => {
  const program = blitz("\t.text\n\tret ! \u00e9");
  const [{ edits }] = workingFixes(program.findings[0], program);
  assert.deepEqual(edits, [{ start: 15, end: 15, text: "\n" }]);
});

// --------------------------------------------------------------------- KPL

/** In the body of "main", after its variables. */
const inMain = (lines) => ["Zoo.k", "      a at: 1 put: 'x'\n", lines];

// Each replaces a part of a file, and then what the first message leads to.
const KPL = [
  // Names.
  [["Zoo.k", "sum = sum", "smu = smu"], "sum = sum"],
  [["Zoo.k", "alloc Animal", "alloc Aminal"], "alloc Animal"],
  [["Zoo.k", "self.next", "self.nxt"], "self.next"],
  [["Zoo.k", "method feed", "method fed"], "method feed"],
  [["Zoo.k", "endWhile", "end while"], "endWhile"],
  [["Zoo.k", "endMethod", "end Method"], "endMethod"],
  [["Zoo.k", "endBehavior", "endbehavior"], "endBehavior"],
  [["Zoo.k", "ZooFull", "ZooFul"], "ZooFull"],

  // What other languages have.
  [inMain("      total = 1;\n"), "      total = 1\n"],
  [inMain("      if total = 1\n      endIf\n"), "      if total == 1"],
  [inMain("      if total == 1 then\n      endIf\n"), "      if total == 1\n"],
  [inMain("      if total == 1 and true\n      endIf\n"), "1 && true\n"],
  [inMain("      if (total == 1) or (true)\n      endIf\n"), "1) || (true)\n"],
  [inMain("      total == 1\n"), "      total = 1\n"],
  [inMain("      cages[0].number++\n"), "= cages[0].number + 1\n"],
  [inMain("      total -= total + 1\n"), "total = total - (total + 1)\n"],
  [inMain("      total += 2 * total\n"), "total = total + 2 * total\n"],
  // The value goes on in the next line, and has a comment in it.
  [
    inMain("      total -= total -- \u00e9\n        + 1 total = 2\n"),
    "total = total - (total -- \u00e9\n        + 1) total = 2\n",
  ],
  // For a "double", the order can matter.
  [inMain("      total += -1 + total\n"), "total = total + (-1 + total)\n"],
  [inMain("      total+=(1 + total)\n"), "total = total + (1 + total)\n"],
  [
    inMain("      total = 1 // One\n      // Two\n"),
    "= 1 -- One\n      -- Two",
  ],
  [inMain("      int x = 5\n      total = x\n"), "\n      x = 5\n"],
  [
    inMain("      if total == 1 {\n        total = 2;\n      }\n"),
    "      if total == 1\n        total = 2;\n      endIf\n",
  ],
  [
    inMain("      if total == 1\n      else if total == 2\n      endIf\n"),
    "\n      elseIf total == 2\n",
  ],
  [
    [
      "Zoo.k",
      "  behavior",
      "  function f (int a, char b)\n  endFunction\n  behavior",
    ],
    "function f (a: int, b: char)\n",
  ],

  // The right end is there as well, such as after the editor inserted it.
  ...["endif", "end if"].map((end) => [
    inMain(`      if total == 1\n        total = 2\n        ${end}\n      endIf\n`),
    "      if total == 1\n        total = 2\n      endIf\n",
  ]),

  // What is missing, or in the wrong place.
  [["Zoo.k", "      endIf\n", ""], "      endIf\n    endFunction"],
  [["Zoo.k", "      endWhile\n", ""], "first.next\n      endWhile\n", 0, true],
  [["Zoo.k", "\nendCode\n", ""], "endCode\n"],
  [["Zoo.k", "code Zoo", ""], "code Zoo\n"],
  [["Zoo.k", "code Zoo", "code Zo"], "code Zoo\n"],
  [["Zoo.h", "header Zoo", "header Zo"], "header Zoo\n"],
  [["Zoo.h", "    superclass Object\n", ""], "    superclass Object\n"],
  [["Zoo.h", "  endClass\n", ""], "feed ()\n  endClass\n"],
  [["Zoo.h", "number: int", "number int"], "number: int"],
  [["Zoo.h", "ptr to Animal\n", "ptr Animal\n"], "ptr to Animal\n"],
  [["Zoo.k", "returns int", "int"], "returns int"],
  [["Zoo.h", ") returns int", ") int"], ") returns int"],
  [["Zoo.k", "sum: int = 0", "sum: int == 0"], "sum: int = 0"],
  [["Zoo.k", "a.init (4)", "a.init (4"], "a.init (4)"],
  [["Zoo.k", "main ()", "main"], "main ()"],
  [inMain("      a.feed\n"), "      a.feed ()\n"],
  [
    inMain("      total = a.legs + a.init (1).legs\n      a feed ()\n"),
    "",
    0,
    true,
  ],
  [
    inMain("      total = 1\n      late: int = total\n      total = late\n"),
    "\n      late = total\n",
  ],
  [
    ["Zoo.k", "      total: int", "      var total: int"],
    "         total: int",
  ],
  [["Zoo.k", "  var\n    cages", "    cages"], "  var cages"],

  // Characters.
  [inMain("      total = charToInt (\u2018a\u2019)\n"), "charToInt ('a')\n"],
  [inMain('      total = "abc)" arraySize - "\u00e9\n'), "", 0, true],

  // The header and the code file.
  [["Zoo.h", "    main ()\n", ""], "    main ()\n"],
  [["Zoo.h", "      feed ()\n", ""], "      feed ()\n"],
];

test("each mistake in KPL has one sure fix", () => {
  for (const [[file, from, to], wanted, which = 0, none] of KPL) {
    for (const lineEnd of ["\n", "\r\n"]) {
      assert.ok(ZOO[file].includes(from), from);
      const text = ZOO[file].replace(from, () => to);
      // The compiler has an error about each CRLF, so only one file has them.
      const files = { ...ZOO, [file]: text.replace(/\n/g, lineEnd) };
      const program = kpl(files);
      const finding = program.findings[which];
      const fix = sureFix(finding, program);
      if (none) {
        assert.equal(fix, undefined, to);
        continue;
      }
      assert.ok(fix, `${to || from}: ${finding.diagnostic.message}`);
      const after = changed(files, fix);
      const whole = [after["Zoo.h"], after["Zoo.k"]]
        .join("\n")
        .replace(/\r/g, "");
      assert.ok(whole.includes(wanted), whole);
      if (lineEnd === "\n" && program.findings.length === 1) {
        assert.ok(isAccepted.kpl(after), JSON.stringify(kpl(after).findings));
      }
    }
  }
});

test("there is no sure fix in KPL if more than one may be meant", () => {
  const edited = ([file, from, to]) => ({
    ...ZOO,
    [file]: ZOO[file].replace(from, () => to),
  });
  for (const [change, ...wanted] of [
    // The indentation says one thing, and the next token another.
    [
      inMain("      if total == 1\n        total = 2\n      total = 3\n"),
      ...["Add 'endIf' below line 12", "Add 'endIf' below line 17"],
    ],
    [["Zoo.k", "(4)", "(4 * total"], "Add ')'?"],
    [
      ["Zoo.k", "init (n: int)", "init (k: int)"],
      ...["Rename 'k' to 'n' here", "Change 'n' to 'k' in the class"],
    ],
    [
      ["Zoo.k", "feed ()", "feed (n: int)"],
      ...["Change this to match the class", "Change the class to match this"],
    ],
    [
      ["Zoo.k", "      total: int", "      spare, total: int"],
      "Remove 'spare'?",
    ],
    [
      [
        "Zoo.k",
        "      total: int",
        "      spare: int = total ()\n      total: int",
      ],
    ],
    [
      ["Zoo.h", "    main ()", "    main ()\n    more ()"],
      "Add an empty function 'more'?",
    ],
    [
      ["Zoo.h", "feed ()", "feed ()\n      rest () returns int"],
      "Add an empty method 'rest'?",
    ],
    // Which one is wrong is not known.
    [["Zoo.k", "total: int", "total: char"]],
    [["Zoo.k", "return sum", "return"]],
    [inMain('      total = "abc\n')],
  ]) {
    const program = kpl(edited(change));
    assert.deepEqual(titles(program.findings[0], program), wanted, change[2]);
  }
});

test("removing a variable takes only its own value along", () => {
  for (const [lines, wanted] of [
    ["spare: int = 1 debug\n", "main ()\n    debug\n"],
    ["spare: int = 1 +\n        2\n      total: int\n", "      total: int\n"],
    ["spare: int = 1 total: int\n", "      total: int\n"],
  ]) {
    const main = "code Zoo\n  function main ()\n    var\n";
    const files = {
      ...ZOO,
      "Zoo.k": `${main}      ${lines}    endFunction\nendCode\n`,
    };
    const program = kpl(files);
    const finding = program.findings.find((f) =>
      /'spare'/.test(f.diagnostic.message)
    );
    const [fix] = workingFixes(finding, program);
    const after = changed(files, fix)["Zoo.k"];
    assert.ok(after.includes(wanted), after);
    assert.ok(!after.includes("spare"), after);
  }
});

test("a heading that is made to match another one keeps its comments", () => {
  const prototype = "    move (from1: int, to1: ptr to int)\n";
  const heading = (second) =>
    `  function move (from1: int,  -- \u00e9\n      ${second})  -- b\n`;
  const titlesAfter = (second) => {
    const files = {
      ...ZOO,
      "Zoo.h": ZOO["Zoo.h"].replace(/ +main \(\)\n/, `$&${prototype}`),
      "Zoo.k": ZOO["Zoo.k"].replace(
        "  behavior",
        `${heading(second)}  endFunction\n\n  behavior`
      ),
    };
    const program = kpl(files);
    const [here, there] = workingFixes(program.findings[0], program);
    const after = [changed(files, here), changed(files, there)];
    after.forEach((f) => assert.ok(isAccepted.kpl(f), second));
    return [here, after[0]["Zoo.k"], after[1]["Zoo.h"]];
  };
  for (const [second, inHeader] of [
    ["to1: ptr to char", "to1: ptr to char)"],
    ["to1: int", "to1: int)"],
    ["to1: ptr to int, more: int", "to1: ptr to int, more: int)"],
  ]) {
    const [fix, code, header] = titlesAfter(second);
    assert.ok(!fix.isGuess);
    assert.ok(code.includes(heading("to1: ptr to int")), code);
    assert.ok(header.includes(`move (from1: int, ${inHeader}\n`), header);
  }
  // This one goes with the parameter.
  const [fix, code] = titlesAfter("extra: int, -- c\n      to1: ptr to int");
  assert.ok(fix.isGuess);
  assert.ok(code.includes(heading("to1: ptr to int")), code);
});

test("headings of another shape are made to match with their space", () => {
  const toFunction = "(a: ptr to function (int) returns int)";
  for (const [inHeader, inCode, code = inHeader, header = inCode] of [
    ["(a, b: int)", "(a:ptr to int)"],
    ["(a, b :int)", "(a: ptr to int)"],
    [toFunction, "(a: ptr to function (int))"],
    [
      "(a, b: int)",
      "(a: -- \u00e9\n      ptr to int)",
      "(a, -- \u00e9\n      b: int)",
      "(a: ptr to int)",
    ],
  ]) {
    const files = {
      ...ZOO,
      "Zoo.h": ZOO["Zoo.h"].replace(
        / +main \(\)\n/,
        `$&    move ${inHeader}\n`
      ),
      "Zoo.k": ZOO["Zoo.k"].replace(
        "  behavior",
        `  function move ${inCode}\n  endFunction\n\n  behavior`
      ),
    };
    const program = kpl(files);
    const fixes = workingFixes(program.findings[0], program);
    assert.equal(fixes.length, 2, inCode);
    const [here, there] = fixes.map((fix) => changed(files, fix));
    assert.ok(here["Zoo.k"].includes(`move ${code}\n`), here["Zoo.k"]);
    assert.ok(there["Zoo.h"].includes(`move ${header}\n`), there["Zoo.h"]);
  }
});

test("a renamed parameter takes its uses along", () => {
  const files = {
    ...ZOO,
    "Zoo.k": ZOO["Zoo.k"].replace(/countLegs \(first[^]*?endFunction/, (text) =>
      text.replace(/first/g, "start")
    ),
  };
  const program = kpl(files);
  const [here, there] = workingFixes(program.findings[0], program);
  assert.deepEqual(changed(files, here), ZOO);
  assert.match(changed(files, there)["Zoo.h"], /countLegs \(start: ptr/);
});

test("a package that declares a name can be added to 'uses'", () => {
  const files = {
    ...ZOO,
    "Zoo.k": ZOO["Zoo.k"].replace("total = countLegs (a)", "total = weigh (a)"),
    "Base.h": ZOO["Base.h"],
  };
  const read = {
    // These only have the word, one as a comment and one in something else.
    "Talk.h": "header Talk\n  -- To weigh things, see Scale.\nendHeader\n",
    "Wide.h": "header Wide\n  uses Base\n  const weighs = 1\nendHeader\n",
    "Scale.h":
      "header Scale\n  uses Base\n  functions\n" +
      "    weigh (it: ptr to Object) returns int\nendHeader\n",
  };
  const program = new FixableKpl(
    new Analysis({
      packageName: "Zoo",
      unsafe: false,
      readFile: (name) => ({ ...files, ...read }[name]),
    })
  );
  const headers = new Map(
    Object.entries(read).map(([name, text]) => [name.slice(0, -2), text])
  );
  const finding = program.withHeaders(program.findings[0], () => headers);
  assert.deepEqual(titles(finding, program), ["Add 'uses Scale' to Zoo.h"]);
  const [fix] = workingFixes(finding, program);
  assert.match(changed(files, fix)["Zoo.h"], /^ {2}uses Base, Scale$/m);
});

test("a fix takes along what the parser only gets to after it", () => {
  const files = {
    ...ZOO,
    "Zoo.k": ZOO["Zoo.k"].replace(
      "      a at: 1 put: 'x'\n",
      `      for (total = 0; total < 3; total++) {
        a.feed ();
      }
`
    ),
  };
  const program = kpl(files);
  const { edits } = sureFix(program.findings[0], program);
  const after = changed(files, { edits });
  assert.ok(isAccepted.kpl(after), after["Zoo.k"]);
  assert.match(
    after["Zoo.k"],
    /total = total \+ 1\)\n +a.feed \(\)\n +endFor\n/
  );
});

test("a fix for all like it gets to those that are not shown yet", () => {
  const lines = "      total = 1;\n".repeat(150);
  const files = {
    ...ZOO,
    "Zoo.k": ZOO["Zoo.k"].replace("      a at: 1 put: 'x'\n", () => lines),
  };
  const program = kpl(files);
  assert.ok(program.findings.length < 150);
  const fix = sureFix(program.findings[0], program);
  assert.equal(fix.edits.length, 1);
  const all = fixForAll(fix, "Zoo.k", program);
  assert.ok(isAccepted.kpl(changed(files, all)));

  const table = "\t.text\n" + "\tadd\tr1,r2 r3 ! \u00e9\n".repeat(150);
  const assembly = blitz(table);
  const comma = sureFix(assembly.findings[0], assembly);
  const commas = fixForAll(comma, undefined, assembly);
  assert.ok(isAccepted.blitz(withEdits(table, commas.edits)));
});

// ----------------------------------------------------------- Many programs

/** Mistakes that people make, as what is written and what they write. */
const HABITS = {
  blitz: [
    [/,/g, " "],
    [/^(\w+):/gm, "$1"],
    [/! /g, "// "],
    [/! /g, "; "],
    [/\br\d+\b/g, "%$&"],
    [/\br(\d+)\b/g, "R$1"],
    [/\.export/g, ".globl"],
    [/\.word/g, ".long"],
    [/\[(r\d+)\+-/g, "[$1-"],
    [/\[(r\d+)\+(-?\w+)\]/g, "$2($1)"],
    [/\n(?=\t[a-z])/g, "; "],
    [/"\n/g, "\n"],
    [/^(\t[a-z]\w+[a-z])([a-z])/gm, "$1$2$2"],
  ],
  kpl: [
    [/ == | > /g, " = "],
    [/\b(\w+) = \1 \+ 1/g, "$1++"],
    [/(\w+): (int|char)\b/g, "$2 $1"],
    [/: (?=int|char|ptr|array)/g, " "],
    [/ returns /g, " "],
    [/(?<=[\w)])\n(?= +\w+ (=|at))/g, ";\n"],
    [/ptr to /g, "ptr "],
    [/ \(\)/g, ""],
    [/\)\n/g, "\n"],
    [/^( *end[A-Z]\w+)$/gm, (end) => end.toLowerCase()],
    [/^ *end(If|While|Method|Class|Function)\n/gm, ""],
    [/\b(\w\w)(\w)(?=\w* ?[.)])/g, "$1$2$2"],
  ],
};

/** Calls "check" with the text, each time with one mistake in it. */
function withMistakes(text, habits, check) {
  const random = randomNumbers(1);
  for (const [pattern, by] of habits) {
    const places = [...text.matchAll(pattern)];
    for (let n = 0; n < Math.min(places.length, 12); n++) {
      const { index } = places[Math.floor(random() * places.length)];
      const start = text.slice(0, index);
      const one = new RegExp(pattern.source, pattern.flags.replace("g", "y"));
      one.lastIndex = index;
      const wrong = text.replace(one, by);
      if (!/--[^\n]*$/.test(start)) {
        check(
          wrong,
          `${pattern}: ${JSON.stringify(wrong.slice(index - 9, index + 20))}`
        );
      }
    }
  }
}

test("fixes for one mistake in Blitz assembly leave nothing", () => {
  const { text } = allCases().find(({ name }) => name === "generated");
  let count = 0;
  withMistakes(text, HABITS.blitz, (wrong, what) => {
    const program = blitz(wrong);
    for (const finding of program.findings) {
      const fix = sureFix(finding, program);
      if (fix) {
        const after = withEdits(wrong, fix.edits);
        assert.ok(isAccepted.blitz(after), `${what}: ${fix.title}`);
        count++;
      }
    }
  });
  assert.ok(count > 100, `${count}`);
});

test("fixes for one mistake in KPL leave nothing", () => {
  let count = 0;
  for (const file of ["Zoo.k", "Zoo.h"]) {
    withMistakes(ZOO[file], HABITS.kpl, (wrong, what) => {
      const files = { ...ZOO, [file]: wrong };
      const program = kpl(files);
      for (const finding of program.findings) {
        const fix = sureFix(finding, program);
        if (fix) {
          assert.ok(
            isAccepted.kpl(changed(files, fix)),
            `${what}: ${fix.title}`
          );
          count++;
        }
      }
    });
  }
  assert.ok(count > 80, `${count}`);
});
