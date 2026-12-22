export interface BuildOptions {
  /** The compiler's "-unsafe" option. */
  readonly unsafe: boolean;
  /** The "-d" option: tried, as a prefix, for files not found otherwise. */
  readonly searchPrefix: string | undefined;
}

/**
 * The options a makefile compiles a package with, from a line such as
 * "kpl Kernel -unsafe".  Undefined if it does not mention the package, or if
 * the options depend on something that only make can work out.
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
      .split(/[;&|]|\s#/)[0]
      .trim()
      .split(/\s+/);
    let name: string | undefined;
    let unsafe = false;
    let searchPrefix: string | undefined;
    for (let i = 0; i < words.length; i++) {
      if (words[i] === "-unsafe") {
        unsafe = true;
      } else if (words[i] === "-d") {
        searchPrefix = words[++i];
      } else if (words[i] === "-o") {
        words[++i] = ""; // Often "$@", which does not matter here.
      } else if (!/^[-$]/.test(words[i])) {
        name ??= words[i];
      }
    }
    if (name === packageName) {
      const isKnown = !words.some((word) => word.includes("$"));
      return isKnown ? { unsafe, searchPrefix } : undefined;
    }
  }
  return undefined;
}

/** The last value of each variable, which is the one that commands see. */
function variablesOf(makefile: string): Map<string, string> {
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
function expand(line: string, variables: Map<string, string>): string {
  // Bounded because a variable can refer to itself.
  for (let i = 0; i < 10 && line.includes("$") && line.length < 10000; i++) {
    line = line.replace(
      /\$(?:\(([\w.-]+)\)|\{([\w.-]+)\}|(\w))/g,
      (reference, a, b, c) => variables.get(a ?? b ?? c) ?? reference
    );
  }
  return line;
}
