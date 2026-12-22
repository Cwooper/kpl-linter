export interface BuildOptions {
  /** The compiler's "-unsafe" option. */
  readonly unsafe: boolean;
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
  for (const [, command] of makefile.matchAll(/^\s*[-@]*kpl\s+(.*)$/gm)) {
    const words = command.trim().split(/\s+/);
    let name: string | undefined;
    let unsafe = false;
    let searchPrefix: string | undefined;
    for (let i = 0; i < words.length; i++) {
      if (words[i] === "-unsafe") {
        unsafe = true;
      } else if (words[i] === "-d") {
        searchPrefix = words[++i];
      } else if (words[i] === "-o") {
        i++;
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
