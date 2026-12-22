const assert = require("node:assert/strict");
const test = require("node:test");
const { applyEdits } = require("../out/formatters/edits");
const { formatBlitz } = require("../out/formatters/blitzFormatter");
const { allCases, output } = require("./assembler/cases");
const { mutateCase } = require("./assembler/mutate");
const { SNIPPETS } = require("./assembler/tables");

const TABS = { tabSize: 8, insertSpaces: false };
const SPACES = { tabSize: 4, insertSpaces: true };

const format = (text, options = TABS) =>
  applyEdits(text, formatBlitz(text, options));

/** The text without the margin that it has in this file. */
function dedent([text]) {
  const lines = text.replace(/^\n/, "").trimEnd().split("\n");
  const margin = Math.min(
    ...lines.filter((l) => l.trim()).map((l) => l.search(/\S/))
  );
  return lines.map((l) => l.slice(margin) + "\n").join("");
}

/** With spaces for the tabs. */
const expand = (text) =>
  text.replace(/[^\n]*/g, (line) => {
    const [first, ...rest] = line.split("\t");
    return rest.reduce(
      (all, part) => all.padEnd((Math.floor(all.length / 8) + 1) * 8) + part,
      first
    );
  });

function check(before, after, options) {
  assert.equal(format(before, options), after);
  assert.equal(format(after, options), after);
}

/** Like "check", but shows where things are and not the tabs. */
function checkColumns(before, after) {
  const formatted = format(before);
  assert.equal(expand(formatted), after);
  assert.equal(format(formatted), formatted);
}

test("labels, op-codes, operands, and comments each have a column", () => {
  checkColumns(
    dedent`
      ! Prints a string.
          .text
        print:  push r1 ! Save r1
      loop: ! LOOP:
                      loadb   [r1],r2     !   next char
         be done !   .
      debug2

          jmp loop ! ENDLOOP
       done :
        ret
    `,
    dedent`
      ! Prints a string.
              .text
      print:  push    r1                      ! Save r1
      loop:                                   ! LOOP:
              loadb   [r1],r2                 !   next char
              be      done                    !   .
              debug2

              jmp     loop                    ! ENDLOOP
      done:
              ret
    `
  );
});

test("a label and its operation stay on one line, if need be further in", () => {
  check(
    "hang:nop\nhang_forever:nop\nhang_forever_and_ever: jmp hang ! .\n",
    "hang:\t\t\tnop\nhang_forever:\t\tnop\n" +
      "hang_forever_and_ever:\tjmp\thang\t! .\n"
  );
  check("hang_forever: debug\njmp x\n", "hang_forever:\tdebug\n\tjmp\tx\n");
});

test("comments make room for long operands, but not for any length", () => {
  const name = (length) => "x".repeat(length);
  const code = (...lengths) =>
    lengths.map((n) => `\tjmp\t${name(n)} ! .\n`).join("");
  /** The columns of the comments. */
  const columns = (text) =>
    expand(format(text))
      .trimEnd()
      .split("\n")
      .map((line) => line.indexOf("!"));
  assert.deepEqual(columns(code(1, 23)), [40, 40]);
  assert.deepEqual(columns(code(1, 24)), [48, 48]);
  assert.deepEqual(columns(code(1, 31, 2)), [48, 48, 48]);
  assert.deepEqual(columns(code(1, 40, 2)), [48, 57, 48]);
  assert.deepEqual(columns(code(1, 40)), [48, 57]);
  assert.deepEqual(columns(code(1, 40, 39)), [64, 64, 64]);

  // Two lines without code end what is aligned; one does not.
  const long = code(24);
  for (const [between, column] of [
    ["\n", 48],
    ["! -\n", 48],
    ["\n\n", 40],
    ["\n! -\n", 40],
    ["! -\n! -\n", 40],
    ["\t! -\n\t! -\n", 48],
  ]) {
    const result = columns(`${long}${between}${code(1)}`);
    assert.equal(result[result.length - 1], column, JSON.stringify(between));
  }
});

test("equates start in the first column and are aligned", () => {
  check(
    "  A=1 ! one\nLONGER_NAME = - 2\n! Three\nB\t=\t3\n",
    "A\t\t=\t1\t\t! one\nLONGER_NAME\t=\t-2\n! Three\nB\t\t=\t3\n"
  );
});

test("the op-codes of a table of data are aligned", () => {
  checkColumns(
    dedent`
      count: .word 0
      inBufferEnd:
      outBufferIn: .word 1
      .word 2
      ! The rest
      text: .ascii "a, b"
      .align
      own:
      .word 3
      ret
    `,
    dedent`
      count:          .word   0
      inBufferEnd:
      outBufferIn:    .word   1
                      .word   2
      ! The rest
      text:           .ascii  "a, b"
                      .align
      own:
              .word   3
              ret
    `
  );
  // One very long label does not move the others.
  const long = "a_label_that_is_very_long_indeed:";
  check(
    `a: .word 1\n${long} .word 2\nb: .word 3\n`,
    `a:\t.word\t1\n${long}\t.word\t2\nb:\t.word\t3\n`
  );
});

test("the spaces between operands are even", () => {
  const operands = {
    "r1 , r2,  r3": "r1,r2,r3",
    "[ r15 + 4 ] , r1": "[r15+4],r1",
    "[r15+ -8],r1": "[r15+-8],r1",
    "r1,[ -- r14 ]": "r1,[--r14]",
    "[ r14 ++ ],r1": "[r14++],r1",
    "((x*23) << ( y+1 )),r1": "((x*23) << (y+1)),r1",
    "a+ b*2 -c": "a + b*2 - c",
    "a - - 5": "a - -5",
    "- - 5": "- -5",
    "[r1 - - 5],r2": "[r1- -5],r2",
    "~ x": "~x",
    "' ',r1": "' ',r1",
    '"a ,  b"': '"a ,  b"',
    "r1 r2": "r1 r2",
    "12ab": "12ab",
  };
  for (const [before, after] of Object.entries(operands)) {
    check(`\tadd\t${before}\n`, `\tadd\t${after}\n`);
  }
});

test("a comment on its own goes with the code or with other comments", () => {
  checkColumns(
    dedent`
      ! Stays
          ! With the code
          !   +--+
            ! +--+
          mov  r1,r2     ! Copies
                         ! .  a register
      !   mov  r3,r4     ! Off
              ret
    `,
    dedent`
      ! Stays
              ! With the code
              !   +--+
                ! +--+
              mov     r1,r2                   ! Copies
                                              ! .  a register
      !   mov  r3,r4     ! Off
              ret
    `
  );
});

test("a line that cannot be read stays as it is, unlike those around it", () => {
  for (const line of [
    '  .ascii   "abc  ! not closed  ',
    "  .byte   'ab'  ",
    "  mov  r1 , r2  ; copy",
    "  mov  r1 , \u201cr2\u201d",
    "  mov  r1 , '\u00e9'  ",
    "  loop  add  r1 , r2 , r3",
    "  loop",
    "  5 , 6",
    "  a : b = 5",
    "  a : b : nop",
    // To the assembler these are one line, so that the blanks in the second
    // one are in a string.
    '  .ascii  "a\\x\n  nop  ! see "b"',
    "  .byte  '\n'  ! valid",
  ]) {
    check(`  nop\n${line}\n  nop\n`, `\tnop\n${line}\n\tnop\n`);
  }
});

test("mistakes that leave no doubt do not keep a line from its place", () => {
  check(
    " .globl main\n addd r1 , r2\n wait : nop\n",
    "\t.globl\tmain\n\taddd\tr1,r2\nwait:\tnop\n"
  );
});

test("line breaks stay, and offsets are right behind other characters", () => {
  check(
    " nop ! \u00e9\ud83d\ude00 \r\n \r\n\r\n\r\n nop ! last ",
    "\tnop\t\t\t\t! \u00e9\ud83d\ude00\r\n\r\n\r\n\r\n\tnop\t\t\t\t! last"
  );
});

test("with narrow tab stops an op-code still fits before the operands", () => {
  const before = "x: add r1,r2,r3 ! .\nsyscall 3 ! .\nloop: jmp x ! .\n";
  check(
    before,
    [
      `x:  add     r1,r2,r3${" ".repeat(16)}! .\n`,
      `    syscall 3${" ".repeat(23)}! .\n`,
      `loop:   jmp x${" ".repeat(23)}! .\n`,
    ].join(""),
    SPACES
  );
  assert.equal(
    format("syscall 3\n", { tabSize: 4, insertSpaces: false }),
    "\tsyscall\t3\n"
  );
});

test("only what is different is replaced", () => {
  assert.deepEqual(formatBlitz("\tadd\tr1, r2,r3\t! .  \n", TABS), [
    { start: 8, end: 9, text: "" },
    { start: 15, end: 15, text: "\t" },
    { start: 18, end: 20, text: "" },
  ]);
});

test("the assembler says the same about formatted programs", (t) => {
  // The formatter gives up, and says so, if it finds a difference itself.
  const complaints = t.mock.method(console, "error", () => {});
  const lineBreaks = (text) => text.match(/\r\n|\r|\n/g);
  const programs = allCases().flatMap((testCase) => [
    testCase,
    ...Array.from({ length: 100 }, (_, seed) => mutateCase(testCase, seed)),
  ]);
  programs.push(...SNIPPETS.map((text) => ({ name: "snippet", text })));
  for (const [i, { name, text }] of programs.entries()) {
    const options = i % 2 ? SPACES : TABS;
    const formatted = format(text, options);
    const label = `${name}: ${JSON.stringify(text.slice(0, 200))}`;
    assert.equal(output({ text: formatted }), output({ text }), label);
    assert.deepEqual(lineBreaks(formatted), lineBreaks(text), label);
    assert.equal(format(formatted, options), formatted, label);
  }
  assert.equal(complaints.mock.callCount(), 0);
});
