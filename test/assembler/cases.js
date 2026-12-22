// Reads the test cases: the files in "cases", and the tables and snippets that
// are made here.  Their output, recorded from the original assembler (see
// record.js), is in "expected".

const fs = require("node:fs");
const path = require("node:path");
const { assemble } = require("../../out/parsers/blitz/assembler/assembler");
const { describeSymbol } = require("./oracle");

const expected = (name) => path.join(__dirname, "expected", `${name}.txt`);

function allCases() {
  const directory = path.join(__dirname, "cases");
  return fs.readdirSync(directory).map((file) => {
    const name = path.basename(file, ".s");
    const text = fs.readFileSync(path.join(directory, file), "utf8");
    return { name, text, expected: expected(name) };
  });
}

/** What the assembler prints with the option "-s", according to the port. */
function output({ text }) {
  const { reports, errorsDetected, symbols } = assemble(text);
  const lines = reports.map((report) => `${report.text}\n`);
  if (errorsDetected > 0) {
    lines.push(`${errorsDetected} errors were detected!\n`);
  }
  // It gives up before it prints them.
  if (reports.some((r) => r.message === "No legal instructions encountered")) {
    return lines.join("");
  }
  const described = [...symbols.values()]
    .filter(({ imported, exported, base }) => imported || exported || base)
    .map(({ base, ...symbol }) =>
      describeSymbol({
        ...symbol,
        base: base === "absolute" ? ".absolute" : base?.name ?? base,
      })
    );
  return lines.concat(described.sort()).join("");
}

module.exports = { allCases, expected, output };
