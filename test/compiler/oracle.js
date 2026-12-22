// Runs the original KPL compiler.  Used only to record and to compare; the
// tests themselves do not need it.  To build it:
//
// - Get the BLITZ sources, https://web.cecs.pdx.edu/~harry/Blitz/.
// - On a 64-bit machine it needs two fixes, or it corrupts its heap:
//   - In check.cc and gen.cc, three arrays of pointers are allocated with
//     "calloc (4, n)"; make that "calloc (sizeof (char *), n)".
//   - In mapping.cc, "arrayIndex" makes an int of a pointer, which can be
//     negative; make it "(((unsigned long) k) >> 2) % sizeOfArray".
// - g++ -std=gnu++98 -fpermissive -w -DBLITZ_HOST_IS_LITTLE_ENDIAN
//     -ftrivial-auto-var-init=zero -o kpl main.cc lexer.cc ast.cc
//     printAst.cc parser.cc mapping.cc check.cc ir.cc gen.cc
//
// The last option is for "super" outside of a method, after which the
// compiler reads a variable that it never set.

const { spawnSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const CRASHES = ["SIGSEGV", "SIGFPE"];

// It needs a few milliseconds.  On some syntax errors it loops forever, and can
// take a gigabyte of memory each second.
const TIMEOUT = 1000;

let scratch;

function makeScratch() {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "kpl-oracle-"));
  process.on("exit", () => fs.rmSync(directory, { recursive: true }));
  return directory;
}

/** Returns { text, end }, where "end" is "exit", "crash", or "hang". */
function runCompiler(compiler, { name, files, unsafe }) {
  // A directory per case is enough: its mutations have the same files.
  scratch ??= makeScratch();
  const directory = path.join(scratch, name);
  fs.mkdirSync(directory, { recursive: true });
  for (const [file, text] of Object.entries(files)) {
    // This version of the compiler reads "T.c", not "T.k".
    fs.writeFileSync(path.join(directory, file.replace(/\.k$/, ".c")), text);
  }
  const { stderr, signal, error } = spawnSync(
    path.resolve(compiler),
    ["T", ...(unsafe ? ["-unsafe"] : [])],
    { cwd: directory, encoding: "latin1", timeout: TIMEOUT }
  );
  const text = stderr?.replace(/^(\w+)\.c:/gm, "$1.k:");
  if (error?.code === "ETIMEDOUT" || signal === "SIGKILL") {
    return { text, end: "hang" };
  } else if (error) {
    throw error;
  } else if (signal && !CRASHES.includes(signal)) {
    throw new Error(`${name}: the compiler ended with ${signal}`);
  }
  return { text, end: signal ? "crash" : "exit" };
}

module.exports = { runCompiler };
