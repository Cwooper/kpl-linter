// node test/compiler/compare.js <compiler> [first seed] [seeds per case]
//
// Runs the original compiler (see oracle.js) and the port over mutations of
// the cases, and prints every difference.

const { compare } = require("../original");
const { allCases, output } = require("./cases");
const { mutateCase } = require("./mutate");
const { runCompiler } = require("./oracle");

compare({ allCases, mutateCase, run: runCompiler, output });
