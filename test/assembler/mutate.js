// Breaks programs in the ways that people do, and some others.  The same seed
// always gives the same program; "mutations.json" depends on it.

const { OPERATIONS } = require("../../out/parsers/blitz/assembler/operations");
const { randomNumbers } = require("../original");

const TOKENS =
  /![^\n]*|"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])'|[\w.]+|\+\+|--|<<|>>>?|[^\s\w]/g;
const NAMES = [...OPERATIONS.keys()];
const OPERANDS = [
  ...["r0", "r1", "r15", "f0", "f15", "r16", "R1", "sp", ".absolute"],
  ...["0", "1", "31", "32", "-1", "32767", "32768", "-32769", "65536"],
  ...["0x12340000", "0x80000000", "8388608", "3.14", "'a'", "'\\n'"],
  ...['"str"', '"four"', "zork", "_entry", "(1", "1)", "(1+2)", "~0", "-zork"],
  ...["[r1]", "[r1+4]", "[--r15]", "[r15++]", "[r1+r2]"],
];
const PUNCTUATION =
  "= , [ ] : ( ) + ++ - -- * / % << >> >>> & | ^ ~ < > ! ; #".split(" ");
const LINES = [
  ...["\t.text", "\t.data", "\t.bss", "\t.align", "\t.byte\t1", "\t.skip\t3"],
  ...["\t.skip\tzork", "\t.skip\t-5", "\tnop", "_entry:", "zork:", "zork = 5"],
  ...["zork = -late", "late = zork + 1", "\t.export\tzork", "\t.import\tzork"],
  ...["\tjmp\tzork", "\tbe\t10", "\tset\tzork,r1", "\tsethi\t0x1234,r1"],
  ...["\tadd\tr1,70000,r1", "\t.skip\t9000000", "label:\tnop"],
];
const FRAGMENTS = [
  ...[
    '"',
    "'",
    "\\",
    "\u201c",
    "\u00e9",
    "\r",
    "\0",
    "\t",
    "\n",
    "!",
    "(",
    ")",
  ],
  ...["0x", "1e", "1.", "1.5e3", "2.0e400", "99999999999", "4294967297"],
  ...["0x123456789", "'\\q'", '"\\xZ"', "\\x", "'\n", '"\\x\n', "(\n", "."],
];

function mutate(text, random) {
  const below = (n) => Math.floor(random() * n);
  const pick = (list) => list[below(list.length)];
  const tokens = [...text.matchAll(TOKENS)].filter(
    ([token]) => !token.startsWith("!")
  );
  if (tokens.length < 2) {
    return text;
  }
  const names = tokens.filter(
    ([token]) => /^[A-Za-z_]/.test(token) && !/^[rf]\d+$/.test(token)
  );
  const splice = (index, length, by) =>
    text.slice(0, index) + by + text.slice(index + length);
  const replace = (token, by) =>
    token ? splice(token.index, token[0].length, by) : text;
  const withLines = (change) => {
    const lines = text.split("\n");
    change(lines, below(lines.length));
    return lines.join("\n");
  };

  const mutations = [
    () => replace(pick(tokens), ""),
    () => {
      const token = pick(tokens);
      return replace(token, `${token[0]} ${token[0]}`);
    },
    () => replace(pick(tokens), pick(tokens)[0]),
    () => replace(pick(tokens), pick(NAMES)),
    () => replace(pick(tokens), pick(OPERANDS)),
    () => replace(pick(tokens), pick(PUNCTUATION)),
    () => {
      const token = pick(tokens);
      return replace(token, `${token[0]} ${pick(PUNCTUATION)}`);
    },
    () => replace(pick(names), "zork"),
    () => replace(pick(names), pick(names)?.[0]),
    () => withLines((lines, i) => lines.splice(i, 1)),
    () => withLines((lines, i) => lines.splice(i, 0, lines[i])),
    () =>
      withLines((lines, i) => {
        const [line] = lines.splice(i, 1);
        lines.splice(below(lines.length), 0, line);
      }),
    () => withLines((lines, i) => lines.splice(i, 0, pick(LINES))),
    () => withLines((lines, i) => lines.splice(i, 0, pick(LINES))),
    () => text.slice(0, below(text.length)),
    () => splice(below(text.length), 0, pick(FRAGMENTS)),
    () => splice(below(text.length), 1, ""),
  ];
  return pick(mutations)();
}

/** A copy of a case with one to four mutations. */
function mutateCase(original, seed) {
  const random = randomNumbers(seed * 7919);
  let { text } = original;
  for (let n = 1 + Math.floor(random() * 4); n > 0; n--) {
    text = mutate(text, random);
  }
  return { ...original, text };
}

module.exports = { mutateCase };
