const assert = require("node:assert/strict");
const { execFileSync, spawn } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");
const { sleep } = require("./clock");
const { createStub } = require("./vscodeStub");

const editor = createStub();
const { activate } = require("../out/extension");
const { applyIndentation } = require("../out/providers/indentation");
const { LEGEND } = require("../out/providers/semanticTokens");
const { keywords } = require("../out/parsers/kpl/compiler/lexer");

const FIXTURES = path.join(__dirname, "fixtures");
const text = (name) => fs.readFileSync(path.join(FIXTURES, name), "utf8");
const problems = (file) =>
  (editor.collections.kpl.get(file) ?? []).map((d) => d.message.split("\n")[0]);
const severities = (file) =>
  (editor.collections.kpl.get(file) ?? []).map((d) => d.severity);
/** Longer than the pause in typing that the extension waits for. */
const settle = () => sleep(400);

const subscriptions = [];
editor.workspaceFolders.push(FIXTURES);
// The zoo has cages that are never created.
editor.configure("kpl-linter.runtimeWarnings", false);
activate({ subscriptions });
test.after(() => subscriptions.forEach((s) => s?.dispose()));

/** The files in a new directory, which is outside of the workspace. */
function onDisk(files) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "kpl-editor-test-"));
  test.after(() => fs.rmSync(directory, { recursive: true }));
  const write = (name, content) => {
    const file = path.join(directory, name);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, content);
    return file;
  };
  Object.entries(files).forEach(([name, content]) => write(name, content));
  return { directory, write, at: (name) => path.join(directory, name) };
}

/** What completion offers where the "|" is, by label. */
function complete(document, marked, triggerCharacter) {
  const offset = marked.indexOf("|");
  editor.edit(document, marked.replace("|", ""));
  const items = editor.providers["kpl completion"].provideCompletionItems(
    document,
    document.positionAt(offset),
    undefined,
    { triggerCharacter }
  );
  return new Map(items.map((item) => [item.label, item]));
}

test("errors follow the text in the editor, not on disk", async () => {
  const code = editor.open(path.join(FIXTURES, "Zoo.k"), text("Zoo.k"));
  await settle();
  assert.deepEqual(problems("Zoo.k"), []);

  editor.edit(code, text("Zoo.k").replace("return sum", "return zork"));
  await settle();
  assert.deepEqual(problems("Zoo.k"), ["'zork' is not defined"]);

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

test("a warning goes away when another package sets the field", async () => {
  const { write, at } = onDisk({
    "Lib.h": `header Lib
  class Object
  endClass
  class Request
    superclass Object
    fields
      text: ptr to array of char
    methods
      First () returns char
  endClass
endHeader
`,
    "Lib.k": `code Lib
  behavior Request
    method First () returns char
        return text[0]
      endMethod
  endBehavior
endCode
`,
    "Main.h": "header Main\n  uses Lib\nendHeader\n",
    "Main.k": "code Main\nendCode\n",
  });
  editor.configure("kpl-linter.runtimeWarnings", true);
  const library = editor.open(
    at("Lib.k"),
    fs.readFileSync(at("Lib.k"), "utf8")
  );
  await settle();
  assert.deepEqual(problems("Lib.k"), [
    "'text' may be null: nothing in this package gives it a value",
  ]);
  // Such as the log of a program that is running.
  const log = editor.open(write("out.log", ""), "", "log");
  const { text } = library;
  editor.edit(library, text.replace("text[0]", "zork"));
  for (let i = 0; i < 4; i++) {
    await sleep(100);
    editor.edit(log, `${i}`);
  }
  assert.deepEqual(problems("Lib.k"), ["'zork' is not defined"]);
  editor.close(log);
  editor.edit(library, text);
  editor.changedOnDisk(
    write("Main.k", 'code Main\n -- r.text = "a"\nendCode\n')
  );
  await settle();
  assert.deepEqual(problems("Lib.k"), []);
  editor.configure("kpl-linter.runtimeWarnings", false);
  editor.close(library);
});

test("warnings about the run time come and go with their setting", async () => {
  const zoo = editor.open(path.join(FIXTURES, "Zoo.k"), text("Zoo.k"));
  await settle();
  assert.deepEqual(problems("Zoo.k"), []);
  editor.configure("kpl-linter.runtimeWarnings", true);
  await settle();
  assert.deepEqual(problems("Zoo.k"), [
    "Nothing in this package creates 'cages' with 'new'",
  ]);
  assert.deepEqual(severities("Zoo.k"), ["Warning"]);
  editor.configure("kpl-linter.runtimeWarnings", false);
  await settle();
  assert.deepEqual(problems("Zoo.k"), []);
  editor.close(zoo);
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
    position("\n      a."),
    undefined,
    { triggerCharacter: "." }
  );
  assert.deepEqual(
    items.map((item) => item.label),
    ["legs", "next", "init", "feed", "at:put:"]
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
  const [{ uri }] = editor.providers["kpl definition"].provideDefinition(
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

test("completion does not wait for the errors, and they still come", async () => {
  const code = editor.open(path.join(FIXTURES, "Zoo.k"), text("Zoo.k"));
  await settle();
  const marked = text("Zoo.k").replace("return sum", "return zork + |");
  assert.ok(complete(code, marked).has("sum"));
  assert.deepEqual(problems("Zoo.k"), []);
  await settle();
  assert.equal(problems("Zoo.k").length, 1);
  editor.close(code);
});

test("unsaved text that the editor restores counts for its users", async () => {
  const code = editor.open(path.join(FIXTURES, "Zoo.k"), text("Zoo.k"));
  await settle();
  assert.deepEqual(problems("Zoo.k"), []);
  const unsaved = text("Zoo.h").replace("legs: int", "paws: int");
  const header = editor.restore(path.join(FIXTURES, "Zoo.h"), unsaved);
  await settle();
  assert.ok(problems("Zoo.k").length > 0);
  editor.close(header);
  editor.close(code);
});

test("a C header is left alone, although .h files are KPL here", async () => {
  for (const text of [
    "#define X 1\n",
    "/* A\n   header file for the utilities */\n#include <stdio.h>\n",
    "struct\nheader { int a; };\n",
  ]) {
    const c = editor.open(path.join(os.tmpdir(), "util.h"), text);
    await settle();
    assert.equal(editor.collections.kpl.size, 0, text);
    editor.close(c);
  }
  // A comment before the first word is fine in KPL.
  const text = "-- Utilities\n/* and /* more */ */ header Other\n";
  const kpl = editor.open(path.join(os.tmpdir(), "util.h"), text);
  await settle();
  assert.equal(editor.collections.kpl.size, 1);
  editor.close(kpl);
});

test("a header that stops being KPL takes its errors with it", async () => {
  const { directory, at } = onDisk({
    "Foo.k": "code Foo\nendCode\n",
    "Bar.h": "header Bar\n  uses Base\nendHeader\n",
    "Zoo.k": "code Zoo\nendCode\n",
    "Zoo.h": "header Zoo\n  uses Bar\nendHeader\n",
    "Base.h": text("Base.h"),
  });
  const c = editor.open(path.join(directory, "Foo.h"), "#define X 1\n");
  await settle();
  assert.equal(problems("Foo.h").length, 1);
  editor.setLanguage(c, "c");
  assert.deepEqual(problems("Foo.h"), []);
  editor.setLanguage(c, "kpl");
  await settle();
  assert.equal(problems("Foo.h").length, 1);
  editor.close(c);

  const zoo = editor.open(at("Zoo.k"), "code Zoo\nendCode\n");
  const bar = editor.open(at("Bar.h"), "header Bar\n  uses\nendHeader\n");
  await settle();
  const [before] = problems("Bar.h");
  assert.ok(before);
  editor.edit(bar, "");
  await settle();
  const [after] = problems("Bar.h");
  assert.match(after, /^A header file must start with/);
  assert.notEqual(after, before);
  assert.match(problems("Zoo.h")[0], /^Bar.h has errors/);
  editor.close(zoo);
  assert.deepEqual(problems("Bar.h"), [after]);
  editor.edit(bar, "header Bar\n  uses Base\nendHeader\n");
  await settle();
  assert.equal(editor.collections.kpl.size, 0);
  editor.close(bar);
});

test("a package is only checked again if something it reads changed", async () => {
  const files = { "Zoo.h": text("Zoo.h"), "Base.h": text("Base.h") };
  const wrong = text("Zoo.k").replace("return sum", "return zork");
  const { at, write } = onDisk({ ...files, "Zoo.k": wrong });
  const other = onDisk(files);
  const code = editor.open(at("Zoo.k"), wrong);
  await settle();
  const [error] = editor.collections.kpl.get("Zoo.k");

  // Saved, and a file with the same name in another directory.
  editor.changedOnDisk(at("Zoo.k"));
  const header = editor.open(other.at("Zoo.h"), text("Zoo.h"));
  editor.edit(header, "header Zoo\nendHeader\n");
  await settle();
  assert.equal(editor.collections.kpl.get("Zoo.k")[0], error);

  editor.changedOnDisk(write("Base.h", "header Base\nendHeader\n"));
  await settle();
  assert.notEqual(editor.collections.kpl.get("Zoo.k")[0], error);
  editor.close(header);
  editor.close(code);
});

test("text that was never saved is forgotten with its document", async () => {
  const zoo = editor.open(path.join(FIXTURES, "Zoo.k"), text("Zoo.k"));
  const header = editor.open(path.join(FIXTURES, "Zoo.h"), text("Zoo.h"));
  const base = editor.open(path.join(FIXTURES, "Base.h"), text("Base.h"));
  editor.edit(base, "header Base\n  class Object\nendHeader\n");
  await settle();
  assert.ok(problems("Zoo.h").length > 0);
  editor.close(base);
  await settle();
  assert.equal(editor.collections.kpl.size, 0);
  editor.close(header);
  editor.close(zoo);
});

const POINTER =
  "code P\n  function f (i: int) returns ptr to int\n    return i asPtrTo int\n  endFunction\nendCode\n";
const POINTER_HEADER =
  "header P\n  uses Base\n  functions\n    f (i: int) returns ptr to int\nendHeader\n";
const UNSAFE = /^'asPtrTo' is only allowed with/;

test("a package is checked as the makefile next to it compiles it", async () => {
  const { write, at, directory } = onDisk({
    "P.k": POINTER,
    "P.h": POINTER_HEADER,
    "lib/Base.h": text("Base.h"),
    // Of the two, make uses the first.
    GNUmakefile: "P.s: P.k\n\tkpl P -d lib/\n",
    makefile: "P.s: P.k\n\tkpl P -unsafe\n",
  });
  const p = editor.open(at("P.k"), POINTER);
  await settle();
  assert.match(problems("P.k")[0], UNSAFE);
  assert.deepEqual(severities("P.k"), ["Error"]);
  assert.deepEqual(problems("P.h"), []);

  editor.changedOnDisk(write("GNUmakefile", "\tkpl P -unsafe -d lib/\n"));
  await settle();
  assert.equal(editor.collections.kpl.size, 0);

  // What the makefile searches is watched too.
  editor.changedOnDisk(write("lib/Base.h", "header Base\n"));
  await settle();
  assert.ok(severities("Base.h").includes("Error"));
  assert.match(problems("P.h")[0], /^Base.h has errors/);
  assert.deepEqual(severities("P.h"), ["Warning"]);

  // One that is not saved yet comes before the one that is found with "-d".
  const local = editor.open(path.join(directory, "Base.h"), "");
  editor.edit(local, text("Base.h"));
  await settle();
  assert.equal(editor.collections.kpl.size, 0);
  editor.close(local);
  editor.close(p);
});

test("the setting decides if no makefile does", async () => {
  const { at } = onDisk({
    makefile: "P.s:\n\tkpl P $(KPLFLAGS)\n",
    "P.k": POINTER,
    "P.h": POINTER_HEADER,
    "Base.h": text("Base.h"),
  });
  const p = editor.open(at("P.k"), POINTER);
  await settle();
  assert.deepEqual(problems("P.k"), []);
  editor.configure("kpl-linter.unsafe", false);
  await settle();
  assert.match(problems("P.k")[0], UNSAFE);
  editor.configure("kpl-linter.unsafe", true);
  await settle();
  assert.deepEqual(problems("P.k"), []);
  editor.close(p);
});

test(
  "a named pipe is not waited for",
  { skip: process.platform === "win32" },
  async () => {
    const { at } = onDisk({ "Zoo.k": text("Zoo.k"), "Zoo.h": text("Zoo.h") });
    execFileSync("mkfifo", [at("Base.h")]);
    // Ends the wait of a reader, so that this fails and does not hang.
    const script = 'sleep 1; : > "$1"';
    const writer = spawn("sh", ["-c", script, "sh", at("Base.h")]);
    const zoo = editor.open(at("Zoo.k"), text("Zoo.k"));
    await settle();
    assert.deepEqual(problems("Zoo.h"), ["There is no file 'Base.h'"]);
    editor.close(zoo);
    writer.kill();
  }
);

test("a byte order mark is one error, open or not", async () => {
  const { write, at } = onDisk({
    "Zoo.k": text("Zoo.k"),
    "Zoo.h": "\ufeff" + text("Zoo.h"),
    "Base.h": text("Base.h"),
  });
  const zoo = editor.open(at("Zoo.k"), text("Zoo.k"));
  await settle();
  const [message, ...rest] = problems("Zoo.h");
  assert.match(message, /^This file starts with a byte order mark/);
  assert.deepEqual(rest, []);
  assert.deepEqual(problems("Zoo.k"), []);

  // VS Code leaves the mark out of the text of a document.
  const header = editor.open(at("Zoo.h"), text("Zoo.h"));
  editor.edit(zoo, text("Zoo.k").replace("return sum", "return zork"));
  await settle();
  assert.deepEqual(problems("Zoo.h"), [message]);
  assert.deepEqual(problems("Zoo.k"), ["'zork' is not defined"]);

  editor.changedOnDisk(write("Zoo.h", text("Zoo.h")));
  await settle();
  assert.deepEqual(problems("Zoo.h"), []);
  editor.close(header);
  editor.close(zoo);
});

test("a period offers nothing where no member can follow", () => {
  const c = editor.open(path.join(os.tmpdir(), "util.h"), "");
  assert.equal(complete(c, "x.|", ".").size, 0);
  assert.ok(complete(c, "x|").size > 0);
  editor.close(c);

  const zoo = editor.open(path.join(FIXTURES, "Zoo.k"), "");
  const [before, after] = text("Zoo.k").split("return sum");
  assert.equal(complete(zoo, `${before}sum = 3.|${after}`, ".").size, 0);
  assert.ok(complete(zoo, `${before}first.|${after}`, ".").has("legs"));
  editor.close(zoo);
});

test("arguments are not inserted before those that are there", () => {
  const zoo = editor.open(path.join(FIXTURES, "Zoo.k"), "");
  const insert = (call, name) => {
    const marked = text("Zoo.k").replace("countLegs (a)", call);
    return complete(zoo, marked).get(name).insertText?.value;
  };
  assert.equal(insert("countL|", "countLegs"), "countLegs ($1)");
  assert.equal(insert("countL| + (a)", "countLegs"), "countLegs ($1)");
  assert.equal(insert("countL| (a)", "countLegs"), undefined);
  assert.equal(insert("cou|ntLegs(a)", "countLegs"), undefined);
  assert.equal(insert("a.in| (4)", "init"), undefined);
  editor.close(zoo);
});

test("a function that is wanted itself is not called", () => {
  const header = text("Zoo.h").replace(
    "main ()",
    "main ()\n    visit (f: ptr to function (int), n: int)\n    see (n: int)"
  );
  const zoo = onDisk({ "Base.h": text("Base.h"), "Zoo.h": header });
  const code = editor.open(zoo.at("Zoo.k"), "");
  const insert = (statement) => {
    const marked = text("Zoo.k").replace("a = a.init (4)", statement);
    const { insertText, command } = complete(code, marked).get("see");
    assert.equal(!!command, !!insertText);
    return insertText?.value ?? "see";
  };
  const field = "var f: ptr to function (int) = |\n endFunction";
  for (const [statement, expected] of [
    ["visit (|", "see"],
    ["visit (s|, 1)", "see"],
    ["visit (see, |", "see ($1)"],
    ["visit (null, 1 + |", "see ($1)"],
    ["total = |", "see ($1)"],
    [`endFunction\n function g ()\n ${field}`, "see"],
    ["endFunction\n function g (f: ptr to function (int))\n f = |", "see"],
  ]) {
    assert.equal(insert(statement), expected, statement);
  }
  editor.close(code);
});

test("a keyword method puts in the words that are not there yet", () => {
  const zoo = editor.open(path.join(FIXTURES, "Zoo.k"), "");
  const items = (statement) =>
    complete(zoo, text("Zoo.k").replace("a = a.init (4)", statement));
  const inserted = (statement, label) => {
    const { insertText } = items(statement).get(label);
    return insertText.value ?? insertText;
  };
  const both = "at: ${1:place} put: ${2:food}";
  assert.equal(inserted("a |", "at:put:"), both);
  assert.equal(inserted("total = a.next at|", "at:put:"), both);
  assert.equal(inserted("a at: countLegs (a) |", "put:"), "put: ${1:food}");
  assert.equal(inserted("a a|t: 1 put: 'x'", "at:put:"), "at");
  for (const statement of ["a at: 1 put: 'x' |", "total |", "a\n |"]) {
    const labels = [...items(statement).keys()].filter((l) => /:$/.test(l));
    assert.deepEqual(labels, [], statement);
  }
  // The period has to go.
  const { insertText, additionalTextEdits } = items("a.a|").get("at:put:");
  assert.equal(insertText.value, both);
  const [{ range, newText }] = additionalTextEdits;
  const line = zoo.lineAt(range.start).text;
  assert.equal(line.slice(range.start.character, range.end.character), ".");
  assert.equal(newText, " ");
  editor.close(zoo);
});

test("the names of parameters are shown for plain values, if wanted", async () => {
  const code = text("Zoo.k").replace(
    "a = a.init (4)",
    "a = a.init (4)\n throw ZooFull (-1)\n throw ZooFull (2 + 1)"
  );
  const zoo = editor.open(path.join(FIXTURES, "Zoo.k"), code);
  const all = {
    start: { line: 0, character: 0 },
    end: { line: 99, character: 0 },
  };
  const shown = () =>
    editor.providers["kpl inlay"]
      .provideInlayHints(zoo, all)
      .map(({ position, label }) => [
        label,
        zoo.lineAt(position).text.slice(position.character),
      ]);
  assert.deepEqual(shown(), []);
  editor.configure("kpl-linter.parameterNames", true);
  // Not for "n: int", which says nothing.
  assert.deepEqual(shown(), [["count:", "-1)"]]);
  await settle();
  let isAskedAgain = false;
  const { onDidChangeInlayHints } = editor.providers["kpl inlay"];
  const listener = onDidChangeInlayHints(() => (isAskedAgain = true));
  const header = editor.open(path.join(FIXTURES, "Zoo.h"), text("Zoo.h"));
  editor.edit(header, text("Zoo.h").replaceAll("count", "size"));
  await settle();
  assert.ok(isAskedAgain);
  assert.deepEqual(shown(), [["size:", "-1)"]]);
  listener.dispose();
  editor.close(header);
  editor.configure("kpl-linter.parameterNames", false);
  editor.close(zoo);
});

test("a 'for' is explained only when that is asked for", () => {
  const zoo = editor.open(path.join(FIXTURES, "Zoo.k"), "");
  const hint = (statement, context) => {
    const marked = text("Zoo.k").replace("a = a.init (4)", statement);
    editor.edit(zoo, marked.replace("|", ""));
    const at = zoo.positionAt(marked.indexOf("|"));
    return editor.providers["kpl signature"].provideSignatureHelp(
      ...[zoo, at, undefined, context]
    );
  };
  const typed = { triggerKind: "ContentChange" };
  assert.equal(hint("for total = countLegs (a) |", typed), undefined);
  const asked = hint("for total = |", { triggerKind: "Invoke" });
  assert.match(asked.signatures[0].label, /^for variable/);
  assert.equal(asked.activeParameter, 1);
  const next = { ...typed, activeSignatureHelp: asked };
  assert.equal(hint("for total = 1 to |", next).activeParameter, 2);
  const call = hint("total = countLegs (a, |", typed);
  assert.match(call.signatures[0].label, /^countLegs/);
  assert.ok(call.activeParameter >= call.signatures[0].parameters.length);
  editor.close(zoo);
});

test("keywords are offered once, and only where they can be", () => {
  const zoo = editor.open(path.join(FIXTURES, "Zoo.k"), "");
  const marked = text("Zoo.k").replace("return sum", "| return sum");
  editor.edit(zoo, marked.replace("|", ""));
  const labels = editor.providers["kpl completion"]
    .provideCompletionItems(
      zoo,
      zoo.positionAt(marked.indexOf("|")),
      undefined,
      {}
    )
    .map(({ label }) => label);
  const elsewhere =
    /^(behavior|break|case|catch|class|code|const|continue|default|else|elseIf|end(?!Function).*|enum|errors|extends|external|fields|functions|header|implements|infix|interface|messages|methods?|prefix|renaming|superclass|type|until|uses)$/;
  for (const keyword of keywords) {
    const count = elsewhere.test(keyword) ? 0 : 1;
    assert.equal(labels.filter((l) => l === keyword).length, count, keyword);
  }
  const first = complete(zoo, `|\n${text("Zoo.k")}`);
  assert.deepEqual(
    keywords.filter((keyword) => first.has(keyword)),
    ["code", "header"]
  );
  editor.close(zoo);
});

test("what is closest comes first", () => {
  const zoo = editor.open(path.join(FIXTURES, "Zoo.k"), "");
  const body = (code) => text("Zoo.k").replace("return sum", code);
  const first = (marked, count) =>
    [...complete(zoo, marked).values()]
      .sort((a, b) => (a.sortText < b.sortText ? -1 : 1))
      .slice(0, count)
      .map(({ label }) => label);
  assert.deepEqual(first(body("|"), 2), ["first", "sum"]);
  const open = "while true\n if true\n sum = 1\n |";
  assert.equal(first(body(`${open}\n endWhile`), 1)[0], "endIf");
  assert.equal(first(body(`${open}\n endIf`), 1)[0], "first");
  // The end of the outer one is there, but taken by the inner one.
  const nested = "if true\n   if true\n     sum = 1\n     |\n endIf";
  assert.equal(first(body(nested), 1)[0], "endIf");
  editor.close(zoo);
});

test("a closure in a loop cannot leave the loop", () => {
  const zoo = editor.open(path.join(FIXTURES, "Zoo.k"), "");
  const offers = (code) => {
    const items = complete(zoo, text("Zoo.k").replace("return sum", code));
    return ["break", "return"].filter((word) => items.has(word));
  };
  assert.deepEqual(offers("while true\n |\n endWhile"), ["break", "return"]);
  assert.deepEqual(
    offers("while true\n f = function ()\n |\n endFunction\n endWhile"),
    ["return"]
  );
  editor.close(zoo);
});

test("an empty file is offered all that it needs", () => {
  const { at } = onDisk({ "System.h": "header System endHeader" });
  for (const [name, expected] of [
    ["New.k", "code New\n\n\t$0\n\nendCode\n"],
    ["New.h", "header New\n\n\tuses System\n\n\t$0\n\nendHeader\n"],
    ["not-a-name.k", "code ${1:Name}\n\n\t$0\n\nendCode\n"],
  ]) {
    const document = editor.open(at(name), "");
    const items = [...complete(document, "-- mine\nco|").values()];
    assert.deepEqual(
      items.map(({ insertText }) => insertText.value),
      [expected]
    );
    editor.close(document);
  }
});

test("comments that have no end do not hold up completion", () => {
  const document = editor.open("Untitled-1", "", "kpl", "untitled");
  const start = performance.now();
  complete(document, `${"/* ".repeat(100000)}|`);
  assert.ok(performance.now() - start < 500);
  editor.close(document);
});

test("a type can start with a keyword as well", () => {
  const zoo = editor.open(path.join(FIXTURES, "Zoo.k"), "");
  const marked = text("Zoo.k").replace("(first: ptr", "(first: | ptr");
  const labels = [...complete(zoo, marked).keys()];
  for (const word of ["ptr", "array", "record", "function", "int", "Animal"]) {
    assert.ok(labels.includes(word), word);
  }
  assert.ok(!labels.includes("while"));
  editor.close(zoo);
});

test("a document is formatted with the settings, not with a guess", () => {
  const guess = { tabSize: 6, insertSpaces: true };
  const edits = (document) =>
    editor.providers["kpl format"].provideDocumentFormattingEdits(
      document,
      guess
    );
  const code = editor.open(
    path.join(os.tmpdir(), "T.k"),
    "code T\n  var x: int\n  function f ()\n\n    x=1\n  endFunction\nendCode\n"
  );
  editor.configure("editor.tabSize", 2);
  editor.configure("editor.insertSpaces", true);
  editor.configure("editor.indentSize", "tabSize");
  assert.deepEqual(
    edits(code).map(({ range: { start, end }, newText }) => [
      ...[start.line, start.character, end.line, end.character, newText],
    ]),
    [
      [4, 5, 4, 5, " "],
      [4, 6, 4, 6, " "],
    ]
  );
  const firstLevel = () => edits(code)[0].newText;
  editor.configure("editor.tabSize", "4");
  assert.equal(firstLevel(), "  ");
  editor.configure("editor.tabSize", 1e9);
  assert.equal(firstLevel().length, 98);
  editor.configure("editor.indentSize", 3);
  assert.equal(firstLevel(), " ");
  editor.configure("editor.insertSpaces", false);
  assert.equal(firstLevel(), "\t");
  const c = editor.open(path.join(os.tmpdir(), "util.h"), "int   x;\n");
  assert.deepEqual(edits(c), []);
  editor.close(c);
  editor.close(code);
});

test("Blitz assembly is formatted with the settings as well", () => {
  const source = editor.open(
    path.join(os.tmpdir(), "layout.s"),
    "\tnop\n  add  r1, r2,r3\n",
    "blitz-asm"
  );
  const edits = () =>
    editor.providers["blitz-asm format"]
      .provideDocumentFormattingEdits(source, {
        tabSize: 6,
        insertSpaces: true,
      })
      .map(({ range: { start, end }, newText }) => [
        ...[start.line, start.character, end.line, end.character, newText],
      ]);
  editor.configure("editor.indentSize", "tabSize");
  editor.configure("editor.tabSize", 8);
  editor.configure("editor.insertSpaces", false);
  for (const indentSize of ["tabSize", 4]) {
    editor.configure("editor.indentSize", indentSize);
    // The width of a tab is 8 in both cases.
    assert.deepEqual(edits(), [
      [1, 0, 1, 2, "\t"],
      [1, 5, 1, 7, "\t"],
      [1, 10, 1, 11, ""],
    ]);
  }
  editor.configure("editor.insertSpaces", true);
  assert.deepEqual(edits()[0], [0, 0, 0, 1, " ".repeat(4)]);
  editor.configure("editor.indentSize", "tabSize");
  assert.deepEqual(edits()[0], [0, 0, 0, 1, " ".repeat(8)]);
  editor.close(source);
});

test("a file on the screen at the start gets the indentation we set", () => {
  const editorOf = (languageId) => ({
    document: { languageId },
    options: { tabSize: 4, insertSpaces: true },
  });
  const editors = [editorOf("blitz-asm"), editorOf("plaintext")];
  const widths = () => editors.map(({ options }) => options.tabSize);
  editor.configure("editor.tabSize", 8);
  editor.configure("editor.insertSpaces", false);
  editor.configure("editor.detectIndentation", true);
  applyIndentation(editors, "blitz-asm");
  assert.deepEqual(widths(), [4, 4]);
  editor.configure("editor.detectIndentation", false);
  applyIndentation(editors, "blitz-asm");
  assert.deepEqual(widths(), [8, 4]);
  assert.equal(editors[0].options.insertSpaces, false);
});

const blitz = (file) =>
  (editor.collections["blitz-asm"].get(file) ?? []).map((d) => d.message);
const openBlitz = (name, content, scheme) =>
  editor.open(path.join(os.tmpdir(), name), content, "blitz-asm", scheme);
const NOP = "\t.text\n\tnop\n";

test("Blitz files are checked apart, each after a pause in typing", async () => {
  const [a, b] = [openBlitz("a.s", NOP), openBlitz("b.s", NOP)];
  await settle();
  assert.deepEqual([blitz("a.s"), blitz("b.s")], [[], []]);

  editor.edit(a, `${NOP}\tjmp\tfoo\n`);
  assert.deepEqual(blitz("a.s"), []);
  // Typing in one does not hold up the other.
  for (let i = 0; i < 4; i++) {
    await sleep(100);
    editor.edit(b, `${NOP}foo:\tjmp\tbar${i}\n`);
  }
  assert.match(blitz("a.s")[0], /^'foo' is not defined/);
  assert.deepEqual(blitz("b.s"), []);
  await settle();
  assert.match(blitz("b.s")[0], /^'bar3' is not defined/);

  const [{ range, severity }] = editor.collections["blitz-asm"].get("a.s");
  assert.deepEqual(
    [range.start.line, range.start.character, range.end.character, severity],
    [2, 5, 8, "Error"]
  );
  editor.close(a);
  assert.equal(blitz("a.s").length, 0);
  editor.close(b);
});

test("the errors of a Blitz file go with it, and do not come back", async () => {
  const document = openBlitz("a.s", "\tnop\n");
  await settle();
  assert.equal(blitz("a.s").length, 1);
  editor.edit(document, "\tnop 1\n");
  editor.setLanguage(document, "plaintext");
  assert.deepEqual(blitz("a.s"), []);
  await settle();
  assert.deepEqual(blitz("a.s"), []);
  editor.setLanguage(document, "blitz-asm");
  await settle();
  assert.equal(blitz("a.s").length, 1);
  editor.edit(document, "\tnop 2\n");
  editor.close(document);
  await settle();
  assert.deepEqual(blitz("a.s"), []);
});

test("Blitz text is checked before it is saved, but not in a diff", async () => {
  const untitled = openBlitz("Untitled-1", "\tnop\n", "untitled");
  const old = openBlitz("old.s", "\tnop\n", "git");
  await settle();
  assert.equal(blitz("Untitled-1").length, 1);
  assert.deepEqual(blitz("old.s"), []);
  editor.close(untitled);
  editor.close(old);
});

test("a byte order mark in a Blitz file is an error until it is saved", async () => {
  const { at, write } = onDisk({ "a.s": `\ufeff${NOP}` });
  const document = editor.open(at("a.s"), NOP, "blitz-asm");
  await settle();
  assert.equal(blitz("a.s").length, 1);
  assert.match(blitz("a.s")[0], /^This file starts with a byte order mark/);
  write("a.s", NOP);
  editor.save(document);
  await settle();
  assert.deepEqual(blitz("a.s"), []);
  editor.close(document);
});

test("a byte order mark that another program adds or removes counts", async () => {
  const { at, write } = onDisk({ "a.s": `\ufeff${NOP}` });
  const document = editor.open(at("a.s"), NOP, "blitz-asm");
  await settle();
  assert.equal(blitz("a.s").length, 1);
  write("a.s", `${NOP}\tret\n`);
  // What is on disk says nothing about unsaved text.
  editor.edit(document, `${NOP}\tnop\n`);
  await settle();
  assert.equal(blitz("a.s").length, 1);
  document.isDirty = false;
  editor.reload(document, `${NOP}\tret\n`);
  await settle();
  assert.deepEqual(blitz("a.s"), []);
  editor.close(document);
});

test("a line break that saving adds is only missing once it did not", async () => {
  editor.configure("files.insertFinalNewline", true);
  const document = openBlitz("a.s", NOP);
  editor.edit(document, `${NOP}\tret`);
  await settle();
  assert.deepEqual(blitz("a.s"), []);
  // Saved without it: neither the text nor the version changes.
  editor.save(document);
  await settle();
  assert.match(blitz("a.s")[0], /^Expected a line break/);
  editor.edit(document, `${NOP}\tjmp x\n\tret`);
  await settle();
  assert.deepEqual(
    blitz("a.s").map((message) => message.split("\n")[0]),
    ["'x' is not defined"]
  );
  editor.configure("files.insertFinalNewline", false);
  editor.edit(document, `${NOP}\tret`);
  await settle();
  assert.match(blitz("a.s")[0], /^Expected a line break/);
  editor.close(document);
});

test("the colors of a file follow its text and the headers it uses", async () => {
  const provider = editor.providers["kpl semanticTokens"];
  const { tokenTypes, tokenModifiers } = LEGEND;
  const colorOf = (document, name) => {
    const { data } = provider.provideDocumentSemanticTokens(document);
    const lines = document.text.split("\n");
    const [, , , type, modifiers] = data.find(
      ([line, character, length]) =>
        lines[line].slice(character, character + length) === name
    );
    const isSet = (_, bit) => (modifiers >> bit) & 1;
    return [tokenTypes[type], ...tokenModifiers.filter(isSet)].join(".");
  };
  // With characters that are longer in bytes than in the editor.
  const code = `-- \u00e9\u20ac\n${text("Zoo.k")}`;
  const zoo = editor.open(path.join(FIXTURES, "Zoo.k"), code);
  const header = editor.open(path.join(FIXTURES, "Zoo.h"), text("Zoo.h"));
  assert.equal(colorOf(zoo, "MAX_ANIMALS"), "variable.readonly");
  assert.equal(colorOf(zoo, "total"), "variable.declaration");
  await settle();

  let changes = 0;
  provider.onDidChangeSemanticTokens(() => changes++);
  const constant = "const\n    MAX_ANIMALS = 10";
  editor.edit(header, header.text.replace(constant, "enum MAX_ANIMALS = 10"));
  await settle();
  assert.ok(changes > 0);
  assert.equal(colorOf(zoo, "MAX_ANIMALS"), "enumMember.readonly");
  editor.close(header);
  editor.close(zoo);
});

test("the text of a hover is shown as it is, and can wrap", () => {
  const hover = (language, document, needle) => {
    const at = document.positionAt(document.text.indexOf(needle));
    return editor.providers[`${language} hover`].provideHover(document, at)
      .contents.value;
  };
  const comment = [
    ...["Not *bold*,   [r1]", " \tme@a.b", "2. <b>"],
    ...["(http://a.b/x_(y)?a&b-c).", "www.a.b/x-y"],
  ];
  const lines = (mark) => comment.map((line) => `${mark} ${line}\n`).join("");
  const a = openBlitz("a.s", `${lines("!")}x = 1\n`);
  const address = "http://a.b/x\\_\\(y\\)?a\\&b\\-c";
  const shown = [
    "Not \\*bold\\*,&nbsp;&nbsp; \\[r1\\]",
    ...["&nbsp;&nbsp;me\\@a.b", "2\\. \\<b\\>"],
    // In a plain address, the editor would show the escapes.
    `\\([${address}](<${address}>)\\).`,
    "[www.a.b/x\\-y](<http://www.a.b/x\\-y>)",
  ].join("\n\n");
  assert.ok(hover("blitz-asm", a, "x =").endsWith(shown));
  editor.close(a);
  const code = text("Zoo.k").replace(
    "function main",
    `${lines("--")}  function main`
  );
  const zoo = editor.open(path.join(FIXTURES, "Zoo.k"), code);
  assert.ok(hover("kpl", zoo, "main").endsWith(shown));
  editor.close(zoo);
});

test("the answers for a Blitz file are from that file, as it is now", () => {
  const a = openBlitz("a.s", NOP);
  const b = openBlitz("b.s", "main\t=\t5\n");
  editor.edit(a, "\t.text\n\tnop\nmain:\tjmp\tmain\n\t.wo\n");
  const ask = (kind, line, character) => {
    const provider = editor.providers[`blitz-asm ${kind}`];
    const method = Object.getOwnPropertyNames(
      Object.getPrototypeOf(provider)
    ).find((name) => name.startsWith("provide"));
    return provider[method](a, { line, character });
  };
  assert.match(
    ask("hover", 2, 10).contents.value,
    /main:\n```\n\*label in \.text, line 3\*/
  );
  const [{ uri, range }] = ask("definition", 2, 10);
  assert.equal(uri, a.uri);
  assert.deepEqual([range.start.line, range.start.character], [2, 0]);
  assert.deepEqual(
    ask("symbols").map(({ name }) => name),
    ["main"]
  );
  const labels = ask("completion", 3, 4).map(({ label }) => label);
  assert.ok(labels.includes(".word"));
  editor.close(a);
  editor.close(b);
});

/** The quick fixes at a piece of a document, and what each would change. */
function fixesAt(language, document, needle, within = 1) {
  const at = document.positionAt(document.text.indexOf(needle) + within);
  const provider = editor.providers[`${language} fixes`];
  const range = { start: at, end: at };
  return provider
    .provideCodeActions(document, range, { diagnostics: [] })
    .map((action) => {
      const { title, isPreferred, edit } = provider.resolveCodeAction(action);
      const edits = edit.edits.map(({ uri, range: r, newText, newEol }) => [
        path.basename(uri.fsPath),
        ...(newEol
          ? [newEol]
          : [r.start.line, r.start.character, r.end.character, newText]),
      ]);
      return { title, isPreferred, edits };
    });
}

test("a quick fix is for the text as it is, also in a header", () => {
  const code = text("Zoo.k").replace("sum + first", "/* \u00e9 */ smu + first");
  const zoo = editor.open(path.join(FIXTURES, "Zoo.k"), text("Zoo.k"));
  const header = editor.open(path.join(FIXTURES, "Zoo.h"), text("Zoo.h"));
  editor.edit(zoo, code);
  assert.deepEqual(fixesAt("kpl", zoo, "smu"), [
    {
      title: "Change to 'sum'",
      isPreferred: true,
      edits: [["Zoo.k", 21, 22, 25, "sum"]],
    },
  ]);
  editor.edit(header, `-- Not saved\n${text("Zoo.h")}`);
  editor.edit(zoo, text("Zoo.k").replace("method feed", "method play"));
  const [list] = fixesAt("kpl", zoo, "play");
  assert.equal(list.title, "Add 'play' to the class 'Animal'");
  const line = header.text.split("\n").findIndex((l) => /feed/.test(l));
  assert.deepEqual(list.edits, [["Zoo.h", line, 13, 13, "\n      play ()"]]);
  editor.close(header);
  editor.close(zoo);
});

test("one quick fix can be for all mistakes like it", () => {
  const code = text("Zoo.k").replace(/^( +legs = .*)$/gm, "$1;");
  const zoo = editor.open(path.join(FIXTURES, "Zoo.k"), code);
  const [one, all, ...more] = fixesAt("kpl", zoo, ";");
  assert.deepEqual([one.title, one.isPreferred], ["Remove ';'", true]);
  assert.equal(one.edits.length, 1);
  assert.equal(all.title, "Remove ';' everywhere in this file");
  assert.equal(all.edits.length, 3);
  assert.ok(!all.isPreferred);
  assert.deepEqual(more, []);

  // The text can change while the menu is open.
  const provider = editor.providers["kpl fixes"];
  const at = zoo.positionAt(zoo.text.indexOf(";"));
  const [, action] = provider.provideCodeActions(
    ...[zoo, { start: at, end: at }, { diagnostics: [] }]
  );
  editor.edit(zoo, `-- Above\n${code}`);
  assert.equal(provider.resolveCodeAction(action).edit, undefined);
  editor.close(zoo);
});

test("the quick fix for CRLF line ends leaves the text alone", () => {
  const code = text("Zoo.k").replace(/\n/g, "\r\n");
  const zoo = editor.open(path.join(FIXTURES, "Zoo.k"), code);
  const [{ title, edits }] = fixesAt("kpl", zoo, "code");
  assert.equal(title, "Change the line ends to LF");
  assert.deepEqual(edits, [["Zoo.k", "LF"]]);
  editor.close(zoo);
});

test("there is no quick fix for what saving the file will do", () => {
  const document = openBlitz("a.s", NOP);
  const titles = () =>
    fixesAt("blitz-asm", document, "ret", 3).map(({ title }) => title);
  editor.edit(document, `${NOP}\tret`);
  assert.deepEqual(titles(), ["Add a line break at the end"]);
  editor.configure("files.insertFinalNewline", true);
  assert.deepEqual(titles(), []);
  editor.configure("files.insertFinalNewline", false);
  editor.close(document);
});

test("names are found in files that are not open, and in unsaved text", async () => {
  const { at } = onDisk({
    "Lib.h": "header Lib\n  functions\n    add (i: int)\nendHeader\n",
    "Lib.k": "code Lib\n  function add (i: int)\n    endFunction\nendCode\n",
    // No package that is open uses this one.
    "App.h": "header App\n  uses Lib\nendHeader\n",
    "App.k":
      "code App\n  function f ()\n      add (1)\n    endFunction\nendCode\n",
    "Run.s": "\t.text\n\t.import\t_P_Lib_add\nx:\tjmp\tx\n\tcall\t_P_Lib_add\n",
  });
  const lib = editor.open(at("Lib.h"), fs.readFileSync(at("Lib.h"), "utf8"));
  const run = editor.open(at("Run.s"), "", "blitz-asm");
  // One line lower than on disk, and still without the import.
  editor.edit(run, "\n\t.text\nx:\tjmp\tx\n");
  const position = lib.positionAt(lib.text.indexOf("add"));
  const names = editor.providers["kpl references"];
  const found = async (includeDeclaration) => {
    const context = { includeDeclaration };
    const list = await names.provideReferences(lib, position, context);
    return list
      .map(({ uri, range }) => [uri.fsPath, range.start.line])
      .map(([file, line]) => `${path.basename(file)}:${line + 1}`)
      .sort();
  };
  assert.deepEqual(await found(true), ["App.k:3", "Lib.h:3", "Lib.k:2"]);
  assert.deepEqual(await found(false), ["App.k:3"]);
  editor.edit(run, "\n\t.text\n\t.import\t_P_Lib_add\nx:\tcall\t_P_Lib_add\n");
  assert.deepEqual(await found(false), ["App.k:3", "Run.s:3", "Run.s:4"]);

  const rename = editor.providers["blitz-asm rename"];
  const { range, placeholder } = await rename.prepareRename(run, {
    ...{ line: 2, character: 12 },
  });
  assert.equal(placeholder, "add");
  assert.deepEqual([range.start.character, range.end.character], [16, 19]);
  const { edits } = await rename.provideRenameEdits(run, range.start, "sum");
  assert.equal(edits.length, 5);
  await assert.rejects(rename.provideRenameEdits(run, range.start, "f"), {
    message: /There already is a function 'f' in App\.k, line 2/,
  });

  const marked = (language, document, at) =>
    editor.providers[`${language} highlights`]
      .provideDocumentHighlights(document, at)
      ?.map((h) => h.range.start.line);
  assert.deepEqual(marked("blitz-asm", run, range.start), [2, 3]);
  const app = editor.open(at("App.k"), fs.readFileSync(at("App.k"), "utf8"));
  const on = (text) => app.positionAt(app.text.indexOf(text));
  assert.deepEqual(marked("kpl", app, on("add")), [2]);
  // The word "function" is a part of a block, and "code" of nothing.
  assert.deepEqual(marked("kpl", app, on("function")), [1, 3]);
  assert.equal(marked("kpl", app, on("code")), undefined);
  editor.close(app);
  [lib, run].forEach((document) => editor.close(document));
});
