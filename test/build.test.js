const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");
const { contributes } = require("../package.json");
const { createStub } = require("./vscodeStub");

const editor = createStub();
const { MakeTaskProvider } = require("../out/providers/makeTasks");
const { ProgramRunner } = require("../out/providers/programRunner");

/** What a problem matcher finds, as VS Code goes about it. */
function match(name, output) {
  const matcher = contributes.problemMatchers.find((m) => m.name === name);
  const patterns = [matcher.pattern].flat();
  const lines = output.split("\n");
  const found = [];
  for (let start = 0; start < lines.length; start++) {
    let problem = {};
    let at = start;
    for (const { regexp, loop, ...groups } of patterns) {
      let isFirst = true;
      while (isFirst || loop) {
        const groupsFound = new RegExp(regexp).exec(lines[at] ?? "");
        if (!groupsFound) {
          break;
        }
        for (const [key, group] of Object.entries(groups)) {
          problem = { ...problem, [key]: groupsFound[group] };
        }
        if (loop) {
          found.push(Object.values(problem).join(" | "));
        }
        isFirst = false;
        at++;
      }
      if (isFirst) {
        problem = undefined;
        break;
      }
    }
    if (problem && !patterns.at(-1).loop) {
      const { file, line, message } = problem;
      found.push([file, line, message].join(" | "));
    }
  }
  return found;
}

test("the output of the tools is found, each error once", () => {
  const output = `asm Runtime.s
kpl List -unsafe
List.k:124: *****  ERROR at 'frist': This variable name is undefined
List.k:124:              The expected type is: int
List.h:9: *****  SYNTAX ERROR at endHeader: Expecting ')'
Lost.h:0: *****  LEXICAL ERROR: File could not be opened for reading
List.k:200: *****  SYNTAX ERROR: Unexpected EOF... aborting

**********  3 errors detected!  **********
make: *** [makefile:166: List.s] Error 1
asm -o Switch.o Switch.s
Error on line 62: Invalid op-code or missing colon after label
Warning on line 70: Instruction not on aligned address
2 errors were detected!
make: *** [makefile:157: Switch.o] Error 1
lddd Runtime.o Switch.o -o os
BLITZ Linker Error: The symbol "A" is imported in file "Switch.o", but is not exported from any file.
BLITZ Linker Error: The symbol "B" is imported in file "Switch.o", but is not exported from any file.
BLITZ Linker: 2 errors were detected!
make: *** [makefile:196: os] Error 1
lddd Switch.o -o os
BLITZ Linker Error: No input file contains "_entry"
make: *** [makefile:196: os] Error 1
makefile:12: *** missing separator.  Stop.`;
  assert.deepEqual(match("kpl", output), [
    "List.k | 124 | 'frist': This variable name is undefined",
    "List.h | 9 | endHeader: Expecting ')'",
    "Lost.h | 0 | File could not be opened for reading",
    "List.k | 200 | Unexpected EOF... aborting",
  ]);
  assert.deepEqual(match("blitz-asm", output), [
    "Switch.s | Error | 62 | Invalid op-code or missing colon after label",
    "Switch.s | Warning | 70 | Instruction not on aligned address",
  ]);
  assert.deepEqual(match("lddd", output), [
    'makefile | 196 | No input file contains "_entry"',
  ]);
  assert.deepEqual(match("lddd-symbol", output), [
    'makefile | 196 | The symbol "B" is imported in file "Switch.o", but is not exported from any file.',
  ]);
  assert.deepEqual(match("blitz-makefile", output), [
    "makefile | 12 | missing separator",
  ]);
});

const MAKEFILE = `all: Echo Hello

Echo: Echo.o
	lddd Echo.o -o Echo
Hello: Hello.o
	lddd Hello.o Lib.o -o Hello
%.o: %.s
	asm $<
clean:
	rm -f *.o
`;

function directoryWith(files) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "kpl-build-test-"));
  test.after(() => fs.rmSync(directory, { recursive: true }));
  for (const [name, text] of Object.entries(files)) {
    fs.writeFileSync(path.join(directory, name), text);
  }
  return directory;
}

function open(directory, name) {
  const document = editor.open(path.join(directory, name), "", "blitz-asm");
  editor.window.activeTextEditor = { document };
  return document;
}

test("the targets of the makefile next to the file are tasks", () => {
  const provider = new MakeTaskProvider();
  const directory = directoryWith({ makefile: MAKEFILE });
  open(directory, "Echo.s");
  const tasks = provider.provideTasks();
  assert.deepEqual(
    tasks.map(({ name, group }) => [name, group]),
    [
      ["all", "Build"],
      ["Echo", undefined],
      ["Hello", undefined],
      ["clean", "Clean"],
    ]
  );
  assert.equal(tasks[1].execution.options.cwd, directory);

  open(directoryWith({ makefile: "all: a.o\n\tcc a.o\n" }), "a.s");
  assert.deepEqual(provider.provideTasks(), []);

  const inTasksJson = {
    definition: { type: "blitz-make", target: "os", directory: "p2" },
    scope: { uri: { fsPath: "/work" } },
  };
  const { definition, execution } = provider.resolveTask(inTasksJson);
  assert.equal(definition, inTasksJson.definition);
  assert.equal(execution.options.cwd, path.resolve("/work/p2"));
});

test("problems are filed where the task runs, not next to the open file", () => {
  const registration = MakeTaskProvider.register();
  const root = directoryWith({ makefile: MAKEFILE });
  const at = (name) => path.join(root, name);
  editor.workspaceFolders.push(root);
  const directoryOf = editor.commands["kpl-linter.taskDirectory"];
  open(at("docs"), "Other.s");
  const [task] = new MakeTaskProvider().provideTasks();
  open(at("p1"), "Other.s");
  assert.equal(
    directoryOf([root, ...Object.values(task.execution.options.env)]),
    root
  );

  const tasks = (...all) => editor.configure("tasks.tasks", all);
  const inP2 = {
    options: { cwd: "${workspaceFolder}/p2" },
    problemMatcher: ["$tsc", "$kpl"],
  };
  const elsewhere = { options: { cwd: "/tmp" }, problemMatcher: "$tsc" };
  const base = { base: "$blitz-asm" };
  tasks(elsewhere, inP2);
  assert.equal(directoryOf([root]), at("p2"));
  tasks({ options: { cwd: "p3" }, problemMatcher: base });
  assert.equal(directoryOf([root]), at("p3"));
  tasks({ options: { cwd: "${fileDirname}/.." }, problemMatcher: "$lddd" });
  assert.equal(directoryOf([root]), root);
  // One that says itself where its files are has no need to ask.
  const located = { ...base, fileLocation: ["relative", "/x"] };
  tasks({ options: { cwd: "/x" }, problemMatcher: located }, inP2);
  assert.equal(directoryOf([root]), at("p2"));
  tasks(inP2, { options: { cwd: at("p1") }, problemMatcher: "$kpl" });
  assert.equal(directoryOf([root]), at("p1"));
  tasks({ problemMatcher: null }, { problemMatcher: "$kpl" });
  // Where "make -C ${fileDirname}" goes, and "make -C p2" as well if only that
  // has a makefile.
  assert.equal(directoryOf([root, at("p1")]), at("p1"));
  assert.equal(directoryOf([root]), root);
  fs.mkdirSync(at("p1"));
  fs.renameSync(at("makefile"), at("p1/makefile"));
  assert.equal(directoryOf([root]), at("p1"));
  editor.window.activeTextEditor = undefined;
  assert.equal(directoryOf([root]), root);

  editor.configure("tasks.tasks", undefined);
  editor.workspaceFolders.pop();
  registration.dispose();
});

const stored = new Map();
const runner = new ProgramRunner({
  get: (key, fallback) => stored.get(key) ?? fallback,
  update: async (key, value) => stored.set(key, value),
});
test.after(() => runner.dispose());

/** What runs, and what is shown. */
async function run(directory, file, command = "run") {
  editor.ran.length = editor.shown.length = 0;
  await editor.commands[`kpl-linter.${command}`](open(directory, file).uri);
  return { ran: [...editor.ran], shown: [...editor.shown] };
}

test("the button builds and starts the program of the file", async () => {
  const directory = directoryWith({ makefile: MAKEFILE });
  assert.deepEqual(await run(directory, "Echo.s"), {
    ran: ["make Echo", "blitz -g Echo"],
    shown: [],
  });
  // It is a part of neither, so the answer counts for the directory.
  const asked = [["Echo", "Hello"]];
  const hello = ["make Hello", "blitz -g Hello"];
  assert.deepEqual(await run(directory, "Other.s"), { ran: [], shown: asked });
  editor.answers.push("Hello");
  assert.deepEqual(await run(directory, "Other.s"), {
    ran: hello,
    shown: asked,
  });
  assert.deepEqual(await run(directory, "Other.s"), { ran: hello, shown: [] });
  assert.equal((await run(directory, "Echo.s")).ran[0], "make Echo");
  editor.answers.push("Echo");
  assert.deepEqual(await run(directory, "Other.s", "runOther"), {
    ran: ["make Echo", "blitz -g Echo"],
    shown: asked,
  });
});

test("the simulated disk is made as well, if the makefile can", async () => {
  const kernel = `os:\n\tlddd Runtime.o -o os\n`;
  const directory = directoryWith({
    makefile: `${kernel}DISK: My\n\tdiskUtil -a My My\nMy:\n\tlddd My.o -o My\n`,
  });
  editor.configure("kpl-linter.blitzOptions", "-g  -wait");
  // Also from a file that is a part of a program on that disk.
  assert.deepEqual((await run(directory, "My.k")).ran, [
    "make os DISK",
    "blitz -g -wait os",
  ]);
  editor.configure("kpl-linter.blitzOptions", undefined);
});

test("nothing is started if something is missing", async () => {
  const directory = directoryWith({ makefile: MAKEFILE });
  editor.exitCodes.push(2);
  assert.deepEqual(await run(directory, "Echo.s"), {
    ran: ["make Echo"],
    shown: [],
  });
  editor.exitCodes.push(127);
  let { ran, shown } = await run(directory, "Echo.s");
  assert.deepEqual(ran, ["make Echo"]);
  assert.match(shown[0], /'make'/);
  editor.exitCodes.push(0, 127);
  ({ shown } = await run(directory, "Echo.s"));
  assert.match(shown[0], /'blitz'/);
  ({ ran, shown } = await run(directoryWith({}), "Echo.s"));
  assert.deepEqual(ran, []);
  assert.match(shown[0], /no makefile next to Echo\.s/);

  editor.workspace.isTrusted = false;
  ({ ran } = await run(directory, "Echo.s"));
  assert.deepEqual(ran, []);
  editor.workspace.isTrusted = true;
});

test("a second press while the first has yet to start something is ignored", async () => {
  const directory = directoryWith({ makefile: MAKEFILE });
  const { uri } = open(directory, "Echo.s");
  editor.ran.length = 0;
  const press = () => editor.commands["kpl-linter.run"](uri);
  await Promise.all([press(), press()]);
  assert.deepEqual(editor.ran, ["make Echo", "blitz -g Echo"]);
});

test("an emulator that still runs is stopped first", async () => {
  const directory = directoryWith({ makefile: MAKEFILE });
  editor.exitCodes.push(0, "runs on");
  const { uri } = open(directory, "Echo.s");
  const first = editor.commands["kpl-linter.run"](uri);
  while (editor.exitCodes.length) {
    await new Promise(setImmediate);
  }
  const { ran } = await run(directory, "Hello.s");
  assert.deepEqual(ran, ["make Hello", "blitz -g Hello"]);
  await first;
});
