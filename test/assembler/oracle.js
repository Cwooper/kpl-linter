// Runs the original BLITZ assembler.  Used only to record and to compare; the
// tests themselves do not need it.  To build it:
//
// - Get the BLITZ sources, https://web.cecs.pdx.edu/~harry/Blitz/.
// - In asm.c, the function "getLC" ends in "return;" though it has a result.
//   Make that "return 0;", or an .align or .skip before the first segment uses
//   whatever number is there.
// - gcc -std=gnu89 -w -DBLITZ_HOST_IS_LITTLE_ENDIAN -o asm asm.c -lm

const { spawnSync } = require("node:child_process");
const path = require("node:path");

// It needs a few milliseconds, but writes a .skip of a gigabyte byte by byte.
const TIMEOUT = 2000;

/** Returns { text, end }, where "end" is "exit", "crash", or "hang". */
function runAssembler(assembler, { text }) {
  const input = Buffer.from(text, "utf8");
  // It removes its output file after an error: do not run this as root.
  const { stdout, stderr, signal, error } = spawnSync(
    path.resolve(assembler),
    ["-s", "-o", "/dev/null"],
    { input, encoding: "latin1", timeout: TIMEOUT }
  );
  const printed = stderr + symbolTable(stdout);
  if (error?.code === "ETIMEDOUT") {
    return { text: printed, end: "hang" };
  } else if (error && error.code !== "EPIPE") {
    throw error;
  }
  return { text: printed, end: signal ? "crash" : "exit" };
}

/** The output of "-s", without the names and strings that are only used. */
function symbolTable(stdout) {
  return stdout
    .split("\n")
    .slice(2)
    .map((line) => line.split("\t"))
    .filter(([, ...properties]) => properties.join("") !== "0")
    .filter(([name]) => name)
    .map(([name, imported, exported, offset, base]) =>
      describeSymbol({ name, imported, exported, offset, base })
    )
    .sort()
    .join("");
}

function describeSymbol({ name, imported, exported, offset, base }) {
  const value = base ? ` = ${base} + ${offset}` : "";
  const flags = [imported && ", imported", exported && ", exported"];
  return `${name}${value}${flags.filter(Boolean).join("")}\n`;
}

module.exports = { describeSymbol, runAssembler };
