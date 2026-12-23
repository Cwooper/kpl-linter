// Makes a program of an example in a hover, which has only a few lines.

/** What the examples use, by its name. */
const NAMES = {
  i: "var i: int",
  sum: "var sum: int",
  address: "var address: int",
  done: "var done: bool",
  p: "var p: ptr to Person",
  s: "var s: ptr to Student",
  person: "var person: Person",
  ten: "var ten: array [10] of int",
  numbers: "var numbers: ptr to array of int",
  risky: "functions external risky ()",
  TooMany: "errors TooMany (count: int)",
  Object: "class Object endClass",
  Person: `class Person
    superclass Object fields next: ptr to Person endClass`,
  Student: "class Student superclass Person endClass",
  Animal: "class Animal superclass Object endClass",
  Named: `interface Named
    messages name () returns ptr to array of char endInterface`,
};

const DECLARES =
  /^(functions|class|interface|const|enum|type|errors|var|function|behavior)\s/;

/** The declarations that the example needs; it makes up other names itself. */
function contextOf(example) {
  const found = new Map();
  const add = (text) => {
    for (const [name, declaration] of Object.entries(NAMES)) {
      const isUsed = new RegExp(`\\b${name}\\b`).test(text);
      const isOwn =
        new RegExp(`\\b(class|interface|errors)\\s+${name}\\b`).test(example) ||
        (DECLARES.test(example) && /^[a-z]/.test(name));
      if (isUsed && !isOwn && !found.has(name)) {
        found.set(name, declaration);
        add(declaration);
      }
    }
  };
  add(example);
  return [...found.values()].join("\n");
}

const file = (kind, name, text) => {
  const end = kind === "header" ? "endHeader" : "endCode";
  return { [`${name}.${kind[0] === "h" ? "h" : "k"}`]: `${kind} ${name}\n${text}\n${end}\n` };
};

const counter = (result) => `class Counter
  superclass Object fields count: int methods next () ${result} endClass`;

/** Returns { name, files }, for the package to compile. */
function programOf(example) {
  const [first] = example.split(/\s/);
  if (first === "header" || first === "code") {
    const main = "function main () endFunction";
    const files = {
      ...file("header", "System", "functions external print ()"),
      ...file("header", "List", ""),
      ...file("header", "Main", "functions main ()"),
      ...file("code", "Main", example.includes("main ()") ? main : ""),
      [first === "code" ? "Main.k" : "Main.h"]: `${example}\n`,
    };
    return { name: "Main", files };
  }

  let [inExample, inHeader, inCode] = ["", "", ""];
  if (/^(self|super)\./.test(example)) {
    inHeader = `${counter("")}
      class Other superclass Counter methods next () endClass`;
    inCode = `behavior Counter method next () count = 1 endMethod endBehavior
      behavior Other method next ()\n${example}\nendMethod endBehavior`;
  } else if (first === "behavior") {
    [inHeader, inCode] = [counter("returns int"), example];
  } else if (first === "function") {
    inCode = example;
  } else if (DECLARES.test(example)) {
    // Of what is in the header of another package, no code is expected.
    inExample = example;
  } else {
    inCode = `function test ()\n${example}\nendFunction`;
  }
  const context = contextOf(`${example}\n${inHeader}`);
  const files = {
    ...file("header", "Example", `${context}\n${inExample}`),
    ...file("header", "T", `uses Example\n${inHeader}`),
    ...file("code", "T", inCode),
  };
  return { name: "T", files };
}

module.exports = { programOf };
