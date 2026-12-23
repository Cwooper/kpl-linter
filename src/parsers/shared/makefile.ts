import * as path from "path";
import { expand, variablesOf } from "../kpl/buildOptions";

/** One target with what it is made from, and how. */
export interface Rule {
  readonly target: string;
  readonly prerequisites: readonly string[];
  /** As words, such as ["asm", "Switch.s"]. */
  readonly commands: string[][];
}

/**
 * In characters, with the values of variables, and with a command again for
 * each target.  A small file could otherwise use up all memory.
 */
const MAX_LENGTH = 200_000;

/**
 * The rules of a makefile, as far as they can be read without running make.
 * What only make can tell still has a "$" in it.
 */
export function rulesOf(makefile: string): Rule[] {
  const text = makefile.replace(/\\\r?\n/g, " ");
  const variables = variablesOf(text);
  const rules: Rule[] = [];
  let current: Rule[] = [];
  let allPrerequisites = "";
  let room = MAX_LENGTH;
  for (const line of text.split(/\r?\n/)) {
    if (/^\t/.test(line)) {
      for (const { target, prerequisites, commands } of current) {
        const automatic = new Map([
          ["@", target],
          ["<", prerequisites[0] ?? ""],
          ["^", allPrerequisites],
          ["+", allPrerequisites],
        ]);
        const command = expand(line, {
          get: (name) => automatic.get(name) ?? variables.get(name),
        });
        room -= command.length;
        if (room < 0) {
          return rules;
        }
        commands.push(...commandsIn(command));
      }
      continue;
    }
    const expanded = expand(line, variables);
    room -= expanded.length;
    if (room < 0) {
      return rules;
    }
    const [, targets, prerequisites] =
      /^([^#=:]+)::?(?!=)([^#=;]*)(?:#.*)?$/.exec(expanded) ?? [];
    if (targets !== undefined) {
      allPrerequisites = prerequisites.trim();
      const words = wordsOf(prerequisites);
      current = [...new Set(wordsOf(targets))].map((target) => ({
        target,
        prerequisites: words,
        commands: [],
      }));
      rules.push(...current);
    } else if (/^[^#\s]/.test(line)) {
      current = [];
    }
  }
  return rules;
}

/** As make looks for it, in this order. */
export const MAKEFILES = ["GNUmakefile", "makefile", "Makefile"];

/** For VS Code, which looks for them in all directories. */
export const ALL_MAKEFILES = `**/{${MAKEFILES.join(",")}}`;

/** Whether make looks for a file of this name; some disks ignore the case. */
export function isMakefile(name: string): boolean {
  return MAKEFILES.some((m) => m.toLowerCase() === name.toLowerCase());
}

/** The one that make uses in a directory. */
export function makefileIn(
  directory: string,
  read: (file: string) => string | undefined
): { file: string; text: string } | undefined {
  for (const name of MAKEFILES) {
    const file = path.join(directory, name);
    const text = read(file);
    if (text !== undefined) {
      return { file, text };
    }
  }
  return undefined;
}

/** A comment, what separates commands, or a word, which can have quotes. */
const TOKENS =
  /\s#.*|[;&|]+|(?:[^\s;&|"'\\]|\\.|"(?:[^"\\]|\\.)*"|'[^']*'|["'\\])+/g;
const QUOTES = /\\(.)|"((?:[^"\\]|\\.)*)"|'([^']*)'/g;

/** The words of each command, as the shell takes them apart. */
function commandsIn(line: string): string[][] {
  const commands: string[][] = [[]];
  for (const [token] of line.replace(/^[\s@+-]+/, " ").matchAll(TOKENS)) {
    if (/^\s/.test(token)) {
      break;
    } else if (/^[;&|]/.test(token)) {
      commands.push([]);
    } else {
      const word = token.replace(
        QUOTES,
        (_, escaped, double, single) =>
          escaped ?? double?.replace(/\\(["\\$`])/g, "$1") ?? single
      );
      commands[commands.length - 1].push(word);
    }
  }
  return commands.filter((words) => words.length > 0);
}

function wordsOf(text: string): string[] {
  return text.trim().split(/\s+/).filter(Boolean);
}

/** What a makefile links with "lddd". */
export interface Program {
  /** The target to make for it, which normally is the program itself. */
  readonly target: string;
  readonly file: string;
  /** Such as "Switch.o"; undefined if only make can tell. */
  readonly objects: readonly string[] | undefined;
}

export function programsOf(makefile: string): Program[] {
  const dependsOnMore =
    /^ *(ifn?eq|ifn?def|[-s]?include|define|override|vpath)\b/m.test(makefile);
  return rulesOf(makefile).flatMap(({ target, commands }) =>
    commands
      .filter(([program]) => program === "lddd")
      .map(([, ...words]) => {
        const objects: string[] = [];
        let file = "a.out";
        for (let i = 0; i < words.length; i++) {
          if (words[i] === "-o") {
            file = words[++i] ?? file;
          } else if (/^-[pa]$/.test(words[i])) {
            i++; // The page size, or the address to load it at.
          } else if (!words[i].startsWith("-")) {
            objects.push(words[i]);
          }
        }
        const isKnown =
          !dependsOnMore && objects.every((o) => /^[^$*?[`"'<>]+\.o$/.test(o));
        return { target, file, objects: isKnown ? objects : undefined };
      })
      .filter((program) => !/[$%]/.test(program.target + program.file))
  );
}

/**
 * What an object file is made from, without the ending: "Main" for "Main.o",
 * and whether that is a KPL package.  Undefined if the makefile makes it in a
 * way that we do not follow.
 */
export function sourceOf(
  object: string,
  rules: readonly Rule[]
): { name: string; isPackage: boolean | undefined } | undefined {
  const name = object.replace(/\.o$/, "");
  const commandsFor = (file: string) =>
    rules.filter(({ target }) => target === file).flatMap((r) => r.commands);
  const assembles = commandsFor(object);
  const compiles = commandsFor(`${name}.s`);
  const isUsual =
    assembles.every(
      ([p, ...words]) => p !== "asm" || words.includes(`${name}.s`)
    ) && compiles.every(([p, ...words]) => p === "kpl" && words.includes(name));
  return isUsual
    ? { name, isPackage: compiles.length > 0 || undefined }
    : undefined;
}

/** A program, with what each of its object files is made from. */
export interface LinkedSources {
  readonly file: string;
  /** Undefined for one that is made in a way that we do not follow. */
  readonly sources: readonly ReturnType<typeof sourceOf>[];
}

/** Without the programs whose object files only make can tell. */
export function linkedSourcesOf(makefile: string): LinkedSources[] {
  const rules = rulesOf(makefile);
  return programsOf(makefile).flatMap(({ file, objects }) =>
    objects
      ? { file, sources: objects.map((object) => sourceOf(object, rules)) }
      : []
  );
}

/**
 * The programs that the emulator can start.  The others are for the kernel,
 * which finds them on the simulated disk and offers what UserRuntime.s calls.
 */
export function programsToStart(makefile: string): Program[] {
  const onDisk = new Set(
    rulesOf(makefile)
      .filter(({ target }) => target === DISK)
      .flatMap(({ prerequisites, commands }) => [
        ...prerequisites,
        ...commands.flat(),
      ])
  );
  return programsOf(makefile).filter(
    ({ target, file, objects }) =>
      !onDisk.has(target) &&
      !onDisk.has(file) &&
      !objects?.some((object) => /(^|\/)UserRuntime\.o$/.test(object))
  );
}

/** What the emulator takes for its disk. */
export const DISK = "DISK";

/** Whether a makefile runs the compiler, the assembler, or the linker. */
export function isForBlitz(makefile: string): boolean {
  return rulesOf(makefile).some(({ commands }) =>
    commands.some(([program]) => /^(kpl|asm|lddd)$/.test(program))
  );
}
