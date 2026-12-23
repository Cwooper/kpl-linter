const assert = require("node:assert/strict");
const test = require("node:test");
const {
  BLOCK_STATEMENTS,
  SPECIAL_STATEMENTS,
} = require("../out/constants/kplStatements");
const { applyEdits } = require("../out/formatters/edits");
const { formatKpl } = require("../out/formatters/kplFormatter");
const { compile } = require("../out/parsers/kpl/compiler/compiler");

const HEADER = `header T
  errors
    error ()
  class Object
  endClass
endHeader
`;

const CLASS = `class Name
  superclass Object
  methods
    name ()
endClass
`;
const METHOD = `method name ()
endMethod
`;

/** What a user could type where the snippet has these words, or nothing. */
const TYPED = { condition: "i > 0", last: "9", expression: "i", value: "1" };

const fill = (snippet) =>
  snippet
    .replace(/\t/g, "  ")
    .replace(/\$\{\d:(\w+)\}/g, (_, word) => TYPED[word] ?? word)
    .replace(/\$\d/g, "");

const indent = (text, levels) =>
  text.replace(/^(?=.)/gm, "  ".repeat(levels)).trimEnd();
const inFile = (text) => `code T\n${indent(text, 1)}\nendCode\n`;
const inBody = (text) =>
  inFile(
    `function f ()\n  var i: int = 0\n${indent(text, 1)}\n  i = i + 1\nendFunction`
  );

/** The rest of the program, for those that are not statements. */
const AROUND = {
  code: (text) => `${text}\n`,
  class: inFile,
  interface: inFile,
  function: inFile,
  var: inFile,
  record: (text) => inFile(`type R = ${text}`),
  behavior: (text) =>
    inFile(CLASS + text.replace(/\n\s*\n/, `\n${indent(METHOD, 1)}\n`)),
  method: (text) =>
    inFile(`${CLASS}behavior Name\n${indent(text, 1)}\nendBehavior`),
  fields: (text) =>
    inFile(`class C\n  superclass Object\n${indent(text, 1)}\nendClass`),
  methods: (text) =>
    inFile(
      `class C\n  superclass Object\n${indent(text, 1)}\nendClass\n` +
        `behavior C\n${indent(METHOD, 1)}\nendBehavior`
    ),
  else: (text) => inBody(`if i > 0\n${text}\nendIf`),
  elseIf: (text) => inBody(`if i > 0\n${text}\nendIf`),
  catch: (text) => inBody(`try\n${text}\nendTry`),
  case: (text) => inBody(`switch i\n${indent(text, 1)}\nendSwitch`),
  default: (text) => inBody(`switch i\n${indent(text, 1)}\nendSwitch`),
};

test("the snippets are correct once they are filled in, and laid out", () => {
  const snippets = [
    ...BLOCK_STATEMENTS.map(({ start, snippet }) => [start, snippet]),
    ...SPECIAL_STATEMENTS.map(({ keyword, snippet }) => [keyword, snippet]),
  ];
  for (const [word, snippet] of snippets) {
    const isHeader = word === "header";
    const place = isHeader ? (text) => `${text}\n` : AROUND[word] ?? inBody;
    const text = place(fill(snippet)).replace("filename", "T");
    const files = isHeader
      ? { "T.h": text, "T.k": "code T endCode\n" }
      : { "T.h": HEADER, "T.k": text };
    const { reports } = compile({
      packageName: "T",
      unsafe: false,
      readFile: (name) => files[name],
    });
    const errors = reports
      .map((report) => report.text)
      // Classes without their code, which is not what this is about.
      .filter((report) => !/WARNING/.test(report));
    assert.deepEqual(errors, [], `${word}:\n${text}`);
    const options = { tabSize: 2, insertSpaces: true };
    const tidy = text.replace(/ +$/gm, "");
    assert.equal(applyEdits(text, formatKpl(text, options)), tidy, word);
  }
});
