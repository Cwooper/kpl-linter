import * as fs from "fs";
import * as path from "path";
import * as vscode from "vscode";
import { Analysis, Span } from "../parsers/kpl/analysis";
import { BuildOptions, optionsFromMakefile } from "../parsers/kpl/buildOptions";
import { diagnosticsOf } from "../parsers/kpl/diagnostics";

const TYPING_PAUSE_MS = 250;

/** One package of KPL files that is open in the editor. */
interface OpenPackage {
  readonly directory: string;
  readonly name: string;
  analysis: Analysis | undefined;
  /** Whether a file changed since the analysis. */
  stale: boolean;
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
  private timer: NodeJS.Timeout | undefined;

  constructor() {
    const watcher = vscode.workspace.createFileSystemWatcher(
      "**/{*.k,*.h,[mM]akefile}"
    );
    const onDisk = (uri: vscode.Uri) => this.fileChanged(uri.fsPath);
    this.disposables.push(
      watcher,
      watcher.onDidChange(onDisk),
      watcher.onDidCreate(onDisk),
      watcher.onDidDelete(onDisk),
      vscode.workspace.onDidOpenTextDocument((d) => this.opened(d)),
      vscode.workspace.onDidCloseTextDocument(() => this.dropClosed()),
      vscode.workspace.onDidChangeTextDocument((e) => {
        if (isKpl(e.document) && e.contentChanges.length > 0) {
          this.opened(e.document);
          this.fileChanged(e.document.uri.fsPath);
        }
      }),
      vscode.workspace.onDidChangeConfiguration((e) => {
        if (e.affectsConfiguration("kpl-linter")) {
          this.packages.forEach((p) => (p.stale = true));
          this.schedule(0);
        }
      })
    );
    vscode.workspace.textDocuments.forEach((d) => this.opened(d));
  }

  dispose(): void {
    clearTimeout(this.timer);
    this.disposables.forEach((d) => d.dispose());
  }

  /** The analysis of a document's package as it is now. */
  analysisOf(document: vscode.TextDocument): Analysis | undefined {
    const open = this.opened(document);
    if (open?.stale) {
      this.refresh(open);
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
    if (!isKpl(document)) {
      return undefined;
    }
    const { dir: directory, name } = path.parse(document.uri.fsPath);
    const key = path.join(directory, name);
    let open = this.packages.get(key);
    if (!open) {
      open = {
        directory,
        name,
        analysis: undefined,
        stale: true,
        diagnostics: new Map(),
      };
      this.packages.set(key, open);
      this.schedule(0);
    }
    return open;
  }

  private fileChanged(file: string): void {
    const { dir, base } = path.parse(file);
    for (const open of this.packages.values()) {
      const uses = !open.analysis || open.analysis.dependsOn(base);
      if (/^makefile$/i.test(base) ? dir === open.directory : uses) {
        open.stale = true;
      }
    }
    this.schedule(TYPING_PAUSE_MS);
  }

  private schedule(delay: number): void {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      const stale = [...this.packages.values()].find((p) => p.stale);
      if (stale) {
        this.refresh(stale);
        // One at a time, so that typing is not held up by a dozen packages.
        this.schedule(0);
      }
    }, delay);
  }

  private refresh(open: OpenPackage): void {
    open.stale = false;
    try {
      open.analysis = this.analyze(open);
      open.diagnostics = this.toDiagnostics(open, open.analysis);
    } catch (error) {
      console.error(`kpl-linter: cannot check ${open.name}:`, error);
      open.diagnostics = new Map();
    }
    this.show();
  }

  private analyze({ directory, name }: OpenPackage): Analysis {
    const { unsafe, searchPrefix } = this.buildOptions(directory, name);
    return new Analysis({
      packageName: name,
      unsafe,
      readFile: (file) => readFile(locate(directory, file, searchPrefix)),
    });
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
    open: OpenPackage,
    analysis: Analysis
  ): Map<string, vscode.Diagnostic[]> {
    const { directory, name } = open;
    const { searchPrefix } = this.buildOptions(directory, name);
    const uri = (file: string) =>
      vscode.Uri.file(locate(directory, file, searchPrefix));
    const result = new Map<string, vscode.Diagnostic[]>();
    for (const found of diagnosticsOf(analysis)) {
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
      vscode.workspace.textDocuments.filter(isKpl).map((d) => {
        const { dir, name } = path.parse(d.uri.fsPath);
        return path.join(dir, name);
      })
    );
    for (const key of this.packages.keys()) {
      if (!open.has(key)) {
        this.packages.delete(key);
      }
    }
    this.show();
  }
}

export function rangeOf(analysis: Analysis, span: Span): vscode.Range {
  const source = analysis.source(span.file);
  const start = source?.positionAt(span.start) ?? { line: 0, character: 0 };
  const end = source?.positionAt(span.end) ?? start;
  return new vscode.Range(start.line, start.character, end.line, end.character);
}

/** ".h" files are claimed for KPL, but a C header is none of our business. */
function isKpl(document: vscode.TextDocument): boolean {
  if (document.languageId !== "kpl" || document.uri.scheme !== "file") {
    return false;
  }
  const { dir, name, ext } = path.parse(document.uri.fsPath);
  return (
    ext === ".k" ||
    (ext === ".h" &&
      (/^\s*header\b/m.test(document.getText()) ||
        fs.existsSync(path.join(dir, `${name}.k`))))
  );
}

function locate(
  directory: string,
  file: string,
  searchPrefix: string | undefined
): string {
  const inDirectory = path.join(directory, file);
  if (searchPrefix === undefined || fs.existsSync(inDirectory)) {
    return inDirectory;
  }
  return path.resolve(directory, searchPrefix + file);
}

/** The text in the editor if the file is open there, else the one on disk. */
function readFile(file: string): string | undefined {
  const document = vscode.workspace.textDocuments.find(
    (d) => d.uri.scheme === "file" && d.uri.fsPath === file
  );
  if (document) {
    return document.getText();
  }
  try {
    return fs.readFileSync(file, "utf8");
  } catch {
    return undefined;
  }
}
