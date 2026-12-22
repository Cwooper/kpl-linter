import * as fs from "fs";
import * as path from "path";
import * as vscode from "vscode";
import { Analysis, Span } from "../parsers/kpl/analysis";
import { BuildOptions, optionsFromMakefile } from "../parsers/kpl/buildOptions";
import { initScanner, tokenType } from "../parsers/kpl/compiler/lexer";
import { resetState } from "../parsers/kpl/compiler/state";
import { Op } from "../parsers/kpl/compiler/symbols";
import { diagnosticsOf, KplDiagnostic } from "../parsers/kpl/diagnostics";

const TYPING_PAUSE_MS = 250;
const WATCHED = "{*.k,*.h,[mM]akefile}";

/** One package of KPL files that is open in the editor. */
interface OpenPackage {
  readonly directory: string;
  readonly name: string;
  analysis: Analysis | undefined;
  /** Whether a file changed since the analysis. */
  stale: boolean;
  /** Whether the diagnostics are from an older analysis. */
  unchecked: boolean;
  /** Where the analysis looked for files. */
  directories: readonly string[];
  /** The path of a file such as "List.h". */
  fileOf: (file: string) => string;
  diagnostics: Map<string, vscode.Diagnostic[]>;
}

/**
 * Keeps an analysis of every package with an open file, and shows its errors.
 * Editing a header refreshes each open package that uses it.
 */
export class KplLanguageService implements vscode.Disposable {
  private readonly packages = new Map<string, OpenPackage>();
  private readonly collection =
    vscode.languages.createDiagnosticCollection("kpl");
  private readonly disposables: vscode.Disposable[] = [this.collection];
  /** By directory, for those outside of the workspace. */
  private readonly watchers = new Map<string, vscode.Disposable>();
  private timer: NodeJS.Timeout | undefined;

  constructor() {
    this.disposables.push(
      this.watch(`**/${WATCHED}`),
      vscode.workspace.onDidOpenTextDocument((d) => {
        this.opened(d);
        // A document whose language changes is closed, still with the old
        // language, and then opened.
        this.dropClosed();
        if (d.isDirty) {
          // Unsaved text comes back when the editor starts.
          this.documentChanged(d);
        }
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
        }
      }),
      vscode.workspace.onDidChangeConfiguration((e) => {
        if (e.affectsConfiguration("kpl-linter")) {
          this.packages.forEach((p) => (p.stale = p.unchecked = true));
          this.schedule(0);
        }
      })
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
        directories: [],
        fileOf: (file) => path.join(directory, file),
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
      const uses = !open.analysis || open.analysis.dependsOn(base);
      if (/^makefile$/i.test(base) ? dir === open.directory : uses) {
        open.stale = open.unchecked = true;
        isUsed = true;
      }
    }
    if (isUsed) {
      this.schedule(TYPING_PAUSE_MS);
    }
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
        .flatMap(({ directories }) => directories)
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
    const fileOf = (file: string) => locate(directory, file, searchPrefix);
    open.stale = false;
    open.fileOf = fileOf;
    open.directories = [directory];
    if (searchPrefix !== undefined) {
      const withPrefix = path.resolve(directory, `${searchPrefix}x.h`);
      open.directories = [directory, path.dirname(withPrefix)];
    }
    this.watchDirectories();
    try {
      open.analysis = new Analysis({
        packageName: name,
        unsafe,
        readFile: (file) => readFile(fileOf(file)),
      });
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
    open.diagnostics = new Map();
    try {
      if (open.analysis) {
        open.diagnostics = this.toDiagnostics(open.analysis, open.fileOf);
      }
    } catch (error) {
      console.error(`kpl-linter: cannot check ${open.name}:`, error);
    }
    this.show();
  }

  private buildOptions(directory: string, name: string): BuildOptions {
    for (const makefile of ["makefile", "Makefile"]) {
      const text = readFile(path.join(directory, makefile));
      const options = text && optionsFromMakefile(text, name);
      if (options) {
        return options;
      }
    }
    const configuration = vscode.workspace.getConfiguration("kpl-linter");
    return {
      unsafe: configuration.get<boolean>("unsafe", true),
      searchPrefix: undefined,
    };
  }

  private toDiagnostics(
    analysis: Analysis,
    fileOf: (name: string) => string
  ): Map<string, vscode.Diagnostic[]> {
    const uri = (file: string) => vscode.Uri.file(fileOf(file));
    const result = new Map<string, vscode.Diagnostic[]>();
    const all = [...diagnosticsOf(analysis), ...byteOrderMarks(analysis)];
    for (const found of all) {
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

  /** Two packages report the same errors in a header that both use. */
  private show(): void {
    const all = new Map<string, Map<string, vscode.Diagnostic>>();
    for (const { diagnostics } of this.packages.values()) {
      for (const [uri, list] of diagnostics) {
        const merged = all.get(uri) ?? new Map<string, vscode.Diagnostic>();
        for (const d of list) {
          const { line, character } = d.range.start;
          merged.set(`${line}:${character}:${d.message}`, d);
        }
        all.set(uri, merged);
      }
    }
    this.collection.clear();
    for (const [uri, merged] of all) {
      this.collection.set(vscode.Uri.parse(uri), [...merged.values()]);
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

function byteOrderMarks(analysis: Analysis): KplDiagnostic[] {
  return analysis.fileNames
    .filter((file) => analysis.source(file)?.hasByteOrderMark)
    .map((file) => ({
      span: { file, start: 0, end: 1 },
      message:
        "This file starts with a byte order mark.  The compiler reports " +
        "'Illegal character 0xef ignored' for it; save the file with the " +
        "encoding 'UTF-8', not 'UTF-8 with BOM'",
      severity: "error",
      unnecessary: false,
      related: [],
    }));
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

/** ".h" files are claimed for KPL, but a C header is none of our business. */
function isKpl(document: vscode.TextDocument): boolean {
  if (!hasKplMode(document)) {
    return false;
  }
  const { dir, name, ext } = path.parse(document.uri.fsPath);
  if (ext === ".k" || fs.existsSync(path.join(dir, `${name}.k`))) {
    return true;
  }
  // Scans no further than the first few tokens.
  resetState();
  initScanner(name, document.getText());
  return tokenType() === Op.HEADER;
}

function locate(
  directory: string,
  file: string,
  searchPrefix: string | undefined
): string {
  const inDirectory = path.join(directory, file);
  if (
    searchPrefix === undefined ||
    fs.existsSync(inDirectory) ||
    // About to be saved there.
    openDocument(inDirectory)?.isDirty
  ) {
    return inDirectory;
  }
  return path.resolve(directory, searchPrefix + file);
}

function openDocument(file: string): vscode.TextDocument | undefined {
  return vscode.workspace.textDocuments.find(
    (d) => d.uri.scheme === "file" && d.uri.fsPath === file
  );
}

/** The text in the editor if the file is open there, else the one on disk. */
function readFile(file: string): string | undefined {
  const onDisk = readFromDisk(file);
  const document = openDocument(file);
  if (!document) {
    return onDisk;
  }
  // The editor hides a byte order mark, but the compiler sees it.
  return (onDisk?.startsWith("\ufeff") ? "\ufeff" : "") + document.getText();
}

function readFromDisk(file: string): string | undefined {
  try {
    // Reading a named pipe would block forever.
    return fs.statSync(file).isFile()
      ? fs.readFileSync(file, "utf8")
      : undefined;
  } catch {
    return undefined;
  }
}
