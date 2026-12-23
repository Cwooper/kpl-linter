import type { Analysis } from "./analysis";
import {
  Behavior,
  ClassDef,
  FunctionDef,
  Method,
  MethodProto,
  VariableExpr,
} from "./compiler/ast";
import {
  addBefore,
  addBelow,
  change,
  changeText,
  FileEdit,
  headingAt,
  indentOf,
  KplFix,
  next,
} from "./changes";
import { extractFileIndex, Token } from "./compiler/lexer";
import { Op } from "./compiler/symbols";
import { classOf, nameOf, nodeAt, routineOf } from "./program";
import { SourceTokens, sourceTokens } from "./sourceTokens";

// Changes that keep a header and its code file, or a class and its behavior, in
// step.

interface Place {
  readonly source: SourceTokens;
  readonly i: number;
}

function placeOf(token: Token, analysis: Analysis): Place | undefined {
  const { state } = analysis;
  const file = token.tokenPos && state.files[extractFileIndex(token)]?.name;
  if (!file) {
    return undefined;
  }
  const source = sourceTokens(analysis, file);
  return { source, i: source.indexOf(token) };
}

/** The heading of a routine or a prototype as it is written. */
function headingText({ source, i }: Place): string | undefined {
  const heading = headingAt(source, i);
  return heading && source.written(heading.start, heading.end);
}

/** Lists a method of a behavior in its class. */
export function listMethod(token: Token, analysis: Analysis): KplFix[] {
  const method = nodeAt(token, Op.METHOD, analysis.state) as Method | undefined;
  const place = placeOf(token, analysis);
  const cl = method?.myClass && placeOf(method.myClass.tokn, analysis);
  const heading = place && headingText(place);
  if (!cl || !heading) {
    return [];
  }
  const { source, i } = cl;
  const end = next(source, i, Op.END_CLASS);
  const methods = next(source, i, Op.METHODS);
  const indent = indentOf(source, i);
  const hasMethods = methods < end;
  const first = hasMethods && methods + 1 < end ? methods + 1 : undefined;
  const text =
    first && source.startsLine(first)
      ? `${indentOf(source, first)}${heading}`
      : `${hasMethods ? "" : `${indent}  methods\n`}${indent}    ${heading}`;
  const title = `Add '${nameOf(method)}' to the class '${method.myClass.id}'`;
  return [addBelow(source, end - 1, text, title)];
}

/** What a routine without code can return, by the first word of the type. */
const FIRST_VALUES: Record<string, string | undefined> = {
  int: "0",
  bool: "false",
  char: "'\\0'",
  double: "0.0",
  ptr: "null",
};

/** A routine with nothing in it yet; undefined for some types of results. */
function emptyRoutine(
  word: "function" | "method",
  proto: Token,
  indent: string,
  analysis: Analysis
): string | undefined {
  const place = placeOf(proto, analysis);
  const heading = place && headingText(place);
  if (!place || !heading) {
    return undefined;
  }
  const { source, i } = place;
  const { end } = headingAt(source, i)!;
  let depth = 0;
  let type: string | undefined;
  for (let at = i; at <= end; at++) {
    depth += /^[([]$/.test(source.textAt(at)) ? 1 : 0;
    depth -= /^[)\]]$/.test(source.textAt(at)) ? 1 : 0;
    if (!depth && type === undefined && source.type(at) === Op.RETURNS) {
      type = source.textAt(at + 1);
    }
  }
  const value = type && FIRST_VALUES[type];
  if (type && !value) {
    return undefined;
  }
  return [
    `${indent}${word} ${heading}`,
    ...(value ? [`${indent}  return ${value}`] : []),
    `${indent}${word === "method" ? "endMethod" : "endFunction"}`,
  ].join("\n");
}

/** Adds a method to a behavior, or the behavior if there is none. */
export function addMethod(token: Token, analysis: Analysis): KplFix[] {
  const { state } = analysis;
  const proto = nodeAt(token, Op.METHOD_PROTO, state) as
    | MethodProto
    | undefined;
  const cl = proto && classOf(proto, state);
  const behavior = state.parsedNodes.find(
    (node) => node.op === Op.BEHAVIOR && (node as Behavior).id === cl?.id
  );
  const place = behavior && placeOf(behavior.tokn, analysis);
  if (!proto || !cl) {
    return [];
  } else if (!place) {
    return addBehavior(cl, analysis);
  }
  const { source, i } = place;
  const end = next(source, i, Op.END_BEHAVIOR);
  const indent = `${indentOf(source, i)}  `;
  const text = emptyRoutine("method", token, indent, analysis);
  return text
    ? [
        {
          ...addBelow(source, end - 1, `\n${text}`, `Add '${nameOf(proto)}'`),
          title: `Add an empty method '${nameOf(proto)}'`,
          isGuess: true,
        },
      ]
    : [];
}

function addBehavior(cl: ClassDef, analysis: Analysis): KplFix[] {
  const methods: (string | undefined)[] = [];
  const own = placeOf(cl.tokn, analysis);
  for (let p = cl.methodProtos; p; p = p.next) {
    const place = placeOf(p.tokn, analysis);
    const isOwn =
      own &&
      place?.source === own.source &&
      own.i < place.i &&
      place.i < next(own.source, own.i, Op.END_CLASS);
    if (isOwn) {
      methods.push(emptyRoutine("method", p.tokn, "    ", analysis));
    }
  }
  const title = `Add a behavior for '${cl.id}' with empty methods`;
  return methods.includes(undefined)
    ? []
    : addToCode(
        `  behavior ${cl.id}\n${methods.join("\n\n")}\n  endBehavior`,
        title,
        analysis
      );
}

/** Below all else in the code file of the package. */
function addToCode(text: string, title: string, analysis: Analysis): KplFix[] {
  const file = `${analysis.options.packageName}.k`;
  if (!analysis.source(file)) {
    return [];
  }
  const source = sourceTokens(analysis, file);
  const end = next(source, 0, Op.END_CODE);
  return end > 0 && end < source.tokens.length
    ? [{ ...addBelow(source, end - 1, `\n${text}`, title), isGuess: true }]
    : [];
}

/** Adds the function that a header lists. */
export function addFunction(token: Token, analysis: Analysis): KplFix[] {
  const text = emptyRoutine("function", token, "  ", analysis);
  const title = `Add an empty function '${token.value}'`;
  return text ? addToCode(text, title, analysis) : [];
}

/** Lists "main" in the header. */
export function listMain(analysis: Analysis): KplFix[] {
  const source = sourceTokens(analysis, `${analysis.options.packageName}.h`);
  const functions = next(source, 0, Op.FUNCTIONS);
  const end = next(source, 0, Op.END_HEADER);
  const title = "Add 'main ()' to the header file";
  if (functions < end && source.startsLine(functions + 1)) {
    const indent = indentOf(source, functions + 1);
    const at = functions + 1;
    return [addBefore(source, at, `main ()\n${indent}`, title)];
  }
  return end > 0 && end < source.tokens.length
    ? [addBelow(source, end - 1, "\n  functions\n    main ()", title)]
    : [];
}

/** The two headings that should be the same, given a token in the first one. */
function headings(
  token: Token,
  analysis: Analysis
): { here: Place; there: Place; where: string } | undefined {
  const routine = routineOf(token, analysis.state);
  const isMethod = routine?.op === Op.METHOD;
  const proto = isMethod
    ? (routine as Method).myMethodProto
    : (routine as FunctionDef | undefined)?.myProto;
  const here = routine && placeOf(routine.tokn, analysis);
  const there = proto && placeOf(proto.tokn, analysis);
  const where = isMethod ? "class" : "header file";
  return here && there ? { here, there, where } : undefined;
}

/** Makes a heading the same as the one that declares it, or that one as this. */
export function matchHeadings(token: Token, analysis: Analysis): KplFix[] {
  const found = headings(token, analysis);
  const [here, there] = [found?.here, found?.there].map((place) => {
    const heading = place && headingAt(place.source, place.i);
    return heading && { source: place.source, ...heading };
  });
  return found && here && there
    ? [
        matchTokens(here, there, `Change this to match the ${found.where}`),
        matchTokens(there, here, `Change the ${found.where} to match this`),
      ]
    : [];
}

/** The tokens of a file from one to another. */
interface Tokens {
  readonly source: SourceTokens;
  readonly start: number;
  readonly end: number;
}

/** Without a comment or the end of a line. */
const PLAIN_SPACE = /^[ \t]*$/;

/** Changes only those that differ, to keep the comments and the line breaks. */
function matchTokens(here: Tokens, there: Tokens, title: string): KplFix {
  const { source } = here;
  const isSame = (i: number, n: number) =>
    source.textAt(i) === there.source.textAt(n);
  const hasPlainSpace = (i: number) => PLAIN_SPACE.test(source.spaceBefore(i));
  const spaceThere = (n: number) => {
    const space = there.source.spaceBefore(n);
    return PLAIN_SPACE.test(space) ? space : " ";
  };
  /** Makes tokens those of the other heading, with the space on a side. */
  const matched = (
    { start, end }: Omit<Tokens, "source">,
    { start: from, end: to }: Omit<Tokens, "source">,
    withSpace: { before: boolean; after: boolean }
  ): KplFix => {
    let text = there.source.written(from, to);
    let first = source.tokens[start].start;
    let last = source.tokens[end].end;
    if (withSpace.before && start > here.start && hasPlainSpace(start)) {
      text = spaceThere(from) + text;
      first = source.tokens[start - 1].end;
    }
    if (withSpace.after && end < here.end && hasPlainSpace(end + 1)) {
      text += spaceThere(to + 1);
      last = source.tokens[end + 1].start;
    }
    return changeText(source, first, last, text, title);
  };
  const shift = there.start - here.start;
  if (here.end + shift === there.end) {
    const all = Array.from(
      { length: here.end - here.start + 1 },
      (_, n) => here.start + n
    );
    const isWord = (text: string) => /^\w/.test(text);
    const hasSameShape = all.every(
      (i) =>
        isWord(source.textAt(i)) === isWord(there.source.textAt(i + shift))
    );
    const edits = all
      .filter((i) => !isSame(i, i + shift))
      .flatMap((i) => {
        const n = i + shift;
        // The space between two of them comes with the second one.
        const after = !hasSameShape && isSame(i + 1, n + 1);
        return matched(
          { start: i, end: i },
          { start: n, end: n },
          { before: !hasSameShape, after }
        ).edits;
      });
    return { title, edits };
  }
  let { start, end } = here;
  let { start: from, end: to } = there;
  while (start <= end && from <= to && isSame(start, from)) {
    start++;
    from++;
  }
  while (start <= end && from <= to && isSame(end, to)) {
    end--;
    to--;
  }
  if (start > end || from > to) {
    // With a token next to it, the space comes from the other heading as well.
    if (end < here.end) {
      end++;
      to++;
    } else {
      start--;
      from--;
    }
  }
  // Next to a token that is the same in both, the space is right.
  const fix = matched(
    { start, end },
    { start: from, end: to },
    { before: !isSame(start, from), after: !isSame(end, to) }
  );
  while (end > start && !source.commentsBefore(end).length) {
    end--;
  }
  return { ...fix, isGuess: end > start }; // It would take a comment away.
}

/** Gives a parameter the name that it has in the other heading, or that this. */
export function matchParameters(
  token: Token,
  other: Token,
  analysis: Analysis
): KplFix[] {
  const where = headings(token, analysis)?.where;
  const place = placeOf(other, analysis);
  const parameter = nodeAt(token, Op.PARAMETER, analysis.state);
  if (!where || !place || !parameter) {
    return [];
  }
  const [name, otherName] = [token, other].map(({ value }) => String(value));
  const uses = analysis.state.parsedNodes.filter(
    (node) => (node as VariableExpr).myDef === parameter
  );
  const edits = [token, ...uses.map(({ tokn }) => tokn)].flatMap((at) =>
    renameAt(at, otherName, analysis)
  );
  const { source, i } = place;
  return [
    { title: `Rename '${name}' to '${otherName}' here`, edits },
    change(
      source,
      i,
      i,
      name,
      `Change '${otherName}' to '${name}' in the ${where}`
    ),
  ];
}

export function renameAt(
  token: Token,
  name: string,
  analysis: Analysis
): FileEdit[] {
  const place = placeOf(token, analysis);
  return place ? [...change(place.source, place.i, place.i, name).edits] : [];
}

// ------------------------------------------------------------------- "uses"

/** The header of a package that a file belongs to, and its "uses" clause. */
function usesOf(file: string, analysis: Analysis) {
  const name = file.replace(/\.\w+$/, "");
  const header = analysis.state.headerMapping?.find(name);
  return header && analysis.source(`${name}.h`)
    ? { header, source: sourceTokens(analysis, `${name}.h`) }
    : undefined;
}

/**
 * Adds each package that has a name in its header and is not used yet.  Whether
 * it declares the name shows when the fix is tried.
 */
export function useFixes(
  name: string,
  file: string,
  headers: ReadonlyMap<string, string>,
  analysis: Analysis
): KplFix[] {
  const found = usesOf(file, analysis);
  if (!found || !/^\w+$/.test(name)) {
    return [];
  }
  const { header, source } = found;
  const used = new Set([header.packageName]);
  let last = header.uses;
  for (let uses = header.uses; uses; uses = uses.next) {
    used.add(uses.id);
    last = uses;
  }
  const word = new RegExp(`\\b${name}\\b`);
  const packages = [...headers]
    .filter(([other, text]) => !used.has(other) && word.test(text))
    .map(([other]) => other);
  return packages.map((other) => {
    const title = `Add 'uses ${other}' to ${source.file}`;
    if (!last) {
      return addBelow(source, 1, `\n  uses ${other}`, title);
    }
    // After "renaming" comes a list of its own.
    const isFirst = !!last.renamings;
    const token = isFirst ? header.uses.tokn : last.tokn;
    const i = source.indexOf(token);
    const text = isFirst
      ? `${other}, ${token.value}`
      : `${token.value}, ${other}`;
    return change(source, i, i, text, title);
  });
}
