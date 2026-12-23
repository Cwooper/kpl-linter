export interface BuildOptions {
  /** The compiler's "-unsafe" option; undefined if only make can tell. */
  readonly unsafe: boolean | undefined;
  /** The "-d" option: tried, as a prefix, for files not found otherwise. */
  readonly searchPrefix: string | undefined;
}

/**
 * The options a makefile compiles a package with, from a line such as
 * "kpl Kernel -unsafe", or undefined if it does not mention the package.
 */
export function optionsFromMakefile(
  makefile: string,
  packageName: string
): BuildOptions | undefined {
  for (const { words } of commandsIn(makefile, "kpl")) {
    let name: string | undefined;
    let unsafe: boolean | undefined = false;
    let searchPrefix: string | undefined;
    for (let i = 0; i < words.length; i++) {
      if (words[i] === "-unsafe") {
        unsafe = true;
      } else if (words[i] === "-d") {
        const prefix = words[++i];
        searchPrefix = prefix?.includes("$") ? undefined : prefix;
      } else if (words[i] === "-o") {
        i++;
      } else if (words[i].includes("$")) {
        unsafe ||= undefined;
      } else if (!words[i].startsWith("-")) {
        name ??= words[i];
      }
    }
    if (name === packageName) {
      return { unsafe, searchPrefix };
    }
  }
  return undefined;
}

/**
 * The object files that each "lddd" command links, such as "Switch.o".  Those
 * that only make can tell are left out, with all of their command.
 */
export function linkedObjects(makefile: string): string[][] {
  return commandsIn(makefile, "lddd")
    .map(({ words, prerequisites }) =>
      words
        .flatMap((word) => (/^\$[\^+]$/.test(word) ? prerequisites : word))
        .filter((word, i, all) => word[0] !== "-" && all[i - 1] !== "-o")
    )
    .filter((objects) => objects.every((name) => /^[^$*?%]+\.o$/.test(name)));
}

interface Command {
  /** After the name of the program. */
  readonly words: readonly string[];
  readonly prerequisites: readonly string[];
}

function commandsIn(makefile: string, program: string): Command[] {
  const text = makefile.replace(/\\\r?\n/g, " ");
  const variables = variablesOf(text);
  const pattern = new RegExp(`^\\s*[-@]*${program}\\s+(.*)$`);
  const commands: Command[] = [];
  let prerequisites: string[] = [];
  for (const unexpanded of text.split(/\r?\n/)) {
    const line = expand(unexpanded, variables);
    const command = pattern.exec(line)?.[1];
    if (command !== undefined) {
      const words = wordsOf(command.split(/[;&|<>]|\s#/)[0]);
      commands.push({ words, prerequisites });
    } else {
      const rule = /^[^\t#=:][^#=:]*:(?!=)([^#=]*)/.exec(line)?.[1];
      prerequisites = rule === undefined ? prerequisites : wordsOf(rule);
    }
  }
  return commands;
}

function wordsOf(text: string): string[] {
  return text.trim().split(/\s+/).filter(Boolean);
}

/** The last value of each variable, which is the one that commands see. */
export function variablesOf(makefile: string): Map<string, string> {
  const variables = new Map<string, string>();
  const assignments = makefile.matchAll(
    /^ *([\w.-]+)[ \t]*(\+|\?|::?)?=([^#\r\n]*)/gm
  );
  for (const [, name, operator, text] of assignments) {
    const old = variables.get(name);
    if (operator === "+" && old !== undefined) {
      variables.set(name, `${old} ${text.trim()}`);
    } else if (operator !== "?" || old === undefined) {
      variables.set(name, text.trim());
    }
  }
  return variables;
}

/** Leaves what it does not know, such as "$@", as it is. */
export function expand(line: string, variables: Map<string, string>): string {
  // Bounded because a variable can refer to itself.
  for (let i = 0; i < 10 && line.includes("$") && line.length < 10000; i++) {
    line = line.replace(
      /\$(?:\(([\w.-]+)\)|\{([\w.-]+)\}|(\w))/g,
      (reference, a, b, c) => variables.get(a ?? b ?? c) ?? reference
    );
  }
  return line;
}
