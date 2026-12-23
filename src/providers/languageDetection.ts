import * as fs from "fs";
import * as path from "path";
import * as vscode from "vscode";
import { isKpl } from "../parsers/kpl/isKpl";
import { isForBlitz, isMakefile } from "../parsers/shared/makefile";
import type { Verdict } from "../parsers/shared/verdict";
import { readFromDisk } from "./files";

/** Enough to tell; the rest of a large file is not looked at. */
const MAX_LINES = 200;
const MAX_LENGTH = 20_000;
/** How many other ".s" files to look at, for one that is empty. */
const MAX_NEIGHBORS = 5;
/** Long enough for a first line to be typed. */
const PAUSE_MS = 300;
/** In the storage of the workspace: languages picked by hand, by file. */
const PICKED = "pickedLanguages";

interface OpenFile {
  readonly languageId: string;
  /** Whether it keeps its language for as long as it is open. */
  readonly isSettled: boolean;
}

/**
 * Gives KPL and Blitz files our languages if they opened as something else.
 * VS Code takes a ".h" file for C++, and we do not claim them, since most are;
 * and of the extensions that claim ".s", any one can win.
 */
export class LanguageDetection implements vscode.Disposable {
  private readonly files = new Map<string, OpenFile>();
  private readonly disposables: vscode.Disposable[];
  private timer: NodeJS.Timeout | undefined;

  constructor(private readonly storage: vscode.Memento) {
    const { workspace } = vscode;
    this.disposables = [
      workspace.onDidOpenTextDocument((d) => this.opened(d)),
      workspace.onDidCloseTextDocument((d) => this.closed(d)),
      // By then there is something in a new file.
      workspace.onDidSaveTextDocument((d) => void this.decide(d)),
      workspace.onDidChangeTextDocument(({ document, contentChanges }) => {
        if (contentChanges.length) {
          this.typed(document);
        }
      }),
    ];
    workspace.textDocuments.forEach((d) => this.opened(d));
  }

  dispose(): void {
    clearTimeout(this.timer);
    this.disposables.forEach((d) => d.dispose());
  }

  private opened(document: vscode.TextDocument): void {
    const { uri, languageId } = document;
    const key = uri.toString();
    const known = this.files.get(key);
    const picked = this.storage.get<Record<string, string>>(PICKED, {});
    if (known) {
      // After a change of the language, which here is not ours.
      if (known.languageId !== languageId) {
        this.files.set(key, { languageId, isSettled: true });
        // VS Code still has it after a restart, but does not say so.
        void this.storage.update(PICKED, { ...picked, [key]: languageId });
      }
    } else if (/\.[khs]$/i.test(uri.path)) {
      const isSettled = picked[key] === languageId || hasAssociation(document);
      this.files.set(key, { languageId, isSettled });
      void this.decide(document);
    }
  }

  private closed(document: vscode.TextDocument): void {
    // It is still there if only its language changes.
    if (!vscode.workspace.textDocuments.includes(document)) {
      const key = document.uri.toString();
      this.files.delete(key);
      const picked = this.storage.get<Record<string, string>>(PICKED, {});
      if (picked[key]) {
        const { [key]: _, ...others } = picked;
        void this.storage.update(PICKED, others);
      }
    }
  }

  /** Not away from our languages: what is half typed looks like no Blitz. */
  private typed(document: vscode.TextDocument): void {
    const file = this.files.get(document.uri.toString());
    if (file && !file.isSettled && !isOurs(file.languageId)) {
      clearTimeout(this.timer);
      this.timer = setTimeout(() => void this.decide(document), PAUSE_MS);
    }
  }

  private async decide(document: vscode.TextDocument): Promise<void> {
    const key = document.uri.toString();
    const file = this.files.get(key);
    if (!file || file.isSettled) {
      return;
    }
    const language = await languageOf(document);
    // It can be closed by now, or have a language that was picked.
    if (language && this.files.get(key) === file) {
      this.files.set(key, { languageId: language, isSettled: true });
      await vscode.languages.setTextDocumentLanguage(document, language);
    }
  }
}

function isOurs(languageId: string): boolean {
  return /^(kpl|blitz-asm)$/.test(languageId);
}

/** Undefined if it should stay as it is. */
async function languageOf(
  document: vscode.TextDocument
): Promise<string | undefined> {
  const { uri, languageId } = document;
  const extension = path.extname(uri.path).toLowerCase();
  const ours = extension === ".s" ? "blitz-asm" : "kpl";
  const start = document.getText(new vscode.Range(0, 0, MAX_LINES, 0));
  const verdict = await verdictOn(start, extension);
  if (languageId !== ours) {
    const isFound =
      verdict === "ours" || (!verdict && (await isNextToOurs(uri, extension)));
    return isFound ? ours : undefined;
  }
  return verdict === "other" && !(await isNextToOurs(uri, extension))
    ? otherLanguage(extension)
    : undefined;
}

async function verdictOn(text: string, extension: string): Promise<Verdict> {
  const start = text.slice(0, MAX_LENGTH);
  if (extension !== ".s") {
    return isKpl(start);
  }
  const { isBlitz } = await import("../parsers/blitz/isBlitz");
  return isBlitz(start);
}

/** Whether the files in the same directory are for KPL or Blitz. */
async function isNextToOurs(
  { scheme, fsPath }: vscode.Uri,
  extension: string
): Promise<boolean> {
  if (scheme !== "file") {
    return false;
  }
  const { dir, base } = path.parse(fsPath);
  try {
    const names = await fs.promises.readdir(dir);
    if (names.some((name) => name !== base && name.endsWith(".k"))) {
      return true;
    }
    const read = (name: string) => readFromDisk(path.join(dir, name)) ?? "";
    for (const name of names.filter(isMakefile)) {
      if (isForBlitz(read(name))) {
        return true;
      }
    }
    const others = names.filter((n) => n !== base && n.endsWith(".s"));
    if (extension === ".s") {
      for (const name of others.slice(0, MAX_NEIGHBORS)) {
        if ((await verdictOn(read(name), extension)) === "ours") {
          return true;
        }
      }
    }
  } catch {
    // Such as a directory that is gone.
  }
  return false;
}

/**
 * Whether the user's own "files.associations" gave a file its language, not
 * those of other extensions.  One for an extension that is gone gives it none.
 */
function hasAssociation({ uri, languageId }: vscode.TextDocument): boolean {
  const { globalValue, workspaceValue, workspaceFolderValue } =
    vscode.workspace
      .getConfiguration("files", uri)
      .inspect<Record<string, string>>("associations") ?? {};
  const lowercase = {
    uri: uri.with({ path: uri.path.toLowerCase() }),
    languageId,
  } as vscode.TextDocument;
  return Object.entries({
    ...{ ...globalValue, ...workspaceValue, ...workspaceFolderValue },
  }).some(([key, language]) => {
    const pattern = key.toLowerCase();
    const onPath = pattern.includes("/") ? pattern : `**/${pattern}`;
    return (
      language === languageId &&
      vscode.languages.match({ pattern: onPath }, lowercase) > 0
    );
  });
}

/** What VS Code would take without us; for assembly it has nothing itself. */
function otherLanguage(extension: string): string | undefined {
  const claims = vscode.extensions.all
    .flatMap(({ packageJSON }) => packageJSON?.contributes?.languages ?? [])
    .filter(
      ({ id, extensions }) =>
        !isOurs(String(id)) &&
        Array.isArray(extensions) &&
        extensions.some((e) => String(e).toLowerCase() === extension)
    )
    .map(({ id }) => String(id));
  // The last one wins there too.
  return claims.pop() ?? (extension === ".s" ? "plaintext" : undefined);
}
