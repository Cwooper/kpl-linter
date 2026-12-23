import * as path from "path";
import { setImmediate as pause } from "timers/promises";
import * as vscode from "vscode";
import { Analysis } from "../parsers/kpl/analysis";
import { diagnosticsOf } from "../parsers/kpl/diagnostics";
import { ALL_MAKEFILES, isMakefile } from "../parsers/shared/makefile";
import { connectedDirectories, withoutExtension } from "../project/project";
import { EditorFiles } from "./editorProject";
import { readFromDisk } from "./files";
import {
  DiagnosticsByFile,
  isOwnFile,
  KplLanguageService,
  toDiagnostics,
} from "./kplLanguageService";

/** Long enough for a name to be typed, and for the open files to come first. */
const PAUSE_MS = 1000;

/** What is known of a package after its analysis is gone. */
interface ClosedPackage {
  unsafe: boolean;
  /** What the analysis read: files such as "List.h", and where they were. */
  inputs: ReadonlyMap<string, { path: string; text: string | undefined }>;
  /**
   * Whether it was compiled, or had no errors at some time.  Until then, its
   * errors can be about what is still to be written.
   */
  isFinished: boolean;
  diagnostics: DiagnosticsByFile | undefined;
}

/**
 * Finds what a change to a header breaks in packages that are not open.  Does
 * nothing until a header is not what it was when the first KPL file of its
 * directory was opened.
 */
export class ClosedPackages implements vscode.Disposable {
  private readonly packages = new Map<string, ClosedPackage>();
  /** The headers as they were on disk, by path. */
  private readonly originals = new Map<string, string | undefined>();
  /** The directories that these are from. */
  private readonly remembered = new Set<string>();
  /** The directories that makefiles connect with one that has a change. */
  private readonly connected = new Map<string, ReadonlySet<string>>();
  private makefiles: Thenable<vscode.Uri[]> | undefined;
  private isShowing = false;
  /** Whether a check is still to come, or not done yet. */
  private isDue = false;
  private timer: NodeJS.Timeout | undefined;
  /** Counts up to stop a check that is under way. */
  private turn = 0;
  private readonly disposables: vscode.Disposable[];

  constructor(private readonly service: KplLanguageService) {
    const { workspace } = vscode;
    const sources = workspace.createFileSystemWatcher("**/*.{k,h}");
    const makefiles = workspace.createFileSystemWatcher(ALL_MAKEFILES);
    // Of a folder that is moved or deleted, only the folder is reported.
    const all = workspace.createFileSystemWatcher("**", false, true, false);
    const schedule = () => this.schedule(PAUSE_MS);
    const connectAgain = () => {
      this.connected.clear();
      this.makefiles = undefined;
      schedule();
    };
    this.disposables = [
      ...[sources, makefiles, all],
      sources.onDidChange(schedule),
      all.onDidCreate(schedule),
      all.onDidDelete(schedule),
      makefiles.onDidChange(connectAgain),
      makefiles.onDidCreate(connectAgain),
      makefiles.onDidDelete(connectAgain),
      workspace.onDidChangeWorkspaceFolders(connectAgain),
      // Headers outside of the folder were not read, so they would look changed.
      workspace.onDidGrantWorkspaceTrust(() => {
        this.originals.clear();
        this.remembered.clear();
        this.packages.clear();
        connectAgain();
        workspace.textDocuments.forEach((d) => this.opened(d));
      }),
      workspace.onDidOpenTextDocument((d) => this.opened(d)),
      workspace.onDidCloseTextDocument((d) => {
        if (isKplFile(d)) {
          this.schedule(0);
        }
      }),
      workspace.onDidChangeTextDocument(({ document }) => {
        const { fsPath: file, scheme } = document.uri;
        if (scheme !== "file") {
          // Such as a log that is showing, which could change without a pause.
          return;
        } else if (isMakefile(path.basename(file))) {
          connectAgain();
        } else if (file.endsWith(".h") || this.isDue) {
          schedule();
        }
      }),
      workspace.onDidChangeConfiguration((e) => {
        if (e.affectsConfiguration("kpl-linter.unsafe")) {
          schedule();
        }
      }),
    ];
    workspace.textDocuments.forEach((d) => this.opened(d));
  }

  dispose(): void {
    this.turn++;
    clearTimeout(this.timer);
    this.disposables.forEach((d) => d.dispose());
  }

  private opened(document: vscode.TextDocument): void {
    if (!isKplFile(document)) {
      return;
    }
    // Now, before anything in there can change.
    const files = new EditorFiles(this.service, undefined, []);
    this.remember(path.dirname(document.uri.fsPath), files);
    this.schedule(PAUSE_MS);
  }

  private remember(directory: string, files: EditorFiles): void {
    if (!this.remembered.has(directory)) {
      this.remembered.add(directory);
      for (const header of filesIn(directory, ".h", files)) {
        this.originals.set(header, readFromDisk(header));
      }
    }
  }

  private schedule(delay: number): void {
    this.turn++;
    this.isDue = true;
    clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      this.check().catch((error) =>
        console.error("kpl-linter: cannot check closed packages:", error)
      );
    }, delay);
  }

  private async check(): Promise<void> {
    const { turn } = this;
    this.makefiles ??= vscode.workspace.findFiles(ALL_MAKEFILES);
    const others = (await this.makefiles).map((u) => path.dirname(u.fsPath));
    if (turn !== this.turn) {
      return;
    }
    const files = new EditorFiles(this.service, undefined, others);
    const changed = this.changedHeaders(files);
    const directories = new Set<string>();
    for (const start of new Set([...changed].map((f) => path.dirname(f)))) {
      const connected =
        this.connected.get(start) ?? connectedDirectories(files, [start]);
      this.connected.set(start, connected);
      connected.forEach((d) => directories.add(d));
    }
    directories.forEach((d) => this.remember(d, files));
    const units = [...directories]
      .flatMap((d) => filesIn(d, ".k", files))
      .map(withoutExtension)
      .filter((unit) => !this.service.isOpen(unit));
    const found = new Map<string, DiagnosticsByFile>();
    for (const unit of units) {
      try {
        if (this.isUpdated(unit, files)) {
          // One at a time, so that typing is not held up.
          await pause();
        }
      } catch (error) {
        console.error(`kpl-linter: cannot check ${unit}:`, error);
        continue;
      }
      if (turn !== this.turn) {
        return;
      }
      const { inputs, diagnostics } = this.packages.get(unit)!;
      const isAffected = [...inputs.values()].some((i) => changed.has(i.path));
      if (isAffected && diagnostics) {
        found.set(unit, diagnostics);
      }
    }
    this.isDue = false;
    if (found.size || this.isShowing) {
      this.isShowing = found.size > 0;
      this.service.showClosed(found);
    }
  }

  private changedHeaders(files: EditorFiles): Set<string> {
    const now = [...this.remembered].flatMap((d) => filesIn(d, ".h", files));
    return new Set(
      [...this.originals.keys(), ...now].filter(
        (file) => files.read(file) !== this.originals.get(file)
      )
    );
  }

  /** Checks a package if what it is made of changed; false if not. */
  private isUpdated(unit: string, files: EditorFiles): boolean {
    const { dir: directory, base: packageName } = path.parse(unit);
    const { unsafe, searchPrefix } = files.buildOptions(directory, packageName);
    const pathOf = (file: string) =>
      files.locate(directory, file, searchPrefix);
    const known = this.packages.get(unit);
    const isBuilt = [".s", ".o"].some((ending) =>
      files.list(directory).includes(packageName + ending)
    );
    if (
      known?.unsafe === unsafe &&
      (known.isFinished || !isBuilt) &&
      [...known.inputs].every(
        ([file, input]) =>
          input.path === pathOf(file) && input.text === files.read(input.path)
      )
    ) {
      return false;
    }

    const analyze = (read: (file: string) => string | undefined) =>
      new Analysis({
        ...{ packageName, unsafe },
        readFile: (file) => read(pathOf(file)),
      });
    const analysis = analyze((file) => files.read(file));
    const paths = new Map(analysis.wantedFiles.map((f) => [f, pathOf(f)]));
    const inputs = new Map(
      [...paths].map(([file, at]) => [file, { path: at, text: files.read(at) }])
    );
    const errors = errorsOf(analysis);
    const isFinished =
      known?.isFinished ||
      !errors.length ||
      isBuilt ||
      !errorsOf(
        analyze((file) =>
          file.endsWith(".h") ? this.originals.get(file) : files.read(file)
        )
      ).length;

    let diagnostics: DiagnosticsByFile | undefined;
    if (errors.some(({ span }) => !isOwnFile(span.file, packageName))) {
      // While a header has errors itself, nobody can tell what else is wrong.
      diagnostics = known?.diagnostics;
    } else if (isFinished) {
      diagnostics = toDiagnostics(analysis, paths, errors);
    }
    this.packages.set(unit, { unsafe, inputs, isFinished, diagnostics });
    return true;
  }
}

function errorsOf(analysis: Analysis) {
  return diagnosticsOf(analysis).filter((d) => d.severity === "error");
}

function filesIn(directory: string, ending: string, files: EditorFiles) {
  return files
    .list(directory)
    .filter((name) => name.endsWith(ending))
    .map((name) => path.join(directory, name));
}

function isKplFile({ languageId, uri }: vscode.TextDocument): boolean {
  return languageId === "kpl" && uri.scheme === "file";
}
