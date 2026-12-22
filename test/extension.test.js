const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");
const { setTimeout: sleep } = require("node:timers/promises");
const { createStub } = require("./vscodeStub");

const editor = createStub();
const { activate } = require("../out/extension");

const FIXTURES = path.join(__dirname, "fixtures");
const text = (name) => fs.readFileSync(path.join(FIXTURES, name), "utf8");
const problems = (file) =>
  (editor.collections.kpl.get(file) ?? []).map((d) => d.message.split("\n")[0]);
/** Longer than the pause in typing that the extension waits for. */
const settle = () => sleep(400);

const subscriptions = [];
activate({ subscriptions });
test.after(() => subscriptions.forEach((s) => s?.dispose()));

test("errors follow the text in the editor, not on disk", async () => {
  const code = editor.open(path.join(FIXTURES, "Zoo.k"), text("Zoo.k"));
  await settle();
  assert.deepEqual(problems("Zoo.k"), []);

  editor.edit(code, text("Zoo.k").replace("return sum", "return zork"));
  await settle();
  assert.deepEqual(problems("Zoo.k"), [
    "This variable name is undefined at this point",
  ]);

  // The header is edited, and the code that uses it is checked again.
  const header = editor.open(path.join(FIXTURES, "Zoo.h"), text("Zoo.h"));
  editor.edit(header, text("Zoo.h").replace("legs: int", "paws: int"));
  await settle();
  assert.ok(problems("Zoo.k").length > 3);

  editor.close(header);
  editor.edit(code, text("Zoo.k"));
  await settle();
  assert.deepEqual(problems("Zoo.k"), []);
  editor.close(code);
});

test("an error in a used package shows once, and goes with the file", async () => {
  const zoo = editor.open(path.join(FIXTURES, "Zoo.k"), text("Zoo.k"));
  const base = editor.open(path.join(FIXTURES, "Base.h"), text("Base.h"));
  editor.edit(base, "header Base\n  class Object\nendHeader\n");
  await settle();
  assert.equal(new Set(problems("Base.h")).size, problems("Base.h").length);
  assert.ok(problems("Base.h").length > 0);
  assert.match(problems("Zoo.h")[0], /^Base.h has errors/);
  editor.close(base);
  editor.close(zoo);
  assert.equal(editor.collections.kpl.size, 0);
});

test("the answers are for the text as it is, without waiting", () => {
  const document = editor.open(path.join(FIXTURES, "Zoo.k"), text("Zoo.k"));
  editor.edit(document, text("Zoo.k").replace("a = a.init (4)", "a."));
  const position = (needle) =>
    document.positionAt(document.text.indexOf(needle) + needle.length);

  const items = editor.providers["kpl completion"].provideCompletionItems(
    document,
    position("\n      a.")
  );
  assert.deepEqual(
    items.map((item) => item.label),
    ["legs", "next", "init", "feed"]
  );
  assert.equal(items[2].insertText.value, "init ($1)");
  assert.equal(items[3].insertText.value, "feed ()");

  const place = position("total = countL");
  const hover = editor.providers["kpl hover"].provideHover(document, place);
  assert.match(
    hover.contents.value,
    /function countLegs \(first: ptr to Animal\)/
  );
  assert.match(hover.contents.value, /\*function, Zoo.h:\d+\*/);
  const { uri } = editor.providers["kpl definition"].provideDefinition(
    document,
    place
  );
  assert.equal(uri.fsPath, path.join(FIXTURES, "Zoo.k"));
  const symbols =
    editor.providers["kpl symbols"].provideDocumentSymbols(document);
  assert.deepEqual(
    symbols.map((s) => s.name),
    ["cages", "main", "countLegs", "Animal"]
  );
  editor.close(document);
});

test("a C header is left alone, although .h files are KPL here", async () => {
  const c = editor.open(path.join(os.tmpdir(), "stdio.h"), "#define X 1\n");
  await settle();
  assert.equal(editor.collections.kpl.size, 0);
  editor.close(c);
});

test("Blitz assembly is still checked", () => {
  const file = path.join(os.tmpdir(), "a.s");
  const document = editor.open(file, "foo:\nfoo:\n", "blitz-asm");
  assert.equal(editor.collections["blitz-asm"].get("a.s").length, 1);
  editor.close(document);
});
