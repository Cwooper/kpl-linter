const assert = require("node:assert/strict");
const test = require("node:test");
const KPL = "../out/parsers/kpl";
const { Analysis } = require(`${KPL}/analysis`);
const { keywords } = require(`${KPL}/compiler/lexer`);
const { diagnosticsOf } = require(`${KPL}/diagnostics`);
const { hoverAt } = require(`${KPL}/features`);
const { describeWord } = require(`${KPL}/keywordHelp`);
const { programOf } = require("./keywordExamples");

function analyze(files, packageName, unsafe = true) {
  const readFile = (name) => files[name];
  return new Analysis({ packageName, unsafe, readFile });
}

/** The hover at the "|" in the header or the code of a package. */
function hover(header, code = "") {
  const files = {
    "T.h": `header T\n${header}\nendHeader\n`,
    "T.k": `code T\n${code}\nendCode\n`,
  };
  const file = header.includes("|") ? "T.h" : "T.k";
  const offset = files[file].indexOf("|");
  files[file] = files[file].replace("|", "");
  return hoverAt(analyze(files, "T"), file, offset);
}

test("numbers are shown both ways, first as they were written", () => {
  const code = (text) => {
    const { signature, comment } = hover("", `const X = ${text}`);
    return [signature, comment];
  };
  assert.deepEqual(code("|8192"), ["8192 = 0x2000", ""]);
  assert.deepEqual(code("0xffff|E000"), [
    "0xffffe000 = -8192",
    "Bits 13-31 are set.",
  ]);
  assert.deepEqual(code("|0x20"), ["0x20 = 32", "Bit 5 is set."]);
  assert.deepEqual(code("|0x8000010f")[1], "Bits 0-3, 8, and 31 are set.");
  assert.deepEqual(code("|0xffffffff")[1], "Bits 0-31 are set.");
  assert.deepEqual(code("|0x00")[1], "");
  assert.deepEqual(code("|0x55555555")[1], 'The characters "UUUU".');
  assert.deepEqual(code("|0xaaaaaaaa")[1], "");
  assert.deepEqual(code("-|8")[0], "-8 = 0xfffffff8");
  assert.deepEqual(code("9-|8")[0], "8 = 0x8");
  assert.deepEqual(code("'|\\n'"), [
    "'\\n' = 10 = 0xa",
    "Line feed, which starts a new line.",
  ]);
  // It is an error, and the compiler takes it for 0.
  assert.equal(hover("", "const X = 2147|483648"), undefined);
});

test("a constant is shown in hex if it was written so", () => {
  const constants = `const A = 0x100 B = 100 C = A
    MASK = 0xffffffff << 13
    NEWLINE = '\\n'
    enum LOW = 0x10, HIGH`;
  const shown = (name) => {
    const { signature, facts } = hover(
      constants.replace(name, `|${name}`)
    );
    return [signature, facts];
  };
  assert.deepEqual(shown("MASK"), [
    "const MASK = 0xffffe000",
    "-8192 in decimal.  Bits 13-31 are set.",
  ]);
  assert.deepEqual(shown("B ="), ["const B = 100", "0x64 in hex."]);
  assert.deepEqual(shown("C ="), ["const C = 256", "0x100 in hex."]);
  assert.deepEqual(shown("LOW"), [
    "const LOW = 0x10",
    "16 in decimal.  Bit 4 is set.",
  ]);
  assert.deepEqual(shown("HIGH"), ["const HIGH = 17", "0x11 in hex."]);
  assert.equal(shown("NEWLINE")[1], "The code 10, or 0xa in hex.");
});

// The numbers in this test are from what the original compiler prints with
// "-ast", and the places of arguments from the assembly that it makes.
const LAYOUT = `
  type R = record a: char b: int c: bool endRecord
  functions
    external Swap (a: ptr to int, b, c: char, d: double, e: int) returns R
    external Stop ()
  class Object endClass
  class C [T: anyType]
    superclass Object
    fields
      x, y: char
      list: array [3] of int
      r: R
      z: bool
      d: double
      p: ptr to T
  endClass
  class D superclass C [int] fields last: array [2] of R endClass
  var all: array [5] of R
      one: ptr to R`;

test("sizes and offsets are those that the compiler uses", () => {
  const facts = (marked) => {
    const plain = marked.replace("|", "");
    assert.ok(LAYOUT.includes(plain), plain);
    return hover(LAYOUT.replace(plain, marked)).facts;
  };
  assert.equal(facts("|y: char"), "Offset 5, 1 byte.");
  assert.equal(
    facts("|list"),
    "Offset 8, 16 bytes: the count, then the elements from offset 12, 4 bytes each."
  );
  assert.equal(facts("|d: double\n      p"), "Offset 40, 8 bytes.");
  assert.equal(facts("|C ["), "52 bytes, of which the first 4 say what class it is.");
  assert.match(facts("|last"), /^Offset 52, 28 bytes: .* 56, 12 bytes each/);
  assert.equal(facts("|c: bool"), "Offset 8, 1 byte.");
  assert.equal(facts("|R = "), "12 bytes.");
  assert.match(facts("|all"), /^64 bytes: .* offset 4, 12 bytes each/);
  assert.equal(facts("|one"), "");
  assert.equal(
    facts("|Swap"),
    "On entry: a at [r15+4], b at [r15+8] (1 byte), c at [r15+9] (1 byte), " +
      "d at [r15+12] (8 bytes), e at [r15+20].\n" +
      "The result goes to [r15+4] (12 bytes)."
  );
  assert.equal(facts("|e: int"), "On entry at [r15+20].");
  assert.equal(facts("|Stop"), "");
});

test("nothing is said of a size that is not certain", () => {
  const facts = (header, code) => hover(header, code).facts;
  assert.equal(facts("type R = record a: Missing |b: int endRecord"), "");
  assert.equal(facts("type |R = record a: Missing b: int endRecord"), "");
  assert.equal(facts("functions external f (|a: int, b: Missing)"), "On entry at [r15+4].");
  assert.equal(facts("functions external |f (a: int, b: Missing)"), "");
  assert.equal(facts("functions external |f (a: int) returns Missing"), "");
  // A field may be missing here, but not because of an error in the code file.
  const type = "type R = record a: int |b: int endRecord";
  assert.equal(facts(`${type} type S = record a int endRecord`), "");
  assert.equal(facts(type, "function f () if endFunction"), "Offset 4, 4 bytes.");
});

test("a word shows what it is there for", () => {
  const code = (body) => `behavior C method m ()\n${body}\nendMethod endBehavior`;
  const at = (body) => {
    const { signature, kind } = hover(
      "class Object endClass class C superclass Object methods m () endClass",
      code(body)
    );
    return [signature, kind];
  };
  assert.deepEqual(at("se|lf.m ()"), ["self: ptr to C", "keyword"]);
  const nested = "if 1 > 2 -- why\n if 2 > 1\n else\n endIf\n else\n endIf";
  assert.deepEqual(at(nested.replace(/endIf$/, "end|If")), [
    "if 1 > 2 -- why",
    "ends the 'if' in line 3",
  ]);
  assert.deepEqual(at(nested.replace("else", "|else")), [
    "if 2 > 1",
    "belongs to the 'if' in line 4",
  ]);
  assert.match(at("if 'a' == intTo|Char (1) endIf")[0], /returns char$/);
});

test("every example in a hover compiles", () => {
  for (const word of keywords.filter((word) => !word.startsWith("end"))) {
    const { name, files } = programOf(describeWord(word).code);
    const messages = diagnosticsOf(analyze(files, name)).map((d) => d.message);
    assert.deepEqual(messages, [], word);
  }
});
