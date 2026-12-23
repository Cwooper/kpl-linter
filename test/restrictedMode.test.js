const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");
const { settle } = require("./clock");
const { createStub } = require("./vscodeStub");

const editor = createStub();
const { activate } = require("../out/extension");
const { mayLookAt } = require("../out/providers/files");

const ROOT = fs.realpathSync(
  fs.mkdtempSync(path.join(os.tmpdir(), "kpl-restricted-test-"))
);
const FOLDER = path.join(ROOT, "open");
const FILES = {
  "lib/List.h": "header List\n  functions\n    Add (i: int)\nendHeader\n",
  "lib/Far.s": "\t.export\tFar\nFar:\n",
  "open2/Near.h": "header Near\nendHeader\n",
  "secret/Hidden.h": "header Hidden\nendHeader\n",
  "secret/Direct.h": "header Direct\nendHeader\n",
  "alone/One.h": "header One\n  functions\n    f (i: int)\nendHeader\n",
  "alone/One.k":
    "code One\n  function f (i: int)\n      f (true)\n    endFunction\nendCode\n",
  "open/makefile": `os: Main.o ../lib/Far.o
	lddd Main.o ../lib/Far.o //server/share/Farther.o -o os
Main.s: Main.k
	kpl Main -d ../lib/
Net.s: Net.k
	kpl Net -d //server/share/
Closed.s: Closed.k
	kpl Closed -d ../lib/
Linked.s: Linked.k
	kpl Linked -d link/
Beside.s: Beside.k
	kpl Beside -d ../open2/
Inner.s: Inner.k
	kpl Inner -d alias/
`,
  "open/Main.h":
    "header Main\n  uses List\n  functions\n    main ()\n    f ()\nendHeader\n",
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
  "open/Linked.h": "header Linked\n  uses Hidden, Direct\nendHeader\n",
  "open/Beside.h": "header Beside\n  uses Near\nendHeader\n",
  "open/Inner.h": "header Inner\n  uses Part\nendHeader\n",
  "open/sub/Part.h": "header Part\nendHeader\n",
  "open/Net.h": "header Net\n  uses Remote\nendHeader\n",
  "open/Net.k": "code Net\nendCode\n",
};
for (const [name, text] of Object.entries(FILES)) {
  fs.mkdirSync(path.dirname(path.join(ROOT, name)), { recursive: true });
  fs.writeFileSync(path.join(ROOT, name), text);
}
for (const [name, target] of Object.entries({
  link: "../secret",
  "Direct.h": path.join(ROOT, "secret/Direct.h"),
  alias: path.join(FOLDER, "sub"),
  loop: "loop",
  gone: "nothing",
  "sub/up": "../Main.h",
  "sub/over": "../../open2",
  "sub/again": "up/../../secret",
  "sub/twice": "../alias/over/Near.h",
})) {
  fs.symlinkSync(target, path.join(FOLDER, name));
}
editor.workspaceFolders.push(FOLDER);
editor.files.push(path.join(FOLDER, "makefile"));

/** The files outside of the folder that were looked at, wherever a link is. */
const outside = new Set();
const { realpathSync } = fs;
const realPathOf = (file) => {
  try {
    return realpathSync(file);
  } catch {
    return path.resolve(file);
  }
};
for (const name of [
  ...["statSync", "existsSync", "readFileSync", "readdirSync"],
  ...["lstatSync", "readlinkSync"],
]) {
  const original = fs[name];
  const follows = !/^(lstat|readlink)/.test(name);
  fs[name] = (file, ...rest) => {
    const { dir, base } = path.parse(String(file));
    const real = follows ? realPathOf(file) : path.join(realPathOf(dir), base);
    const isOurs = real.startsWith(ROOT) || /^\/+server/.test(real);
    if (isOurs && real !== FOLDER && !real.startsWith(FOLDER + path.sep)) {
      outside.add(path.basename(real));
    }
    return original(file, ...rest);
  };
}
/** The directories that are watched by themselves. */
const watched = () =>
  [...editor.watchers].flatMap(({ pattern }) => pattern.baseUri?.fsPath ?? []);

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
  const [main] = ["Main.k", "Net.k", "Linked.h", "Beside.h", "Inner.h"].map(
    (name) => editor.open(path.join(FOLDER, name), FILES[`open/${name}`])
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
  const terminal = { creationOptions: { cwd: path.join(ROOT, "lib") } };
  const line = "Error on line 2: Invalid op-code";
  const links = editor.providers["terminal links"];
  const [link] = await links.provideTerminalLinks({ line, terminal });
  await links.handleTerminalLink(link);
  assert.deepEqual([...outside], []);
  assert.deepEqual(watched(), []);
  for (const [user, ...used] of [
    ["Main.h", "List.h"],
    ["Net.h", "Remote.h"],
    ["Linked.h", "Hidden.h", "Direct.h"],
    ["Beside.h", "Near.h"],
    ["Inner.h"],
  ]) {
    assert.deepEqual(
      problemsIn(user).map((text) => text.split(",")[0]),
      used.map((name) => `'${name}' is not read`)
    );
  }

  editor.setTrusted(true);
  await ask();
  for (const name of [
    ...["List.h", "Far.s", "Remote.h", "Farther.s"],
    ...["Hidden.h", "Direct.h", "Near.h"],
  ]) {
    assert.ok(outside.has(name), name);
  }
  assert.ok(watched().includes(path.join(ROOT, "lib")));
  assert.deepEqual(problemsIn("Linked.h"), []);
  assert.deepEqual(problemsIn("Main.h"), []);
  assert.match(problemsIn("Main.k")[0], /'int'.*'bool'/);
  assert.deepEqual(problemsIn("Net.h"), ["There is no file 'Remote.h'"]);
  // That List.h can be read now is not a change to it.
  assert.deepEqual(problemsIn("Closed.k"), []);
});

test("a link only leads to what could be looked at without it", () => {
  editor.setTrusted(false);
  outside.clear();
  for (const [file, isAllowed] of [
    ["Main.h", true],
    ["nothing/at/all.h", true],
    ["alias/Part.h", true],
    ["sub/up", true],
    ["alias/up", true],
    ["Direct.h", false],
    ["link/Hidden.h", false],
    ["link", false],
    ["sub/over/Near.h", false],
    ["sub/again/Hidden.h", false],
    ["sub/twice", false],
    ["loop/x", false],
    ["gone/x", false],
    ["../open2/Near.h", false],
  ]) {
    assert.equal(mayLookAt(path.join(FOLDER, file)), isAllowed, file);
  }
  assert.deepEqual([...outside], []);
});

test("a file that is open without a folder has its header next to it", async () => {
  editor.setTrusted(false);
  editor.workspaceFolders.length = 0;
  editor.open(path.join(ROOT, "alone/One.k"), FILES["alone/One.k"]);
  await settle();
  assert.match(problemsIn("One.k")[0], /'int'.*'bool'/);
  editor.workspaceFolders.push(FOLDER);
});
