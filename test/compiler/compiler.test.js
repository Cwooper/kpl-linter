const assert = require("node:assert/strict");
const { createHash } = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const { compile } = require("../../out/parsers/kpl/compiler/compiler");
const { EXPECTED, allCases, output } = require("./cases");
const { mutateCase } = require("./mutate");
const mutations = require("./mutations.json");

for (const testCase of allCases()) {
  test(`reports what the compiler does: ${testCase.name}`, () => {
    const file = path.join(EXPECTED, testCase.name);
    assert.equal(output(testCase), fs.readFileSync(file, "utf8"));
  });

  test(`reports what the compiler does: mutations of ${testCase.name}`, () => {
    mutations[testCase.name].forEach((expected, seed) => {
      const text = output(mutateCase(testCase, seed));
      const hash = createHash("sha256").update(text).digest("hex");
      if (expected !== null) {
        // To see what is different, use compare.js.
        assert.equal(hash.slice(0, 12), expected, `seed ${seed}`);
      }
    });
  });
}

test("the prefix of every program is survived, and reported the same", () => {
  for (const { files, unsafe } of allCases()) {
    for (const [name, text] of Object.entries(files)) {
      for (let end = 0; end < text.length; end += 23) {
        const options = {
          packageName: "T",
          unsafe,
          readFile: (n) => (n === name ? text.slice(0, end) : files[n]),
        };
        const plain = compile(options).reports;
        const { reports, stoppedAt } = compile({ ...options, keepGoing: true });
        assert.deepEqual(
          reports.slice(0, stoppedAt).map((r) => r.text),
          plain.map((r) => r.text)
        );
      }
    }
  }
});

test("a file of thousands of lines takes well under a second", () => {
  const routines = Array.from(
    { length: 700 },
    (_, i) => `
  function f${i} (a: int, b: int) returns int
    var i, sum: int = 0
      for i = a to b
        if i % 2 == 0 && sum < 1000
          sum = sum + f${(i + 1) % 700} (i, b - 1)
        endIf
      endFor
      return sum
    endFunction`
  );
  const files = {
    "T.h": "header T\nendHeader\n",
    "T.k": `code T\n${routines.join("\n")}\nendCode\n`,
  };
  const start = performance.now();
  assert.equal(output({ files, unsafe: false }), "");
  assert.ok(performance.now() - start < 1000);
});
