import * as path from "path";
import { tokenize as tokenizeAssembly } from "../parsers/blitz/assembler/lexer";
import type {
  AstNode,
  FunctionDef,
  SendExpr,
} from "../parsers/kpl/compiler/ast";
import {
  extractFileIndex,
  Token,
  tokenize,
} from "../parsers/kpl/compiler/lexer";
import type { CompilerState } from "../parsers/kpl/compiler/state";
import { stringObject } from "../parsers/kpl/compiler/strings";
import { Op } from "../parsers/kpl/compiler/symbols";
import type { NameUse } from "../parsers/kpl/nameIndex";
import { sourceTokens } from "../parsers/kpl/sourceTokens";
import { comparePackages } from "./comparePackages";
import {
  linkedByAssembly,
  linkedByKpl,
  LinkedName,
  reservedFor,
  shareProgram,
  USED_BY_RUNTIME,
} from "./links";
import { AssemblyFile, Package, Project, withoutExtension } from "./project";
import { placeOf, refuse } from "./refusal";
import {
  namesLikeIt,
  Occurrence,
  occurrencesIn,
  referenceAt,
  SharedName,
  useAt,
} from "./sharedName";

/** A name that can be changed, if the new one fits. */
interface Target {
  /** The word at the cursor. */
  readonly text: string;
  readonly at: Occurrence;
  /** Undefined for one that only its own assembly file knows. */
  readonly name: SharedName | undefined;
  /**
   * Of a name after "renaming", which other packages and the linker know by
   * another one.
   */
  readonly isAlias: boolean;
}

/** The word that a rename at an offset would change. */
export function renamableAt(project: Project, offset: number): Occurrence {
  const { at, text } = targetAt(project, offset);
  return withoutPrefix(at, text);
}

/**
 * All places to change so that the program stays the same.  To be certain, this
 * checks every package again as it would be, and compares.
 */
export function rename(
  project: Project,
  offset: number,
  newText: string
): readonly Occurrence[] {
  const target = targetAt(project, offset);
  const { text, name, at, isAlias } = target;
  if (newText === text) {
    return [];
  }
  if (!name) {
    const file = project.assemblyFile(at.path);
    checkInAssembly(file, at.text, newText);
    return inUtf8(occurrencesIn(file, at.text));
  }
  if (name.paths.length > 0) {
    checkNewName(text, newText);
  }
  if (isAlias) {
    name.keepAlias(text, project.own!);
  }
  const inKpl = name.usesInKpl().filter((use) => use.text === text);
  checkPackages(target, name, inKpl, newText);
  if (isAlias) {
    return inUtf8(inKpl);
  }
  checkLinking(project, target, name, newText);
  const inAssembly = name
    .usesInAssembly(project)
    .map((o) => withoutPrefix(o, text));
  return inUtf8([...inKpl, ...inAssembly]);
}

/** In assembly, the name in KPL is only the end of the linked one. */
function withoutPrefix(occurrence: Occurrence, text: string): Occurrence {
  const { end } = occurrence.span;
  return { ...occurrence, text, span: { start: end - text.length, end } };
}

// ----------------------------------------------------- What is at the cursor

function targetAt(project: Project, offset: number): Target {
  const { file, own } = project;
  if (!own) {
    return targetInAssembly(project, project.assemblyFile(file), offset);
  }
  const use = useAt(own, file, offset);
  if (!use) {
    return refuse("Put the cursor on a name to rename it");
  }
  const { text, declaration, isBuiltIn } = use;
  if (isBuiltIn) {
    return refuse(`'${text}' is built into KPL and cannot be renamed`);
  } else if (!declaration) {
    return refuse(
      `It is not known what '${text}' is here; fix the errors about it first`
    );
  }
  const declared = own.index.uses.find(({ token }) => token === declaration);
  if (declared?.node.op === Op.HEADER) {
    return refuse(
      `A package has the name of its files, so rename ${declared.text}.h and ${declared.text}.k instead, and then the name in 'header', 'code', and 'uses'`
    );
  }
  const name = SharedName.ofKpl(project, own, declaration);
  const { start, end } = own.analysis.spanOf(use.token)!;
  const at: Occurrence = {
    ...{ path: file, text, span: { start, end } },
    isDeclaration: use.isDeclaration,
    source: own.analysis.source(use.file)!,
  };
  if (declared?.node.op === Op.CLASS_DEF && text === stringObject) {
    return refuse(
      "The class without a superclass is always 'Object', so it has to keep its name"
    );
  }
  const isAlias = declared?.text !== text;
  if (!isAlias) {
    checkOldName(name, text);
  }
  checkErrorsNear(name, text, declared?.node);
  return { text, at, name, isAlias };
}

function targetInAssembly(
  project: Project,
  file: AssemblyFile,
  offset: number
): Target {
  const reference = referenceAt(file, offset);
  if (!reference) {
    return refuse("Put the cursor on a name to rename it");
  }
  const { base, name: unit } = path.parse(file.path);
  if (project.isGenerated(file.path)) {
    return refuse(`The compiler writes ${base}, so rename this in ${unit}.k`);
  }
  const { name: text } = reference.symbol;
  const at = occurrencesIn(file, text).find(
    ({ span }) => span.start === file.analysis.source.offsetOf(reference.start)
  )!;
  const local = { text, at, name: undefined, isAlias: false };
  const linked = linkedByAssembly(file, text);
  if (!linked) {
    checkReserved(text);
    return local;
  }
  const name = SharedName.ofAssembly(project, linked);
  checkOldName(name, text);
  const inKpl = name.usesInKpl().find(({ isDeclaration }) => isDeclaration);
  checkErrorsNear(name, inKpl?.text ?? text, undefined);
  return { ...local, text: inKpl?.text ?? text, name };
}

function checkReserved(linkedName: string): void {
  const reason = reservedFor(linkedName);
  if (reason) {
    refuse(`'${linkedName}' ${reason}, so it has to keep its name`);
  }
}

/** That all files with the name are here and known, as the linker sees it. */
function checkOldName({ linked, uncertain }: SharedName, text: string): void {
  const isInAssembly = [...linked].some(({ token }) => !token);
  for (const { name } of linked) {
    checkReserved(name);
    if (!isInAssembly && USED_BY_RUNTIME.test(name)) {
      refuse(
        `The BLITZ file Runtime.s uses '${text}', and is not here to be changed with it`
      );
    }
  }
  const definitions = [...linked].filter(({ isDefined }) => isDefined);
  if (linked.size > 0 && !definitions.length) {
    refuse(
      `No assembly file here defines '${text}' with an '.export', so renaming it would leave out the file that does`
    );
  } else if (uncertain.size > 0 && definitions.length > 1) {
    const files = definitions.map((d) => path.basename(d.path)).join(" and ");
    refuse(
      `${files} define '${text}', and no makefile here tells which one this is about`
    );
  }
}

// ------------------------------------------------------------ The new name

/** For a name in KPL.  Whether it is taken already is for the compiler. */
function checkNewName(old: string, name: string): void {
  const [token, ...rest] = tokenize("", `${name}\n`);
  const isWhole = !rest.length && token?.end === name.length;
  if (tokenize("", old)[0]?.type === Op.OPERATOR) {
    if (!isWhole || token.type !== Op.OPERATOR) {
      refuse(`'${old}' is an operator, and '${name}' is not one`);
    }
  } else if (!/^[a-z]\w*$/i.test(name) || !isWhole) {
    refuse(
      `'${name}' cannot be a name: a name starts with a letter, and has only letters, digits, and '_'`
    );
  } else if (token.type !== Op.ID) {
    refuse(`'${name}' is a word of KPL and cannot be a name`);
  }
}

function checkInAssembly(
  { path: file, analysis }: AssemblyFile,
  old: string,
  name: string
): void {
  const [token, next] = tokenizeAssembly(name).tokens;
  if (token.kind === "operation") {
    refuse(`'${name}' is an op-code of Blitz assembly and cannot be a name`);
  } else if (token.kind === "register" || token.kind === "floatRegister") {
    refuse(`'${name}' is a register and cannot be a name`);
  } else if (
    !/^[a-z_]\w*$/i.test(name) ||
    token.kind !== "name" ||
    next.kind !== "endOfFile"
  ) {
    refuse(
      `'${name}' cannot be a name: a name starts with a letter or '_', and has only letters, digits, and '_'`
    );
  }
  checkNotReserved(name);
  const { assembly, source, tokens, isCut } = analysis;
  const taken = assembly.symbols.get(name)?.references[0];
  if (taken) {
    refuse(`There already is a '${name}' in ${placeOf(file, source, taken)}`);
  }
  const known = new Set(
    assembly.symbols.get(old)?.references.map(({ start }) => start)
  );
  const lost = tokens.find(
    ({ kind, text, start }) =>
      kind === "name" && text === old && !known.has(start)
  );
  if (lost || isCut) {
    refuse(
      lost
        ? hiddenByError(old, placeOf(file, source, lost))
        : `${path.basename(file)} is too long to rename a name in it`
    );
  }
}

function checkNotReserved(name: string): void {
  const reason = reservedFor(name);
  if (reason) {
    refuse(`'${name}' ${reason}, so nothing else can have this name`);
  }
}

/** That the new name does not mean something else to the linker. */
function checkLinking(
  project: Project,
  { text }: Target,
  { linked, packages }: SharedName,
  newText: string
): void {
  if (!linked.size) {
    return;
  }
  const { programs } = project;
  const inKpl = linkedByKpl(packages);
  for (const known of linked) {
    const newName = known.name.slice(0, -text.length) + newText;
    checkNotReserved(newText);
    checkNotReserved(newName);
    if (!known.token) {
      checkInAssembly(project.assemblyFile(known.path), known.name, newName);
    }
    const taken = namesLikeIt(newName, inKpl, project).find((other) =>
      shareProgram(known, other, programs)
    );
    if (taken) {
      const [here, there] = [known, taken].map((n) => path.basename(n.path));
      refuse(
        `'${newName}' is already a name in ${there}, which can be linked with ${here}`
      );
    }
    checkImports(project, known, programs);
    for (const unit of programs
      .filter((p) => [...known.units].some((u) => p.has(u)))
      .flatMap((program) => [...program])) {
      if (project.isOnlyObject(unit)) {
        const object = path.basename(unit);
        refuse(
          `${object}.o is linked with this, but its source is not here, so it may still use the name '${known.name}'`
        );
      }
    }
  }
}

/** That no assembly file has the name without saying where it is from. */
function checkImports(
  project: Project,
  known: LinkedName,
  programs: readonly ReadonlySet<string>[]
): void {
  for (const file of project.assemblyWith(known.name)) {
    const { assembly, source, tokens } = file.analysis;
    const { base, imported } = assembly.symbols.get(known.name) ?? {};
    const place = tokens.find(
      ({ kind, text }) => kind === "name" && text === known.name
    );
    const units = new Set([withoutExtension(file.path)]);
    if (
      place &&
      base === undefined &&
      !imported &&
      shareProgram(known, { units }, programs)
    ) {
      refuse(hiddenByError(known.name, placeOf(file.path, source, place)));
    }
  }
}

// ------------------------------------------------- What the compiler thinks

const MEMBERS = new Set([
  ...[Op.CLASS_FIELD, Op.RECORD_FIELD, Op.METHOD_PROTO, Op.METHOD],
]);
const LOCALS = new Set([Op.LOCAL, Op.PARAMETER]);

/**
 * That each place with the old name is known to be this name or another one.
 * With an error near it, a place may not be.
 */
function checkErrorsNear(
  name: SharedName,
  text: string,
  declaredBy: AstNode | undefined
): void {
  const units = new Set(name.paths.map(withoutExtension));
  for (const pack of name.packages) {
    const isUser = pack.paths.some((file) => units.has(withoutExtension(file)));
    if (!isUser && !hasUnknownUses(pack)) {
      continue;
    }
    const { analysis, index } = pack;
    const { state } = analysis;
    pack.paths.forEach((file, i) => {
      const { name: fileName, bytes } = state.files[i];
      // Of its other files, their own packages know more.
      if (!pack.isOwnFile(file) || !bytes.includes(text)) {
        return;
      }
      const uses = new Map(
        index.uses
          .filter((use) => use.file === fileName && use.text === text)
          .map((use) => [use.token.start, use])
      );
      const isLocal = declaredBy && LOCALS.has(declaredBy.op);
      const routineAt = routinesIn(state, i);
      const scopes = new Set(name.startsIn(file).map(routineAt));
      const isInDoubt = ({ start }: Token) => {
        const use = uses.get(start);
        if (use?.declaration) {
          return name.isDeclaredBy(use, pack)
            ? use.counterpart === "hidden"
            : isUser && use.counterpart && use.node.op !== Op.PARAMETER;
        } else if (use?.isBuiltIn) {
          return false;
        } else if (use && isAfterPeriod(use.node)) {
          return declaredBy && MEMBERS.has(declaredBy.op);
        }
        return !isLocal || scopes.has(routineAt(start));
      };
      const lost = sourceTokens(analysis, fileName).tokens.find(
        (token) =>
          token.value === text &&
          (token.type === Op.ID || token.type === Op.OPERATOR) &&
          isInDoubt(token)
      );
      const source = analysis.source(fileName);
      if (lost && source) {
        const place = placeOf(file, source, lost);
        const isOwn = !!uses.get(lost.start)?.declaration;
        refuse(
          isOwn
            ? `A syntax error hides what goes with '${text}' in ${place}; fix it first`
            : hiddenByError(text, place)
        );
      }
    });
  }
}

/** Whether a package may use others than those that were found. */
function hasUnknownUses({ analysis }: Package): boolean {
  const { files, reports } = analysis.state;
  if (!analysis.source(`${analysis.options.packageName}.h`)) {
    return false; // Such as a copy of a code file, which is in no program.
  }
  return (
    analysis.wantedFiles.some(
      (file) => file.endsWith(".h") && !analysis.source(file)
    ) ||
    reports.some(
      ({ kind, token }) =>
        kind === "syntax" && files[extractFileIndex(token)]?.name.endsWith(".h")
    )
  );
}

/** Which name that is depends on a type, and so on the errors there. */
function isAfterPeriod(node: AstNode): boolean {
  return (
    node.op === Op.FIELD_ACCESS ||
    (node.op === Op.SEND_EXPR && (node as SendExpr).kind === Op.NORMAL)
  );
}

/**
 * Tells where the last function or method starts before an offset.  Where that
 * one ends is not known for certain if there are errors in it.
 */
function routinesIn(
  { parsedNodes }: CompilerState,
  file: number
): (offset: number) => number | undefined {
  const starts = parsedNodes
    .filter(
      (node) =>
        node.op === Op.METHOD ||
        (node.op === Op.FUNCTION && (node as FunctionDef).id)
    )
    .filter(({ tokn }) => extractFileIndex(tokn) === file)
    .map(({ tokn }) => tokn.start);
  return (offset) => starts.filter((start) => start <= offset).pop();
}

function hiddenByError(name: string, place: string): string {
  return `An error hides what '${name}' is in ${place}; fix it first`;
}

/** Compares each package that a rename changes with what it would become. */
function checkPackages(
  { text }: Target,
  name: SharedName,
  edits: readonly Occurrence[],
  newText: string
): void {
  const texts = new Map<string, string>();
  for (const file of new Set(edits.map((edit) => edit.path))) {
    const inFile = edits.filter((edit) => edit.path === file);
    texts.set(file, withEdits(inFile, newText));
  }
  for (const pack of name.packages) {
    if (pack.paths.some((file) => texts.has(file))) {
      const isOwn = (use: NameUse) =>
        use.text === text && name.isDeclaredBy(use, pack);
      const after = pack.withTexts(texts);
      comparePackages(pack, after, text, newText, isOwn);
    }
  }
}

function withEdits(edits: readonly Occurrence[], newText: string): string {
  const [{ source }] = edits;
  const sorted = [...edits].sort((a, b) => a.span.start - b.span.start);
  let result = source.hasByteOrderMark ? "\ufeff" : "";
  let end = 0;
  for (const { span } of sorted) {
    result += source.text.slice(end, span.start) + newText;
    ({ end } = span);
  }
  return result + source.text.slice(end);
}

/** Other bytes would be lost when the editor saves a file. */
function inUtf8(edits: readonly Occurrence[]): readonly Occurrence[] {
  const damaged = edits.find(({ source }) => source.text.includes("\ufffd"));
  if (damaged) {
    const file = path.basename(damaged.path);
    refuse(`${file} is not saved as UTF-8; save it with that encoding first`);
  }
  return edits;
}
