// Records what an original program (the KPL compiler or the BLITZ assembler)
// prints, and compares its port with it.  Used by the scripts "record.js" and
// "compare.js" of both.
//
// What they pass in:
//
//   allCases ()              the cases, each with a unique "name" and with the
//                            path "expected" of its output on record
//   mutateCase (case, seed)  a copy of the case with a few changes
//   run (program, case)      { text, end }: what the original prints, and
//                            whether it ends by "exit", "crash", or "hang"
//   output (case)            what the port prints

const { createHash } = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");

/** Numbers from 0 to 1 (mulberry32). */
function randomNumbers(seed) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function hashOf(text) {
  return createHash("sha256").update(text).digest("hex").slice(0, 12);
}

function programArguments() {
  const [, script, program, ...rest] = process.argv;
  if (!program) {
    console.error(`Usage: node ${path.relative("", script)} <original> ...`);
    process.exit(1);
  }
  return [program, ...rest];
}

/** Arguments: <original> [first seed] [seeds per case] */
function compare({ allCases, mutateCase, run, output }) {
  const [program, first = "0", count = "100"] = programArguments();
  let compared = 0;
  const ends = { exit: 0, crash: 0, hang: 0 };
  let differences = 0;
  for (const testCase of allCases()) {
    for (let seed = +first; seed < +first + +count; seed++) {
      const mutant = mutateCase(testCase, seed);
      const { text, end } = run(program, mutant);
      const ported = output(mutant);
      compared++;
      ends[end]++;
      // Before a crash or a hang, what it had written has to be the same.
      if (end === "exit" ? ported === text : ported.startsWith(text)) {
        continue;
      }
      differences++;
      const [a, b] = [text.split("\n"), ported.split("\n")];
      const line = a.findIndex((l, i) => l !== b[i]);
      console.log(`${testCase.name}, seed ${seed}`);
      console.log(`  original: ${a[line]}\n  port:     ${b[line]}`);
    }
  }
  console.log(
    `${compared} programs, ${differences} differences, ` +
      `${ends.crash} crashes and ${ends.hang} hangs of the original`
  );
  process.exitCode = differences ? 1 : 0;
}

/** Writes the output on record for the cases, and hashes for their mutations. */
function record({ allCases, mutateCase, run, output }, mutationsFile, seeds) {
  const [program] = programArguments();

  /** After a crash or in a hang, the rest can only come from the port. */
  const expectedOutput = (testCase, { text, end }) => {
    if (end === "exit") {
      return text;
    }
    const ported = output(testCase);
    if (!ported.startsWith(text)) {
      throw new Error(`${testCase.name}: the port differs before the ${end}`);
    }
    return ported;
  };

  const mutations = {};
  for (const testCase of allCases()) {
    const { name, expected } = testCase;
    const result = run(program, testCase);
    const end = testCase.crashes ? "crash" : "exit";
    if (result.end !== end) {
      console.error(`${name}: expected "${end}", but got "${result.end}"`);
    }
    fs.mkdirSync(path.dirname(expected), { recursive: true });
    fs.writeFileSync(expected, expectedOutput(testCase, result));

    // A hash is enough here: compare.js shows what is different.
    mutations[name] = [];
    for (let seed = 0; seed < seeds; seed++) {
      const mutant = mutateCase(testCase, seed);
      const result = run(program, mutant);
      if (result.end === "hang") {
        console.error(`${name}, seed ${seed}: the original hangs`);
      }
      mutations[name].push(hashOf(expectedOutput(mutant, result)));
    }
  }
  fs.writeFileSync(mutationsFile, `${JSON.stringify(mutations)}\n`);
}

module.exports = { compare, hashOf, programArguments, randomNumbers, record };
