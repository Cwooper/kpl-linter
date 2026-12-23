// What a change to a header breaks in packages that are not open.

const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");
const { settle, sleep } = require("./clock");
const { createStub } = require("./vscodeStub");

const editor = createStub();
const { activate } = require("../out/extension");

const FOLDER = fs.mkdtempSync(path.join(os.tmpdir(), "kpl-closed-test-"));
const subscriptions = [];
editor.workspaceFolders.push(FOLDER);
activate({ subscriptions });
test.after(() => {
  subscriptions.forEach((s) => s?.dispose());
  fs.rmSync(FOLDER, { recursive: true });
});

const problems = (file) =>
  (editor.collections.kpl.get(file) ?? []).map((d) => d.message.split("\n")[0]);

const header = (name, uses = "", rest = "") =>
  `header ${name}\n${uses && `  uses ${uses}\n`}${rest}endHeader\n`;
const code = (name, body = "") =>
  `code ${name}\n  function f${name} ()\n      ${body}\n    endFunction\nendCode\n`;
const BASE = header("Base", "", "  functions\n    old ()\n");
const NEW = BASE.replace("old", "new1");
const GONE = ["There is no function 'old'"];

/** A directory of its own for each test, with the packages by their code. */
function program(name, packages, others = {}) {
  const directory = path.join(FOLDER, name);
  const at = (file) => path.join(directory, file);
  const write = (files) => {
    for (const [file, text] of Object.entries(files)) {
      fs.mkdirSync(path.dirname(at(file)), { recursive: true });
      fs.writeFileSync(at(file), text);
    }
  };
  write({
    "Base.h": BASE,
    "Base.k": "code Base\n  function old ()\n    endFunction\nendCode\n",
  });
  for (const [unit, [uses, body]] of Object.entries(packages)) {
    const f = `  functions\n    f${unit} ()\n`;
    write({
      [`${unit}.h`]: header(unit, uses, f),
      [`${unit}.k`]: code(unit, body),
    });
  }
  write(others);
  const open = (file) =>
    editor.open(at(file), fs.readFileSync(at(file), "utf8"));
  return { at, write, open };
}

test("only packages that were finished show what a header breaks", async () => {
  const { open } = program(
    "finished",
    {
      User: ["Base", "old ()"],
      Middle: ["Base", ""],
      Indirect: ["Middle", "missing ()"],
      Apart: ["", "missing ()"],
      Skeleton: ["Base", "old () missing ()"],
      Built: ["Base", "old () missing ()"],
    },
    { "Built.o": "" }
  );
  const base = open("Base.h");
  await settle();
  assert.equal(editor.collections.kpl.size, 0);

  editor.edit(base, NEW);
  await settle();
  assert.deepEqual(problems("User.k"), GONE);
  assert.deepEqual(problems("Built.k"), [
    ...GONE,
    "There is no function 'missing'",
  ]);
  for (const quiet of ["Skeleton.k", "Indirect.k", "Apart.k", "Middle.k"]) {
    assert.deepEqual(problems(quiet), [], quiet);
  }

  editor.edit(base, BASE);
  await settle();
  assert.equal(editor.collections.kpl.size, 0);
  editor.close(base);
});

test("what a header takes away is missed through another header", async () => {
  const { open } = program(
    "indirect",
    { User: ["Middle", "var x: Number\n      x = 1"] },
    {
      "Base.h": header("Base", "", "  type\n    Number = int\n"),
      "Middle.h": header("Middle", "Base", "  functions\n    m (x: Number)\n"),
      "Middle.k":
        "code Middle\n  function m (x: Number)\n    endFunction\nendCode\n",
    }
  );
  const base = open("Base.h");
  editor.edit(base, header("Base", "", "  type\n    Number = bool\n"));
  await settle();
  assert.equal(problems("User.k").length, 1);
  assert.deepEqual(problems("Middle.k"), []);
  // Now Middle.h has an error, so nothing new is known about its users.
  editor.edit(base, header("Base"));
  await settle();
  assert.equal(problems("Middle.h").length, 1);
  assert.equal(problems("User.k").length, 1);
  editor.edit(base, header("Base", "", "  type\n    Number = int\n"));
  editor.close(base);
  await settle();
  assert.equal(editor.collections.kpl.size, 0);
});

test("the errors last while the header is half typed, and once it is closed", async () => {
  const { at, open, write } = program("lasting", { User: ["Base", "old ()"] });
  const base = open("Base.h");
  editor.edit(base, NEW);
  await settle();
  editor.edit(base, NEW.replace("new1 ()", "new1 ("));
  await settle();
  assert.deepEqual(problems("User.k"), GONE);
  editor.edit(base, NEW);
  write({ "Base.h": NEW });
  editor.save(base);
  editor.close(base);
  await settle();
  assert.deepEqual(problems("User.k"), GONE);

  // Opened, fixed, and closed again.
  const user = open("User.k");
  await settle();
  assert.deepEqual(problems("User.k"), GONE);
  write({ "User.k": code("User", "new1 ()") });
  editor.edit(user, code("User", "new1 ()"));
  editor.close(user);
  await settle();
  assert.deepEqual(problems("User.k"), []);

  // It was finished once, so a mistake now is one that was made.
  write({ "User.k": code("User", "missing ()") });
  editor.changedOnDisk(at("User.k"));
  await settle();
  assert.deepEqual(problems("User.k"), ["There is no function 'missing'"]);
  fs.rmSync(at("User.k"));
  editor.changedOnDisk(at("User.k"), "deleted");
  await settle();
  // The package of the header itself still has the old function.
  assert.deepEqual([...editor.collections.kpl.keys()], ["Base.h"]);
  write({ "Base.h": BASE });
  editor.changedOnDisk(at("Base.h"));
  await settle();
  assert.equal(editor.collections.kpl.size, 0);
});

test("a header can also be deleted without having been open", async () => {
  const { at, open } = program("deleted", {
    User: ["Base", "old ()"],
    Other: ["", ""],
  });
  const other = open("Other.k");
  fs.rmSync(at("Base.h"));
  editor.changedOnDisk(at("Base.h"), "deleted");
  await settle();
  assert.deepEqual(problems("User.h"), ["There is no file 'Base.h'"]);
  fs.writeFileSync(at("Base.h"), BASE);
  editor.changedOnDisk(at("Base.h"), "created");
  await settle();
  assert.equal(editor.collections.kpl.size, 0);
  editor.close(other);
});

test("a header is only that of the programs that are compiled with it", async () => {
  const uses = { One: ["Base", "old ()"] };
  const { open } = program("one", uses, {
    makefile: "One.s: One.k\n\tkpl One -unsafe\n",
  });
  program("two", { Two: ["Base", "old ()"] });
  const three = program(
    "three",
    { Three: ["Base", "old ()"] },
    { makefile: "Three.s: Three.k\n\tkpl Three -d ../one/\n" }
  );
  fs.rmSync(three.at("Base.h"));
  editor.files.push(three.at("makefile"));
  editor.changedOnDisk(three.at("makefile"), "created");
  const base = open("Base.h");
  editor.edit(base, NEW);
  await settle();
  assert.deepEqual(problems("One.k"), GONE);
  assert.deepEqual(problems("Two.k"), []);
  assert.deepEqual(problems("Three.k"), GONE);
  editor.edit(base, BASE);
  editor.close(base);
  await settle();
  assert.equal(editor.collections.kpl.size, 0);
});

test("what a build says about a header is left to it by those that use it", async () => {
  const { open } = program("built", { User: ["Base", "old ()"] });
  const user = open("User.k");
  await settle();
  editor.collections.kpl.set("Base.h", [{ message: "From the build" }]);
  editor.edit(user, code("User", "zork ()"));
  await settle();
  assert.deepEqual(problems("User.k"), ["There is no function 'zork'"]);
  assert.deepEqual(problems("Base.h"), ["From the build"]);
  editor.close(user);
  editor.collections.kpl.clear();
});

test("a package that was built since shows its errors", async () => {
  const { at, open, write } = program("later", {
    User: ["Base", "old () missing ()"],
  });
  const base = open("Base.h");
  editor.edit(base, NEW);
  await settle();
  assert.deepEqual(problems("User.k"), []);
  write({ "User.o": "" });
  editor.changedOnDisk(at("User.k"));
  await settle();
  assert.equal(problems("User.k").length, 2);
  editor.edit(base, BASE);
  editor.close(base);
  await settle();
});

test("text that keeps coming in a log does not put the check off", async () => {
  const { open } = program("log", { User: ["Base", "old ()"] });
  const base = open("Base.h");
  await settle();
  editor.edit(base, NEW);
  const log = editor.open("log", "", "log", "output");
  for (let i = 0; i < 4; i++) {
    await sleep(500);
    editor.edit(log, `${i}`);
  }
  assert.deepEqual(problems("User.k"), GONE);
  editor.edit(base, BASE);
  editor.close(log);
  editor.close(base);
  await settle();
});

test("a folder that is moved takes its headers along", async () => {
  const { at, open } = program(
    "moved",
    { User: ["Far", ""] },
    { "lib/Far.h": header("Far"), makefile: "\tkpl User -d lib/\n" }
  );
  const user = open("User.k");
  await settle();
  assert.deepEqual(problems("User.h"), []);
  fs.renameSync(at("lib"), at("other"));
  editor.changedOnDisk(at("lib"), "deleted");
  await settle();
  assert.deepEqual(problems("User.h"), ["There is no file 'Far.h'"]);
  fs.renameSync(at("other"), at("lib"));
  editor.changedOnDisk(at("lib"), "created");
  await settle();
  assert.deepEqual(problems("User.h"), []);
  editor.close(user);
});
