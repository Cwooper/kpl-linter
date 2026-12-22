// node test/compiler/compare.js <compiler> [first seed] [seeds per case]
//
// Runs the original compiler (see oracle.js) and the port over mutations of
// the cases, and prints every difference.

const { allCases, output } = require("./cases");
const { mutateCase } = require("./mutate");
const { runCompiler } = require("./oracle");

const [, , compiler, first = "0", count = "100"] = process.argv;
if (!compiler) {
  console.error("Usage: node test/compiler/compare.js <compiler> [seed] [n]");
  process.exit(1);
}

let compared = 0;
const ends = { exit: 0, crash: 0, hang: 0 };
let differences = 0;
for (const testCase of allCases()) {
  for (let seed = +first; seed < +first + +count; seed++) {
    const mutant = mutateCase(testCase, seed);
    const { text, end } = runCompiler(compiler, mutant);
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
    console.log(`  compiler: ${a[line]}\n  port:     ${b[line]}`);
  }
}
console.log(
  `${compared} programs, ${differences} differences, ` +
    `${ends.crash} crashes and ${ends.hang} hangs of the compiler`
);
process.exitCode = differences ? 1 : 0;
