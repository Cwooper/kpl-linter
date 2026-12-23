// Finding and renaming names across files and between KPL and assembly.

const assert = require("node:assert/strict");
const path = require("node:path");
const test = require("node:test");
const { assemble } = require("../out/parsers/blitz/assembler/assembler");
const { Analysis } = require("../out/parsers/kpl/analysis");
const { optionsFromMakefile } = require("../out/parsers/kpl/buildOptions");
const { nameIndexOf } = require("../out/parsers/kpl/nameIndex");
const { Project } = require("../out/project/project");
const { implementationsAt } = require("../out/project/implementations");
const { renamableAt, rename } = require("../out/project/rename");
const {
  hoverFromKpl,
  linkedDefinitionsOf,
  referencesAt,
} = require("../out/project/sharedName");
const { allCases } = require("./compiler/cases");

/** Files by name; those without a directory are in "/os". */
class Files {
  constructor(files) {
    this.texts = new Map(
      Object.entries(files).map(([name, text]) => [fullPath(name), text])
    );
    this.otherDirectories = [...this.texts.keys()]
      .filter((file) => file.endsWith("makefile"))
      .map((file) => path.dirname(file));
  }
  read(file) {
    return this.texts.get(file);
  }
  list(directory) {
    return [...this.texts.keys()]
      .filter((file) => path.dirname(file) === directory)
      .map((file) => path.basename(file));
  }
  buildOptions(directory, name) {
    const makefile = this.read(path.join(directory, "makefile")) ?? "";
    const { unsafe, searchPrefix } = optionsFromMakefile(makefile, name) ?? {};
    return { unsafe: unsafe ?? true, searchPrefix };
  }
  locate(directory, file, prefix) {
    const here = path.join(directory, file);
    return prefix === undefined || this.texts.has(here)
      ? here
      : path.resolve(directory, prefix + file);
  }
}

const fullPath = (name) => (name.startsWith("/") ? name : `/os/${name}`);

/** "place" is a file and a text in it with a "|" where the cursor is. */
function find(files, [name, marked]) {
  const file = fullPath(name);
  const project = new Project(new Files(files), file);
  const at = files[name].indexOf(marked.replace("|", ""));
  assert.ok(at >= 0, marked);
  return { project, offset: at + marked.indexOf("|") };
}

/** Each place as "file:line text", with the text that is there. */
function shown(occurrences) {
  return occurrences.map(({ path: file, span, source }) => {
    const line = source.text.slice(0, span.start).split("\n").length;
    const text = source.text.slice(span.start, span.end);
    return `${path.basename(file)}:${line} ${text}`;
  });
}

/** What "shown" gives, as "file:line,line file:line". */
function byFile(places) {
  const lines = new Map();
  for (const place of places.toSorted((a, b) => a.localeCompare(b))) {
    const [, file, line] = /^(.*?):(\d+)/.exec(place);
    lines.set(file, [...(lines.get(file) ?? []), Number(line)]);
  }
  return [...lines]
    .map(([file, numbers]) => `${file}:${numbers.sort((a, b) => a - b)}`)
    .join(" ");
}

function references(files, place) {
  const { project, offset } = find(files, place);
  return shown(referencesAt(project, offset));
}

function edits(files, place, newName) {
  const { project, offset } = find(files, place);
  return rename(project, offset, newName);
}

/** Why a rename is refused, or undefined. */
function refusal(files, place, newName) {
  try {
    edits(files, place, newName);
    return undefined;
  } catch (error) {
    assert.equal(error.constructor.name, "RenameRefused", error.stack);
    return error.message;
  }
}

function applied(files, places, newName) {
  const result = { ...files };
  for (const name of Object.keys(files)) {
    const inFile = places
      .filter((place) => place.path === fullPath(name))
      .sort((a, b) => b.span.start - a.span.start);
    for (const { span } of inFile) {
      const text = result[name];
      result[name] = text.slice(0, span.start) + newName + text.slice(span.end);
    }
  }
  return result;
}

const kernel = {
  "System.h": `header System
  functions
    external print (s: int)
    external Switch ()
    KPLMemoryAlloc (size: int) returns int
  errors
    UncaughtThrowError ()
  class Object
  endClass
endHeader
`,
  "System.k": `code System
  function KPLMemoryAlloc (size: int) returns int
    print (size)
    return size
  endFunction
endCode
`,
  "Shapes.h": `header Shapes
  uses System
  const
    LIMIT = 5
  enum RED = 1, GREEN
  interface Drawable
    messages
      draw (scale: int)
      at: (i: int) put: (x: int)
  endInterface
  class Shape
    implements Drawable
    superclass Object
    fields
      size: int
    methods
      draw (scale: int)
      at: (i: int) put: (x: int)
      infix ++ (other: ptr to Shape) returns int
  endClass
  class Circle
    superclass Shape
    methods
      draw (scale: int)
  endClass
endHeader
`,
  "Shapes.k": `code Shapes
  behavior Shape
    method draw (scale: int)
      print (scale * size)
    endMethod
    method at: (i: int) put: (x: int)
      size = i + x
    endMethod
    method infix ++ (other: ptr to Shape) returns int
      return size + other.size
    endMethod
  endBehavior
  behavior Circle
    method draw (scale: int)
      print (LIMIT)
      super.draw (scale)
    endMethod
  endBehavior
endCode
`,
  "Main.h": `header Main
  uses System, Shapes renaming LIMIT to MAX, RED to CRIMSON
  functions
    main ()
    Handler ()
endHeader
`,
  "Main.k": `code Main
  type
    PAIR = record
             first: int
             size: int
           endRecord
  class Box [T: Object]
    superclass Object
    fields
      content: ptr to T
  endClass
  behavior Box
  endBehavior
  function main ()
      var i: int = CRIMSON
          c: ptr to Circle = alloc Circle
          d: ptr to Drawable = c
          p: PAIR
      p.size = i
      c.draw (MAX)
      d.draw (GREEN)
      c at: i put: c.size
      i = c ++ c
      Switch ()
      Handler ()
    endFunction
  function Handler ()
      var i: int = KPLMemoryAlloc (5)
      print (i)
    endFunction
endCode
`,
  "Runtime.s": `\t.text
\t.export\tprint
\t.export\t_heapAlloc
\t.import\t_P_System_KPLMemoryAlloc
\t.import\t_P_Main_Handler
\t.import\t_mainEntry
_entry:
\tjmp\t_mainEntry
print:\tcall\t_P_Main_Handler
loop:\tjmp\tloop
_heapAlloc:
\tjmp\t_P_System_KPLMemoryAlloc
\tret
`,
  "Switch.s": `\t.text
\t.export\tSwitch
Switch:\tret
`,
  makefile: `OBJS = Runtime.o Switch.o System.o Shapes.o Main.o
os: $(OBJS)
\tlddd $(OBJS) -o os
user: UserRuntime.o User.o
\tlddd $^ -o user
`,
  "User.h": `header User
  functions
    external print (s: int)
    main ()
endHeader
`,
  "User.k": `code User
  function main ()
      print (1)
    endFunction
endCode
`,
  "UserRuntime.s": `\t.text
\t.export\tprint
print:\tret
`,
};

function errorsIn(files) {
  const disk = new Files(files);
  return Object.keys(files).flatMap((name) => {
    if (name.endsWith(".s")) {
      const { reports } = assemble(files[name]);
      return reports.map(({ message, line }) => `${name}:${line} ${message}`);
    } else if (!name.endsWith(".k")) {
      return [];
    }
    const [directory, base] = [path.dirname(fullPath(name)), name.slice(0, -2)];
    const packageName = path.basename(base);
    const { unsafe, searchPrefix } = disk.buildOptions(directory, packageName);
    const { state } = new Analysis({
      ...{ packageName, unsafe },
      readFile: (file) => disk.read(disk.locate(directory, file, searchPrefix)),
    });
    return state.reports.map(({ text }) => text);
  });
}

test("a name is found by what it means, in all files and both languages", () => {
  assert.deepEqual(errorsIn(kernel), []);
  const cases = [
    // A local variable, and not the "i" of the function below it.
    [["Main.k", "var |i: int = CRIMSON"], "Main.k:15,19,22,23"],
    // A method, the one that it overrides, and the interface.
    [["Main.k", "c.|draw"], "Main.k:20,21 Shapes.h:8,17,24 Shapes.k:3,14,16"],
    [["Main.k", "|put: c"], "Main.k:22 Shapes.h:9,18 Shapes.k:6"],
    [["Main.k", "c |++ c"], "Main.k:23 Shapes.h:19 Shapes.k:9"],
    // A field of a record, and one of a class with the same name.
    [["Main.k", "p.|size"], "Main.k:5,19"],
    [["Main.k", "c.|size"], "Main.k:22 Shapes.h:15 Shapes.k:4,7,10,10"],
    // The one name and the other one after "renaming".
    [["Main.k", "= |CRIMSON"], "Main.h:2,2 Main.k:15 Shapes.h:5"],
    // A parameter also has the name of the prototype, but no other one.
    [["Shapes.k", "|scale * size"], "Shapes.h:17 Shapes.k:3,4"],
    [["Main.k", "ptr to |T"], "Main.k:7,10"],
    [["Main.h", "uses |System"], "Main.h:2 Shapes.h:2 System.h:1 System.k:1"],
    // What the makefile links: "print" is another one in the other program.
    [
      ["Runtime.s", "|print:"],
      "Main.k:29 Runtime.s:2,9 Shapes.k:4,15 System.h:3 System.k:3",
    ],
    [["User.k", "|print"], "User.h:3 User.k:3 UserRuntime.s:2,3"],
    [
      ["Runtime.s", "call\t|_P_Main_Handler"],
      "Main.h:5 Main.k:25,27 Runtime.s:5,9",
    ],
    [["Runtime.s", "|loop:"], "Runtime.s:10,10"],
    // Each program has a "main" of its own.
    [["Runtime.s", "|_mainEntry"], "Main.h:4 Main.k:14 Runtime.s:6,8"],
    [["Main.k", "function |main"], "Main.h:4 Main.k:14"],
  ];
  for (const [place, expected] of cases) {
    const found = references(kernel, place);
    assert.equal(byFile(found), expected, place.join());
  }
});

test("from KPL to assembly and back, a name leads to its definition", () => {
  const definitions = (place) => {
    const { project, offset } = find(kernel, place);
    return shown(linkedDefinitionsOf(project, offset));
  };
  assert.deepEqual(definitions(["Main.k", "|print (i)"]), [
    "Runtime.s:9 print",
  ]);
  assert.deepEqual(definitions(["User.h", "|print"]), [
    "UserRuntime.s:3 print",
  ]);
  assert.deepEqual(definitions(["Runtime.s", "|print:"]), ["System.h:3 print"]);
  // Not the prototype, since there is a body.
  const handler = ["Runtime.s", "call\t|_P_Main_Handler"];
  assert.deepEqual(definitions(handler), ["Main.k:27 Handler"]);
});

test("assembly shows how KPL declares a name of the same program", () => {
  const hover = (place) => {
    const { project, offset } = find(kernel, place);
    const { signature, facts } = hoverFromKpl(project, offset)?.info ?? {};
    return [signature, facts];
  };
  const onEntry = "On entry: s at [r15+4].";
  assert.deepEqual(hover(["Runtime.s", "|print:"]), [
    ...["external function print (s: int)", onEntry],
  ]);
  // Also for one that is not external, unlike in KPL itself.
  assert.deepEqual(hover(["Runtime.s", "jmp\t|_P_System_KPLMemoryAlloc"]), [
    "function KPLMemoryAlloc (size: int) returns int",
    "On entry: size at [r15+4].\nThe result goes to [r15+4].",
  ]);
  assert.deepEqual(hover(["Runtime.s", "jmp\t|_mainEntry"]), [
    ...["function main ()", ""],
  ]);
  assert.deepEqual(hover(["Runtime.s", "|_heapAlloc:"]), [undefined, undefined]);
});

test("an implementation is a body, an override, or a class", () => {
  const files = {
    ...kernel,
    "Main.h": `header Main
  uses System, Shapes
  interface Movable
    extends Drawable
    messages
      move ()
  endInterface
  class Dot
    implements Movable
    superclass Circle
    methods
      move ()
      draw (scale: int)
  endClass
  class Ring
    superclass Circle
  endClass
  functions
    main ()
endHeader
`,
    "Main.k": `code Main
  behavior Dot
    method move ()
      helper ()
    endMethod
    method draw (scale: int)
      print (KPLMemoryAlloc (scale))
      super.draw (scale)
    endMethod
  endBehavior
  function main ()
      var m: ptr to Movable = alloc Dot
      m.draw (1)
    endFunction
  function helper ()
    endFunction
endCode
`,
  };
  assert.deepEqual(errorsIn(files), []);
  const cases = [
    // Functions: of another package, of this one, and in assembly.
    [["Main.k", "|KPLMemoryAlloc"], "System.k:2"],
    [["Main.k", "|helper ()"], "Main.k:15"],
    [["Main.k", "function |main"], "Main.k:11"],
    [["Main.k", "|print"], "Runtime.s:9"],
    // Not the method that it overrides.
    [["Shapes.h", "Shape\n    methods\n      |draw"], "Main.k:6 Shapes.k:14"],
    [["Main.k", "method |draw"], "Main.k:6"],
    [["Shapes.k", "Shape\n    method |draw"], "Main.k:6 Shapes.k:3,14"],
    // Not that of Circle: the compiler's code skips it if both override.
    [["Main.k", "super.|draw"], "Shapes.k:3"],
    // An interface, and a message of the one that it extends.
    [["Shapes.h", "messages\n      |draw"], "Main.k:6 Shapes.k:3,14"],
    [["Main.k", "m.|draw"], "Main.k:6 Shapes.k:3,14"],
    [["Shapes.h", "|put:"], "Shapes.k:6"],
    [["Shapes.h", "interface |Drawable"], "Main.h:8 Shapes.h:11"],
    [["Main.k", "ptr to |Movable"], "Main.h:8"],
    // Subclasses, or else the behavior.
    [["Shapes.h", "class |Shape"], "Main.h:8,15 Shapes.h:21"],
    [["Main.h", "class |Dot"], "Main.k:2"],
    [["Main.k", "|m.draw"], ""],
  ];
  for (const [place, expected] of cases) {
    const { project, offset } = find(files, place);
    const found = shown(implementationsAt(project, offset));
    assert.equal(byFile(found), expected, place.join());
  }
});

/** Every declaration of KPL files, as a file and an offset. */
function declarationsIn(files) {
  return Object.keys(files)
    .filter((name) => /\.[kh]$/.test(name))
    .flatMap((name) => {
      const { analysis, index } = new Project(new Files(files), fullPath(name))
        .own;
      return index.uses
        .filter((use) => use.file === name && use.isDeclaration)
        .map(({ token, text }) => {
          const { start } = analysis.spanOf(token);
          return { name, text, start };
        });
    });
}

test("a new name leaves the same errors, and the old one the same files", () => {
  const programs = [
    kernel,
    // Most of these have errors.
    ...allCases().map(({ files, unsafe }) => ({
      ...files,
      makefile: `T.s: T.k\n\tkpl T ${unsafe ? "-unsafe" : ""}\n`,
    })),
  ];
  let renamed = 0;
  for (const files of programs) {
    const errors = errorsIn(files);
    for (const { name, text, start } of declarationsIn(files)) {
      const newName = /^\w/.test(text) ? "fresh" : "+-+";
      const project = (texts) => new Project(new Files(texts), fullPath(name));
      let places;
      try {
        places = rename(project(files), start, newName);
      } catch (error) {
        assert.equal(error.constructor.name, "RenameRefused", error.stack);
        continue;
      }
      renamed++;
      const after = applied(files, places, newName);
      const withoutName = (lines) =>
        lines.map((line) =>
          line.replaceAll(newName, text).replaceAll(text, "@")
        );
      assert.deepEqual(
        withoutName(errorsIn(after)),
        withoutName(errors),
        `${name}: ${text}`
      );
      const before = places.filter(
        (p) => p.path === fullPath(name) && p.span.start < start
      ).length;
      const moved = start + before * (newName.length - text.length);
      const back = rename(project(after), moved, text);
      assert.deepEqual(applied(after, back, text), files, `${name}: ${text}`);
    }
  }
  assert.ok(renamed > 1000, `${renamed}`);
});

test("a rename follows the linker, and changes only the name in KPL", () => {
  const places = edits(kernel, ["Main.k", "|Handler ()"], "Tick");
  const { "Runtime.s": runtime } = applied(kernel, places, "Tick");
  assert.match(runtime, /\.import\t_P_Main_Tick\n/);
  assert.match(runtime, /call\t_P_Main_Tick\n/);

  const { project, offset } = find(kernel, ["Runtime.s", "|_P_Main_Handler"]);
  const word = renamableAt(project, offset);
  assert.equal(word.text, "Handler");
  assert.deepEqual(shown([word]), ["Runtime.s:5 Handler"]);
  assert.deepEqual(
    shown(rename(project, offset, "Tick")).sort(),
    shown(places).sort()
  );
});

test("after 'renaming', only the name that is at the cursor changes", () => {
  const alias = edits(kernel, ["Main.k", "|CRIMSON"], "RUBY");
  assert.deepEqual(shown(alias), ["Main.k:15 CRIMSON", "Main.h:2 CRIMSON"]);
  const original = edits(kernel, ["Shapes.h", "|RED"], "RUBY");
  assert.deepEqual(shown(original), ["Shapes.h:5 RED", "Main.h:2 RED"]);
});

test("a name after 'renaming' is that of one package and those that use it", () => {
  const pack = (name, uses, rest = "") => ({
    [`${name}.h`]: `header ${name}
  uses ${uses}
  functions
    f${name} ()
endHeader
`,
    [`${name}.k`]: `code ${name}
${rest}  function f${name} ()
      b ()
    endFunction
endCode
`,
  });
  const files = {
    "X.h": "header X\n  functions\n    a ()\nendHeader\n",
    "X.k": "code X\n  function a ()\n    endFunction\nendCode\n",
    ...pack("M", "X renaming a to b"),
    ...pack("User", "M"),
    // It chose the same name by itself, and has another "c".
    ...pack("N", "X renaming a to b", "  const c = 1\n"),
  };
  assert.deepEqual(errorsIn(files), []);
  for (const name of ["M.k", "User.k"]) {
    const found = shown(edits(files, [name, "|b ()"], "c"));
    assert.equal(byFile(found), "M.h:2 M.k:3 User.k:3", name);
  }
  assert.match(refusal(files, ["N.k", "|b ()"], "c"), /a constant 'c' in N\.k/);
});

test("a rename of one word of 'at: put:' is about that word", () => {
  const { project, offset } = find(kernel, ["Main.k", "i p|ut:"]);
  assert.deepEqual(shown([renamableAt(project, offset)]), ["Main.k:22 put"]);
  const after = applied(kernel, rename(project, offset, "store"), "store");
  assert.match(after["Main.k"], /c at: i store: c\.size/);
  assert.match(after["Shapes.k"], /method at: \(i: int\) store: \(x: int\)/);
  assert.deepEqual(errorsIn(after), []);
});

test("a name that does not fit is refused, and the message says why", () => {
  const cases = [
    ["Main.k", "|i: int = CRIMSON", "2nd", /starts with a letter/],
    ["Main.k", "|i: int = CRIMSON", "a b", /cannot be a name/],
    ["Main.k", "|i: int = CRIMSON", "", /cannot be a name/],
    ["Main.k", "|i: int = CRIMSON", "while", /'while' is a word of KPL/],
    [
      "Main.k",
      "|i: int = CRIMSON",
      "c",
      /a local variable 'c' in Main\.k, line/,
    ],
    // The names of the package count as well, and those that it uses.
    ["Main.k", "|i: int = CRIMSON", "Handler", /a function 'Handler' in Main/],
    [
      "Main.k",
      "|i: int = CRIMSON",
      "MAX",
      /'MAX' already means something else in Main\.h, line 2/,
    ],
    ["Shapes.k", "|scale * size", "size", /a field 'size' in Shapes\.h/],
    ["Shapes.h", "|size: int", "scale", /a parameter 'scale' in Shapes/],
    // Taken only in a package that uses this one.
    ["Shapes.h", "|GREEN", "PAIR", /a type 'PAIR' in Main\.k, line 3/],
    ["Main.k", "|i: int = CRIMSON", "intToChar", /a new error: .*built/],
    ["Main.k", "c |++ c", "plus", /'\+\+' is an operator/],
    ["Main.h", "uses |System", "Sys", /rename System\.h and System\.k instead/],
    ["Main.k", "function |main", "start", /'main' is where a KPL program/],
    ["Main.k", "|Handler ()", "main", /There already is a function 'main'/],
    ["Shapes.h", "class |Circle", "Drawable", /an interface 'Drawable'/],
    ["System.h", "class |Object", "Thing", /always 'Object'/],
    ["Main.k", "|Switch ()", "add", /'add' is an op-code/],
    ["Main.k", "|Switch ()", "r1", /'r1' is a register/],
    ["Runtime.s", "|loop:", "print", /a 'print' in Runtime\.s, line 2/],
    ["Runtime.s", "|loop:", "x.y", /cannot be a name/],
    ["Runtime.s", "|_heapAlloc:", "alloc", /code that the KPL compiler makes/],
    ["Switch.s", "|Switch:", "_print", /starts with a letter, and has only/],
    ["Main.k", "|var i: int = CRIMSON", "x", /Put the cursor on a name/],
  ];
  for (const [name, marked, newName, expected] of cases) {
    assert.match(refusal(kernel, [name, marked], newName) ?? "", expected);
  }
});

test("a function does not become the start of the program by its name", () => {
  const files = {
    "T.h": "header T\n  functions\n    f ()\nendHeader\n",
    "T.k": "code T\n  function f ()\n    endFunction\nendCode\n",
  };
  const place = ["T.h", "|f ()"];
  assert.match(refusal(files, place, "main"), /where a KPL program starts/);
  assert.equal(refusal(files, place, "start"), undefined);
});

test("a method does not get to override another one by its new name", () => {
  const files = {
    "T.h": `header T
  class Object
    methods
      first ()
  endClass
  class Sub
    superclass Object
    methods
      second ()
  endClass
  class Other
    superclass Object
    methods
      third ()
  endClass
endHeader
`,
    "T.k": `code T
  behavior Object
    method first ()
    endMethod
  endBehavior
  behavior Sub
    method second ()
    endMethod
  endBehavior
  behavior Other
    method third ()
    endMethod
  endBehavior
endCode
`,
  };
  for (const [from, to] of [
    ["first", "second"],
    ["second", "first"],
  ]) {
    assert.match(
      refusal(files, ["T.k", `method |${from}`], to),
      new RegExp(`a method '${to}' in T\\.h.*override the other`)
    );
  }
  assert.equal(refusal(files, ["T.k", "method |second"], "third"), undefined);
});

test("an operator only gets a name that binds like the old one", () => {
  const files = {
    "T.h": `header T
  class Object
    methods
      infix ++ (other: ptr to Object) returns ptr to Object
      infix ** (other: ptr to Object) returns ptr to Object
  endClass
endHeader
`,
    "T.k": `code T
  behavior Object
    method infix ++ (other: ptr to Object) returns ptr to Object
      return self ++ other ** self
    endMethod
    method infix ** (other: ptr to Object) returns ptr to Object
      return other
    endMethod
  endBehavior
endCode
`,
  };
  assert.deepEqual(errorsIn(files), []);
  assert.equal(refusal(files, ["T.k", "self |++"], "+++"), undefined);
  assert.match(refusal(files, ["T.k", "other |**"], "|"), /does not bind like/);
});

test("an error only stands in the way of the names that it hides", () => {
  const code = (body) => ({
    "T.h": "header T\nendHeader\n",
    "T.k": `code T
  type
    PAIR = record
             first: int
           endRecord
  function f ()
      var count: int = 1
          p: PAIR
      p.first = count
${body}
    endFunction
  function g ()
      var count: int = 2
      count = count + 1
    endFunction
endCode
`,
  });
  const unknown = code("      unknown.first = count");
  // Which record it is a field of is not known.
  assert.match(
    refusal(unknown, ["T.k", "|first: int"], "x"),
    /what 'first' is in T\.k, line 10/
  );
  assert.equal(refusal(unknown, ["T.k", "|count: int = 1"], "x"), undefined);
  assert.match(refusal(unknown, ["T.k", "|unknown"], "x"), /It is not known/);
  // This would make a name of what is an error now.
  assert.match(
    refusal(unknown, ["T.k", "|count: int = 1"], "unknown"),
    /'unknown' is not declared, but used in T\.k, line 10/
  );

  // The compiler reads this, but makes no sense of it.
  const syntax = code("      ] count, count");
  assert.match(
    refusal(syntax, ["T.k", "|count: int = 1"], "x"),
    /what 'count' is in T\.k, line 10/
  );
  assert.equal(refusal(syntax, ["T.k", "|count: int = 2"], "x"), undefined);

  // Whether another package uses this one.
  const user = (uses, called) => ({
    ...kernel,
    "User.h": `header User\n  ${uses}\n  functions\n    f ()\nendHeader\n`,
    "User.k": `code User
  function f ()
      var size: int = 1
      ${called} (size)
    endFunction
endCode
`,
  });
  const allocate = ["System.k", "function |KPLMemoryAlloc"];
  for (const uses of ["uses Sytsem", "use System"]) {
    assert.match(
      refusal(user(uses, "KPLMemoryAlloc"), allocate, "fresh"),
      /what 'KPLMemoryAlloc' is in User\.k, line 4/
    );
    assert.equal(refusal(user(uses, "size"), allocate, "fresh"), undefined);
  }
  // Without its header, nothing can compile or use a package.
  const { "User.h": _, ...copy } = user("", "KPLMemoryAlloc");
  assert.equal(refusal(copy, allocate, "fresh"), undefined);

  // The parameters of a prototype and of the body need the same names.
  const broken = {
    ...kernel,
    "System.k": kernel["System.k"].replace("return size", "return size ("),
  };
  assert.match(
    refusal(broken, ["System.h", "KPLMemoryAlloc (|size"], "x"),
    /goes with 'size' in System\.h, line 5/
  );
  // Not written yet is something else.
  const unfinished = { ...kernel, "System.k": "code System\nendCode\n" };
  assert.equal(
    refusal(unfinished, ["System.h", "KPLMemoryAlloc (|size"], "x"),
    undefined
  );
});

test("assembly that is not here, or not known, is not left behind", () => {
  const without = (...names) =>
    Object.fromEntries(
      Object.entries(kernel).filter(([name]) => !names.includes(name))
    );
  const print = ["Main.k", "|print (i)"];
  const missing = /No assembly file here defines 'print'/;
  assert.match(refusal(without("Runtime.s"), print, "show"), missing);
  assert.match(
    refusal(
      without("Runtime.s", "UserRuntime.s", "Switch.s"),
      ["System.k", "function |KPLMemoryAlloc"],
      "x"
    ),
    /Runtime\.s uses 'KPLMemoryAlloc'/
  );
  // Without the makefile, "print" can be the one of either file.
  assert.match(
    refusal(without("makefile"), print, "show"),
    /Runtime\.s and UserRuntime\.s define 'print'/
  );
  assert.equal(
    refusal(without("makefile"), ["Main.k", "|Switch"], "other1"),
    undefined
  );
  const object = { ...without("Switch.s"), "Switch.o": "" };
  assert.match(
    refusal(object, ["Main.h", "|Handler"], "x"),
    /Switch\.o is linked with this, but its source is not here/
  );
  // Low.s uses the name, but does not import it.
  for (const line of ["", "\t.extern\t_P_Main_Handler\n"]) {
    const low = `\t.text\n${line}\tcall\t_P_Main_Handler\n`;
    assert.match(
      refusal({ ...kernel, "Low.s": low }, ["Main.h", "|Handler"], "x"),
      /what '_P_Main_Handler' is in Low\.s, line 2/
    );
    const user = { ...kernel, "UserRuntime.s": low };
    assert.equal(refusal(user, ["Main.h", "|Handler"], "x"), undefined);
  }
  // The linker would see a name twice.
  const twice = {
    ...kernel,
    "Switch.s": `${kernel["Switch.s"]}\t.export\tspin\nspin:\tret\n`,
  };
  assert.match(
    refusal(twice, print, "spin"),
    /'spin' is already a name in Switch\.s/
  );
});

test("what the compiler writes is to be changed in KPL", () => {
  const files = { ...kernel, "Main.s": "\t.text\n_Label_1:\tret\n" };
  assert.match(
    refusal(files, ["Main.s", "|_Label_1"], "x"),
    /The compiler writes Main\.s, so rename this in Main\.k/
  );
});

test("packages of other directories count if a makefile connects them", () => {
  const files = {
    "/lib/List.h": "header List\n  functions\n    add (i: int)\nendHeader\n",
    "/lib/List.k": `code List
  function add (i: int)
    endFunction
endCode
`,
    "/app/makefile": "Main.s: Main.k\n\tkpl Main -d ../lib/\n",
    "/app/Main.h": "header Main\n  uses List\nendHeader\n",
    "/app/Main.k": `code Main
  function f ()
      add (1)
    endFunction
endCode
`,
    // It has a List of its own.
    "/other/List.h": "header List\n  functions\n    add (i: int)\nendHeader\n",
  };
  assert.deepEqual(errorsIn(files), []);
  const expected = ["List.h:3 add", "List.k:2 add", "Main.k:3 add"];
  for (const place of [
    ["/lib/List.k", "|add"],
    ["/app/Main.k", "|add"],
  ]) {
    assert.deepEqual(references(files, place).sort(), expected);
  }
  assert.equal(references(files, ["/other/List.h", "|add"]).length, 1);
});

test("files of other directories count if a makefile links them", () => {
  const files = {
    makefile: "LIB = ../lib/\nos: Sys.o\n\tlddd Sys.o $(LIB)Low.o -o os\n",
    "Sys.h":
      "header Sys\n  functions\n    external Ring ()\n    f ()\nendHeader\n",
    "Sys.k":
      "code Sys\n  function f ()\n      Ring ()\n    endFunction\nendCode\n",
    "/lib/Low.s":
      "\t.text\n\t.import\t_P_Sys_f\n\t.export\tRing\nRing:\tjmp\t_P_Sys_f\n",
    "/other/Low.s": "\t.text\n\t.export\tRing\nRing:\tret\n",
  };
  for (const [place, expected] of [
    [["Sys.k", "|f ()"], "Low.s:2,4 Sys.h:4 Sys.k:2"],
    [["Sys.k", "|Ring"], "Low.s:3,4 Sys.h:3 Sys.k:3"],
    [["/lib/Low.s", "|Ring:"], "Low.s:3,4 Sys.h:3 Sys.k:3"],
  ]) {
    const found = edits(files, place, "g");
    assert.equal(byFile(shown(found)), expected);
    assert.deepEqual(errorsIn(applied(files, found, "g")), []);
  }
  // As if it were outside of a folder that is not trusted.
  delete files["/lib/Low.s"];
  assert.match(
    refusal(files, ["Sys.k", "|f ()"], "g"),
    /Low\.o is linked with this, but its source is not here/
  );
});

test("projects with the same library only count for names in the library", () => {
  const makefile = `Main.s: Main.k
\tkpl Main -d ../lib/
os: Main.o
\tlddd Main.o ../lib/Low.o -o os
`;
  const project = (directory) => ({
    [`${directory}/makefile`]: makefile,
    [`${directory}/Main.h`]: `header Main
  uses List
  functions
    external Ring ()
    f ()
  class Mine
    superclass Item
    methods
      Show ()
  endClass
endHeader
`,
    [`${directory}/Main.k`]: `code Main
  function f ()
      Ring ()
    endFunction
  behavior Mine
    method Show ()
      endMethod
  endBehavior
endCode
`,
  });
  const files = {
    ...{ ...project("/os"), ...project("/p2") },
    "/lib/Low.s": "\t.text\n\t.export\tRing\nRing:\tret\n",
    "/lib/List.h": `header List
  class Object
  endClass
  class Item
    superclass Object
    methods
      Show ()
  endClass
endHeader
`,
    "/lib/List.k": `code List
  behavior Item
    method Show ()
      endMethod
  endBehavior
endCode
`,
  };
  assert.deepEqual(errorsIn(files), []);
  const unfinished = {
    ...files,
    "/p2/New.h": "header New\n  uses Lsit\nendHeader\n",
    "/p2/New.k":
      "code New\n  function g ()\n      f ()\n      Ring ()\n    endFunction\nendCode\n",
    "/p2/Draft.s": "\t.text\n\tcall\t_P_Main_f\n",
  };
  const inOne = ["/os/Main.k", "|f ()"];
  for (const all of [files, unfinished]) {
    const found = edits(all, inOne, "g");
    assert.deepEqual(found.map((o) => o.path).sort(), [
      ...["/os/Main.h", "/os/Main.k"],
    ]);
  }
  // From wherever it starts, it reaches all that use the library.
  for (const place of [
    ["/os/Main.k", "|Ring"],
    ["/lib/Low.s", "|Ring:"],
  ]) {
    assert.equal(
      byFile(shown(edits(files, place, "g"))),
      "Low.s:2,3 Main.h:4,4 Main.k:3,3"
    );
    assert.match(refusal(unfinished, place, "g"), /'Ring' is in New\.k, line 4/);
  }
  for (const place of [
    ["/os/Main.k", "|Show"],
    ["/lib/List.k", "|Show"],
  ]) {
    assert.equal(
      byFile(shown(edits(files, place, "Print"))),
      "List.h:7 List.k:3 Main.h:9,9 Main.k:6,6"
    );
  }
  const { project: other, offset } = find(files, ["/os/Main.h", "|Item"]);
  assert.equal(byFile(shown(implementationsAt(other, offset))), "Main.h:6,6");
});

test("offsets are those of the editor, whatever the bytes are", () => {
  const files = {
    "T.h":
      "\ufeffheader T -- \u00e6\r\n  functions\r\n    f ()\r\nendHeader\r\n",
    "T.k":
      "code T\r\n  -- \u00e6\u{1f600}\r\n  function f ()\r\n    endFunction\r\nendCode\r\n",
  };
  assert.deepEqual(shown(edits(files, ["T.k", "|f ()"], "g")).sort(), [
    ...["T.h:3 f", "T.k:3 f"],
  ]);
  const damaged = { ...files, "T.h": files["T.h"].replace("\u00e6", "\ufffd") };
  assert.match(refusal(damaged, ["T.k", "|f ()"], "g"), /T\.h is not saved as/);
});

test("the index has every name of a program without errors", () => {
  const { own } = new Project(new Files(kernel), "/os/Main.k");
  const { uses } = nameIndexOf(own.analysis);
  assert.deepEqual(
    uses.filter(({ declaration }) => !declaration).map(({ text }) => text),
    []
  );
});
