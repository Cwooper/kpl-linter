import * as fs from "fs";
import * as path from "path";
import * as vscode from "vscode";

/** No program is near this; a trap may be. */
const MAX_BYTES = 10_000_000;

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
  return directories.some((directory) => {
    const inside = path.relative(directory, file);
    return !/^\.\.($|[\\/])/.test(inside) && !path.isAbsolute(inside);
  });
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
