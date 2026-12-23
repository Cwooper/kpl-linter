const assert = require("node:assert/strict");
const test = require("node:test");
const KPL = "../out/parsers/kpl";
const { Analysis } = require(`${KPL}/analysis`);
const { keywords } = require(`${KPL}/compiler/lexer`);
const { blockPartsAt } = require(`${KPL}/blockParts`);
const { diagnosticsOf } = require(`${KPL}/diagnostics`);
const { hoverAt } = require(`${KPL}/features`);
const { describeWord } = require(`${KPL}/keywordHelp`);
const { classifyNames } = require(`${KPL}/semanticTokens`);
const { programOf } = require("./keywordExamples");

function analyze(files, packageName, unsafe = true) {
  const readFile = (name) => files[name];
  return new Analysis({ packageName, unsafe, readFile });
}

/** What "ask" says about the "|" in the header or the code of a package. */
function at(ask, header, code = "") {
  const files = {
    "T.h": `header T\n${header}\nendHeader\n`,
    "T.k": `code T\n${code}\nendCode\n`,
  };
  const file = header.includes("|") ? "T.h" : "T.k";
  const offset = files[file].indexOf("|");
  files[file] = files[file].replace("|", "");
  return ask(analyze(files, "T"), file, offset);
}

const hover = (header, code) => at(hoverAt, header, code);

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
  assert.equal(hover("", "const X = -2147|483648"), undefined);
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
    "Offset 8, 16 bytes: the number of elements, and from offset 12 on the elements, 4 bytes each."
  );
  assert.equal(facts("|d: double\n      p"), "Offset 40, 8 bytes.");
  assert.equal(facts("|C ["), "52 bytes, of which the first 4 say what class it is.");
  assert.match(facts("|last"), /^Offset 52, 28 bytes: .* 56 on .* 12 bytes each/);
  assert.equal(facts("|c: bool"), "Offset 8, 1 byte.");
  assert.equal(facts("|R = "), "12 bytes.");
  assert.match(facts("|all"), /^64 bytes: .* offset 4 on .* 12 bytes each/);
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
  const shown = (body) => {
    const { signature, kind } = hover(
      "class Object endClass class C superclass Object methods m () endClass",
      code(body)
    );
    return [signature, kind];
  };
  assert.deepEqual(shown("se|lf.m ()"), ["self: ptr to C", "keyword"]);
  const nested = "if 1 > 2 -- why\n if 2 > 1\n else\n endIf\n else\n endIf";
  assert.deepEqual(shown(nested.replace(/endIf$/, "end|If")), [
    "if 1 > 2 -- why",
    "ends the 'if' in line 3",
  ]);
  assert.deepEqual(shown(nested.replace("else", "|else")), [
    "if 2 > 1",
    "belongs to the 'if' in line 4",
  ]);
  assert.match(shown("if 'a' == intTo|Char (1) endIf")[0], /returns char$/);
});

test("every example in a hover compiles", () => {
  for (const word of keywords.filter((word) => !word.startsWith("end"))) {
    const { name, files } = programOf(describeWord(word).code);
    const messages = diagnosticsOf(analyze(files, name)).map((d) => d.message);
    assert.deepEqual(messages, [], word);
  }
});

/** The words that are marked, each with its line in the function. */
function parts(body) {
  const code = `function f ()\n${body}\nendFunction`;
  const found = at(blockPartsAt, "functions f ()", code);
  const text = `code T\n${code.replace("|", "")}\nendCode\n`;
  return found?.map(({ start, end }) => {
    const line = text.slice(0, start).split("\n").length - 2;
    return `${line} ${text.slice(start, end)}`;
  });
}

test("each word of a block marks all of its words, and no others", () => {
  const nested = [
    ...["while true", "if a", "break", "elseIf b", "if c", "else", "endIf"],
    ...["else", "switch d", "case 1: break", "case 2: continue", "endSwitch"],
    ...["endIf", "endWhile"],
  ];
  const partsAt = (line, word) => {
    const lines = [...nested];
    lines[line - 1] = lines[line - 1].replace(word, `${word}|`);
    return parts(lines.join("\n"));
  };
  const ofIf = ["2 if", "4 elseIf", "8 else", "13 endIf"];
  assert.deepEqual(partsAt(2, "if"), ofIf);
  assert.deepEqual(partsAt(8, "else"), ofIf);
  assert.deepEqual(partsAt(13, "endIf"), ofIf);
  assert.deepEqual(partsAt(6, "else"), ["5 if", "6 else", "7 endIf"]);
  const ofWhile = ["1 while", "3 break", "11 continue", "14 endWhile"];
  assert.deepEqual(partsAt(3, "break"), ofWhile);
  assert.deepEqual(partsAt(11, "continue"), ofWhile);
  const ofSwitch = ["9 switch", "10 case", "10 break", "11 case", "12 endSwitch"];
  assert.deepEqual(partsAt(10, "break"), ofSwitch);
  assert.equal(partsAt(1, "true"), undefined);
  assert.equal(partsAt(2, "if a"), undefined);
});

test("the parts of a block are found without its end, and in a closure", () => {
  assert.deepEqual(parts("while true\n|if a\nelse\nendWhile"), [
    "2 if",
    "3 else",
  ]);
  assert.deepEqual(parts("if a\n|else"), ["1 if", "2 else"]);
  assert.equal(parts("|break"), undefined);
  // A closure cannot leave a loop around it.
  const closure = "while a\ng = function ()\nbreak|\nreturn\nendFunction\nendWhile";
  assert.equal(parts(closure), undefined);
  const returns = closure.replace("|", "").replace("return", "return|");
  assert.deepEqual(parts(returns), [
    "2 function",
    "4 return",
    "5 endFunction",
  ]);
});

/** Each name with what it is; "before" is from an earlier text. */
function classified(files, file, before) {
  const found = classifyNames(analyze(files, "T"), file, before);
  const names = found.classes.flatMap((name, i) =>
    name
      ? [`${found.source.textAt(i)} ${[name.type, ...name.modifiers].join(".")}`]
      : []
  );
  return { ...found, names };
}

const COLORS = {
  "Base.h": `header Base
    errors Bad (why: int) functions print (c: char) class Object endClass
    endHeader`,
  "T.h": `header T uses Base renaming print to show
    const SIZE = 5 enum READY, DONE
    class Box [T: anyType] superclass Object
      fields count: int methods at: (i: int) put: (p: ptr to T) endClass
    endHeader`,
  "T.k": `code T
    var box: Box [int]
    function f (g: ptr to function (int)) endFunction
    function h (n: int) var i: int
      box at: SIZE put: & i
      f (h)
      i = box.count + READY
      show (intToChar (n))
      throw Bad (i)
    endFunction
    behavior Box method at: (i: int) put: (p: ptr to T)
      count = i endMethod endBehavior
    endCode`,
};

test("names are told apart by what they are declared as", () => {
  assert.deepEqual(classified(COLORS, "T.h").names, [
    ...["T namespace", "Base namespace", "print function", "show function"],
    "SIZE variable.declaration.readonly",
    "READY enumMember.declaration.readonly",
    "DONE enumMember.declaration.readonly",
    ...["Box class.declaration", "T typeParameter.declaration", "Object class"],
    ...["count property.declaration", "at method.declaration"],
    ...["i parameter.declaration", "put method.declaration"],
    ...["p parameter.declaration", "T typeParameter"],
  ]);
  const { names } = classified(COLORS, "T.k");
  assert.deepEqual(names.slice(names.indexOf("i variable.declaration")), [
    ...["i variable.declaration", "box variable.static", "at method"],
    ...["SIZE variable.readonly", "put method", "i variable"],
    ...["f function", "h function"],
    ...["i variable", "box variable.static", "count property"],
    "READY enumMember.readonly",
    ...["show function", "intToChar function.defaultLibrary", "n parameter"],
    ...["Bad event", "i variable"],
    ...["Box class", "at method.declaration", "i parameter.declaration"],
    ...["put method.declaration", "p parameter.declaration"],
    ...["T typeParameter", "count property", "i parameter"],
  ]);
});

test("names keep what they are while someone types", () => {
  const text = COLORS["T.k"];
  const place = text.indexOf("box at:");
  let before = classified(COLORS, "T.k");
  const { names } = before;
  const first = names.indexOf("i variable.declaration") + 1;
  const type = "if (i > SIZE && function record x [ 'a' var \"";
  for (let end = 1; end <= type.length; end++) {
    const line = `${type.slice(0, end)}\n`;
    const files = {
      ...COLORS,
      "T.k": text.slice(0, place) + line + text.slice(place),
    };
    const now = classified(files, "T.k", before);
    assert.deepEqual(now.names.slice(0, first), names.slice(0, first), line);
    // An open string takes the rest of the file with it.
    if (!line.includes('"')) {
      const rest = names.slice(first);
      assert.deepEqual(now.names.slice(-rest.length), rest, line);
    }
    before = now;
  }
});

test("without errors, a name is what it is now", () => {
  const before = classified(COLORS, "T.k");
  const files = {
    ...COLORS,
    "T.h": COLORS["T.h"].replace("5 enum READY,", "5 READY = 6 enum"),
  };
  const { names } = classified(files, "T.k", before);
  assert.ok(names.includes("READY variable.readonly"));
});

test("the grammar knows every keyword", () => {
  const { repository } = require("../syntaxes/kpl.tmLanguage.json");
  const words = ["keywords", "types", "constants", "variables"]
    .flatMap((group) => repository[group].patterns)
    .filter(({ name }) => !/\.other\.kpl$|entity/.test(name));
  for (const word of keywords) {
    const isKnown = words.some(({ match }) =>
      new RegExp(`^(?:${match})$`).test(word)
    );
    assert.ok(isKnown, word);
  }
});
