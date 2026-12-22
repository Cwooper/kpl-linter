const assert = require("node:assert/strict");
const test = require("node:test");
const { BlitzParser } = require("../out/parsers/blitz/parser");

function errors(...lines) {
  return new BlitzParser()
    .parseText(lines.join("\n"))
    .diagnostics.map(({ line, message }) => `${line}: ${message}`);
}

test("a label defined twice is reported at the second definition", () => {
  assert.deepEqual(errors("foo:", "\tnop", "foo:", "\tjmp\tfoo"), [
    "2: Label 'foo' is already defined at line 1, column 1",
  ]);
  assert.deepEqual(errors("\t.export\tfoo", "foo:", "\tjmp\tfoo"), []);
});

test("tokenizing a line again, as hovering does, is not a definition", () => {
  const parser = new BlitzParser();
  parser.parseText("foo:\nX\t=\t3\n");
  parser.tokenizeLine("foo:", 0);
  assert.deepEqual(parser.parseText("foo:\nX\t=\t3\n").diagnostics, []);
});
