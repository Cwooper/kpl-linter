// Switching between a header and its code, and between KPL and assembly.

const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");
const { createStub } = require("./vscodeStub");

const editor = createStub();
const { activate } = require("../out/extension");
const { partsOfKpl, thingAt } = require("../out/project/bothSides");

const subscriptions = [];
activate({ subscriptions });
test.after(() => subscriptions.forEach((s) => s?.dispose()));

const FILES = {
  "Shop.h": `header Shop
  uses System
  const
    LIMIT = 5
  functions
    main ()
    -- Counts the coins,
    -- all of them.
    count (first: ptr to Coin) returns int
    external Ring (times: int)
    external Lost ()
    later (s: String)
    text () returns String
  interface Thing
    messages
      show ()
  endInterface
  class Coin
    superclass Object
    fields
      value: int
    methods
      init (f: ptr to function (int)) returns ptr to Coin
      at: (i: int) put: (x: int)
      prefix - () returns int
      infix - (other: ptr to Coin) returns int
      spend ()
  endClass
  class Purse
    superclass Object
    methods
      open ()
      close ()
  endClass
  class Plain
    superclass Object
  endClass
endHeader
`,
  "Shop.k": `code Shop
  var
    total: int
  function main ()
    var
      i: int
    Ring (count (null))
  endFunction

  function helper (f: ptr to function (int))
    f = function (i: int)
        total = i
      endFunction
    total = 0
  endFunction

  -- It is long.
  function count (first: ptr to Coin) returns int
    var
      sum: int = 0
    return sum
  endFunction

  behavior Coin
    method init (f: ptr to function (int)) returns ptr to Coin
      value = 1
      return self
    endMethod

    method at: (i: int) put: (x: int)
      value = x
    endMethod
    method prefix - () returns int
      return -value
    endMethod
    method infix - (other: ptr to Coin) returns int
      return value - other.value
    endMethod
    method extra ()
    endMethod
  endBehavior
endCode
`,
  "System.h": `header System
  type
    String = ptr to array of char
  class Object
  endClass
endHeader
`,
  // Another function with the name of one in assembly.
  "Bell.h": "header Bell\n  functions\n    Ring ()\nendHeader\n",
  "Ring.s": `\t.text
\t.export\tRing
\t.export\t_other
_other:\tret
! ------ Ring ------
!
! external Ring (times: int)
Ring:
\tnop
loop:\tjmp\tloop
`,
  "Lone.k": "code Lone\n  function f ()\n  endFunction\nendCode\n",
  // The compiler writes it.
  "Lone.s": "\t.export\t_P_Lone_f\n\t.text\n_P_Lone_f:\tret\n",
};

/** What a file is about at the start of a piece of its text. */
function about(text, piece) {
  const at = text.indexOf(piece);
  assert.ok(at >= 0, piece);
  return thingAt(partsOfKpl("Shop.k", text), at)?.key;
}

test("a part of a file goes on to the next one, comments included", () => {
  const header = FILES["Shop.h"];
  const code = FILES["Shop.k"];
  for (const [text, piece, key] of [
    [header, "uses", undefined],
    [header, "LIMIT", undefined],
    [header, "all of them", "count"],
    [header, "functions", undefined],
    [header, "Ring", "external Ring"],
    // An interface has no code.
    [header, "show", undefined],
    [header, "value", "Coin"],
    [header, "f: ptr", "Coin.init"],
    [header, "put:", "Coin.at:put:"],
    [header, "prefix", "Coin._prefix_-"],
    [header, "infix", "Coin.-"],
    [header, "endClass", "Coin"],
    [code, "total: int", undefined],
    [code, "i: int\n", "main"],
    // A closure is a part of its function.
    [code, "total = 0", "helper"],
    [code, "It is long", "count"],
    [code, "\n    method at:", "Coin.init"],
    [code, "return -value", "Coin._prefix_-"],
    [code, "endBehavior", "Coin"],
  ]) {
    assert.equal(about(text, piece), key, piece);
  }
});

test("a mistake takes nothing from the parts after it", () => {
  for (const [name, from, to] of [
    ["Shop.h", "(first: ptr", "(first ptr"],
    ["Shop.h", "ptr to Coin)", "ptr to Coin"],
    ["Shop.h", "LIMIT = 5", "LIMIT = ("],
    ["Shop.h", "      value: int\n    methods\n", ""],
    ["Shop.k", "  endFunction\n\n  function", "\n  function"],
    ["Shop.k", "sum: int = 0", "sum int = \u00e9("],
    ["Shop.k", "    method init", "    init"],
    ["Shop.k", "function main ()", "function"],
  ]) {
    const text = FILES[name];
    assert.ok(text.includes(from), from);
    const keys = (source) =>
      partsOfKpl(name, source).map(({ thing }) => thing?.key);
    const last = (list) => list.slice(-5);
    const broken = keys(text.replace(from, to));
    assert.deepEqual(last(broken), last(keys(text)), to);
  }
});

/** The files in a new directory, which the first one is opened from. */
function open(changes = {}) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "kpl-sides-test-"));
  test.after(() => fs.rmSync(directory, { recursive: true }));
  for (const [name, text] of Object.entries({ ...FILES, ...changes })) {
    if (text !== undefined) {
      fs.writeFileSync(path.join(directory, name), text);
    }
  }
  const { window, workspace } = editor;
  const show = async (name) => {
    const uri = { fsPath: path.join(directory, name) };
    return window.showTextDocument(await workspace.openTextDocument(uri), {});
  };
  /** Puts the cursor in front of a piece of a file. */
  const go = async (name, piece) => {
    const { document } = await show(name);
    const offset = document.text.indexOf(piece);
    assert.ok(offset >= 0, piece);
    window.activeTextEditor.selection = { active: document.positionAt(offset) };
  };
  /** Where a switch leads: the file, the text at the cursor, messages. */
  const change = async () => {
    editor.shown.length = 0;
    await editor.commands["kpl-linter.switchSides"]();
    await new Promise((resolve) => setImmediate(resolve));
    const { document, selection } = window.activeTextEditor;
    const rest = document.text.slice(document.offsetAt(selection.active));
    const [text] = rest.split("\n");
    const name = path.basename(document.uri.fsPath);
    return [`${name}: ${text}`, ...editor.shown];
  };
  return { go, change };
}

test("a switch leads to the same thing, and back to the same line", async () => {
  const { go, change } = open();
  for (const [name, piece, there] of [
    ["Shop.k", "return sum", "Shop.h: count (first: ptr to Coin) returns int"],
    ["Shop.k", "value = x", "Shop.h: at: (i: int) put: (x: int)"],
    ["Shop.k", "return -value", "Shop.h: - () returns int"],
    ["Shop.h", "infix", "Shop.k: - (other: ptr to Coin) returns int"],
    // From a field to the behavior.
    ["Shop.h", "value: int", "Shop.k: Coin"],
    ["Shop.h", "external Ring", "Ring.s: Ring:"],
    ["Ring.s", "loop:", "Shop.h: external Ring (times: int)"],
    ["Ring.s", "external Ring", "Shop.h: external Ring (times: int)"],
  ]) {
    await go(name, piece);
    assert.deepEqual(await change(), [there], piece);
    const [place, ...messages] = await change();
    assert.ok(place.startsWith(`${name}: ${piece}`), place);
    assert.deepEqual(messages, []);
  }
});

test("what only one file has leads to the other one as it was left", async () => {
  const { go, change } = open();
  await go("Shop.h", "LIMIT");
  await go("Shop.k", "total = 0");
  assert.deepEqual(await change(), [
    ...["Shop.h: LIMIT = 5", "'helper' is only in Shop.k"],
  ]);
  assert.deepEqual(await change(), ["Shop.k: total = 0"]);
  // A method that the class does not list still has a class.
  await go("Shop.k", "method extra");
  assert.deepEqual(await change(), [
    ...["Shop.h: Coin", "'extra' is only in Shop.k"],
  ]);
  await go("Shop.k", "sum: int");
  await go("Shop.h", "external Lost");
  assert.deepEqual(await change(), [
    "Shop.k: sum: int = 0",
    "No assembly file of this program exports 'Lost'.",
  ]);
  assert.deepEqual(await change(), ["Shop.h: external Lost ()"]);
  await go("Shop.h", "class Plain");
  assert.deepEqual(await change(), ["Shop.k: sum: int = 0"]);
});

test("a file that is not there is named", async () => {
  const { go, change } = open({ "Shop.k": undefined });
  await go("Shop.h", "count");
  const [, ...noCode] = await change();
  assert.deepEqual(noCode, ["There is no Shop.k next to Shop.h."]);
  await go("Lone.k", "f ()");
  const [, ...noHeader] = await change();
  assert.deepEqual(noHeader, ["There is no Lone.h next to Lone.k."]);
  await go("Ring.s", "_other:");
  const [, ...undeclared] = await change();
  assert.deepEqual(undeclared, [
    "No header of this program declares '_other' as 'external'.",
  ]);
  await go("Ring.s", ".text");
  const [, ...nowhere] = await change();
  assert.deepEqual(nowhere, [
    "The cursor is not in a routine that this file exports.",
  ]);
  await go("Lone.s", "_P_Lone_f:");
  assert.deepEqual(await change(), ["Lone.k: f ()"]);
});

test("a body that is missing can be added", async () => {
  const { go, change } = open();
  const { answers, window } = editor;
  const add = async (piece, message, title) => {
    await go("Shop.h", piece);
    answers.splice(0, 1, title);
    const [, ...shown] = await change();
    assert.deepEqual(shown, [`${message} | ${title}`]);
    await new Promise((resolve) => setTimeout(resolve, 20));
    const { document, selection } = window.activeTextEditor;
    return document.text.slice(document.offsetAt(selection.active));
  };
  const notWritten = "is declared in Shop.h, but not written in Shop.k yet.";
  const later = await add(
    ...["later", `'later' ${notWritten}`, "Add an empty function 'later'"]
  );
  assert.equal(later, "later (s: String)\n  endFunction\nendCode\n");
  const spend = await add(
    ...["spend", `'spend' ${notWritten}`, "Add an empty method 'spend'"]
  );
  assert.ok(spend.startsWith("spend ()\n    endMethod\n  endBehavior\n"));
  const purse = await add(
    "class Purse",
    "The class 'Purse' has no behavior in Shop.k yet.",
    "Add a behavior for 'Purse' with empty methods"
  );
  assert.match(purse, /^Purse\n\s+method open \(\)[^]*method close \(\)/);
  answers.length = 0;

  // There is no value that it could return.
  await go("Shop.h", "text ()");
  const [, ...noFix] = await change();
  assert.deepEqual(noFix, [`'text' ${notWritten}`]);
});

test("a body that is written before the answer is not added again", async (t) => {
  const { go, change } = open();
  const { window, workspace } = editor;
  const old = Object.getOwnPropertyDescriptor(window, "showInformationMessage");
  t.after(() => Object.defineProperty(window, "showInformationMessage", old));
  await go("Shop.k", "code");
  const code = window.activeTextEditor.document;
  window.showInformationMessage = async (_, button) => {
    const at = code.positionAt(code.text.indexOf("endCode"));
    const newText = "  function later (s: String)\n  endFunction\n";
    const range = { start: at, end: at };
    await workspace.applyEdit({ edits: [{ uri: code.uri, range, newText }] });
    return button;
  };
  await go("Shop.h", "later");
  await change();
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.equal(code.text.match(/function later/g).length, 1);
  const { document, selection } = window.activeTextEditor;
  assert.equal(document, code);
  const at = document.offsetAt(selection.active);
  assert.ok(document.text.startsWith("later (s: String)", at));
});
