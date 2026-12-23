const assert = require("node:assert/strict");
const test = require("node:test");
const { Analysis } = require("../out/parsers/blitz/analysis");
const { assemble } = require("../out/parsers/blitz/assembler/assembler");
const { tokenize } = require("../out/parsers/blitz/assembler/lexer");
const { OPERATIONS } = require("../out/parsers/blitz/assembler/operations");
const { diagnosticsOf } = require("../out/parsers/blitz/diagnostics");
const {
  classifyNames,
  completionsAt,
  definitionAt,
  hoverAt,
  outlineOf,
} = require("../out/parsers/blitz/features");
const { nextElements } = require("../out/parsers/blitz/operands");
const grammar = require("../syntaxes/blitz-asm.tmLanguage.json");
const { allCases } = require("./assembler/cases");
const { mutateCase } = require("./assembler/mutate");
const { randomNumbers } = require("./original");

const PROGRAM = allCases().find(({ name }) => name === "generated").text;

function diagnose(text) {
  return diagnosticsOf(new Analysis(text)).map((diagnostic) => ({
    ...diagnostic,
    line: text.slice(0, diagnostic.span.start).split("\n").length,
    marked: text.slice(diagnostic.span.start, diagnostic.span.end),
  }));
}

/** Each as "line: message", without the hint. */
function lines(text, severity = "error") {
  return diagnose(text)
    .filter((d) => d.severity === severity)
    .map(({ line, message }) => `${line}: ${message.split("\n")[0]}`);
}

const errors = (...text) => lines(["\t.text", ...text, ""].join("\n"));
const warnings = (...text) =>
  lines(["\t.text", ...text, ""].join("\n"), "warning");

// Each is a line with braces around what is marked, the message, and a part of
// the hint, if there is one.
for (const [line, message, hint] of [
  ["add r1,r2{}", "Expected ',' after 'r2', but found the end of the line"],
  ["add r1 {r2} r3", "Expected ',' after 'r1', but found 'r2'"],
  ["add r1,r2,{5}", "Expected a register after ',', but found '5'", "Ra,Rb,Rc"],
  [
    "add r1,r2,r3{,r4}",
    "Expected the end of the line after 'r3', but found ','",
  ],
  [
    "add r1,{add},r2",
    "Expected a register or a value after ',', but found 'add'",
    "cannot be a name",
  ],
  [
    "push r1 {r2}",
    "Expected ',' or the end of the line after 'r1', but found 'r2'",
  ],
  ["jmp {,}", "Expected a label or a register after 'jmp', but found ','"],
  [
    "load {r1},[r2]",
    "Expected '[' after 'load', but found 'r1'",
    "'load [Ra],Rc'",
  ],
  [
    "load [r1],{f1}",
    "Expected a register from r0 to r15 after ',', but found 'f1'",
  ],
  ["mov r1,{'a'}", "Expected a register after ',', but found 'a'"],
  [
    ".double {5}",
    "Expected a floating-point number, such as 1.5, after '.double', but found '5'",
  ],
  ["x = (1 + 2{}", "Expected ')' after '2', but found the end of the line"],
  ["x = 2 * ({}", "Expected a value after '(', but found the end of the line"],
  [
    "mov 0 {b101},r1",
    "Expected ',' after '0', but found 'b101'",
    "'mov value,Rc'",
  ],
  ["x = 1 {>} 2", "Expected '>>' or '>>>', but found '>'"],

  // Habits from other languages.
  [
    "nop {;} comment",
    "The character ';' is not allowed here",
    "starts with '!'",
  ],
  ["nop{;}", "The character ';' is not allowed here", "do not end with ';'"],
  ["nop{;} ret", "The character ';' is not allowed here", "a line of its own"],
  ["{#} comment", "The character '#' is not allowed here", "starts with '!'"],
  [
    "ret {#} comment",
    "The character '#' is not allowed here",
    "starts with '!'",
  ],
  ["add r1,{#}5,r1", "The character '#' is not allowed here", "without '#'"],
  ["x = {#}5", "The character '#' is not allowed here", "without '#'"],
  ["{#}define X 5", "The character '#' is not allowed here", "'SIZE = 100'"],
  ["add r1,{$}5,r1", "The character '$' is not allowed here", "without '$'"],
  ["set SIZE{\u2013}1 r1", "Use a plain '-', not '\u2013'"],
  ["add r1,SIZE{\u2013}1", "Use a plain '-', not '\u2013'"],
  ["y = SIZE{\u2013}1 2", "Use a plain '-', not '\u2013'"],
  [
    ".word 5 {\u2014} 2 of them",
    "The character '\u2014' is not allowed here",
    "starts with '!'",
  ],
  [
    "jmp x{\u2014}go on",
    "The character '\u2014' is not allowed here",
    "starts with '!'",
  ],
  ["{//} comment", "Expected '!' to start a comment, but found '//'"],
  [
    "nop {// it's a comment}",
    "Expected '!' to start a comment, but found '//'",
  ],
  ["add r1,5 {//} Five", "Expected '!' to start a comment, but found '//'"],
  ["mov r1,r2 {-- Copy}", "Expected '!' to start a comment, but found '--'"],
  [".word 5{--3}", "Expected the end of the line after '5', but found '--'"],
  [
    "add {%}r1,r2,r3",
    "Expected a register after 'add', but found '%'",
    "as in 'r1'",
  ],
  [
    "add {R1},r2,r3",
    "Expected a register after 'add', but found 'R1'",
    "'r1'?",
  ],
  ["mov {R1},r2", "'R1' is not defined", "the register 'r1'?"],
  ["add r1,5+{R2},r3", "'R2' is not defined", "A register cannot be here"],
  [
    "add r1,r2,{r16}",
    "Expected a register after ',', but found 'r16'",
    "r0 to r15",
  ],
  ["store r1,[{sp}]", "Expected a register after '[', but found 'sp'", "'r15'"],
  [
    "{ADD} r1,r2,r3",
    "Expected an instruction or a label, but found 'ADD'",
    "'add'?",
  ],
  [
    "{lw} [r1],r2",
    "Expected an instruction or a label, but found 'lw'",
    "'load'?",
  ],
  [
    "x: {laod} [r1],r2",
    "Expected an instruction after 'x:', but found 'laod'",
    "'load'?",
  ],
  [
    "load [r2{-}4],r1",
    "Expected ']' or '+' after 'r2', but found '-'",
    "'[r2+-4]'",
  ],
  ["load {4}[r2],r1", "Expected '[' after 'load', but found '4'", "'[r2+4]'"],
  ["store r1,{4}(r2)", "Expected '[' after ',', but found '4'", "'[r2+4]'"],
  [
    "be r1{,}r2,x",
    "Expected '+' or the end of the line after 'r1', but found ','",
    "'cmp'",
  ],
  ["{.globl} x", "Expected a directive, but found '.globl'", "'.export'"],
  [
    'x: {.asciiz} "a"',
    "Expected a directive after 'x:', but found '.asciiz'",
    "'\\0'",
  ],
  ["{.wrod} 5", "Expected a directive, but found '.wrod'", "'.word'?"],
  [
    ".word 1{,2}",
    "Expected the end of the line after '1', but found ','",
    "its own line",
  ],
  [
    ".align {4}",
    "Expected the end of the line after '.align', but found '4'",
    "multiple of 4",
  ],
  [
    "{wait:} nop",
    "Expected the end of the line after 'wait', but found ':'",
    "cannot be a label",
  ],
  [
    "{add =} 5",
    "Expected a register after 'add', but found '='",
    "cannot be a name",
  ],
  [
    "{r1}: nop",
    "Expected an instruction or a label, but found 'r1'",
    "cannot be a label",
  ],
  [
    "{loop} add r1,r2,r3",
    "Expected an instruction or a label, but found 'loop'",
    "'loop:'",
  ],
  ["{loop}", "Expected an instruction or a label, but found 'loop'", "'loop:'"],
  [
    "x: {y}: nop",
    "Expected an instruction after 'x:', but found 'y'",
    "only one label",
  ],
  [
    "x: {=} 5",
    "Expected an instruction after ':', but found '='",
    "'SIZE = 100'",
  ],
  ["mov 0{b101},r1", "Expected ',' after '0', but found 'b101'", "hex"],
  [
    '.word {"hello"}',
    "Expected a value; a string can only be one if it has exactly 4 characters, but this has 5",
    "'.ascii'",
  ],

  // Characters and names.
  ["{.L1}: nop", "The name '.L1' cannot have a '.' in it"],
  [".double {.5}", "Missing a digit before the decimal point, as in '0.5'"],
  ["mov {.5},r1", "Only '.double' can have a floating-point number"],
  ["mov {'a}b',r1", "Single quotes hold one character, as in 'a'"],
  ["mov {'\u00e9}',r1", "The character '\u00e9' is not allowed here"],
  [".ascii {\u201c}a\u201d", "Use a plain '\"', not '\u201c'"],
  ["add{\u00a0}r1,r2,r3", "Use a plain space, not U+00A0"],
  ['.ascii "a{\t}b"', "A string cannot have a tab in it; write '\\t' instead"],
  ["nop{\u0001}", "The character 0x01 is not allowed here"],

  // Values.
  ["x = 1 / {0}", "Expected a right side of '/' that is above 0, but found 0"],
  [
    "x = ({-5}) % 2",
    "Expected a left side of '%' that is not negative, but found -5",
  ],
  ["x = 1 << {32}", "Expected a shift by 0 to 31 bits, but found 32"],
  [
    "x: nop\ny = {x} * 2",
    "Expected a number for '*', but found an address in '.text'",
  ],
  [
    "x: nop\ny = {5 - x}",
    "Expected a number after '-', but found an address in '.text'",
  ],
  ["jmp {0x10}", "Expected a label after 'jmp', but found the number 0x10"],
  [
    ".skip {x}\nx:",
    "Expected a number of bytes after '.skip', but 'x' is an address",
  ],
  [
    ".skip {SIZE}\nSIZE = 4",
    "'.skip' needs a value that is known on this line, but 'SIZE' only gets one later",
  ],
  [
    "x: .skip {x}",
    "Expected a number of bytes after '.skip', but found an address in '.text'",
  ],
  [".import {x}\nx: nop", "'x' is imported, but this file defines it too"],
  [".import x\n.export {x}", "'x' is imported, so this file cannot export it"],
  [
    ".export {fooo}\nfoo1: nop",
    "'fooo' is exported, but this file does not define it",
    "'foo1'?",
  ],
  ["{x}: .data", "A label cannot be on the same line as '.data'"],
  [
    "nop\n{_entry}: nop",
    "Expected '_entry' at the start of the '.text' segment, but found 4 bytes before it",
  ],
  [
    ".bss\n{nop}",
    "Expected '.text' or '.data' before 'nop', but this is in '.bss'",
  ],
]) {
  test(`wording: ${JSON.stringify(line)}`, () => {
    const [before, inside, after] = line.split(/[{}]/);
    const found = diagnose(`\t.text\n${before}${inside}${after}\n`);
    assert.equal(found.length, 1, JSON.stringify(found));
    const [{ message: said, span }] = found;
    const [first, second] = said.split("\n");
    assert.equal(first, message);
    const start = "\t.text\n".length + before.length;
    assert.deepEqual(span, { start, end: start + inside.length });
    assert.ok(hint ? second?.includes(hint) : true, said);
  });
}

// Each has a mistake, a part of the hint, and what someone writes who follows it.
const FOLLOWED = [
  // Other words.
  ["iret", "'reti'?", "reti"],
  ["cli", "'cleari'?", "cleari"],
  ["text", "'.text'?", ".text"],
  ["word 5", "'.word'?", ".word 5"],
  ["test [r1],r2", "'tset'?", "tset [r1],r2"],
  ["bet 5,r1", "'set'?", "set 5,r1"],
  ["moev r1,5", "'mov value,Rc'", "mov 5,r1"],
  ["moev %r1,%r2", "'mov'?", "mov r1,r2"],
  ["laod x,r1", "'load [Ra],Rc'", "set x,r2\nload [r2],r1"],
  ["laod [r2-4],r1", "'load [Ra+value],Rc'", "load [r2+-4],r1"],
  ["sel r1,5", "'set value,Rc'", "set 5,r1"],
  ["rte", "'ret', to return from a call, or 'reti'", "ret"],
  ["addu r1,r2,r3", "result goes into the last", "add r1,r2,r3"],
  ["lw r1,4(r2)", "'load [Ra+value],Rc'", "load [r2+4],r1"],
  ["inc r1", "'add Ra,value,Rc'", "add r1,1,r1"],
  ["beq r1,r2,x", "'be' has one operand", "cmp r1,r2\nbe x"],
  ["bmi x", "'bns'?", "bns x"],
  [".p2align 2", "Use only '.align'", ".align"],
  ["global x", "'.export'", ".export x"],
  ["float 1.5", "'.double'", ".double 1.5"],
  ["loop.1 add r1,1,r1", "'loop_1:'", "loop_1: add r1,1,r1"],
  ["y: .data", "after this one", ".data\ny:"],

  // Comments.
  ["nop ; add the numbers", "'!'", "nop ! add the numbers"],
  ["nop ; x2: ret", "a line of its own", "nop\nx2: ret"],
  ["nop; ! Nothing", "do not end with ';'", "nop ! Nothing"],
  ["nop \u2014 nothing", "'!'", "nop ! nothing"],
  ["mov 5,r1 \u2014 it is 5", "'!'", "mov 5,r1 ! it is 5"],
  ["/* No */ nop", "to the end of the line", "! No\nnop"],

  // Registers and memory.
  ["store r1,x", "'set x,r2'", "set x,r2\nstore r1,[r2]"],
  ["load [x+r1],r2", "'set x,r3'", "set x,r3\nload [r3+r1],r2"],
  ["load x(r2),r1", "'set x,r3'", "set x,r3\nload [r3+r2],r1"],
  ["load [r1+R2+4],r3", "'load [Ra+Rb],Rc'", "load [r1+r2],r3"],
  ["load SIZE(r2),r1", "'[r2+SIZE]'", "load [r2+SIZE],r1"],
  ["mov r1,[r2]", "'store'", "store r1,[r2]"],
  ["set r1,r2", "'mov'", "mov r1,r2"],
  [
    "set sp,r2",
    "'mov' to copy a register. The stack pointer is 'r15'",
    "mov r15,r2",
  ],
  ["fadd F1,f2,f3", "'f1'?", "fadd f1,f2,f3"],
  ["be r1,r2,x", "an earlier 'cmp'", "cmp r1,r2\nbe x"],
  ["bic r1,r2,x", "one operand, where to jump", "bic x"],

  // Values.
  ["set -2147483648,r1", "0x80000000", "set 0x80000000,r1"],
  ["sethi 0x1234,r1", "0x12340000?", "sethi 0x12340000,r1"],
  ["sethi 0x12345678,r1", "'set'", "set 0x12345678,r1"],
  ["add r1,70000,r1", "'set'", "set 70000,r2\nadd r1,r2,r1"],
  ['.byte 4,"hello"', "'.ascii' on the next line", '.byte 4\n.ascii "hello"'],
  ['.ascii "abc",0', "'.byte' on the next line", '.ascii "abc"\n.byte 0'],
  [".word 1,2", "its own line", ".word 1\n.word 2"],
  [".skip 4,0", "only the number of bytes", ".skip 4"],
  ["call print", "'.import print'", ".import print\ncall print"],
  ["y = foo + 2", "'.import foo'", ".import foo\ny = foo + 2"],
  ["y = SIZ * 2", "'SIZE'?", "y = SIZE * 2"],
  ['.ascii "abc"\nf:\nret', "above any label", '.ascii "abc"\n.align\nf:\nret'],
];

test("following a hint gives a program without problems", () => {
  const program = (line) => `\t.text\n${line}\n.align\nx: nop\nSIZE = 4\n`;
  for (const [line, hint, followed] of FOLLOWED) {
    const [{ message }] = diagnose(program(line));
    assert.ok(message.split("\n")[1]?.includes(hint), `${line}: ${message}`);
    assert.deepEqual(diagnose(program(followed)), [], followed);
  }
});

test("there is no hint that would not help", () => {
  for (const line of [
    // They exist elsewhere, but do something else than what is close to them.
    ...["slt r1,r2,r3", "nor r1,r2,r3", "bcc x", "fmov f1,f2", "main .text"],
    ...["slt r1", "nand r1,r2", "sgt r1,r2,r3", "bgeu r1,r2,x", "cli x"],
    // An address from another file cannot be there.
    ...["y = foo * 2", ".skip foo", "y = 1 << (foo + 2)", "y = 1 - foo"],
    // The only name that is close is a label.
    "y = xy * 2",
    "nop wait for it",
    ".word 1,",
    "x",
  ]) {
    const [{ message }] = diagnose(`\t.text\n${line}\nx: nop\nSIZE = 4\n`);
    assert.ok(!message.includes("\n"), `${line}: ${message}`);
  }
  const [{ message }] = diagnose("\t.text\n\tjmp SIZ\nSIZE = 4\n");
  assert.doesNotMatch(message, /SIZE/);
});

test("what is expected next is what the assembler takes", () => {
  /** Something to write, and the elements that it is one of. */
  const samples = [
    ...[
      ["r1", "register"],
      ["f1", "floatRegister"],
      ["1.5", "constant"],
    ],
    ...[
      ["5", "value", "label"],
      ["here", "value", "label", "name"],
    ],
    ...[
      ['"a"', "string"],
      ["", "endOfLine"],
    ],
    ...[",", "[", "]", "+", "++", "--", ")"].map((text) => [text, text]),
  ];
  const operands = [
    ...["", "r1", "r1,", "r1,r2", "r1,r2,", "r1,r2,r3", "r1,5", "r1,5,"],
    ...["5", "5,", "5+", "(5", "(5+(5)", "r1+", "r1+r2", "r1,[", "r1,[r2"],
    ...["r1,[r2+", "r1,[r2+5", "r1,[r2]", "r1,[--", "r1,[--r2", "[", "[r1"],
    ...["[r1+", "[r1+5", "[r1]", "[r1],", "[r1++", "[r1++]", "[r1++],"],
    ...["f1", "f1,", "f1,f2", "f1,f2,", "f1,[", "f1,[r1+", "-", "1.5"],
    '"a"',
  ];
  /** The first token that the assembler does not take. */
  const wrongToken = (line) => {
    const { reports } = assemble(`${line}\n`);
    return reports.find(({ found }) => found)?.found;
  };
  let count = 0;
  for (const { name, shape } of OPERATIONS.values()) {
    for (const before of operands) {
      const start = `\t.text\nhere:\n\t${name}\t${before} `;
      if ((wrongToken(start)?.kind ?? "endOfLine") !== "endOfLine") {
        continue; // The operands are of another operation.
      }
      const written = tokenize(before).tokens.slice(0, -1);
      const next = nextElements(shape, written);
      for (const [sample, ...elements] of samples) {
        const isExpected = elements.some((element) => next.includes(element));
        const wrong = wrongToken(start + sample);
        const isTaken = !wrong || (sample !== "" && wrong.start > start.length);
        // Left out on purpose where it is an operator.
        if (sample !== "+" || isExpected) {
          assert.equal(isExpected, isTaken, `${start}${sample}`);
          count++;
        }
      }
    }
  }
  assert.ok(count > 1000, `${count}`);
});

test("one mistake is one error", () => {
  for (const [text, ...expected] of [
    // The first of a statement, but a label is a statement of its own.
    ["add $r1 r2 # r3", "2: The character '$' is not allowed here"],
    ["$$$ $", "2: The character '$' is not allowed here"],
    [
      "x: .text y",
      "2: A label cannot be on the same line as '.text'",
      "2: Expected the end of the line after '.text', but found 'y'",
    ],
    [
      "x: .skip x foo",
      "2: Expected a number of bytes after '.skip', but found an address in '.text'",
    ],

    // Names that are defined, but wrong.
    [
      "loop add r1,1,r1\n\tbne loop\n\t.export loop",
      "2: Expected an instruction or a label, but found 'loop'",
    ],
    [
      "x = 1 +\ny = x\nz = y + 1\n\tset z,r1",
      "2: Expected a value after '+', but found the end of the line",
    ],
    [
      "z = y\ny = 1 << 40\n\tset z,r1",
      "3: Expected a shift by 0 to 31 bits, but found 40",
    ],

    // Equates that need themselves.
    ["a = a", "2: The value of 'a' depends on itself"],
    [
      "z = b\na = c\nb = a\nc = b\n\tset c,r1",
      "3: The value of 'a' depends on itself",
    ],
    ["a = b + foo\nb = a", "2: 'foo' is not defined"],

    // A ".skip" has two reports about a name without a value.
    [
      ".skip SIZE\n\t.skip SIZE\n\t.skip 4 4",
      "2: 'SIZE' is not defined",
      "4: Expected the end of the line after '4', but found '4'",
    ],
    [
      "SIZE = 4 +\n\t.skip SIZE",
      "2: Expected a value after '+', but found the end of the line",
    ],
    ["SIZE = FOO\n\t.skip SIZE", "2: 'FOO' is not defined"],
    [
      ".skip foo\n\t.skip foo + bar",
      "2: 'foo' is not defined",
      "3: 'bar' is not defined",
    ],
    [".skip a\na = b\nb = a", "3: The value of 'a' depends on itself"],

    // An undefined name.
    ["x = foo\ny = x\n\tcall foo", "2: 'foo' is not defined"],
    [
      "set foo,r1\n\tcall foo\n\t.export foo",
      "4: 'foo' is exported, but this file does not define it",
    ],
    [
      "call foo + bar\n\tcall bar",
      "2: 'foo' is not defined",
      "3: 'bar' is not defined",
    ],

    // Segments.
    [
      ".bss\n\tnop\nx: .word 1\n\t.data\n\tnop\n\t.bss\n\tnop",
      "3: Expected '.text' or '.data' before 'nop', but this is in '.bss'",
      "8: Expected '.text' or '.data' before 'nop', but this is in '.bss'",
    ],
    [
      ".bss 100\n\t.word 5",
      "2: Expected the end of the line after '.bss', but found '100'",
      "3: Expected '.text' or '.data' before '.word', but this is in '.bss'",
    ],
  ]) {
    assert.deepEqual(errors(text), expected, text);
  }
  assert.deepEqual(
    lines("main:\n\tnop\n\tjmp main\n\t.skip 4 4\n\t.text\n\tfoo\n"),
    [
      "1: Expected '.text', '.data', or '.bss' on a line before 'main', but found no segment",
      "4: Expected the end of the line after '4', but found '4'",
      "6: Expected an instruction or a label, but found 'foo'",
    ]
  );
});

test("an undefined name has links to its other uses", () => {
  const text = "\t.text\n\tset\tfoo + foo,r1\n\tcall\tfoo\n";
  const [{ span, related }] = diagnose(text);
  const places = [...text.matchAll(/foo/g)].map(({ index }) => index);
  assert.deepEqual(
    [span, ...related.map((link) => link.span)].map((s) => s.start),
    places
  );
});

test("an instruction that is not aligned is said once for its cause", () => {
  const message =
    "Expected this instruction at a multiple of 4 bytes, but it is 1 byte past one";
  assert.deepEqual(
    warnings(".byte 1", "nop", "nop", ".align", "nop", ".byte 1", "nop"),
    [`3: ${message}`, `8: ${message}`]
  );
  assert.deepEqual(
    warnings(".byte 1", "nop", ".byte 1,2,3", "nop", ".data", ".byte 1", "nop"),
    [`3: ${message}`, `8: ${message}`]
  );
  assert.deepEqual(
    warnings(".byte 1", "nop", ".word 1", "nop", ".byte 1", "nop"),
    [`3: ${message}`, `7: ${message.replace("1 byte", "2 bytes")}`]
  );
  // The value is wrong, but not the size.
  assert.deepEqual(warnings(".byte foo", "nop"), [`3: ${message}`]);
  // How many bytes there are is not known.
  for (const data of [
    '.ascii "a',
    ".byte",
    ".byte 1,2",
    '.asciiz "a"',
    ".skip foo",
  ]) {
    assert.deepEqual(warnings(data, ".byte 1", "nop"), [], data);
    assert.equal(warnings(data, ".align", ".byte 1", "nop").length, 1, data);
  }
});

test("definitions and minus signs that do nothing have a warning", () => {
  const noEffect = "This has no effect, since 'x' gets its value from line";
  const zeroSince = "The assembler takes this as 0, since";
  const zero = `${zeroSince} 'y'`;
  for (const [text, ...expected] of [
    ["x = 1\nx = 1", `3: ${noEffect} 2`],
    // The first with a value that is known, not the first in the file.
    ["x = y\nx = 2\ny = 3", `2: ${noEffect} 3`],
    ["x: nop\nx = 2", `3: ${noEffect} 2`],
    ["x = -y\ny = 5", `2: ${zero} has no value yet on this line`],
    ["x = 2 * (-(y + 1))", `2: ${zero} is not defined`],
    ["x = -(1 / 0)", `2: ${zeroSince} its value cannot be computed`],
    ["y = 5\nx = -y"],
    ["mov -y,r1\ny = 5"],
    // Those are errors.
    ["x = 1\nx: nop"],
    ["mov -y,r1"],
    ["x = -y\ny = 1 +"],
  ]) {
    assert.deepEqual(warnings(text), expected, text);
  }
  assert.deepEqual(errors("x = 1\nx: nop"), ["3: 'x' is already defined"]);
});

test("the last line needs a line break", () => {
  const message =
    "Expected a line break at the end of the last line, but found the end of the file";
  for (const line of ["nop", "nop\t! End", "x:", "x = 1", "jmp r1", "! End"]) {
    assert.deepEqual(lines(`\t.text\n${line}`), [`2: ${message}`], line);
  }
  assert.deepEqual(lines("\t.text\n\tadd\tr1,"), [
    "2: Expected a register or a value after ',', but found the end of the file",
  ]);
});

test("a file with nothing in it has no errors", () => {
  for (const text of ["", "\n\n", "! Comment", "! Comment\n\n"]) {
    assert.deepEqual(diagnose(text), [], JSON.stringify(text));
  }
  assert.equal(diagnose("$").length, 1);
});

test("there is an error if the assembler has one, and only then", () => {
  let accepted = 0;
  for (const testCase of allCases()) {
    for (let seed = 0; seed < 150; seed++) {
      const { text } = mutateCase(testCase, seed);
      for (const variant of [text, text.replace(/\r?\n/g, "\r\n")]) {
        const { errorsDetected, statements } = assemble(variant);
        const place = `${testCase.name}, seed ${seed}`;
        const found = diagnose(variant);
        const isWrong = found.some(({ severity }) => severity === "error");
        if (statements.length > 0) {
          assert.equal(isWrong, errorsDetected > 0, place);
        }
        accepted += isWrong ? 0 : 1;
        for (const { message, span } of found) {
          const words = message.replace(/'[^']*'/g, "");
          assert.doesNotMatch(words, /undefined|NaN|%s/);
          assert.ok(span.start <= span.end && span.end <= variant.length);
        }
      }
    }
  }
  assert.ok(accepted > 50, `${accepted}`);
});

test("two mistakes on different lines are two errors", () => {
  const original = PROGRAM.split("\n");
  const mistakes = [
    (line) => line.replace(",", " "),
    (line) => line.replace(/\]/, ""),
    (line) => line.replace(/\br\d+/, "r16"),
    (line) => line.replace(/^(\t[a-z]+)/, "$1zz"),
    (line) => line.replace(/^(\t[a-z]+\t)/, "$1$"),
    (line) => line.replace(/"/, ""),
    (line) => line.replace("!", ";"),
  ];
  const random = randomNumbers(1);
  const pick = (n) => Math.floor(random() * n);
  let count = 0;
  for (let n = 0; n < 3000; n++) {
    const places = [pick(original.length), pick(original.length)];
    const text = [...original];
    for (const place of places) {
      text[place] = mistakes[pick(mistakes.length)](original[place]);
    }
    const isBroken = places.every((place) => text[place] !== original[place]);
    if (isBroken && places[0] !== places[1]) {
      const found = new Set(diagnose(text.join("\n")).map(({ line }) => line));
      const shown = places.filter((place) => found.has(place + 1));
      assert.deepEqual(shown, places, places.map((i) => text[i]).join("\n"));
      count++;
    }
  }
  assert.ok(count > 100, `${count}`);
});

test("a file full of errors shows some of them, and errors first", () => {
  const text = "\t.text\n" + "\tmov\t70000,r1\n".repeat(200);
  assert.equal(diagnose(text).length, 101);
  const found = diagnose(`${text}\tmov\n`);
  assert.deepEqual(
    [found[0].line, found[0].severity, found[100].message],
    [202, "error", "101 more problems are not shown"]
  );
});

test("of a file that is too large, the start is checked", () => {
  const nops = "\tnop\n".repeat(1000000);
  const found = diagnose(`\t.text\n\tnop 1\n\tjmp x\ny = -z\n${nops}x:\nz = 1`);
  assert.deepEqual(
    found.map(({ severity, line }) => [severity, line === 2]),
    [
      ["error", true],
      // Where the rest starts.  "x" and "z" are defined there.
      ["warning", false],
    ]
  );
  const [, { span }] = found;
  assert.ok(span.start > 3000000 && span.start < 5000000);
  const [{ severity }, ...others] = diagnose("\0".repeat(5000000));
  assert.deepEqual([severity, others], ["warning", []]);
});

test("nothing false is said of names that a cut file may define", () => {
  const nops = "\tnop\n".repeat(1000000);
  const text = `\t.text\n\t.skip SIZE\n\t.skip SIZE+4\n${nops}SIZE = 4\n`;
  const analysis = new Analysis(text);
  const said = (name) =>
    `'.skip' needs a value that is known on this line, but '${name}' has none here`;
  assert.deepEqual(
    diagnosticsOf(analysis)
      .filter(({ severity }) => severity === "error")
      .map(({ message }) => message),
    [said("SIZE"), said("SIZE+4")]
  );
  assert.equal(hoverAt(analysis, text.indexOf("SIZE")).kind, "value not known");
});

test("chains of equates of any length are no problem", () => {
  const n = 150000;
  const chain = (last) =>
    Array.from({ length: n }, (_, i) => `x${i} = x${i + 1}\n`).join("") + last;
  assert.deepEqual(lines(chain("")), [`${n}: 'x${n}' is not defined`]);
  assert.deepEqual(lines(chain(`x${n} = x5\n`)), [
    "6: The value of 'x5' depends on itself",
  ]);
  const [{ related }] = diagnose(chain(`x${n} = x0\n`));
  assert.ok(related.length < 100, `${related.length}`);
  const users = Array.from({ length: n }, (_, i) => `y${i} = x\n`).join("");
  assert.deepEqual(lines(`x = 1 << 32\n${users}`), [
    "1: Expected a shift by 0 to 31 bits, but found 32",
  ]);
});

test("positions are those of the editor", () => {
  const text =
    "! \u{1f600}\u00e9\r\n\t.text\r\n\tmov\t'\u00e9',r1\r\n\tjmp\tfoo\r\n";
  assert.deepEqual(
    diagnose(text).map(({ marked }) => marked),
    ["'\u00e9", "foo"]
  );
});

const NAMES = [
  "\t.import\tprint",
  "\t.export\tmain",
  "SIZE\t=\t4 * 25",
  "!",
  "! =====  main  =====",
  "! Starts here.",
  "!",
  "\t.text",
  "main:\tset\ttext,r1\t! Not about main",
  "\tcall\tprint",
  "again:\t\t\t\t! For ever",
  "\tjmp\tagain",
  "\tadd\tr1,0x1f,r0",
  "\t.data",
  'text:\t.ascii\t"abc"',
  "\t.skip\tSIZE",
  "",
].join("\n");

/** Asks at the "|", which is in a piece of the text above. */
function ask(marked, question) {
  const index = NAMES.indexOf(marked.replace("|", ""));
  assert.ok(index >= 0, marked);
  return question(new Analysis(NAMES), index + marked.indexOf("|"));
}

test("hover says what a name, a number, or an op-code is", () => {
  const hover = (marked) => {
    const { code, kind, text } = ask(marked, hoverAt);
    return [code, kind, text];
  };
  assert.deepEqual(hover("skip\tS|IZE"), [
    "SIZE = 4 * 25",
    "constant, 100 = 0x64, line 3",
    "",
  ]);
  assert.deepEqual(hover("export\t|main"), [
    "main:",
    "label in .text, exported, line 9",
    "Not about main",
  ]);
  assert.deepEqual(hover("jmp\tagain|"), [
    "again:",
    "label in .text, line 11",
    "For ever",
  ]);
  assert.deepEqual(hover("call\tpr|int"), [
    "print",
    "from another file, line 1",
    "",
  ]);
  assert.deepEqual(hover("0x|1f"), [
    "0x1f = 31",
    "number",
    "Bits 0-4 are set.",
  ]);
  assert.equal(hover("|jmp")[0], "jmp data24\njmp Ra\njmp Ra+Rc");
  assert.match(hover("r|0")[2], /^Always 0/);
  assert.equal(ask("For |ever", hoverAt), undefined);
});

test("hover shows numbers and constants as they were written", () => {
  const hover = (marked) => {
    const text = `${marked.replace("|", "")}\n`;
    const info = hoverAt(new Analysis(text), marked.indexOf("|"));
    return info && [info.code, info.kind, info.text];
  };
  assert.deepEqual(hover("\tadd\tr1,-|16,r1")[0], "-16 = 0xfffffff0");
  assert.deepEqual(hover("\tload\t[r1+-|4],r1")[0], "-4 = 0xfffffffc");
  assert.deepEqual(hover("x = y-|4\ny = 9")[0], "4 = 0x4");
  assert.deepEqual(hover("\tmov\t'|a',r1"), ["'a' = 97 = 0x61", "character", ""]);
  assert.equal(hover("x = 2147|483648"), undefined);
  assert.deepEqual(hover("! The user mode.\n|MASK = 1 << 5"), [
    "MASK = 1 << 5",
    "constant, 0x20 = 32, line 2",
    "Bit 5 is set.\nThe user mode.",
  ]);
});

test("the heading of a list is not the comment of its first line", () => {
  const comment = (text) =>
    hoverAt(new Analysis(text.replace("|", "")), text.indexOf("|")).text;
  const list = "! Imported:\n!\n\t.import\ta\n\t.import\tb\n";
  assert.equal(comment(list.replace("a\n", "|a\n")), "");
  assert.equal(comment(list.replace("b\n", "|b\n")), "");
  assert.equal(comment("! Prints.\n\t.import\t|a\n"), "Prints.");
  const each = "! Prints.\n\t.import\t|a\n! Reads.\n\t.import\tb\n";
  assert.equal(comment(each), "Prints.");
  assert.equal(comment("! Sizes:\n|A = 1\nB = 2\n"), "");
  assert.equal(comment("! In bytes\n|A = 1\nB = 2\n"), "In bytes");
});

test("labels and constants are told apart where they are used", () => {
  const text = "x = 4\n\t.import\tf\n\t.text\nm:\tset\tz,r1\n\tcall\tf\n\tadd\tr1,x,r1\n\tjmp\tm\n";
  const names = classifyNames(new Analysis(text)).map(
    ({ start, end, type }) => `${text.slice(start, end)} ${type}`
  );
  assert.deepEqual(names, [
    ...["x variable", "f function", "m function", "f function"],
    ...["x variable", "m function"],
  ]);
});

test("go to definition finds the label, the equate, or the import", () => {
  const target = (marked) => {
    const span = ask(marked, definitionAt);
    return span && NAMES.slice(span.start, span.end + 2);
  };
  assert.equal(target("jmp\ta|gain"), "again:\t");
  assert.equal(target("skip\t|SIZE"), "SIZE\t=");
  assert.equal(target("call\tprint|"), "print\n\t");
  assert.equal(target("|call"), undefined);
});

test("the outline has the labels with what belongs to them", () => {
  const items = outlineOf(new Analysis(NAMES)).map(
    ({ name, kind, detail, span }) => [
      ...[name, kind, detail],
      NAMES.slice(span.start, span.end).split("\n").length,
    ]
  );
  assert.deepEqual(items, [
    ["SIZE", "constant", "= 4 * 25", 1],
    ["main", "code", ".text", 2],
    ["again", "code", ".text", 3],
    ["text", "data", ".data", 2],
  ]);
});

test("a label at the end of a segment is like the others in it", () => {
  const text =
    "\t.text\nf:\tret\nend:\n\t.data\n\t.byte\t1\nstop:\n\t.text\n\tret\n";
  assert.deepEqual(
    outlineOf(new Analysis(text)).map(({ name, kind }) => [name, kind]),
    [
      ["f", "code"],
      ["end", "code"],
      ["stop", "data"],
    ]
  );
});

test("the comment of a name is without the lines around a heading", () => {
  const comment = (line) =>
    hoverAt(new Analysis(`${line}\nx = 1\n`), line.length + 1).text;
  assert.equal(comment("! ---- Size -- of a page ===="), "Size -- of a page");
  assert.equal(comment("!!  Size -"), "Size -");
  assert.equal(comment("! ========"), "");
  const start = performance.now();
  const spaces = " ".repeat(200000);
  assert.equal(comment(`! a${spaces}b`), `a${spaces}b`);
  assert.ok(performance.now() - start < 1000);
});

test("completion offers what fits at the cursor", () => {
  const names = (line) => {
    const text = `${NAMES}${line}\n`;
    const offset = text.indexOf("|", NAMES.length);
    const analysis = new Analysis(text.replace("|", ""));
    return completionsAt(analysis, offset).map(({ name }) => name);
  };
  const registers = Array.from({ length: 16 }, (_, i) => `r${i}`);
  const defined = ["print", "main", "SIZE", "text", "again"];

  assert.deepEqual(names("|"), [...OPERATIONS.keys()]);
  assert.ok(names("x: |").includes(".word"));
  assert.ok(!names("x: |").includes(".text"));
  assert.deepEqual(names("\tadd |"), registers);
  assert.deepEqual(names("\tadd r1,|"), [...registers, ...defined]);
  assert.deepEqual(names("\tadd r1,r|,r2"), [...registers, ...defined]);
  assert.deepEqual(names("\tload [r1+SI|],r2"), [...registers, ...defined]);
  assert.deepEqual(names("\tload [|"), registers);
  assert.equal(names("\tfadd f|")[15], "f15");
  // A jump cannot go to a constant.
  const labels = defined.filter((name) => name !== "SIZE");
  assert.deepEqual(names("\tjmp |"), [...labels, ...registers]);
  assert.deepEqual(names("\tset 5 + |"), defined);
  assert.deepEqual(names("other = |"), defined);
  assert.deepEqual(names("\t.export |"), ["SIZE", "text", "again"]);
  assert.deepEqual(names("\tcall foo\n\t.import |"), ["foo"]);
  for (const nothing of [
    ...["\tnop |", "\tadd r1 |", "\tadd 5|", "\tload |", "\tadd ! |"],
    ...['\t.ascii "|"', "\tmov '|", "\t.double 1.|", "foo |"],
  ]) {
    assert.deepEqual(names(nothing), [], nothing);
  }

  const inBss = [
    ...[".text", ".data", ".bss", ".export", ".import", ".align", ".skip"],
  ];
  assert.deepEqual(names("\t.bss\n|"), inBss);
  assert.deepEqual(names("\t.bss\n\t.sk|"), inBss);
  assert.deepEqual(names("\t.bss\nx: |"), [".skip"]);
  assert.deepEqual(names("\t.bss\n\t.skip |"), defined);
  assert.ok(names("\t.bss\n\t.text\n|").includes("add"));
  assert.ok(names("|\n\t.bss").includes("add"));
});

test("the op-codes that are highlighted are those there are", () => {
  const { directives, instructions } = grammar.repository;
  const words = [directives, instructions].flatMap(({ patterns }) =>
    patterns.flatMap(({ match }) => {
      const [, period = "", list = ""] =
        /(\\\.)?\(([a-z|\d]+)\)/.exec(match) ?? [];
      return list
        .split("|")
        .filter(Boolean)
        .map((word) => (period ? `.${word}` : word));
    })
  );
  assert.deepEqual(new Set(words), new Set(OPERATIONS.keys()));
});
