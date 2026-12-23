import * as fs from "fs";
import * as path from "path";
import * as vscode from "vscode";

/** No program is near this; a trap may be. */
const MAX_BYTES = 10_000_000;

/** People do not make longer chains; a link to itself is an endless one. */
const MAX_LINKS = 10;

/**
 * Whether to look for a file at all.  A makefile can name any place, and
 * Windows signs in to another computer only to see whether a file is there, so
 * until people trust a folder, only what is in it or next to an open file counts.
 */
export function mayLookAt(file: string): boolean {
  const { isTrusted, workspaceFolders = [], textDocuments } = vscode.workspace;
  if (isTrusted) {
    return true;
  }
  const directories = [
    ...workspaceFolders.map(({ uri }) => uri.fsPath),
    ...textDocuments
      .filter(({ uri }) => uri.scheme === "file")
      .map(({ uri }) => path.dirname(uri.fsPath)),
  ];
  // Of several, the one with the fewest steps to the file.
  const [directory] = directories
    .filter((d) => isIn(d, file))
    .sort((a, b) => b.length - a.length);
  return directory !== undefined && staysIn(directories, directory, file);
}

function isIn(directory: string, file: string): boolean {
  const inside = path.relative(directory, file);
  return !/^\.\.($|[\\/])/.test(inside) && !path.isAbsolute(inside);
}

/**
 * Whether no symbolic link on the way from a directory to a file leads out of
 * all of them.  Each step is only looked at once it is known to be inside,
 * since asking the system where the whole path leads would follow it there.
 */
function staysIn(
  directories: readonly string[],
  directory: string,
  file: string
): boolean {
  let at = directory;
  let steps = stepsBetween(directory, file);
  /** The directories without links; only needed once there is a link. */
  let real: string[] | undefined;
  for (let links = 0; steps.length; ) {
    const [step, ...rest] = steps;
    const next = path.join(at, step);
    if (real && !real.some((d) => isIn(d, next))) {
      return false;
    }
    let target: string;
    try {
      if (!fs.lstatSync(next).isSymbolicLink()) {
        [at, steps] = [next, rest];
        continue;
      }
      target = fs.readlinkSync(next);
    } catch {
      // Nothing is there to follow.  After a link, it can also be a name that
      // only the system can read.
      return !real;
    }
    if (++links > MAX_LINKS) {
      return false;
    }
    real ??= directories.map(realPathOf);
    if (path.isAbsolute(target)) {
      const start = [...directories, ...real].find((d) => isIn(d, target));
      if (start === undefined || /(^|[\\/])\.\.([\\/]|$)/.test(target)) {
        return false;
      }
      at = realPathOf(start);
      steps = [...stepsBetween(start, target), ...rest];
    } else {
      at = realPathOf(at);
      steps = [...stepsOf(target), ...rest];
    }
  }
  return true;
}

function stepsBetween(directory: string, file: string): string[] {
  return stepsOf(path.relative(directory, file));
}

function stepsOf(relative: string): string[] {
  // A name can have a backslash in it, except on Windows.
  return relative.split(path.sep === "/" ? "/" : /[\\/]/).filter(Boolean);
}

function realPathOf(directory: string): string {
  try {
    return fs.realpathSync(directory);
  } catch {
    return directory;
  }
}

export function exists(file: string): boolean {
  return mayLookAt(file) && fs.existsSync(file);
}

export function readFromDisk(file: string): string | undefined {
  try {
    if (!mayLookAt(file)) {
      return undefined;
    }
    const stat = fs.statSync(file);
    // Reading a named pipe would block forever.
    return stat.isFile() && stat.size <= MAX_BYTES
      ? fs.readFileSync(file, "utf8")
      : undefined;
  } catch {
    return undefined;
  }
}
