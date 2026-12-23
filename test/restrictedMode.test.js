const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");
const { settle } = require("./clock");
const { createStub } = require("./vscodeStub");

const editor = createStub();
const { activate } = require("../out/extension");

const ROOT = fs.realpathSync(
  fs.mkdtempSync(path.join(os.tmpdir(), "kpl-restricted-test-"))
);
const FOLDER = path.join(ROOT, "open");
const FILES = {
  "lib/List.h": "header List\n  functions\n    Add (i: int)\nendHeader\n",
  "lib/Far.s": "\t.export\tFar\nFar:\n",
  "open/makefile": `os: Main.o ../lib/Far.o
	lddd Main.o ../lib/Far.o //server/share/Farther.o -o os
Main.s: Main.k
	kpl Main -d ../lib/
Net.s: Net.k
	kpl Net -d //server/share/
Closed.s: Closed.k
	kpl Closed -d ../lib/
`,
  "open/Main.h": "header Main\n  uses List\n  functions\n    main ()\n    f ()\nendHeader\n",
  "open/Main.k": `code Main
  function main ()
      Add (true)
    endFunction
  function f ()
    endFunction
endCode
`,
  "open/Closed.h": "header Closed\n  uses List\nendHeader\n",
  "open/Closed.k": "code Closed\n  oops\nendCode\n",
  "open/Closed.s": "",
  "open/Net.h": "header Net\n  uses Remote\nendHeader\n",
  "open/Net.k": "code Net\nendCode\n",
};
for (const [name, text] of Object.entries(FILES)) {
  fs.mkdirSync(path.dirname(path.join(ROOT, name)), { recursive: true });
  fs.writeFileSync(path.join(ROOT, name), text);
}
editor.workspaceFolders.push(FOLDER);
editor.files.push(path.join(FOLDER, "makefile"));

/** The paths outside of the folder that were looked at. */
const outside = new Set();
for (const name of ["statSync", "existsSync", "readFileSync", "readdirSync"]) {
  const original = fs[name];
  fs[name] = (file, ...rest) => {
    const isOurs = String(file).startsWith(ROOT) || /^\/+server/.test(file);
    if (isOurs && !String(file).startsWith(FOLDER)) {
      outside.add(path.basename(file));
    }
    return original(file, ...rest);
  };
}

editor.setTrusted(false);
const subscriptions = [];
const workspaceState = { get: (_, fallback) => fallback, async update() {} };
activate({ subscriptions, workspaceState });
test.after(() => {
  subscriptions.forEach((s) => s?.dispose());
  fs.rmSync(ROOT, { recursive: true });
});

const problemsIn = (name) =>
  (editor.collections.kpl.get(name) ?? []).map(({ message }) => message);

test("a makefile leads nowhere outside of a folder without trust", async () => {
  const [main] = ["Main.k", "Net.k"].map((name) =>
    editor.open(path.join(FOLDER, name), FILES[`open/${name}`])
  );
  const position = main.positionAt(main.text.indexOf("f ()"));
  const ask = async () => {
    await settle();
    await editor.providers["kpl references"].provideReferences(main, position, {
      includeDeclaration: true,
    });
    // It would leave out what Far.s may have, or on the server Farther.s.
    await assert.rejects(
      editor.providers["kpl rename"].provideRenameEdits(main, position, "g"),
      /Far(ther)?\.o is linked with this, but its source is not here/
    );
  };
  // A change to a header has the other packages checked.
  const header = editor.open(path.join(FOLDER, "Main.h"), FILES["open/Main.h"]);
  editor.edit(header, `${header.text}\n`);
  await ask();
  assert.deepEqual([...outside], []);
  assert.match(problemsIn("Main.h")[0], /^The makefile looks for 'List\.h' in/);
  assert.match(problemsIn("Net.h")[0], /^The makefile looks for 'Remote\.h'/);

  editor.setTrusted(true);
  await ask();
  for (const name of ["List.h", "Far.s", "Remote.h", "Farther.s"]) {
    assert.ok(outside.has(name), name);
  }
  assert.deepEqual(problemsIn("Main.h"), []);
  assert.match(problemsIn("Main.k")[0], /'int'.*'bool'/);
  assert.deepEqual(problemsIn("Net.h"), ["There is no file 'Remote.h'"]);
  // That List.h can be read now is not a change to it.
  assert.deepEqual(problemsIn("Closed.k"), []);
});
