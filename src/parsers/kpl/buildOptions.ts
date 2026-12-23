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
  const text = makefile.replace(/\\\r?\n/g, " ");
  const variables = variablesOf(text);
  for (const line of text.split(/\r?\n/)) {
    const command = /^\s*[-@]*kpl\s+(.*)$/.exec(expand(line, variables))?.[1];
    if (command === undefined) {
      continue;
    }
    const words = command
      .split(/[;&|<>]|\s#/)[0]
      .trim()
      .split(/\s+/);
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

/** Leaves what it does not know, such as "$*", as it is. */
export function expand(
  line: string,
  variables: Pick<Map<string, string>, "get">
): string {
  // Bounded because a variable can refer to itself, or many times to a long one.
  let room = 10_000;
  for (let i = 0; i < 10 && room > 0 && line.includes("$"); i++) {
    line = line.replace(
      /\$(?:\(([\w.-]+)\)|\{([\w.-]+)\}|([\w@<^+]))/g,
      (reference, a, b, c) => {
        const value = variables.get(a ?? b ?? c) ?? reference;
        room -= value.length;
        return room > 0 ? value : reference;
      }
    );
  }
  return line;
}
