// What the editor needs from the port, and the assembler does not print.

const assert = require("node:assert/strict");
const test = require("node:test");
const { assemble } = require("../../out/parsers/blitz/assembler/assembler");
const { tokenize } = require("../../out/parsers/blitz/assembler/lexer");
const { allCases } = require("./cases");
const { mutateCase } = require("./mutate");

const texts = (reports) => reports.map(({ text }) => text);

// The braces are where the report has to be.
for (const [message, marked] of [
  // At the end of a line it is after the last token, not after the comment.
  ["Expecting comma", "\t.text\n\tadd\tr1,r2{}  ! Comment\n"],
  ["Expecting comma", "\t.text\n\tadd\tr1,r2 {r3}  ! Comment\n"],
  ["Unexpected material after op-code", "\t.text\n\tnop {r1, r2}\t! No\n"],
  ["Unexpected material after op-code", "\t.text\n\tnop{}"],
  ["Expecting ')' in expression", "x = (1 + 2{}\ny = 1\n"],

  ["Invalid op-code or missing colon after label", "\t.text\n{x} nop\n"],
  ["Invalid or missing op-code", "\t.text\nx:\t{5} nop\n"],
  ["Not in .text, .data, or .bss segment", "{x}:\tnop\n"],
  ["We are not currently in the .text or .data segment", "x:\t{nop}\n"],
  ["This symbol is already defined", "\t.text\nx:\n{x}:\tnop\n"],
  ["A label is not allowed on %s", "\t.text\n{x}:\t.data\n"],
  ["Instruction not on aligned address", "\t.text\n\t.byte\t1\nx:\t{nop}\n"],

  // An operand is without its parentheses, but an operator has all of both.
  ["Undefined symbol: %s", "x = (({foo}) + 1)\n"],
  ["Operands to %s must be positive", "x = {1 * (-1)} / 2\n"],
  ["Operands to %s must be positive", "x = 1 / {0}\n"],
  ["Shift amount must be within 0..31", "x = 1 << ({30 + 2})\n"],
  [
    "The %s operator requires operands to be absolute values",
    "x = 2 * ({t + 1})\n\t.text\nt:\n",
  ],
  [
    "The unary - operator requires operand to be an absolute value",
    "\t.text\nt:\nx = -({t})\n",
  ],
  [
    "Both operands to binary + may not be relative",
    "x = 1 + ({(t + 1) + (t)})\n\t.text\nt:\n",
  ],
  [
    "The .skip expression must evaluate to an absolute value",
    "\t.text\nt:\t.skip\t{t + 1} foo\n",
  ],
  [
    "Call, jump, or branch has an absolute value as an operand",
    "\t.text\n\tjmp\t{5 + 5}\n",
  ],
  [
    "Immediate value (%s) exceeds 16-bit limit.",
    "\t.text\n\tadd\tr1,{2 * 20000},r1\n",
  ],

  [
    "Attempt to export a symbol which is not defined in this file: %s",
    "\t.export\t{x}\n",
  ],

  [
    "End-of-line (%s) encountered within a string",
    '\t.text\n\t.ascii\t{"a b}\n',
  ],
  [
    "Illegal escape (only \\0, \\a, \\b, \\t, \\n, \\v, \\f, \\r, \\\", \\', \\\\, and \\xHH allowed)",
    '\t.text\n\t.ascii\t"a{\\q}b"\n',
  ],
  ["Must have two hex digits after \\x", '\t.text\n\t.ascii\t"a{\\x4z}b"\n'],
  ["Expecting closing quote in character constant", "x = {'a}\n"],
  ["Expecting closing quote in character constant", "x = {'}\ny = 1\n"],
  ["End-of-line (%s) encountered after a \\x escape", "x = '{\\x4}\ny = 1\n"],
  ["Hex constants must be 8 or fewer digits", "x = {0x123456789} + 1\n"],
  [
    "At least one digit is required after decimal",
    "\t.text\n\t.double\t{1.e5}\n",
  ],
  ["Unexpected period within identifier", "x = {a.b}+1\n"],
  ["End-of-file encountered within a comment", "x = 1 {! Comment}"],
  ["Illegal character %s ignored", "x = 1 {$} 2\n"],

  // All bytes of a character that is not ASCII, and offsets in bytes after it.
  ["Illegal character %s ignored", "! \u00e9\nx = {\u201c}1\n"],
  [
    "Illegal character %s in string ignored",
    '\t.text\n\t.ascii\t"a{\u0001}"\n',
  ],
  [
    "Illegal character %s in string ignored",
    '\t.text\n\t.ascii\t"a{\u{1f600}}b"\n',
  ],
]) {
  test(`where it is: ${JSON.stringify(marked)}`, () => {
    const [before, inside, after] = marked.split(/[{}]/);
    const { reports } = assemble(before + inside + after, { keepGoing: true });
    const found = reports.filter((report) => report.message === message);
    const start = Buffer.byteLength(before);
    const end = start + Buffer.byteLength(inside);
    assert.ok(found.length > 0, texts(reports).join("\n"));
    for (const report of found) {
      assert.deepEqual([report.start, report.end], [start, end]);
    }
  });
}

test("with keepGoing, an error does not take the next line with it", () => {
  for (const line of ["x = (1", "x = ((1", "x = '", "x = '\\x", "x = '\\x4"]) {
    for (const end of ["\n", "\r", "\r\n"]) {
      const text = [line, "foo", ""].join(end);
      const { reports, statements } = assemble(text, { keepGoing: true });
      assert.deepEqual(
        reports
          .filter(({ statement }) => statement === statements[1])
          .map(({ message }) => message),
        ["Invalid op-code or missing colon after label"],
        JSON.stringify(text)
      );
    }
  }
  const string = '\t.text\n\t.ascii\t"a\\x\n\tnop r1\n';
  const { reports } = assemble(string, { keepGoing: true });
  assert.equal(
    reports.pop().text,
    "Error on line 3: Unexpected material after op-code"
  );
});

test("with keepGoing, what the assembler accepts has no errors", () => {
  assert.deepEqual(assemble("x = '\n'\n", { keepGoing: true }).reports, []);
});

test("keepGoing only adds the late warnings if no line is lost", () => {
  const losesLine = /Expecting '\)'|closing quote|\\x escape/;
  let compared = 0;
  let added = 0;
  for (const original of allCases()) {
    for (let seed = 0; seed < 100; seed++) {
      const { text } = mutateCase(original, seed);
      const plain = texts(assemble(text).reports);
      if (original.name === "lexical" || losesLine.test(plain.join("\n"))) {
        continue;
      }
      const all = texts(assemble(text, { keepGoing: true }).reports);
      assert.deepEqual(all.slice(0, plain.length), plain);
      for (const late of all.slice(plain.length)) {
        assert.match(late, /^Warning .* exceeds (16|24)-bit limit\.$/);
        added++;
      }
      compared++;
    }
  }
  assert.ok(compared > 300 && added > 100, `${compared}, ${added}`);
});

test("statements are in order, and have the errors about them", () => {
  const text = [
    "\t.text",
    "# x:\tadd\tr1,r2\t! Comment",
    "\tjmp\tfoo",
    "$",
    "y:\t.skip\ty foo",
    "",
  ].join("\n");
  const { statements, reports } = assemble(text, { keepGoing: true });
  assert.deepEqual(
    statements.map(({ kind, start, end, complete }) => [
      kind,
      text.slice(start, end),
      complete,
    ]),
    [
      ["operation", ".text", true],
      ["label", "x:", true],
      ["operation", "add\tr1,r2", false],
      ["operation", "jmp\tfoo", true],
      ["label", "y:", true],
      ["operation", ".skip\ty", false],
      ["unknown", "foo", false],
    ]
  );
  assert.deepEqual(
    reports.map(({ text, statement }) => [text, statements.indexOf(statement)]),
    [
      ["Error on line 2: Illegal character '#' ignored", 1],
      ["Error on line 2: Expecting comma", 2],
      ["Error on line 4: Illegal character '$' ignored", -1],
      [
        "Error on line 5: The .skip expression must evaluate to an absolute value",
        5,
      ],
      ["Error on line 5: Invalid op-code or missing colon after label", 6],
      ["Error on line 3: Undefined symbol: foo", 3],
    ]
  );
});

test("a symbol knows what gave it its value", () => {
  const text = [
    ...["x = later", "x = 2", "later = 1", "\t.data", "\t.byte\t1"],
    ...["y:", "z = y + 4", "undefined = -nothing", "w = -later", ""],
  ].join("\n");
  const { symbols } = assemble(text);
  const describe = (name) => {
    const { definition, base, offset } = symbols.get(name);
    const { start, end } = definition;
    return [text.slice(start, end), base, offset];
  };
  assert.deepEqual(describe("x"), ["x = 2", "absolute", 2]);
  assert.deepEqual(describe("y"), ["y:", ".data", 1]);
  assert.deepEqual(describe("z"), ["z = y + 4", ".data", 5]);

  const ignoresOperand = (name) =>
    symbols.get(name).definition.expression.ignoresOperand;
  assert.equal(ignoresOperand("undefined"), true);
  assert.equal(ignoresOperand("w"), false);
});

test("a reference covers the name, wherever it is", () => {
  let count = 0;
  for (const { text } of allCases()) {
    const { symbols, statements } = assemble(text, { keepGoing: true });
    for (const { name, references } of symbols.values()) {
      for (const { start, end, statement } of references) {
        assert.equal(text.slice(start, end).slice(0, 200), name);
        assert.ok(statements.includes(statement));
        assert.ok(statement.start <= start && end <= statement.end);
        count++;
      }
    }
  }
  assert.ok(count > 100);
});

test("tokens and comments are all there is besides white space", () => {
  for (const original of allCases()) {
    for (let seed = 0; seed < 20; seed++) {
      const { text } = mutateCase(original, seed);
      const bytes = Buffer.from(text, "utf8").toString("latin1");
      const { tokens, comments } = tokenize(text);
      let rest = "";
      let at = 0;
      for (const { start, end } of [...tokens, ...comments].sort(
        (a, b) => a.start - b.start || a.end - b.end
      )) {
        assert.ok(start >= at);
        rest += bytes.slice(at, start);
        at = end;
      }
      assert.equal(at, bytes.length);
      // Those are the characters that the assembler ignores, with an error.
      assert.match(rest, /^[^\w.,:=[\]()+*/%&|^~"'\n\r-]*$/);
    }
  }
});
