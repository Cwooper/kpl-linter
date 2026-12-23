import * as fs from "fs";
import * as path from "path";
import * as vscode from "vscode";
import { Analysis, AnalysisOptions, Span } from "../parsers/kpl/analysis";
import { BuildOptions, optionsFromMakefile } from "../parsers/kpl/buildOptions";
import { diagnosticsOf, KplDiagnostic } from "../parsers/kpl/diagnostics";
import { runtimeWarnings } from "../parsers/kpl/runtimeWarnings";
import { isKplHeader } from "../parsers/kpl/sourceTokens";
import { isMakefile, makefileIn, MAKEFILES } from "../parsers/shared/makefile";
import { exists, mayLookAt, readFromDisk } from "./files";

const TYPING_PAUSE_MS = 250;
const BUILD_PAUSE_MS = 500;
const WATCHED = `{*.k,*.h,${MAKEFILES.join(",")}}`;

/** By URI.  For a file with an empty list, what a build reported is gone. */
export type DiagnosticsByFile = ReadonlyMap<string, vscode.Diagnostic[]>;

/** One package of KPL files that is open in the editor. */
interface OpenPackage {
  readonly directory: string;
  readonly name: string;
  analysis: Analysis | undefined;
  /** Whether a file changed since the analysis. */
  stale: boolean;
  /** Whether the diagnostics are from an older analysis. */
  unchecked: boolean;
  searchPrefix: string | undefined;
  /** Whether the warnings depend on all other packages in the directory. */
  looksAround: boolean;
  /** Where the analysis found files such as "List.h", or would have. */
  paths: ReadonlyMap<string, string>;
  /** The analysis that the diagnostics are from. */
  diagnosed: Analysis | undefined;
  diagnostics: DiagnosticsByFile;
}

/**
 * Keeps an analysis of every package with an open file, and shows its errors.
 * Editing a header refreshes each open package that uses it.
 */
export class KplLanguageService implements vscode.Disposable {
  private readonly packages = new Map<string, OpenPackage>();
  private readonly collection =
    vscode.languages.createDiagnosticCollection("kpl");
  private readonly checked = new vscode.EventEmitter<void>();
  /** After a pause in typing, or a change to another file that a package uses. */
  readonly onDidCheck = this.checked.event;
  private readonly disposables: vscode.Disposable[] = [
    this.collection,
    this.checked,
  ];
  /** By directory, for those outside of the workspace. */
  private readonly watchers = new Map<string, vscode.Disposable>();
  /** By the path of a package without the ending of its files. */
  private closed: ReadonlyMap<string, DiagnosticsByFile> = new Map();
  /** The files that show errors now. */
  private shown: vscode.Uri[] = [];
  private timer: NodeJS.Timeout | undefined;

  constructor() {
    const { workspace } = vscode;
    // Of a folder that is moved or deleted, only the folder is reported.
    const all = workspace.createFileSystemWatcher("**", false, true, false);
    this.disposables.push(
      this.watch(`**/${WATCHED}`),
      all,
      all.onDidCreate(({ fsPath }) => this.fileChanged(fsPath)),
      all.onDidDelete(({ fsPath }) => this.fileChanged(fsPath)),
      vscode.workspace.onDidOpenTextDocument((d) => {
        this.opened(d);
        // A document whose language changes is closed, still with the old
        // language, and then opened.
        this.dropClosed();
      }),
      vscode.workspace.onDidCloseTextDocument((d) => {
        this.dropClosed();
        // Packages that use it may have seen text that was never saved.
        this.documentChanged(d);
      }),
      vscode.workspace.onDidChangeTextDocument((e) => {
        if (e.contentChanges.length > 0) {
          this.opened(e.document);
          this.documentChanged(e.document);
        } else if (e.document.isDirty) {
          // Unsaved text that comes back when the editor starts is there when
          // the document opens, which is only then said to be unsaved.
          this.documentChanged(e.document);
        }
      }),
      // What a build reports is under the same name as our diagnostics, and
      // replaces them in files that are not open, a moment after this event.
      vscode.tasks.onDidEndTask(() =>
        setTimeout(() => this.show(), BUILD_PAUSE_MS)
      ),
      vscode.workspace.onDidChangeConfiguration((e) => {
        if (e.affectsConfiguration("kpl-linter")) {
          this.checkAgain();
        }
      }),
      vscode.workspace.onDidGrantWorkspaceTrust(() => this.checkAgain())
    );
    vscode.workspace.textDocuments.forEach((d) => this.opened(d));
  }

  dispose(): void {
    clearTimeout(this.timer);
    this.disposables.forEach((d) => d.dispose());
    this.watchers.forEach((d) => d.dispose());
  }

  /**
   * The analysis of a document's package as it is now.  The errors can wait
   * for the timer: finding them takes longer than the analysis.
   */
  analysisOf(document: vscode.TextDocument): Analysis | undefined {
    const open = this.opened(document);
    if (open?.stale) {
      this.analyze(open);
    }
    return open?.analysis;
  }

  /** The packages next to a document, for a "uses" clause. */
  packagesNextTo(document: vscode.TextDocument): string[] {
    const { dir, name } = path.parse(document.uri.fsPath);
    try {
      return fs
        .readdirSync(dir)
        .filter((file) => file.endsWith(".h") && file !== `${name}.h`)
        .map((file) => file.slice(0, -2));
    } catch {
      return [];
    }
  }

  /** The texts of their headers, also of those that are not saved. */
  headersNextTo(document: vscode.TextDocument): Map<string, string> {
    const directory = path.dirname(document.uri.fsPath);
    return new Map(
      this.packagesNextTo(document).map((name) => [
        name,
        readFile(path.join(directory, `${name}.h`)) ?? "",
      ])
    );
  }

  /** Whether a package, such as "/os/Kernel", has a file that is open. */
  isOpen(unit: string): boolean {
    return this.packages.has(unit);
  }

  /** What there is to say about packages that are not open. */
  showClosed(closed: ReadonlyMap<string, DiagnosticsByFile>): void {
    this.closed = closed;
    this.show();
  }

  uriOf(document: vscode.TextDocument, file: string): vscode.Uri {
    const directory = path.dirname(document.uri.fsPath);
    const { searchPrefix } = this.buildOptions(
      directory,
      path.parse(document.uri.fsPath).name
    );
    return vscode.Uri.file(locate(directory, file, searchPrefix));
  }

  private opened(document: vscode.TextDocument): OpenPackage | undefined {
    if (!hasKplMode(document)) {
      return undefined;
    }
    const { dir: directory, name } = path.parse(document.uri.fsPath);
    const key = path.join(directory, name);
    let open = this.packages.get(key);
    // A header stays KPL while its first word is retyped.
    if (!open && isKpl(document)) {
      open = {
        directory,
        name,
        analysis: undefined,
        stale: true,
        unchecked: true,
        searchPrefix: undefined,
        looksAround: false,
        paths: new Map(),
        diagnosed: undefined,
        diagnostics: new Map(),
      };
      this.packages.set(key, open);
      this.schedule(0);
    }
    return open;
  }

  private documentChanged({ uri }: vscode.TextDocument): void {
    if (uri.scheme === "file") {
      this.fileChanged(uri.fsPath);
    }
  }

  private fileChanged(file: string): void {
    const { dir, base } = path.parse(file);
    let isUsed = false;
    for (const open of this.packages.values()) {
      if (isMakefile(base) ? dir === open.directory : isUsedBy(open, file)) {
        open.stale = open.unchecked = true;
        isUsed = true;
      } else if (
        open.looksAround &&
        dir === open.directory &&
        /\.[kh]$/.test(base)
      ) {
        open.unchecked = isUsed = true;
        open.diagnosed = undefined;
      }
    }
    if (isUsed) {
      this.schedule(TYPING_PAUSE_MS);
    }
  }

  private checkAgain(): void {
    this.packages.forEach((p) => {
      p.stale = p.unchecked = true;
      p.diagnosed = undefined;
    });
    this.schedule(0);
  }

  private watch(pattern: vscode.GlobPattern): vscode.Disposable {
    const watcher = vscode.workspace.createFileSystemWatcher(pattern);
    const onDisk = (uri: vscode.Uri) => this.fileChanged(uri.fsPath);
    watcher.onDidChange(onDisk);
    watcher.onDidCreate(onDisk);
    watcher.onDidDelete(onDisk);
    return watcher;
  }

  /** The watcher for the workspace sees nothing outside of its folders. */
  private watchDirectories(): void {
    const wanted = new Set(
      [...this.packages.values()]
        .flatMap(({ directory, searchPrefix }) =>
          candidates(directory, "x.h", searchPrefix).map((p) => path.dirname(p))
        )
        .filter(mayLookAt)
        .filter((d) => !vscode.workspace.getWorkspaceFolder(vscode.Uri.file(d)))
    );
    for (const [directory, watcher] of this.watchers) {
      if (!wanted.has(directory)) {
        watcher.dispose();
        this.watchers.delete(directory);
      }
    }
    for (const directory of wanted) {
      if (!this.watchers.has(directory)) {
        const base = vscode.Uri.file(directory);
        const pattern = new vscode.RelativePattern(base, WATCHED);
        this.watchers.set(directory, this.watch(pattern));
      }
    }
  }

  private schedule(delay: number): void {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      const next = [...this.packages.values()].find((p) => p.unchecked);
      if (next) {
        this.check(next);
        // One at a time, so that typing is not held up by a dozen packages.
        this.schedule(0);
      }
    }, delay);
  }

  private analyze(open: OpenPackage): void {
    const { directory, name } = open;
    const { unsafe, searchPrefix } = this.buildOptions(directory, name);
    const pathOf = (file: string) => locate(directory, file, searchPrefix);
    const options: AnalysisOptions = {
      packageName: name,
      unsafe,
      readFile: (file) => readFile(pathOf(file)),
    };
    open.stale = false;
    open.searchPrefix = searchPrefix;
    this.watchDirectories();
    // Such as when a file is saved, which changes nothing in the editor.
    if (
      open.analysis?.isCurrent(options) &&
      [...open.paths].every(([file, found]) => pathOf(file) === found)
    ) {
      return;
    }
    try {
      open.analysis = new Analysis(options);
      open.paths = new Map(
        open.analysis.wantedFiles.map((file) => [file, pathOf(file)])
      );
    } catch (error) {
      console.error(`kpl-linter: cannot check ${name}:`, error);
      open.analysis = undefined;
    }
  }

  private check(open: OpenPackage): void {
    if (open.stale) {
      this.analyze(open);
    }
    open.unchecked = false;
    if (open.diagnosed !== open.analysis) {
      open.diagnosed = open.analysis;
      open.looksAround = false;
      open.diagnostics = new Map();
      this.checked.fire();
      try {
        if (open.analysis) {
          open.diagnostics = toDiagnostics(open.analysis, open.paths, [
            ...diagnosticsOf(open.analysis),
            ...warningsOf(open.analysis, () => {
              open.looksAround = true;
              return textsNextTo(open);
            }),
          ]);
        }
      } catch (error) {
        console.error(`kpl-linter: cannot check ${open.name}:`, error);
      }
    }
    this.show();
  }

  buildOptions(
    directory: string,
    name: string
  ): BuildOptions & { unsafe: boolean } {
    const makefile = makefileIn(directory, readFile);
    const options = makefile && optionsFromMakefile(makefile.text, name);
    const configuration = vscode.workspace.getConfiguration("kpl-linter");
    return {
      unsafe: options?.unsafe ?? configuration.get<boolean>("unsafe", true),
      searchPrefix: options?.searchPrefix,
    };
  }

  /** Two packages report the same errors in a header that both use. */
  private show(): void {
    const all = new Map<string, Map<string, vscode.Diagnostic>>();
    const closed = [...this.closed]
      // Until one that was just opened has been checked.
      .filter(([unit]) => !this.packages.get(unit)?.diagnosed)
      .map(([, diagnostics]) => diagnostics);
    const open = [...this.packages.values()].map((p) => p.diagnostics);
    for (const diagnostics of [...open, ...closed]) {
      for (const [uri, list] of diagnostics) {
        const merged = all.get(uri) ?? new Map<string, vscode.Diagnostic>();
        for (const d of list) {
          const { line, character } = d.range.start;
          merged.set(`${line}:${character}:${d.message}`, d);
        }
        all.set(uri, merged);
      }
    }
    const gone = this.shown.filter((uri) => !all.has(uri.toString()));
    const entries = [...all].map(([uri, merged]) => {
      const list = [...merged.values()];
      return [vscode.Uri.parse(uri), list] as [vscode.Uri, vscode.Diagnostic[]];
    });
    this.shown = entries.map(([uri]) => uri);
    if (gone.length || entries.length) {
      // In one message to the editor, so that nothing flickers.
      this.collection.set([
        ...gone.map((uri) => [uri, undefined] as [vscode.Uri, undefined]),
        ...entries,
      ]);
    }
  }

  private dropClosed(): void {
    const open = new Set(
      vscode.workspace.textDocuments.filter(hasKplMode).map((d) => {
        const { dir, name } = path.parse(d.uri.fsPath);
        return path.join(dir, name);
      })
    );
    let isDropped = false;
    for (const key of this.packages.keys()) {
      if (!open.has(key)) {
        this.packages.delete(key);
        isDropped = true;
      }
    }
    if (isDropped) {
      this.watchDirectories();
      this.show();
    }
  }
}

export function toDiagnostics(
  analysis: Analysis,
  /** Where files such as "List.h" are. */
  paths: ReadonlyMap<string, string>,
  all: readonly KplDiagnostic[]
): DiagnosticsByFile {
  const uri = (file: string) => vscode.Uri.file(paths.get(file) ?? file);
  // Its own two also without errors: a build may have shown some that are
  // gone.  In others, a build can know of errors that this package does not.
  const { packageName } = analysis.options;
  const result = new Map<string, vscode.Diagnostic[]>(
    analysis.fileNames
      .filter((file) => isOwnFile(file, packageName))
      .map((file) => [uri(file).toString(), []])
  );
  for (const found of all.map((p) => notLookedFor(p, paths) ?? p)) {
    const diagnostic = new vscode.Diagnostic(
      rangeOf(analysis, found.span),
      found.message,
      found.severity === "error"
        ? vscode.DiagnosticSeverity.Error
        : vscode.DiagnosticSeverity.Warning
    );
    diagnostic.source = "kpl";
    diagnostic.relatedInformation = found.related.map(
      ({ span, message }) =>
        new vscode.DiagnosticRelatedInformation(
          new vscode.Location(uri(span.file), rangeOf(analysis, span)),
          message
        )
    );
    if (found.unnecessary) {
      diagnostic.tags = [vscode.DiagnosticTag.Unnecessary];
    }
    const key = uri(found.span.file).toString();
    result.set(key, [...(result.get(key) ?? []), diagnostic]);
  }
  return result;
}

/** Whether a file such as "List.h" is one of the two of a package. */
export function isOwnFile(file: string, packageName: string): boolean {
  return file === `${packageName}.h` || file === `${packageName}.k`;
}

/** What to say in place of "There is no file", if nobody looked. */
function notLookedFor(
  { message, ...problem }: KplDiagnostic,
  paths: ReadonlyMap<string, string>
): KplDiagnostic | undefined {
  const [, name] = /^There is no file '(.+)'$/.exec(message) ?? [];
  const place = paths.get(name);
  const directory = place && path.dirname(place);
  return directory && !mayLookAt(place)
    ? {
        ...problem,
        severity: "warning",
        message:
          `'${name}' is not read, since it is outside of the folder that is ` +
          `open\nIt would be looked for in ${directory}. Trust this folder ` +
          "to have it read there. Until then, this package cannot be checked.",
      }
    : undefined;
}

/** The files of the other packages in a directory. */
function textsNextTo({ directory, name }: OpenPackage): string[] {
  return fs
    .readdirSync(directory)
    .filter((file) => /\.[kh]$/.test(file) && path.parse(file).name !== name)
    .map((file) => readFile(path.join(directory, file)) ?? "");
}

function warningsOf(
  analysis: Analysis,
  textsNextToIt: () => readonly string[]
): KplDiagnostic[] {
  const configuration = vscode.workspace.getConfiguration("kpl-linter");
  if (!configuration.get<boolean>("runtimeWarnings", true)) {
    return [];
  }
  try {
    return runtimeWarnings(analysis, textsNextToIt);
  } catch (error) {
    // The errors are still worth showing.
    console.error("kpl-linter: cannot look for runtime warnings:", error);
    return [];
  }
}

export function rangeOf(analysis: Analysis, span: Span): vscode.Range {
  const source = analysis.source(span.file);
  const start = source?.positionAt(span.start) ?? { line: 0, character: 0 };
  const end = source?.positionAt(span.end) ?? start;
  return new vscode.Range(start.line, start.character, end.line, end.character);
}

function hasKplMode({ languageId, uri }: vscode.TextDocument): boolean {
  return (
    languageId === "kpl" && uri.scheme === "file" && /\.[kh]$/.test(uri.fsPath)
  );
}

/** With "files.associations", a C header can have our language as well. */
export function isKpl(document: vscode.TextDocument): boolean {
  if (!hasKplMode(document)) {
    return false;
  }
  const { dir, name, ext } = path.parse(document.uri.fsPath);
  if (ext === ".k" || exists(path.join(dir, `${name}.k`))) {
    return true;
  }
  return isKplHeader(name, document.getText());
}

/** Where a file can be, in the order in which the compiler looks for it. */
function candidates(
  directory: string,
  file: string,
  searchPrefix: string | undefined
): string[] {
  const inDirectory = path.join(directory, file);
  return searchPrefix === undefined
    ? [inDirectory]
    : [inDirectory, path.resolve(directory, searchPrefix + file)];
}

export function locate(
  directory: string,
  file: string,
  searchPrefix: string | undefined
): string {
  const [inDirectory, withPrefix] = candidates(directory, file, searchPrefix);
  const isThere =
    withPrefix === undefined ||
    exists(inDirectory) ||
    // About to be saved there.
    openDocument(inDirectory)?.isDirty;
  return isThere ? inDirectory : withPrefix;
}

/** Whether a change to a file or a folder means to check a package again. */
function isUsedBy(
  { analysis, directory, searchPrefix }: OpenPackage,
  file: string
): boolean {
  return (
    !analysis ||
    analysis.wantedFiles.some((name) =>
      candidates(directory, name, searchPrefix).some(
        (at) => at === file || at.startsWith(file + path.sep)
      )
    )
  );
}

export function openDocument(file: string): vscode.TextDocument | undefined {
  return vscode.workspace.textDocuments.find(
    (d) => d.uri.scheme === "file" && d.uri.fsPath === file
  );
}

/** The text in the editor if the file is open there, else the one on disk. */
export function readFile(file: string): string | undefined {
  const onDisk = readFromDisk(file);
  const document = openDocument(file);
  if (!document) {
    return onDisk;
  }
  // The editor hides a byte order mark, but the compiler sees it.
  return (onDisk?.startsWith("\ufeff") ? "\ufeff" : "") + document.getText();
}
