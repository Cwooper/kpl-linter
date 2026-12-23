// node test/assembler/record.js <assembler>
//
// Records the output of the original assembler (see oracle.js) for the cases,
// tables, and snippets in "expected", and for mutations of the cases in
// "mutations.json".  Run it after changing one, and look at the diff.

const fs = require("node:fs");
const path = require("node:path");
const { programArguments, record } = require("../original");
const { allCases, expected, output } = require("./cases");
const { mutateCase } = require("./mutate");
const { runAssembler } = require("./oracle");
const { TABLES } = require("./tables");

const port = { allCases, mutateCase, run: runAssembler, output };
record(port, path.join(__dirname, "mutations.json"), 100);

const [assembler] = programArguments();
for (const [name, table] of Object.entries(TABLES)) {
  const run = (text) => runAssembler(assembler, { text }).text;
  fs.writeFileSync(expected(name), table(run));
}
