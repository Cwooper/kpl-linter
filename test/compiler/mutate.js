// Breaks programs in the ways that people do, and some others.  The same seed
// always gives the same program; "mutations.json" depends on it.

const { keywords } = require("../../out/parsers/kpl/compiler/lexer");

const TOKENS =
  /--[^\n]*|\/\*[\s\S]*?\*\/|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|[A-Za-z]\w*|\d[\w.]*|[-+*/\\!@#$%^&~`|?<>=]+|\S/g;
const OPERATORS =
  "= + - * / & | == != < <= > >= << >> >>> && || ! % ^ @@".split(" ");
const PUNCTUATION = "(){}[],.:;".split("").concat(OPERATORS);
const TYPES = [
  ...["int", "char", "bool", "double", "void", "anyType", "typeOfNull"],
  ...["Object", "NoSuchType", "List [int]", "ptr to int", "ptr to void"],
  ...["ptr to Object", "array [10] of int", "array [*] of char"],
  ...["array of int", "ptr to array of char", "record x: int endRecord"],
  ...["function (int)", "ptr to function (int) returns int"],
];
const EXPRESSIONS = [
  ...["0", "1", "-1", "3.14", "0x80000000", "'a'", '"str"', "true", "null"],
  ...["self", "super", "x", "(1/0)", "&i", "*i", "!true", "1 + true"],
  ...["foo ()", "i asInteger", "i asPtrTo char", "i arraySize"],
  ...["i isKindOf Object", "i isInstanceOf int", "sizeOf int", "new int"],
  ...["new Object", "alloc array [3] of int { 3 of 0 }"],
  ...["function () endFunction"],
];
const STATEMENTS = [
  ...["break", "continue", "return", "return 1", "debug", "free (1)"],
  ...["x = 1", "i = i", "foo ()", "self.nope ()", "throw Nope ()"],
  ...["if 1 endIf", "while true endWhile", "do until 1"],
  ...["for i = 1 to 2 by 0 endFor", "try catch Foo (): endTry"],
  "switch 1 case 1: break case 1: break endSwitch",
];
const FRAGMENTS = [
  ...['"', "'", "\\", "\u201c", "\u00e9", "\r", "\0", ";", "/*", "--", "="],
  ...["0x", "1e", "1.", "1.5e3", "2.0e400", "99999999999", "4294967297"],
  ...["0x123456789", "'\\q'", '"\\xZ"'],
];

/** Numbers from 0 to 1 (mulberry32). */
function randomNumbers(seed) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function mutate(text, random) {
  const below = (n) => Math.floor(random() * n);
  const pick = (list) => list[below(list.length)];
  const tokens = [...text.matchAll(TOKENS)].filter(
    ([token]) => !/^(--|\/\*)/.test(token)
  );
  if (tokens.length < 2) {
    return text;
  }
  const matching = (pattern) => tokens.filter(([token]) => pattern.test(token));
  const names = matching(/^[A-Za-z]/).filter(
    ([token]) => !keywords.includes(token)
  );
  const types = matching(/^(int|char|bool|double)$/);
  const constants = matching(/^(\d|'|"|true$|null$)/);
  const operators = matching(/^[-+*/!%^&|<>=]+$/);
  const replace = (token, by) =>
    token
      ? text.slice(0, token.index) +
        by +
        text.slice(token.index + token[0].length)
      : text;

  const withLines = (change) => {
    const lines = text.split("\n");
    change(lines);
    return lines.join("\n");
  };
  /** The lines of a function or method, as a start and a count. */
  const routineIn = (lines) => {
    const from = below(lines.length);
    const first = lines.findIndex(
      (line, i) => i >= from && /^\s*(function|method)\b/.test(line)
    );
    const last = lines.findIndex(
      (line, i) => i > first && /end(Function|Method)/.test(line)
    );
    return first < 0 || last < 0 ? [0, 0] : [first, last - first + 1];
  };

  const mutations = [
    () => replace(pick(tokens), ""),
    () => {
      const token = pick(tokens);
      return replace(token, `${token[0]} ${token[0]}`);
    },
    () => {
      const i = below(tokens.length - 1);
      const [a, b] = [tokens[i], tokens[i + 1]];
      const between = text.slice(a.index + a[0].length, b.index);
      const after = text.slice(b.index + b[0].length);
      return text.slice(0, a.index) + b[0] + between + a[0] + after;
    },
    () => replace(pick(tokens), pick(keywords)),
    () => replace(pick(tokens), pick(PUNCTUATION)),
    () => {
      const token = pick(tokens);
      const before = pick([...keywords, ...PUNCTUATION]);
      return replace(token, `${before} ${token[0]}`);
    },
    () => replace(pick(operators), pick(OPERATORS)),
    () => replace(pick(names), "zork"),
    () => replace(pick(names), pick(names)?.[0]),
    () => replace(pick(names), pick(names)?.[0]),
    () => replace(pick(names), pick(EXPRESSIONS)),
    () => replace(pick(types), pick(TYPES)),
    () => replace(pick(types), pick(TYPES)),
    () => replace(pick(constants), pick(EXPRESSIONS)),
    () => withLines((lines) => lines.splice(below(lines.length), 1)),
    () =>
      withLines((lines) => {
        const i = below(lines.length);
        lines.splice(i, 0, lines[i]);
      }),
    () =>
      withLines((lines) => {
        const [line] = lines.splice(below(lines.length), 1);
        lines.splice(below(lines.length), 0, line);
      }),
    () =>
      withLines((lines) =>
        lines.splice(below(lines.length), 0, pick(STATEMENTS))
      ),
    () => text.slice(0, below(text.length)),
    () => {
      const i = below(text.length);
      return text.slice(0, i) + pick(FRAGMENTS) + text.slice(i);
    },
    () => withLines((lines) => lines.splice(...routineIn(lines))),
    () =>
      withLines((lines) => {
        const [first, count] = routineIn(lines);
        lines.splice(first, 0, ...lines.slice(first, first + count));
      }),
  ];
  return pick(mutations)();
}

/** A copy of a case with one to three mutations. */
function mutateCase(original, seed) {
  const random = randomNumbers(seed * 7919);
  const files = { ...original.files };
  const names = Object.keys(files);
  for (let n = 1 + Math.floor(random() * 3); n > 0; n--) {
    const name = names[Math.floor(random() * names.length)];
    files[name] = mutate(files[name], random);
  }
  return { ...original, files };
}

module.exports = { mutateCase };
