// Tables of what the assembler says about each combination of a kind.  Each is
// a function that is given a way to assemble a text, the original or the port,
// and returns the table as text.

const { OPERATIONS } = require("../../out/parsers/blitz/assembler/operations");

const OPERANDS = [
  ...["", "r1", "f1", "5", "x", "-5", "1.5", "-1.5", '"abc"', '"abcd"'],
  ...["r1+r2", "r1+x", "r1+", "x+r1", "(x", "x)", "+", "r1 r2", "r1,"],
  ...["r1,r2", "r1,x", "x,r1", "x,x", "x,", "x r1", "r1,f1", "f1,r1", "f1,x"],
  ...["f1,f2", "f1 f2", "r1,r2,r3", "r1,x,r2", "x,r1,r2", "r1,r2,x"],
  ...["r1,r2 r3", "r1,r2,r3,r4", "f1,f2,f3", "f1,f2,r1", "f1,r1,f2"],
  ...[
    "r1,f1,f2",
    "[r1]",
    "[r1],r2",
    "[r1],r2 r3",
    "[r1] r2",
    "[r1],x",
    "[r1],f1",
    "[r1],",
  ],
  ...["[r1+r2],r3", "[r1+x],r2", "[r1+x],f1", "[r1-x],r2", "[x],r1", "[f1],r1"],
  ...["[r1+x r2", "[r1+],r2", "[r1", "[r1++],r2", "[r1++]", "[r1++ r2"],
  ...["[r1++],x", "[--r1],r2", "r1,[r2]", "r1 [r2]", "r1,[r2", "r1,[x]"],
  ...["r1,[r2+r3]", "r1,[r2+x]", "r1,[r2+x", "r1,[r2-x]", "r1,[r2],r3"],
  ...["f1,[r1]", "f1 [r1]", "f1,[r1+r2]", "f1,[r1+x]", "f1,[f2]", "x,[r1]"],
  ...["r1,[--r2]", "r1,[--x]", "r1,[--r2", "r1,[r2++]", "r1,[--r2] r3"],
];

/** Every op-code with every kind of operand, valid or not. */
function operands(run) {
  const groups = new Map();
  for (const name of OPERATIONS.keys()) {
    const lines = OPERANDS.map((form) => `\t${name}\t${form}`);
    const said = messagesByLine(
      run(["\t.text", "x:", ...lines, ""].join("\n"))
    );
    const table = new Map();
    OPERANDS.forEach((form, i) => {
      const message = said.get(i + 3) ?? "ok";
      table.set(message, [...(table.get(message) ?? []), form || "(none)"]);
    });
    const text = [...table]
      .map(([message, forms]) => `  ${message}\n    ${forms.join("  ")}\n`)
      .join("");
    groups.set(text, [...(groups.get(text) ?? []), name]);
  }
  return [...groups]
    .map(([text, names]) => `${names.join(" ")}\n${text}`)
    .join("\n");
}

const VALUES = [
  ...["7", "0", "(-7)", "40", "0x7fffffff", "0x80000000"],
  ...["text", "data", "zeros", "ext", "undef"],
];
const BINARY = ["+", "-", "*", "/", "%", "<<", ">>", ">>>", "&", "|", "^"];

/** Every operator with every kind of value, as the value or the error. */
function operators(run) {
  const tables = BINARY.map((operator) =>
    operatorTable(run, operator, VALUES, (a, b) => `${a} ${operator} ${b}`)
  );
  tables.push(
    operatorTable(run, "unary", ["+", "-", "~"], (a, b) => `${a}${b}`)
  );
  return tables.join("\n");
}

function operatorTable(run, title, rows, expression) {
  const equates = rows.flatMap((a, i) =>
    VALUES.map((b, j) => `v${i}_${j} = ${expression(a, b)}`)
  );
  const text = [
    ...["\t.import\text", "\t.bss", "zeros:", "\t.data", "\t.skip\t8", "data:"],
    ...["\t.text", "\t.skip\t12", "text:"],
    ...[...equates, ""],
  ].join("\n");
  const result = run(text);
  const said = messagesByLine(result);
  const values = new Map(
    [...result.matchAll(/^(v\d+_\d+) = (.*)$/gm)].map(([, name, value]) => [
      name,
      value.replace(".absolute + ", "").replace(/ \+ /g, "+"),
    ])
  );
  const notes = [];
  const cells = rows.map((a, i) => [
    a,
    ...VALUES.map((_, j) => {
      const message = said.get(10 + i * VALUES.length + j);
      if (!message) {
        return values.get(`v${i}_${j}`) ?? "nothing";
      }
      if (!notes.includes(message)) {
        notes.push(message);
      }
      return `[${notes.indexOf(message) + 1}]`;
    }),
  ]);
  const table = [[title, ...VALUES], ...cells];
  const width = (column) => Math.max(...table.map((row) => row[column].length));
  const lines = table.map((row) =>
    row
      .map((cell, column) => cell.padEnd(width(column)))
      .join("  ")
      .trimEnd()
  );
  notes.forEach((note, i) => lines.push(`  [${i + 1}] ${note}`));
  return `${lines.join("\n")}\n`;
}

/** For what the end of the file or a line break in the wrong place does. */
const SNIPPETS = [
  // The last line has no line break.
  ...["", "\n", "! Only a comment\n", "! Only a comment", "\t.align\n"],
  ...["\t.text", "\t.text\n\tnop", "\t.text\n\tnop\t! End", "\t.text\nx:"],
  ...["\t.text\nx", "x = 1", "x =", "x = (1", "\t.text\n\tjmp\tr1"],
  ...["\t.text\n\tsyscall\tr1", "\t.text\n\tadd\tr1,"],
  ...['\t.text\n\t.ascii\t"ab', '\t.text\n\t.ascii\t"ab\\'],
  ...['\t.text\n\t.ascii\t"ab\\x', '\t.text\n\t.ascii\t"ab\\x4'],
  ...["x = '", "x = 'a", "x = '\\", "x = '\\x4", "x = 0", "x = 0x", "x = 1."],
  ...["x = 1e", "x = 1e+", "x = <", "x = >", "x = 1 >", "x = +", "x = -"],

  // Line breaks inside of tokens: some take the next line with them.
  ...["x = '\ny = 2\n", "x = '\n'\ny = 2\n", "x = 'a\ny = 2\n"],
  ...["x = '\\\ny = 2\n", "x = '\\x\ny = 2\n", "x = '\\x4\ny = 2\n"],
  ...["x = '\\x\n'\ny = 2\n", '\t.text\n\t.ascii\t"a\\x\nb"\ny = 2\n'],
  ...['\t.text\n\t.ascii\t"a\\x4\n\tnop\n\tfoo\n'],
  ...["x = (1\ny = 2\nz = 3\n", "x = ((1\ny = 2\nz = 3\n", "x = (1\n\n\nfoo\n"],

  // CR ends a line as well, so that CRLF ends two.
  ...["x = 1\r\ny = foo\r\n", "x = 1\ry = foo\r", "! Comment\r\nfoo\r\n"],
  ...['\t.text\r\n\t.ascii\t"ab\r\n', '\t.text\r\n\t.ascii\t"ab\\\r\n'],
  ...[
    "x = '\r\ny = foo\r\n",
    "x = '\\x\r\ny = foo\r\n",
    "x = '\\x4\r\nfoo\r\n",
  ],

  // Bytes that are not printable ASCII.
  ...["x = 1\0\ny = foo\n", "x = \x7f1\n", "x = \u201c1\u201d\n"],
  ...["x = '\u00e9'\n", '\t.text\n\t.ascii\t"\u00e9\t\\\u00e9\\x\u00e9"\n'],
  ...["! \u00e9 \0 is fine in a comment\nfoo\n", "\u00e9x: = 1\n"],
];

function snippets(run) {
  const show = (text) =>
    JSON.stringify(text).replace(
      /[^ -~]/g,
      (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, "0")}`
    );
  return SNIPPETS.map(
    (text) => `${show(text)}\n${run(text).replace(/^(?=.)/gm, "  ")}`
  ).join("\n");
}

function messagesByLine(text) {
  const said = new Map();
  for (const [, line, message] of text.matchAll(/ on line (\d+): (.*)/g)) {
    const before = said.get(+line);
    said.set(+line, before ? `${before} / ${message}` : message);
  }
  return said;
}

module.exports = { SNIPPETS, TABLES: { operands, operators, snippets } };
