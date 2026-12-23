const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");
const { sleep } = require("./clock");
const { createStub } = require("./vscodeStub");

const editor = createStub();
const { activate } = require("../out/extension");

const subscriptions = [];
const workspaceState = { get: (_, fallback) => fallback, async update() {} };
activate({ subscriptions, workspaceState });
test.after(() => subscriptions.forEach((s) => s?.dispose()));

const FILES = {
  makefile: `os: Runtime.o Main.o List.o
	lddd Runtime.o Main.o List.o -o os
Main.s: Main.k
	kpl Main
List.s: List.k
	kpl List
`,
  "Runtime.s": `	.text
	.import	_mainEntry
	.import	_P_List_Add
	.export	Halt
_entry:	call	_mainEntry
	call	_P_List_Add
Halt:	debug
Spin:	jmp	Spin
`,
  "Main.h": `header Main
  uses List
  functions
    main ()
endHeader
`,
  "Main.k": `code Main
  function main ()
      Halt ()
      Add (1)
    endFunction
endCode
`,
  "List.h": `header List
  functions
    external Halt ()
    Add (i: int)
endHeader
`,
  "List.k": `code List
  function Hidden ()
    endFunction
  function Add (i: int)
      Hidden ()
    endFunction
endCode
`,
};

/** Opens a file of the program, with changes to some; undefined removes one. */
async function openIn(changes, name = "Main.k") {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "kpl-link-test-"));
  test.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  for (const [file, text] of Object.entries({ ...FILES, ...changes })) {
    if (text !== undefined) {
      fs.writeFileSync(path.join(directory, file), text);
    }
  }
  const file = path.join(directory, name);
  const language = name.endsWith(".s") ? "blitz-asm" : "kpl";
  return editor.open(file, fs.readFileSync(file, "utf8"), language);
}

/** Each as "file:line: message", without the hint, or with it. */
async function problems(changes, withHint = false) {
  const document = await openIn(changes);
  await sleep(600);
  const found = [...editor.collections["blitz-link"]].flatMap(([file, list]) =>
    list.map(({ range, message }) => {
      const [first, hint = ""] = message.split("\n");
      const text = withHint ? hint : first;
      return `${file}:${range.start.line + 1}: ${text}`;
    })
  );
  editor.close(document);
  await sleep(600);
  assert.equal(editor.collections["blitz-link"].size, 0);
  return found;
}

const changed = (file, from, to) => {
  assert.ok(FILES[file].includes(from));
  return { [file]: FILES[file].replace(from, to) };
};

test("what the linker would not find is a warning", async () => {
  assert.deepEqual(await problems({}), []);
  const notExported = changed("Runtime.s", "\t.export\tHalt\n", "");
  const message = "No file that is linked into 'os' exports";
  assert.deepEqual(await problems(notExported), [
    `List.h:3: ${message} 'Halt'`,
  ]);
  assert.deepEqual(await problems(notExported, true), [
    "List.h:3: Runtime.s defines it, but does not have '.export Halt'",
  ]);
  const renamed = changed("List.h", "    Add (i", "    AddTo (i");
  assert.deepEqual(await problems(renamed), [
    `Runtime.s:3: ${message} '_P_List_Add'`,
  ]);
  const plain = {
    "Runtime.s": FILES["Runtime.s"].replaceAll("_P_List_Add", "Add"),
  };
  assert.deepEqual(await problems(plain, true), [
    "Runtime.s:3: In assembly, the name of what KPL declares is '_P_List_Add'",
  ]);
});

test("a package that is used has to be linked", async () => {
  const makefile = FILES.makefile.replaceAll(" List.o", "");
  const text = FILES["Runtime.s"].replaceAll("_P_List_Add", "_mainEntry");
  assert.deepEqual(await problems({ makefile, "Runtime.s": text }), [
    "Main.h:2: Package 'List' is not linked into 'os'",
  ]);
});

test("a name is only exported once", async () => {
  const makefile = FILES.makefile.replaceAll(" List.o", " List.o More.o");
  const more = "\t.text\n\t.export\tHalt\nHalt:\tret\n";
  assert.deepEqual(await problems({ makefile, "More.s": more }), [
    "More.s:3: 'Halt' is also exported by Runtime.s, and both are linked into 'os'",
  ]);
});

test("an assembly file is told of a name of KPL, whichever is linked first", async () => {
  const more = "\t.text\n\t.export\t_P_List_Add\n_P_List_Add:\tret\n";
  const runtime = changed("Runtime.s", "\t.import\t_P_List_Add\n", "");
  for (const makefile of [
    FILES.makefile.replaceAll(" List.o", " List.o More.o"),
    FILES.makefile.replaceAll(" List.o", " More.o List.o"),
  ]) {
    assert.deepEqual(await problems({ ...runtime, makefile, "More.s": more }), [
      "More.s:3: '_P_List_Add' is also exported by List.h, and both are linked into 'os'",
    ]);
  }
});

test("text that keeps coming in a log does not put the check off", async () => {
  const runtime = changed("Runtime.s", "\t.export\tHalt\n", "");
  const document = await openIn(runtime);
  const log = editor.open("log", "", "log", "output");
  for (let i = 0; i < 4; i++) {
    await sleep(300);
    editor.edit(log, `${i}`);
  }
  assert.equal(editor.collections["blitz-link"].size, 1);
  editor.close(log);
  editor.close(document);
  await sleep(600);
});

test("there is no warning if it is not certain", async () => {
  const notExported = changed("Runtime.s", "\t.export\tHalt\n", "");
  const withMakefile = (makefile) => problems({ ...notExported, makefile });
  assert.deepEqual(await withMakefile(undefined), []);
  // Something that has no source here.
  const more = FILES.makefile.replaceAll(" List.o", " List.o More.o");
  assert.deepEqual(await withMakefile(more), []);
  const byHand = FILES.makefile.replaceAll("List.s: List.k\n\tkpl List\n", "");
  assert.equal((await withMakefile(byHand)).length, 1);
  assert.deepEqual(await withMakefile(`${byHand}List.s:\n\tcp x List.s\n`), []);
  // The line that exports it is not finished.
  const typing = changed("Runtime.s", ".export\tHalt", ".exprt\tHalt");
  assert.deepEqual(await problems(typing), []);
  const header = changed("List.h", "    Add (i:", "    Add i:");
  assert.deepEqual(await problems(header), []);
});

/** Where "Go to Definition" leads from a piece of a file, as "file:line". */
async function definitions(name, piece, changes) {
  const document = await openIn(changes, name);
  const kind = name.endsWith(".s") ? "blitz-asm" : "kpl";
  const position = document.positionAt(document.text.indexOf(piece) + 1);
  const found = editor.providers[`${kind} definition`].provideDefinition(
    document,
    position
  );
  editor.close(document);
  return found.map(
    ({ uri, range }) => `${path.basename(uri.fsPath)}:${range.start.line + 1}`
  );
}

test("definitions are found across KPL and assembly", async () => {
  for (const changes of [{}, { makefile: undefined }]) {
    const at = (name, piece) => definitions(name, piece, changes);
    assert.deepEqual(await at("Runtime.s", "_P_List_Add"), ["List.k:4"]);
    assert.deepEqual(await at("Runtime.s", "_mainEntry"), ["Main.k:2"]);
    assert.deepEqual(await at("Main.k", "Halt"), ["Runtime.s:7"]);
    assert.deepEqual(await at("List.h", "Halt"), ["Runtime.s:7"]);
    assert.deepEqual(await at("Runtime.s", "Halt:"), ["List.h:3"]);
    // Within a file it is as before.
    assert.deepEqual(await at("Runtime.s", "Halt\n"), ["Runtime.s:7"]);
    assert.deepEqual(await at("Runtime.s", "Spin:"), ["Runtime.s:8"]);
    assert.deepEqual(await at("Main.k", "Add"), ["List.h:4"]);
  }
});

/** What completion offers at a "|" in one of the files, by name. */
async function offers(name, marked, changes) {
  const document = await openIn(changes, name);
  editor.edit(document, marked.replace("|", ""));
  const kind = name.endsWith(".s") ? "blitz-asm" : "kpl";
  const items = editor.providers[`${kind} completion`].provideCompletionItems(
    ...[document, document.positionAt(marked.indexOf("|"))],
    ...[undefined, { triggerCharacter: undefined }]
  );
  editor.close(document);
  return new Map(items.map((item) => [item.label, item]));
}

// Neither is in the makefile, and the compiler makes one of them.
const NOT_LINKED = {
  "Other.s": "\t.export\tother\n\t.text\nother:\tret\n",
  "Main.s": "\t.export\tmade\n\t.text\nmade:\tret\n",
};

test("'.import' offers what the linked files export", async () => {
  const marked = `\t.text
\t.import\tprint
\t.import\t|
Halt:\tcall\tsoon
\tcall\t_mainEntry
`;
  const linked = await offers("Runtime.s", marked, NOT_LINKED);
  // What this file uses, and then the rest; not what it has already.
  const names = ["soon", "_mainEntry", "main", "_P_List_Add"];
  assert.deepEqual([...linked.keys()], names);
  assert.equal(linked.get("_P_List_Add").detail, "function Add (i: int)");
  const nextToIt = { ...NOT_LINKED, makefile: undefined };
  const all = await offers("Runtime.s", marked, nextToIt);
  assert.deepEqual(new Set(all.keys()), new Set([...names, "other"]));
});

test("'external' offers the routines that no header declares", async () => {
  const runtime = `\t.text
\t.export\tHalt
\t.export\tplus
\t.export\tswap
\t.export\tspin
\t.export\t_heapAlloc
\t.export\tfree
Halt:\tret
! ----- plus -----
! external plus (a: int,
!               b: int) returns int
! The result (r1) is the sum.
plus:\tret
! It makes the plus (above) and swap (below) work.
swap:\tret
spin:\tret
_heapAlloc:\tret
free:\tret
`;
  const changes = { ...NOT_LINKED, "Runtime.s": runtime };
  const header = (line) =>
    `header Main\n  uses List\n  functions\n    ${line}\n    main ()\nendHeader\n`;
  const inserted = async (line) =>
    [...(await offers("Main.h", header(line), changes))].map(
      ([label, { insertText }]) => [label, insertText?.value ?? insertText]
    );
  const routines = [
    ["plus", "plus (a: int, b: int) returns int"],
    ["swap", "swap ($1)"],
    ["spin", "spin ($1)"],
  ];
  // KPL has no names like the other two.
  assert.deepEqual(await inserted("external |"), routines);
  // The name at the cursor is not declared before it is finished.
  assert.deepEqual(await inserted("external plus|"), routines);
  assert.deepEqual(await inserted("external plus| (x: int)"), [
    ["plus", undefined],
    ["swap", undefined],
    ["spin", undefined],
  ]);
  assert.deepEqual(
    await inserted("external swap ()\n    external |"),
    routines.filter(([name]) => name !== "swap")
  );
});

test("an import is a sure fix once a linked file exports the name", async () => {
  const text = `\t.text\n_entry:\tcall\t_P_List_Ad\n_P_List_Af:\tret\n`;
  const document = await openIn({ "Runtime.s": text }, "Runtime.s");
  const directory = path.dirname(document.uri.fsPath);
  const at = document.positionAt(text.indexOf("_P_List_Ad") + 1);
  const titles = () =>
    editor.providers["blitz-asm fixes"]
      .provideCodeActions(...[document, { start: at, end: at }], {
        diagnostics: [],
      })
      .map(({ title, isPreferred }) => `${title}${isPreferred ? "!" : ""}`);
  const guesses = ["Change to '_P_List_Af'!"];
  assert.deepEqual(titles(), guesses);
  // The fixes follow the other files, though nothing changes in this one.
  const list = editor.open(path.join(directory, "List.h"), FILES["List.h"]);
  editor.edit(list, FILES["List.h"].replace("Add (", "Ad ("));
  assert.deepEqual(titles(), ["Add '.import _P_List_Ad'!"]);
  editor.close(list);
  assert.deepEqual(titles(), guesses);
  // A file that only happens to be next to it says nothing for certain.
  fs.writeFileSync(
    path.join(directory, "Other.s"),
    "\t.export\t_P_List_Ad\n\t.text\n_P_List_Ad:\tret\n"
  );
  fs.rmSync(path.join(directory, "makefile"));
  assert.deepEqual(titles(), guesses);
  editor.close(document);
});

test("the errors of the assembler and the linker are links", async () => {
  const provider = editor.providers["terminal links"];
  const document = await openIn(changed("Runtime.s", "debug", "debugg"));
  const follow = async (line) => {
    const terminal = { creationOptions: {} };
    const [link] = await provider.provideTerminalLinks({ line, terminal });
    editor.shown.length = 0;
    await provider.handleTerminalLink(link);
    const text = line.slice(link.startIndex, link.startIndex + link.length);
    return [text, ...editor.shown];
  };
  assert.deepEqual(
    await follow("Error on line 7: Invalid or missing op-code"),
    ["Error on line 7", "Runtime.s:7"]
  );
  const [, gone] = await follow("Error on line 6: Expecting comma");
  assert.match(gone, /^Could not find/);
  const imported = (name, file) =>
    follow(
      `BLITZ Linker Error: The symbol "${name}" is imported in file ` +
        `"${file}.o", but is not exported from any file.`
    );
  assert.deepEqual((await imported("Halt", "Main"))[1], "List.h:3");
  assert.deepEqual(
    (await imported("_P_List_Add", "Runtime"))[1],
    "Runtime.s:3"
  );
  assert.deepEqual((await imported("_P_List_Add", "Main"))[1], "Main.h:2");
  assert.deepEqual(
    await follow("     (File = Runtime.o, source line number = 6)"),
    ["(File = Runtime.o, source line number = 6)", "Runtime.s:6"]
  );
  const terminal = { creationOptions: {} };
  const line = "make: *** [os] Error 1";
  const links = await provider.provideTerminalLinks({ line, terminal });
  assert.deepEqual(links, []);
  editor.close(document);
});

test(
  "places are links if the editor would look in another directory",
  { skip: process.platform !== "linux" && "It has no /proc" },
  async () => {
    const provider = editor.providers["terminal links"];
    const before = process.cwd();
    const { uri } = await openIn({});
    const directory = path.dirname(uri.fsPath);
    const linksIn = async (line, cwd) => {
      // This process stands in for the shell.
      const terminal = { creationOptions: { cwd }, processId: process.pid };
      const links = await provider.provideTerminalLinks({ line, terminal });
      editor.shown.length = 0;
      for (const link of links) {
        await provider.handleTerminalLink(link);
      }
      return links.map(({ startIndex, length }, i) => [
        line.slice(startIndex, startIndex + length),
        editor.shown[i],
      ]);
    };
    process.chdir(directory);
    try {
      const frame = `   ${"main".padEnd(27)} 00FFFEF8    Main.k, line 4`;
      for (const [line, ...expected] of [
        [frame, "Main.k, line 4", "Main.k:4"],
        [
          "   a_name_longer_than_the_column 00FFFEF8    List.k, line 5",
          ...["List.k, line 5", "List.k:5"],
        ],
        [
          "About to execute SEND      in main (Main.k, line 3)  time = 9",
          ...["Main.k, line 3", "Main.k:3"],
        ],
        [
          "   Location at time of THROW = Main.k:4",
          ...["Main.k:4", "Main.k:4"],
        ],
        ["List.k:2: *****  ERROR at 'x': Bad", "List.k:2", "List.k:2"],
      ]) {
        assert.deepEqual(await linksIn(line, before), [expected], line);
      }
      // The editor itself finds these.
      assert.deepEqual(await linksIn(frame, directory), []);
      for (const line of [
        frame.replace("Main.k", "Gone.k"),
        "see Main.k, line 4",
        "Runtime.s:4: Error: no such instruction",
      ]) {
        assert.deepEqual(await linksIn(line, before), [], line);
      }
    } finally {
      process.chdir(before);
    }
  }
);
