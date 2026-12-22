// Reads the test cases: KPL packages, and what the original compiler, built
// from its C++ source, prints for each of them (see record.js).
//
// A case is a text file with a section per file.  The package is always "T":
//
//   options: unsafe
//   --- T.h
//   header T
//   ...
//
// A line of "crashes: ..." says that the compiler itself crashes on the
// input, and why; the output on record is then from the port.

const fs = require("node:fs");
const path = require("node:path");
const { compile } = require("../../out/parsers/kpl/compiler/compiler");

const EXPECTED = path.join(__dirname, "expected");

function parseCase(name) {
  const text = fs.readFileSync(path.join(__dirname, "cases", name), "utf8");
  const [options, ...sections] = text.split(/^--- (.*)\n/m);
  const files = {};
  for (let i = 0; i < sections.length; i += 2) {
    files[sections[i]] = sections[i + 1];
  }
  return {
    name,
    files,
    unsafe: /^options:.*unsafe/m.test(options),
    crashes: /^crashes:/m.test(options),
  };
}

function allCases() {
  return fs.readdirSync(path.join(__dirname, "cases")).map(parseCase);
}

/** What the compiler writes to stderr, according to the port. */
function output({ files, unsafe }) {
  const { reports, errorsDetected } = compile({
    packageName: "T",
    unsafe,
    readFile: (name) => files[name],
  });
  const lines = reports.map((report) => `${report.text}\n`);
  if (errorsDetected > 0) {
    const errors = errorsDetected === 1 ? "error" : "errors";
    const count = `${errorsDetected} ${errors}`;
    lines.push(`\n**********  ${count} detected!  **********\n`);
  }
  return lines.join("");
}

module.exports = { EXPECTED, allCases, output };
