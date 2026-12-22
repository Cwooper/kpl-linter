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
  const result = runCompiler(compiler, testCase);
  const end = testCase.crashes ? "crash" : "exit";
  if (result.end !== end) {
    console.error(`${name}: expected "${end}", but got "${result.end}"`);
  }
  const expected = expectedOutput(testCase, result);
  fs.writeFileSync(path.join(EXPECTED, name), expected);

  // A hash is enough here: compare.js shows what is different.
  mutations[name] = [];
  for (let seed = 0; seed < SEEDS_PER_CASE; seed++) {
    const mutant = mutateCase(testCase, seed);
    const result = runCompiler(compiler, mutant);
    if (result.end === "hang") {
      console.error(`${name}, seed ${seed}: the compiler hangs`);
    }
    mutations[name].push(hashOf(expectedOutput(mutant, result)));
  }
}
fs.writeFileSync(
  path.join(__dirname, "mutations.json"),
  `${JSON.stringify(mutations)}\n`
);

/** After a crash or in a hang, the rest can only come from the port. */
function expectedOutput(testCase, { text, end }) {
  if (end === "exit") {
    return text;
  }
  const ported = output(testCase);
  if (!ported.startsWith(text)) {
    throw new Error(`${testCase.name}: the port differs before the ${end}`);
  }
  return ported;
}

function hashOf(text) {
  return createHash("sha256").update(text).digest("hex").slice(0, 12);
}
