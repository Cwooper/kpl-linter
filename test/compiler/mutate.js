// Breaks programs in the ways that people do, and some others.  The same seed
// always gives the same program: "mutations.json" depends on it.
const TOK = /--[^\n]*|\/\*[\s\S]*?\*\/|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|[A-Za-z]\w*|\d[\w.]*|[-+*\/\\!@#$%^&~`|?<>=]+|\S/g;
const KW = "alloc anyType array arraySize asInteger asPtrTo behavior bool break by case catch char class code const continue debug default do double else elseIf endBehavior endClass endCode endFor endFunction endHeader endIf endInterface endMethod endRecord endSwitch endTry endWhile enum errors extends external false fields for free function functions header if implements infix int interface isInstanceOf isKindOf messages method methods new null of prefix ptr record renaming return returns self sizeOf super superclass switch throw to true try type typeOfNull until uses var void while".split(" ");
const PUNC = "( ) { } [ ] , . : ; = + - * / & | == != < <= > >= << >> >>> && || ! % ^ @@".split(" ");
const TYPES = ["int", "char", "bool", "double", "void", "anyType", "ptr to int", "ptr to void", "ptr to char", "ptr to Object", "array [10] of int", "array [*] of char", "array of int", "record x: int endRecord", "function (int)", "ptr to function (int) returns int", "typeOfNull", "Object", "NoSuchType", "List [int]", "ptr to array [*] of char"];
const EXPRS = ["0", "1", "'a'", "true", "null", "self", "super", "3.14", '"str"', "x", "(1/0)", "0x80000000", "new Object", "sizeOf int", "&i", "*i", "foo ()", "i asInteger", "i asPtrTo char", "i arraySize", "-1", "!true", "i isKindOf Object", "i isInstanceOf int", "1 + true", "new int", "alloc array [3] of int { 3 of 0 }", "function () endFunction"];
const STMTS = ["break", "continue", "return", "return 1", "return null", "x = 1", "throw Nope ()", "debug", "free (1)", "if 1 endIf", "while true endWhile", "for i = 1 to 2 by 0 endFor", "switch 1 case 1: break case 1: break endSwitch", "try catch Foo (): endTry", "foo ()", "self.nope ()", "i = i", "do until 1"];
exports.mutate = (text, r) => {
  const pick = (a) => a[Math.floor(r() * a.length)];
  const toks = [...text.matchAll(TOK)].filter((m) => !/^(--|\/\*)/.test(m[0]));
  if (!toks.length) return text;
  const ids = toks.filter((m) => /^[A-Za-z]/.test(m[0]) && !KW.includes(m[0]));
  const rep = (m, s) => text.slice(0, m.index) + s + text.slice(m.index + m[0].length);
  const lines = text.split("\n");
  const typeish = toks.filter((m) => /^(int|char|bool|double|anyType|void)$/.test(m[0]));
  const lits = toks.filter((m) => /^(\d|'|"|true$|false$|null$)/.test(m[0]));
  const k = Math.floor(r() * 24);
  const t = pick(toks);
  const block = () => {
    const from = Math.floor(r() * lines.length);
    const i = lines.findIndex((l, i) => i >= from && /^\s*(function|method)\b/.test(l));
    const j = lines.findIndex((l, j) => j > i && /end(Function|Method)/.test(l));
    return i < 0 || j < 0 ? null : [i, j];
  };
  switch (k) {
    case 0: return rep(t, "");
    case 1: return rep(t, t[0] + " " + t[0]);
    case 2: { const i = Math.floor(r() * (toks.length - 1)); const a = toks[i], b = toks[i + 1]; if (!b) return text; return text.slice(0, a.index) + b[0] + text.slice(a.index + a[0].length, b.index) + a[0] + text.slice(b.index + b[0].length); }
    case 3: return rep(t, pick(KW));
    case 4: return rep(t, pick(PUNC));
    case 5: return rep(t, pick([...KW, ...PUNC]) + " " + t[0]);
    case 6: case 7: case 8: return ids.length ? rep(pick(ids), pick(ids)[0]) : text;
    case 9: return ids.length ? rep(pick(ids), "zork") : text;
    case 10: case 11: return typeish.length ? rep(pick(typeish), pick(TYPES)) : text;
    case 12: case 13: return lits.length ? rep(pick(lits), pick(EXPRS)) : text;
    case 14: { const i = Math.floor(r() * lines.length); lines.splice(i, 1); return lines.join("\n"); }
    case 15: { const i = Math.floor(r() * lines.length); lines.splice(i, 0, lines[i]); return lines.join("\n"); }
    case 16: { const i = Math.floor(r() * lines.length), j = Math.floor(r() * lines.length); const [l] = lines.splice(i, 1); lines.splice(j, 0, l); return lines.join("\n"); }
    case 17: { const i = Math.floor(r() * lines.length); lines.splice(i, 0, pick(STMTS)); return lines.join("\n"); }
    case 18: return text.slice(0, Math.floor(r() * text.length));
    case 19: { const i = Math.floor(r() * text.length); return text.slice(0, i) + pick(['"', "'", "\\", "\u201c", "\r", "\0", ";", "/*", "--", "0x", "1e", "1.", "99999999999", "'\\q'", '"\\xZ"', "\u00e9", "=", "1.5e3", "2.0e400", "0x123456789", "4294967297"]) + text.slice(i); }
    case 20: { const ops = toks.filter((m) => /^[-+*\/!%^&|<>=]+$/.test(m[0]) && m[0] !== "="); return ops.length ? rep(pick(ops), pick(PUNC.slice(11))) : text; }
    case 21: { const b = block(); if (!b) return text; lines.splice(b[0], b[1] - b[0] + 1); return lines.join("\n"); }
    case 22: { const b = block(); if (!b) return text; lines.splice(b[0], 0, ...lines.slice(b[0], b[1] + 1)); return lines.join("\n"); }
    default: return ids.length ? rep(pick(ids), pick(EXPRS)) : text;
  }
};
