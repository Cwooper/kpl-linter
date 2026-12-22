// node test/compiler/record.js <compiler>
//
// Records the output of the original compiler (see oracle.js) for the cases
// in "expected", and for mutations of them in "mutations.json".  Run it after
// changing a case, and look at the diff.

const { createHash } = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const { EXPECTED, allCases, output } = require("./cases");
const { mutateCase } = require("./mutate");
const { runCompiler } = require("./oracle");

const SEEDS_PER_CASE = 40;

const [, , compiler] = process.argv;
if (!compiler) {
  console.error("Usage: node test/compiler/record.js <compiler>");
  process.exit(1);
}

fs.mkdirSync(EXPECTED, { recursive: true });
const mutations = {};
for (const testCase of allCases()) {
  const { name } = testCase;
  const { text, crashed } = runCompiler(compiler, testCase);
  if (crashed !== testCase.crashes) {
    console.error(`${name}: the compiler ${crashed ? "crashes" : "is fine"}`);
  }
  const expected = crashed ? output(testCase) : text;
  fs.writeFileSync(path.join(EXPECTED, name), expected);

  // A hash is enough here: compare.js shows what is different.
  mutations[name] = [];
  for (let seed = 0; seed < SEEDS_PER_CASE; seed++) {
    const result = runCompiler(compiler, mutateCase(testCase, seed));
    mutations[name].push(result.crashed ? null : hashOf(result.text));
  }
}
fs.writeFileSync(
  path.join(__dirname, "mutations.json"),
  `${JSON.stringify(mutations)}\n`
);

function hashOf(text) {
  return createHash("sha256").update(text).digest("hex").slice(0, 12);
}
