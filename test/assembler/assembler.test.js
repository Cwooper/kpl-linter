const assert = require("node:assert/strict");
const fs = require("node:fs");
const test = require("node:test");
const { assemble } = require("../../out/parsers/blitz/assembler/assembler");
const { MESSAGES } = require("../../out/parsers/blitz/assembler/reporting");
const { hashOf } = require("../original");
const { allCases, expected, output } = require("./cases");
const { mutateCase } = require("./mutate");
const mutations = require("./mutations.json");
const { SNIPPETS, TABLES } = require("./tables");

for (const testCase of allCases()) {
  const { name } = testCase;
  test(`reports what the assembler does: ${name}`, () => {
    const recorded = fs.readFileSync(testCase.expected, "utf8");
    assert.equal(output(testCase), recorded);
  });

  test(`reports what the assembler does: mutations of ${name}`, () => {
    mutations[name].forEach((hash, seed) => {
      // To see what is different, use compare.js.
      const text = output(mutateCase(testCase, seed));
      assert.equal(hashOf(text), hash, `seed ${seed}`);
    });
  });
}

for (const [name, table] of Object.entries(TABLES)) {
  test(`reports what the assembler does: table of ${name}`, () => {
    const recorded = fs.readFileSync(expected(name), "utf8");
    assert.equal(
      table((text) => output({ text })),
      recorded
    );
  });
}

test("the cases have every message", () => {
  const texts = [...allCases().map(({ text }) => text), ...SNIPPETS];
  for (const table of Object.values(TABLES)) {
    table((text) => {
      texts.push(text);
      return "";
    });
  }
  const seen = new Set(
    texts.flatMap((text) => assemble(text).reports.map((r) => r.message))
  );
  assert.deepEqual(
    MESSAGES.filter((message) => !seen.has(message)),
    []
  );
});

test("code nested deeper than the stack is checked as any other", () => {
  const n = 100000;
  const check = (expression) => {
    const { reports, symbols } = assemble(`x = ${expression}\n`);
    assert.deepEqual(reports, []);
    return symbols.get("x").offset;
  };
  assert.equal(check("(".repeat(n) + "7" + ")".repeat(n)), 7);
  assert.equal(check("~".repeat(n + 1) + "7"), ~7);
  assert.equal(check("1+".repeat(n) + "1"), n + 1);
  assert.equal(check("1-(".repeat(n) + "0" + ")".repeat(n)), 0);

  const { reports } = assemble(`x = ${"(".repeat(n)}\n`);
  assert.equal(reports[0].message, "Expecting expression");
});

test("a file of thousands of lines takes well under a second", () => {
  const { text } = allCases().find(({ name }) => name === "generated");
  const copies = Array.from({ length: 700 }, (_, i) =>
    text.replace(/\b(_[A-Za-z]\w*|main)\b/g, `$1_${i}`)
  );
  const start = performance.now();
  const { statements, reports } = assemble(copies.join(""));
  assert.ok(statements.length > 50000);
  assert.deepEqual(reports, []);
  assert.ok(performance.now() - start < 1000);
});
