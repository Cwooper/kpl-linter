// What the editor offers across the files of a folder, open or not.

const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");
const { createStub } = require("./vscodeStub");

const editor = createStub();
const { activate } = require("../out/extension");
const {
  matcherOf,
  symbolsOfAssembly,
  symbolsOfPackage,
} = require("../out/project/symbols");

const FOLDER = fs.mkdtempSync(path.join(os.tmpdir(), "kpl-across-test-"));
const at = (name) => path.join(FOLDER, name);
/** Each test has a directory of its own. */
function write(files) {
  for (const [name, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(at(name)), { recursive: true });
    fs.writeFileSync(at(name), text);
  }
}

const subscriptions = [];
editor.workspaceFolders.push(FOLDER);
activate({ subscriptions });
test.after(() => {
  subscriptions.forEach((s) => s?.dispose());
  fs.rmSync(FOLDER, { recursive: true });
});

test("the symbols of a package are each there once, where they are written", () => {
  const header = `header Shop
  uses System
  const
    MAX = 5
  enum RED, GREEN
  errors
    Closed ()
  type
    Pair = record
             left: int
           endRecord
  functions
    external Ring ()
    open ()
    later ()
  interface Seller
    messages
      sell ()
  endInterface
  class Store
    superclass Object
    fields
      size: int
    methods
      sell ()
      refund ()
  endClass
endHeader
`;
  const code = `code Shop
  var
    total: int
  function open ()
      var i: int
    endFunction
  function helper ()
    endFunction
  behavior Store
    method sell ()
    endMethod
  endBehavior
endCode
`;
  const texts = new Map([
    ["Shop.h", header],
    ["Shop.k", code],
  ]);
  const found = (symbols) =>
    symbols.map(
      ({ name, container, file, start }) =>
        `${container && `${container}.`}${name} ${file}:${start.line + 1}`
    );
  assert.deepEqual(found(symbolsOfPackage("Shop", texts)), [
    ...["MAX Shop.h:4", "RED Shop.h:5", "GREEN Shop.h:5", "Closed Shop.h:7"],
    ...["Pair Shop.h:9", "Ring Shop.h:13", "later Shop.h:15"],
    ...["Seller Shop.h:16", "Seller.sell Shop.h:18", "Store Shop.h:20"],
    ...["Store.refund Shop.h:26", "total Shop.k:3", "open Shop.k:4"],
    ...["helper Shop.k:7", "Store.sell Shop.k:10"],
  ]);
  const alone = new Map([["Shop.k", code]]);
  const names = found(symbolsOfPackage("Shop", alone));
  assert.ok(names.includes("Store Shop.k:9"), "there is no class for it");
  const assembly = "SIZE\t=\t8\n\t.text\n\t.import\tx\ngo:\tjmp\tgo\n";
  assert.deepEqual(found(symbolsOfAssembly("Go.s", assembly)), [
    ...["SIZE Go.s:1", "go Go.s:4"],
  ]);
});

test("a search takes letters that are left out, and the class behind", () => {
  const matches = (query, name) => matcherOf(query)(name);
  assert.ok(matches("getf", "GetAFrame"));
  assert.ok(matches("", "GetAFrame"));
  assert.ok(matches("GetAFrame FrameManager", "GetAFrame"));
  assert.ok(!matches("getff", "GetAFrame"));
  assert.ok(!matches("teg", "GetAFrame"));
});

test("a search follows the editor and the disk, and reads no file twice", async (t) => {
  const file = (name, body) =>
    `code ${name}\n  function ${body} ()\n  endFunction\nendCode\n`;
  write({
    "a/Same.k": file("Same", "first"),
    "b/Same.k": file("Same", "first"),
    "a/Same.s": "\t.text\nmade:\tjmp\tmade\n",
    "a/Hand.s": "\t.text\nhand:\tjmp\thand\n",
    "a/Lone.h": "header Lone\n  functions\n    lone ()\nendHeader\n",
    "a/util.h": "#define first 1\nint first();\n",
    "c/Lone.h": "header Lone\n  functions\n    lone ()\nendHeader\n",
  });
  const list = ["a/Same.k", "b/Same.k", "a/Same.s", "a/Hand.s", "a/Lone.h"];
  editor.files.push(...[...list, "a/util.h", "c/Lone.h"].map(at));
  const provider = editor.providers["workspace symbols"];
  const search = async (query) =>
    (await provider.provideWorkspaceSymbols(query))
      .map(({ location }) => location)
      .map(({ uri, range }) => {
        const file = path.relative(FOLDER, uri.fsPath);
        return `${file}:${range.start.line + 1}`;
      });
  assert.deepEqual(await search("first"), ["a/Same.k:2", "b/Same.k:2"]);
  assert.deepEqual(await search("made"), [], "the compiler writes that file");
  assert.deepEqual(await search("hand"), ["a/Hand.s:2"]);
  assert.deepEqual(await search("lone"), ["a/Lone.h:3"]);

  const document = editor.open(at("a/Same.k"), file("Same", "first"));
  editor.edit(document, `\n${file("Same", "second")}`);
  const read = t.mock.method(fs, "readFileSync").mock;
  assert.deepEqual(await search("second"), ["a/Same.k:3"]);
  const paths = new Set(read.calls.map(({ arguments: [name] }) => name));
  assert.deepEqual([...paths], [at("a/Same.k")]);
  editor.close(document);
  assert.deepEqual(await search("second"), []);

  write({ "b/Same.k": file("Same", "third") });
  editor.changedOnDisk(at("b/Same.k"));
  assert.deepEqual(await search("third"), ["b/Same.k:2"]);
  // Only the folder is reported.
  editor.files.splice(0, 1);
  editor.changedOnDisk(at("a"), "deleted");
  assert.deepEqual(await search("first"), []);
  editor.files.length = 0;
});
