// node test/compiler/record.js <compiler>
//
// Records the output of the original compiler (see oracle.js) for the cases
// in "expected", and for mutations of them in "mutations.json".  Run it after
// changing a case, and look at the diff.

const path = require("node:path");
const { record } = require("../original");
const { allCases, output } = require("./cases");
const { mutateCase } = require("./mutate");
const { runCompiler } = require("./oracle");

const port = { allCases, mutateCase, run: runCompiler, output };
record(port, path.join(__dirname, "mutations.json"), 40);
