const assert = require("node:assert/strict");
const test = require("node:test");
const { applyEdits } = require("../out/formatters/edits");
const { formatBlitz } = require("../out/formatters/blitzFormatter");
const { BlitzLayout } = require("../out/formatters/blitzLayout");
const { allCases, output } = require("./assembler/cases");
const { mutateCase } = require("./assembler/mutate");
const { SNIPPETS } = require("./assembler/tables");
const { randomNumbers } = require("./original");

const TABS = { tabSize: 8, insertSpaces: false };
const SPACES = { tabSize: 4, insertSpaces: true };

const format = (text, options = TABS) =>
  applyEdits(text, formatBlitz(text, options));

/** Formats only some lines, which are counted from 1. */
function formatLines(text, first, last, options = TABS) {
  const ends = [...text.matchAll(/\n|$/g)].map(({ index }) => index);
  const [start, end] = [first > 1 ? ends[first - 2] + 1 : 0, ends[last - 1]];
  const edits = formatBlitz(text, options, (a, b) => start <= a && b <= end);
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

/** With comments on their own lines in some places, at any depth. */
function withOwnComments(text, random) {
  const lines = text.split("\n");
  for (let n = 0; n < 5; n++) {
    const blanks = random() < 0.5 ? "\t".repeat(8) : " ".repeat(60);
    const depth = Math.floor(random() * blanks.length);
    const at = Math.floor(random() * lines.length);
    lines.splice(at, 0, `${blanks.slice(0, depth)}! .`);
  }
  return lines.join("\n");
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

  // Two blank lines or comments in the first column end what is aligned.
  const long = code(24);
  for (const [between, column] of [
    ["\n", 48],
    ["! -\n", 48],
    ["\n\n", 40],
    ["\n! -\n", 40],
    ["! -\n! -\n", 40],
    ["\t! -\n\t! -\n", 48],
    ["\n\t! -\n\n", 48],
    ["\n\n\t! -\n\n", 40],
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

test("comments on their own lines move as one and keep their shape", () => {
  checkColumns(
    dedent`
      ! Stays
          ! With the code
          !   +--+
            ! +--+
                    !  |
                                            ! However deep
          mov  r1,r2     ! Copies
                           ! .  a register
                         ! .
                                                    ! .  to another one
      !   mov  r3,r4     ! Off
              ret
    `,
    dedent`
      ! Stays
              ! With the code
              !   +--+
                ! +--+
                        !  |
                                                ! However deep
              mov     r1,r2                   ! Copies
                                                ! .  a register
                                              ! .
                                                                         ! .  to another one
      !   mov  r3,r4     ! Off
              ret
    `
  );
});

test("only the first comments on their own lines continue the one above", () => {
  checkColumns(
    dedent`
      ! -
        add  r1,r2,r1   ! Sum of
                          !   the
                        ! two
        ! In front
                        ! Drawn
        ret       ! Done
                ! .
                    ! .
        nop       ! .
                 ! .
                 ! .
            add r1,r2,r3
    `,
    dedent`
      ! -
              add     r1,r2,r1                ! Sum of
                                                !   the
                                              ! two
              ! In front
                              ! Drawn
              ret                             ! Done
                                              ! .
                                                  ! .
              nop                             ! .
                                              ! .
                                              ! .
              add     r1,r2,r3
    `
  );
  // With the table below, though it is as far in as the comment above.
  checkColumns(
    "  nop ! .\n          ! .\n            ! .\nbuffer:   .word 1\n",
    dedent`
      ! -
              nop                             ! .
              ! .
                ! .
      buffer: .word   1
    `.replace("! -\n", "")
  );
  const at = (column) => `${" ".repeat(column)}! .\n`;
  const label = `${"x".repeat(44)}:`;
  checkColumns(
    `\tnop${" ".repeat(49)}! .\n${at(62)}${at(48)}${label} .word 1\n`,
    `\tnop${" ".repeat(29)}! .\n${at(62)}${at(48)}${label}   .word   1\n`
      .replace("\t", " ".repeat(8))
  );
});

test("comments on their own lines go to the nearest code or comment", () => {
  // Where the op-codes were does not matter, only what is level with them.
  checkColumns(
    dedent`
      .text
        be   a      ! If not
          ! Nested
          add  r1,r2,r3
          ! End
        ret
              ! .
      ! -
      ! -
                      be   a          ! If not
                      ! Not nested
                      ret
    `,
    dedent`
              .text
              be      a                       ! If not
              ! Nested
              add     r1,r2,r3
              ! End
              ret
              ! .
      ! -
      ! -
              be      a                       ! If not
              ! Not nested
              ret
    `
  );
  checkColumns(
    dedent`
              .data
              ! .
      count:  .word 0
              ! In a table
      inBuffer: .word 1 ! .
                        ! Behind the code
                .word 2
                ! Still in it
              ret
              ! Below it
      ThreadHang: debug
                  ! Not a table
              jmp ThreadHang
    `,
    dedent`
              .data
                      ! .
      count:          .word   0
                      ! In a table
      inBuffer:       .word   1               ! .
                                              ! Behind the code
                      .word   2
                      ! Still in it
              ret
              ! Below it
      ThreadHang:     debug
              ! Not a table
              jmp     ThreadHang
    `
  );
  // Level with comments that are not on the line above.
  checkColumns(
    dedent`
              load    [r1],r2         ! Get x
              cmp     r2,0
                                      ! If it is 0
              be      done            ! .  go to done

                                      ! Else
              nop
      ! -
      ! -
                                      ! r1 = count
              mov     r1,r2           ! Copy
              set     aNameThatIsQuiteLongToo,r1 ! .
    `,
    dedent`
              load    [r1],r2                 ! Get x
              cmp     r2,0
                                              ! If it is 0
              be      done                    ! .  go to done

                                              ! Else
              nop
      ! -
      ! -
                                                      ! r1 = count
              mov     r1,r2                           ! Copy
              set     aNameThatIsQuiteLongToo,r1      ! .
    `
  );
  // A line with a mistake keeps its comment, and so the one below it.
  check("loop    ! LOOP\n        ! .\n", "loop    ! LOOP\n\t! .\n");
  // To the assembler this comment is behind ".byte", but not to the reader.
  check("\t.byte\t'\\x\n! .\n\t\t! .\n", "\t.byte\t'\\x\n! .\n\t! .\n");
});

test("comments on their own lines go with code that is not far away", () => {
  const long = `\tset\t${"x".repeat(24)},r1 ! .\n`;
  checkColumns(
    `${long}\n\n\t\t\t\t\t! Next\nwait_forever: jmp x ! .\n\t.word\t1\n`,
    expand(`${long.replace(" !", "\t!")}\n\n`) +
      `${" ".repeat(16)}! Next\nwait_forever:   jmp     x               ! .\n` +
      `${" ".repeat(16)}.word   1\n`
  );
  check("inBuffer: .word 1\n    ! .\n", "inBuffer:\t.word\t1\n\t\t! .\n");
  // No op-code, and a comment that was where one would be.
  check("A = 1   ! one\n\t! two\n", "A\t=\t1\t\t\t! one\n\t\t\t\t\t! two\n");
  check("a:\n  ! .\nb:\n\n\n\t\tnop\n", "a:\n\t! .\nb:\n\n\n\tnop\n");
});

test("a very long line does not move what is around it", () => {
  const long = (length) => `\t.word\t${"x".repeat(length)} ! .\n`;
  const stops = (n) => "\t".repeat(n);
  check(
    `${long(200)}${long(300)}${stops(30)}! .\n\tnop\t! .\n${stops(5)}! .\n`,
    `${long(200)}${long(300)}${stops(15)}! .\n\tnop${stops(5)}! .\n${stops(6)}! .\n`
  );
  const label = `${"x".repeat(200)}:\t`;
  check(
    `${label}.word\t1\n\t.word\t2\n${stops(26)}! .\n`,
    `${label}.word\t1\n\t.word\t2\n\t! .\n`
  );
});

test("the width of tabs is the old one if there will be spaces", () => {
  check(
    "\tnop\t! .\n        ! With the code\n\t  ! .\n\tnop\t! .\n\t\t! .\n",
    [
      `    nop${" ".repeat(29)}! .\n`,
      "    ! With the code\n",
      "      ! .\n",
      `    nop${" ".repeat(29)}! .\n`,
      `${" ".repeat(36)}! .\n`,
    ].join(""),
    SPACES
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
    "  foo bar :",
    "  add  r1 , r2 , r3  // Sum of  a, b",
    "  add  r1 , r2 , r3  /* Sum of  a, b */",
    "  push  r1  -- Save  r1, r2",
    "  nop  -- Nothing,  really",
    "  A = 5  // Five,  not 6",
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

test("a byte order mark in the text of the editor stays", () => {
  check("\ufeff nop\n", "\ufeff\tnop\n");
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

test("a mistake in the layout does not change the program", (t) => {
  const complaints = t.mock.method(console, "error", () => {});
  const text = '\t.ascii\t"a\\"!b"\n';
  const operation = { start: 1, end: 7, blanks: "\t" };
  const placed = t.mock.method(BlitzLayout.prototype, "placed");
  const formatAs = (...pieces) => {
    placed.mock.mockImplementation(() => [pieces, []]);
    return format(text);
  };
  assert.equal(
    formatAs(operation, { start: 8, end: 15, blanks: "  " }),
    text.replace("i\t", "i  ")
  );
  for (const pieces of [
    [{ start: 8, end: 15, blanks: "\n" }],
    [{ start: 8, end: 15, blanks: " ! " }],
    [],
    [
      { start: 8, end: 15, blanks: "\t" },
      { start: 15, end: 15, blanks: " ." },
    ],
    // What the first formatter did, for which this was a comment.
    [
      { start: 8, end: 12, blanks: "\t" },
      { start: 12, end: 15, blanks: "\t" },
    ],
  ]) {
    const callsBefore = complaints.mock.callCount();
    assert.equal(formatAs(operation, ...pieces), text);
    assert.equal(complaints.mock.callCount(), callsBefore + 1);
  }
});

test("selected lines get the columns of the others", () => {
  const style = (...lines) => lines.map((line) => `${line}\n`).join("");
  // One space behind the op-code, and comments at 32.
  const text = style(
    "f:",
    "    add r1,1,r2     ! one",
    "    sub  r1, 1, r2 ! two",
    "    mul r1,1,r2     ! three",
    "    ret"
  );
  assert.equal(
    formatLines(text, 3, 3),
    text.replace("sub  r1, 1, r2 !", "sub r1,1,r2     !")
  );
  // The usual columns, but for a line that is not selected.
  assert.equal(
    formatLines("\tadd\tr1,1,r2\n mul r1,1,r2\n\t\tret\n", 2, 2),
    "\tadd\tr1,1,r2\n\tmul\tr1,1,r2\n\t\tret\n"
  );
});

test("a formatted file stays the same when formatted in pieces", () => {
  let restored = 0;
  for (const [i, testCase] of allCases().entries()) {
    const { text } = mutateCase(testCase, i);
    const formatted = format(withOwnComments(text, randomNumbers(i)));
    const lines = formatted.split("\n");
    for (let n = 1; n <= lines.length; n += 3) {
      const end = Math.min(n + 2, lines.length);
      assert.equal(formatLines(formatted, n, end), formatted);
      const messy = [...lines];
      messy[n - 1] = messy[n - 1].replace(/^\t([a-z]+)\t/, "  $1  ");
      if (format(messy[n - 1]) === lines[n - 1]) {
        assert.equal(formatLines(messy.join("\n"), n, n), formatted);
        restored++;
      }
    }
  }
  assert.ok(restored > 50);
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
  for (const [i, { name, text: withoutComments }] of programs.entries()) {
    const text = withOwnComments(withoutComments, randomNumbers(i));
    const options = i % 2 ? SPACES : TABS;
    const formatted = format(text, options);
    const label = `${name}: ${JSON.stringify(text.slice(0, 200))}`;
    assert.equal(output({ text: formatted }), output({ text }), label);
    assert.deepEqual(lineBreaks(formatted), lineBreaks(text), label);
    assert.equal(format(formatted, options), formatted, label);
  }
  assert.equal(complaints.mock.callCount(), 0);
});
