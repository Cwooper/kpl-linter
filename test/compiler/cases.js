// Reads the test cases, which are KPL packages with what the original
// compiler, built from its C++ source, prints for them.
//
// A case is a text file with a section per file and one for the output:
//
//   options: unsafe
//   --- T.h
//   header T
//   ...
//   --- expected
//   T.h:3: *****  ERROR at 'x': ...
//
// The package is always "T".  A first line of "crashes: ..." says that the
// compiler itself crashes on the input; then the output is from the port.

const fs = require("node:fs");
const path = require("node:path");
const { compile } = require("../../out/parsers/kpl/compiler/compiler");

const DIRECTORY = path.join(__dirname, "cases");

function parseCase(name) {
  const text = fs.readFileSync(path.join(DIRECTORY, name), "utf8");
  const [source, expected] = text.split(/^--- expected\n/m);
  const [options, ...sections] = source.split(/^--- (.*)\n/m);
  const files = {};
  for (let i = 0; i < sections.length; i += 2) {
    files[sections[i]] = sections[i + 1];
  }
  return {
    name,
    source,
    files,
    unsafe: /^options:.*unsafe/m.test(options),
    crashes: /^crashes:/m.test(options),
    expected,
  };
}

function allCases() {
  return fs.readdirSync(DIRECTORY).map(parseCase);
}

/** What the compiler would write to stderr. */
function output({ files, unsafe }, options = {}) {
  const { reports, errorsDetected } = compile({
    packageName: "T",
    unsafe,
    readFile: (name) => files[name],
    ...options,
  });
  const lines = reports.map((report) => `${report.text}\n`);
  if (errorsDetected > 0) {
    const s = errorsDetected === 1 ? "" : "s";
    lines.push(`\n**********  ${errorsDetected} error${s} detected!  **********\n`);
  }
  return lines.join("");
}

module.exports = { DIRECTORY, allCases, output };
