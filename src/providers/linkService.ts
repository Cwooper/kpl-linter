import * as path from "path";
import * as vscode from "vscode";
import { linkProblems } from "../parsers/linker/linkProblems";
import type { LinkedUnit, Place } from "../parsers/linker/units";
import { isMakefile, makefileIn, MAKEFILES } from "../parsers/shared/makefile";
import type { BlitzLanguageService } from "./blitzLanguageService";
import { openDocument, readFile } from "./kplLanguageService";
import { LinkedFiles, Neighbors } from "./linkedFiles";

/** Longer than for the errors of the file itself, which come first. */
const PAUSE_MS = 500;
const WATCHED = `**/{*.s,*.h,${MAKEFILES.join(",")}}`;

/**
 * Shows what the linker will not find, and finds the places that it reports.
 * Only where a makefile says for certain which files are linked.
 */
export class LinkService implements vscode.Disposable {
  /** The problem matchers in package.json have the same name. */
  private readonly collection =
    vscode.languages.createDiagnosticCollection("blitz-link");
  private readonly disposables: vscode.Disposable[] = [this.collection];
  private readonly files: LinkedFiles;
  /** The files that show problems now. */
  private shown: string[] = [];
  private timer: NodeJS.Timeout | undefined;

  constructor(blitz: BlitzLanguageService) {
    this.files = new LinkedFiles(readFile, (file) => {
      const document = openDocument(file);
      return document && blitz.analysisOf(document);
    });
    const { workspace, tasks } = vscode;
    const watcher = workspace.createFileSystemWatcher(WATCHED);
    // Of a folder that is moved or deleted, only the folder is reported.
    const all = workspace.createFileSystemWatcher("**", false, true, false);
    const schedule = () => this.schedule();
    this.disposables.push(
      ...[watcher, all],
      watcher.onDidChange(schedule),
      all.onDidCreate(schedule),
      all.onDidDelete(schedule),
      workspace.onDidOpenTextDocument(schedule),
      workspace.onDidCloseTextDocument(schedule),
      workspace.onDidChangeTextDocument(({ document, contentChanges }) => {
        // Others, such as a log that is showing, could change without a pause.
        if (contentChanges.length && isLinked(document.uri)) {
          schedule();
        }
      }),
      workspace.onDidGrantWorkspaceTrust(schedule),
      tasks.onDidEndTask(schedule)
    );
    schedule();
  }

  dispose(): void {
    clearTimeout(this.timer);
    this.disposables.forEach((d) => d.dispose());
  }

  private schedule(): void {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.check(), PAUSE_MS);
  }

  private check(): void {
    const open = vscode.workspace.textDocuments.filter(isOurs);
    const found = new Map<string, Map<string, vscode.Diagnostic>>();
    for (const directory of new Set(open.map(directoryOf))) {
      const makefile = makefileOf(directory);
      if (!makefile) {
        continue;
      }
      const programs = this.files
        .programsIn(directory, makefile.text)
        .filter(({ units }) => open.some((d) => units.some(isUnitOf(d))));
      for (const { name, units } of programs) {
        const problems = linkProblems(name, units, (user, used) =>
          this.files.headerOf(user, used, makefile.text)
        );
        if (problems.length) {
          // What a build shows there about a symbol is one of these.
          found.set(makefile.file, new Map());
        }
        for (const { place, message } of problems) {
          const inFile = found.get(place.file) ?? new Map();
          found.set(place.file, inFile);
          // The same header can be a part of many programs.
          const key = `${place.start}`;
          if (!inFile.has(key)) {
            const diagnostic = new vscode.Diagnostic(
              rangeOf(place),
              message,
              vscode.DiagnosticSeverity.Warning
            );
            diagnostic.source = "blitz";
            inFile.set(key, diagnostic);
          }
        }
      }
    }
    // Not "clear", which would take away what a build has shown, too.
    const gone = this.shown.filter((file) => !found.has(file));
    this.shown = [...found.keys()];
    this.collection.set([
      ...gone.map((file) => entry(file, undefined)),
      ...[...found].map(([file, list]) => entry(file, [...list.values()])),
    ]);
  }

  /**
   * Where a file such as "/os/Switch", ".s" or ".h", imports a name.  For one
   * of another package that is the "uses".
   */
  placeOf(file: string, name: string): vscode.Location | undefined {
    const unit =
      this.files.packageAt(`${file}.h`) ?? this.files.assemblyAt(`${file}.s`);
    const makefile = makefileOf(path.dirname(file))?.text ?? "";
    const units = unit ? this.withUsed([unit], makefile) : [];
    const found =
      units
        .flatMap(({ imports }) => imports)
        .find((imported) => imported.name === name) ??
      units
        .flatMap(({ uses }) => uses)
        .find((used) => name.includes(`_P_${used.name}_`));
    const place = found?.place ?? unit?.exports.get(name);
    return (
      place && new vscode.Location(vscode.Uri.file(place.file), rangeOf(place))
    );
  }

  neighborsOf({ uri }: vscode.TextDocument): Neighbors {
    const { fsPath, scheme } = uri;
    return scheme === "file"
      ? this.files.neighborsOf(
          fsPath,
          makefileOf(path.dirname(fsPath))?.text ?? ""
        )
      : { units: [], areLinked: false };
  }

  assemblyAt(file: string): LinkedUnit | undefined {
    return this.files.assemblyAt(file);
  }

  /** With the packages that these use, whether they are linked or not. */
  private withUsed(linked: LinkedUnit[], makefile: string): LinkedUnit[] {
    const units = new Set(linked);
    for (const unit of units) {
      for (const { name } of unit.uses) {
        const used = this.files.headerOf(unit, name, makefile);
        if (used) {
          units.add(used);
        }
      }
    }
    return [...units];
  }
}

function entry(
  file: string,
  diagnostics: vscode.Diagnostic[] | undefined
): [vscode.Uri, vscode.Diagnostic[] | undefined] {
  return [vscode.Uri.file(file), diagnostics];
}

function isOurs({ languageId, uri }: vscode.TextDocument): boolean {
  return /^(kpl|blitz-asm)$/.test(languageId) && uri.scheme === "file";
}

function directoryOf({ uri }: vscode.TextDocument): string {
  return path.dirname(uri.fsPath);
}

function isUnitOf({ uri }: vscode.TextDocument) {
  const withoutEnding = (file: string) => file.replace(/\.[skh]$/, "");
  return ({ file }: LinkedUnit) =>
    withoutEnding(file) === withoutEnding(uri.fsPath);
}

function makefileOf(directory: string): ReturnType<typeof makefileIn> {
  return makefileIn(directory, readFile);
}

/** What a linker check is about, apart from KPL code, which it does not see. */
function isLinked({ fsPath, scheme }: vscode.Uri): boolean {
  return (
    scheme === "file" &&
    (/\.[sh]$/.test(fsPath) || isMakefile(path.basename(fsPath)))
  );
}

function rangeOf({ source, start, end }: Omit<Place, "file">): vscode.Range {
  const from = source.positionAt(start);
  const to = source.positionAt(end);
  return new vscode.Range(from.line, from.character, to.line, to.character);
}
