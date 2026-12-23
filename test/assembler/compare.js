// node test/assembler/compare.js <assembler> [first seed] [seeds per case]
//
// Runs the original assembler (see oracle.js) and the port over mutations of
// the cases, and prints every difference.

const { compare } = require("../original");
const { allCases, output } = require("./cases");
const { mutateCase } = require("./mutate");
const { runAssembler } = require("./oracle");

compare({ allCases, mutateCase, run: runAssembler, output });
