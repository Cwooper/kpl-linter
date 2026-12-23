const assert = require("node:assert/strict");
const test = require("node:test");
const {
  isForBlitz,
  programsOf,
  programsToStart,
  rulesOf,
  sourceOf,
} = require("../out/parsers/shared/makefile");

test("words are taken apart as the shell does it", () => {
  const commandsOf = (line) => rulesOf(`all:\n\t${line}\n`)[0].commands;
  assert.deepEqual(commandsOf(`-lddd "A.o" B' 'C.o -o my\\ os"" # "x"`), [
    ["lddd", "A.o", "B C.o", "-o", "my os"],
  ]);
  assert.deepEqual(commandsOf(`echo "a; # \\"b\\"" 'c && d'|cat; echo e`), [
    ["echo", 'a; # "b"', "c && d"],
    ["cat"],
    ["echo", "e"],
  ]);
  assert.deepEqual(commandsOf(`echo it's; ls`), [["echo", "it's"], ["ls"]]);
});

test("rules are read with their variables, and what make adds", () => {
  const rules = rulesOf(
    [
      "OBJS = Main.o \\",
      "  Switch.o",
      "os DISK2: $(OBJS) # all",
      "\t@lddd $^ -o $@ && echo done",
      "\t# not a command",
      "KPL := kpl",
      "Main.s: Main.k Main.h",
      "",
      "\t-$(KPL) Main -unsafe",
      "  lddd not.o",
    ].join("\n")
  );
  const objects = ["Main.o", "Switch.o"];
  assert.deepEqual(rules, [
    ...["os", "DISK2"].map((target) => ({
      target,
      prerequisites: objects,
      commands: [
        ["lddd", ...objects, "-o", target],
        ["echo", "done"],
      ],
    })),
    {
      target: "Main.s",
      prerequisites: ["Main.k", "Main.h"],
      commands: [["kpl", "Main", "-unsafe"]],
    },
  ]);
});

test("the objects of a program are only known if make has no say", () => {
  const objects = (makefile) => programsOf(makefile).map((p) => p.objects);
  const link = "os: A.o\n\tlddd -p 8192 -l A.o ../B.o -a 0 -o os\n";
  assert.deepEqual(objects(link), [["A.o", "../B.o"]]);
  assert.deepEqual(objects("os:\n\tlddd A.o"), [["A.o"]]);
  assert.equal(programsOf("os:\n\tlddd A.o")[0].file, "a.out");
  for (const makefile of [
    "os:\n\tlddd *.o -o os",
    "os:\n\tlddd $(wildcard *.o) -o os",
    "os:\n\tlddd $(OBJS) -o os",
    `ifdef DEBUG\n${link}endif`,
    `-include more.mk\n${link}`,
  ]) {
    assert.deepEqual(objects(makefile), [undefined], makefile);
  }
  assert.deepEqual(objects("%: %.o\n\tlddd $< -o $@"), []);
});

test("an object is made from the source of the same name, or unknown", () => {
  const source = (makefile) => sourceOf("A.o", rulesOf(makefile));
  assert.deepEqual(source(""), { name: "A", isPackage: undefined });
  assert.deepEqual(source("A.o: A.s\n\tasm -o A.o A.s\nA.s: A.k\n\tkpl A"), {
    name: "A",
    isPackage: true,
  });
  assert.equal(source("A.o: B.s\n\tasm B.s -o A.o"), undefined);
  assert.equal(source("A.s: A.m4\n\tm4 A.m4"), undefined);
});

test("programs for the kernel are not started by themselves", () => {
  const os = "os: Runtime.o\n\tlddd Runtime.o Main.o -o os\n";
  const user = "My: My.o\n\tlddd UserRuntime.o My.o -o My\n";
  const other = "sh: sh.o\n\tlddd sh.o -o sh\n";
  const start = (...parts) =>
    programsToStart(parts.join("")).map(({ file }) => file);
  assert.deepEqual(start(os, user, other), ["os", "sh"]);
  // These are on the simulated disk.
  assert.deepEqual(start(os, user, other, "DISK: sh\n\tdiskUtil -i"), ["os"]);
  assert.deepEqual(start(os, other, "DISK:\n\tdiskUtil -a sh sh"), ["os"]);
});

test("a makefile is for Blitz if it runs one of its tools", () => {
  assert.ok(isForBlitz("A.o:\n\t@asm A.s"));
  assert.ok(!isForBlitz("asm: asm.c\n\tcc asm.c -o asm\nkpl.o:\n\tas kpl.s"));
});

test("what make adds can also be in a variable", () => {
  const [{ commands }] = rulesOf(
    "LINK = lddd $^ -o $@\nos: A.o B.o\n\t$(LINK)"
  );
  assert.deepEqual(commands, [["lddd", "A.o", "B.o", "-o", "os"]]);
});

test("a small makefile cannot use up all memory", () => {
  const length = (makefile) => JSON.stringify(rulesOf(makefile)).length;
  const long = `A = ${"x ".repeat(4000)}\n`;
  const many = "$(A)".repeat(2000);
  assert.ok(length(`${long}os:\n${`\t${many}\n`.repeat(50)}`) < 5e6);
  const targets = Array.from({ length: 3000 }, (_, i) => i.toString(36));
  assert.ok(length(`${targets.join(" ")}:\n${"\tb\n".repeat(3000)}`) < 5e6);
  // The targets of a rule have the same list, and each target is there once.
  const words = targets.join(" ");
  const rules = rulesOf(`${words} ${words}: ${words}`);
  assert.equal(rules.length, targets.length);
  assert.equal(new Set(rules.map((r) => r.prerequisites)).size, 1);
});
