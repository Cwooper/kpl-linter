const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");
const { setTimeout: sleep } = require("node:timers/promises");
const { isBlitz } = require("../out/parsers/blitz/isBlitz");
const { isKpl } = require("../out/parsers/kpl/isKpl");
const { allCases } = require("./assembler/cases");
const { createStub } = require("./vscodeStub");

const editor = createStub();
const { LanguageDetection } = require("../out/providers/languageDetection");

const GENERATED = allCases().find(({ name }) => name === "generated").text;
const BLITZ = "\tload\t[r1+4],r2\n\tcmp\tr2,0\n\tbe\tdone\ndone:\tret\n";
const SPARC = `! Prints a string
msg:    .asciz "hello"
        .global main
main:   save %sp, -96, %sp
        set msg, %o0
        call printf
        nop
        mov 0, %i0
loop:   ld [%l0], %l1
        cmp %l1, 0
        be done
        add %l0, 4, %l0
        ba loop
done:   restore
        retl
        std %f0, [%sp]
`;

test("a header is KPL by how it starts", () => {
  for (const [text, verdict] of [
    ["header List\n  uses System", "ours"],
    ["\n/* one\n * two */ header List", "ours"],
    ["code List", "ours"],
    ["-- List.h, by me", "ours"],
    ["#ifndef LIST_H", "other"],
    ["/* header List */\nextern int header;", "other"],
    ["// header List\nclass List", "other"],
    ["class List {", "other"],
    ["header.push(1);", "other"],
    ["", undefined],
    ["/* Copyright", undefined],
    ["hea", undefined],
  ]) {
    assert.equal(isKpl(text), verdict, text);
  }
});

test("assembly is Blitz by what the assembler accepts", () => {
  assert.equal(isBlitz(GENERATED), "ours");
  assert.equal(isBlitz(SPARC), "other");
  // Not finished, and without a segment.
  assert.equal(isBlitz(`${BLITZ}\tload\t[r1`), "ours");
  assert.equal(isBlitz("\t.text\nmain:\n\tret\n"), undefined);
  // Three lines that ARM has too, among some that it does not.
  const arm = "add r0,r1,r2\nsub r0,r1,r2\nmov r1,r2\nbx lr\nldr r0,=x";
  assert.equal(isBlitz(arm), undefined);
  // What a beginner may try, and what only another processor has.
  const start = ".global _start\n_start: ldr sp, =top\n bl main\n b .\n";
  assert.equal(isBlitz(start), undefined);
  assert.equal(isBlitz(`! .syntax\n\t.set at, 5\n${start}`), undefined);
  assert.equal(isBlitz(`  .syntax unified\n${start}`), "other");
  assert.equal(isBlitz(`\t.set\tnoreorder\n${start}`), "other");
});

const stored = new Map();
const storage = {
  get: (key, fallback) => stored.get(key) ?? fallback,
  update: async (key, value) => stored.set(key, value),
};

/** The language that a file ends up with, among others in its directory. */
async function detect(name, languageId, text, others = {}) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "kpl-detect-test-"));
  for (const [other, content] of Object.entries(others)) {
    fs.writeFileSync(path.join(directory, other), content);
  }
  const document = editor.open(path.join(directory, name), text, languageId);
  const detection = new LanguageDetection(storage);
  await sleep(30);
  const result = document.languageId;
  detection.dispose();
  editor.close(document);
  fs.rmSync(directory, { recursive: true });
  return result;
}

test("a file that says nothing goes by what is next to it", async () => {
  const kpl = { "Main.k": "" };
  const makefile = { Makefile: "AS = asm\nX.o: X.s\n\t@$(AS) X.s\n" };
  const forArm = { makefile: "X.o: X.s\n\tas X.s # not asm\n" };
  assert.equal(await detect("X.h", "cpp", "", kpl), "kpl");
  assert.equal(await detect("X.h", "cpp", "int x;", kpl), "cpp");
  assert.equal(await detect("X.h", "cpp", ""), "cpp");
  assert.equal(await detect("X.s", "arm", "", kpl), "blitz-asm");
  assert.equal(await detect("X.s", "arm", "", makefile), "blitz-asm");
  assert.equal(await detect("X.s", "arm", "", { "Y.s": BLITZ }), "blitz-asm");
  assert.equal(await detect("X.s", "arm", "", forArm), "arm");
  assert.equal(await detect("X.s", "arm", SPARC, kpl), "arm");
});

test("assembly for another processor is not taken for Blitz", async () => {
  assert.equal(await detect("X.s", "blitz-asm", SPARC), "plaintext");
  // A beginner's file, in a directory that is for Blitz.
  const kpl = { "Main.k": "" };
  assert.equal(await detect("X.s", "blitz-asm", SPARC, kpl), "blitz-asm");

  const claims = (id, ...extensions) => ({
    packageJSON: { contributes: { languages: [{ id, extensions }] } },
  });
  const ours = claims("blitz-asm", ".s");
  const others = [claims("mips", ".s", ".asm"), claims("arm", ".S")];
  editor.extensions.all = [{}, ...others, claims("c", ".c"), ours];
  assert.equal(await detect("X.s", "blitz-asm", SPARC), "arm");
  editor.extensions.all = [];
});

test("a language that the user chose stays", async () => {
  editor.configure("files.associations", { "*.S": "arm" });
  assert.equal(await detect("X.s", "arm", BLITZ), "arm");
  assert.equal(await detect("X.h", "cpp", "header X"), "kpl");
  // The extension with "arm" is gone, so VS Code has no language for the file.
  assert.equal(await detect("X.s", "plaintext", BLITZ), "blitz-asm");
  editor.configure("files.associations", { "*.s": "plaintext" });
  assert.equal(await detect("X.s", "plaintext", BLITZ), "plaintext");
  editor.configure("files.associations", undefined);

  const detection = new LanguageDetection(storage);
  const file = "/nowhere/Y.h";
  let header = editor.open(file, "header Y", "cpp");
  await sleep(10);
  assert.equal(header.languageId, "kpl");
  editor.setLanguage(header, "c");
  await sleep(10);
  assert.equal(header.languageId, "c");
  detection.dispose();
  editor.close(header);

  // VS Code starts again with the same language, unless the file was closed.
  const next = new LanguageDetection(storage);
  header = editor.open(file, "header Y", "c");
  await sleep(10);
  assert.equal(header.languageId, "c");
  editor.close(header);
  header = editor.open(file, "header Y", "c");
  await sleep(10);
  assert.equal(header.languageId, "kpl");
  editor.close(header);
  next.dispose();
});

test("an empty file is looked at again after typing or saving", async () => {
  const detection = new LanguageDetection(storage);
  const files = [
    ["Z.s", "arm", BLITZ, "blitz-asm"],
    ["Z.h", "cpp", "header Z", "kpl"],
  ].map(([name, languageId, text, expected]) => {
    const document = editor.open(`/nowhere/${name}`, "", languageId);
    return { document, languageId, text, expected };
  });
  await sleep(10);
  for (const { document, languageId, text, expected } of files) {
    editor.edit(document, text);
    assert.equal(document.languageId, languageId);
    await sleep(350);
    assert.equal(document.languageId, expected);
    editor.close(document);
  }
  const saved = editor.open("/nowhere/Z.s", "", "arm");
  await sleep(10);
  editor.edit(saved, BLITZ);
  editor.save(saved);
  await sleep(10);
  assert.equal(saved.languageId, "blitz-asm");
  editor.close(saved);

  // While it is typed, a file of ours only seems to be for something else.
  const ours = editor.open("/nowhere/Z.s", "", "blitz-asm");
  await sleep(10);
  editor.edit(ours, SPARC);
  await sleep(350);
  assert.equal(ours.languageId, "blitz-asm");
  detection.dispose();
  editor.close(ours);
});
