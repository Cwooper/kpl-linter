import * as fs from "fs";
import * as path from "path";
import * as vscode from "vscode";
import { definitionAt } from "../parsers/kpl/features";
import { linkProblems } from "../parsers/linker/linkProblems";
import type { LinkedUnit, Place } from "../parsers/linker/units";
import { MAKEFILES } from "../parsers/shared/makefile";
import type { BlitzLanguageService } from "./blitzLanguageService";
import {
  KplLanguageService,
  openDocument,
  readFile,
} from "./kplLanguageService";
import { LinkedFiles, LinkedProgram } from "./linkedFiles";

/** Longer than for the errors of the file itself, which come first. */
const PAUSE_MS = 500;
const WATCHED = "**/{*.s,*.h,makefile,Makefile,GNUmakefile}";

/**
 * Finds what is in another file under the same name for the linker, and shows
 * what the linker will not find.  Only where a makefile says for certain which
 * files are linked.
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

  constructor(
    private readonly kpl: KplLanguageService,
    blitz: BlitzLanguageService
  ) {
    this.files = new LinkedFiles(readFile, (file) => {
      const document = openDocument(file);
      return document && blitz.analysisOf(document);
    });
    const { workspace, tasks } = vscode;
    const watcher = workspace.createFileSystemWatcher(WATCHED);
    const schedule = () => this.schedule();
    this.disposables.push(
      watcher,
      watcher.onDidChange(schedule),
      watcher.onDidCreate(schedule),
      watcher.onDidDelete(schedule),
      workspace.onDidOpenTextDocument(schedule),
      workspace.onDidCloseTextDocument(schedule),
      workspace.onDidChangeTextDocument(({ document, contentChanges }) => {
        // What is in a ".k" file, the linker does not see.
        if (contentChanges.length && !document.uri.path.endsWith(".k")) {
          schedule();
        }
      }),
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

  /** Where the assembly or KPL that is linked with a file defines a name. */
  definitionsOf(
    document: vscode.TextDocument,
    name: string
  ): vscode.Location[] {
    return this.locations(document, ({ exports, packageName }) => {
      const place = exports.get(name);
      return place ? [packageName ? this.bodyOf(place) : place] : [];
    });
  }

  /** Where KPL declares a routine of an assembly file as "external". */
  declarationsOf(
    document: vscode.TextDocument,
    name: string
  ): vscode.Location[] {
    return this.locations(document, ({ imports, packageName }) =>
      imports
        .filter((imported) => packageName && imported.name === name)
        .map(({ place }) => place)
    );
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

  private locations(
    document: vscode.TextDocument,
    placesIn: (unit: LinkedUnit) => Place[]
  ): vscode.Location[] {
    const places = new Map<string, vscode.Location>();
    for (const unit of this.linkedWith(document)) {
      for (const place of placesIn(unit)) {
        const uri = vscode.Uri.file(place.file);
        const location = new vscode.Location(uri, rangeOf(place));
        places.set(`${place.file}:${place.start}`, location);
      }
    }
    return [...places.values()];
  }

  /** Without a makefile that tells, all files in the same directory. */
  private linkedWith(document: vscode.TextDocument): LinkedUnit[] {
    if (document.uri.scheme !== "file") {
      return [];
    }
    const directory = directoryOf(document);
    const makefile = makefileOf(directory)?.text ?? "";
    const programs: LinkedProgram[] = this.files
      .programsIn(directory, makefile)
      .filter(({ units }) => units.some(isUnitOf(document)));
    if (programs.length) {
      return this.withUsed(
        programs.flatMap((program) => program.units),
        makefile
      );
    }
    const names = fs.existsSync(directory) ? fs.readdirSync(directory) : [];
    return names.flatMap((name) => {
      const file = path.join(directory, name);
      const isGenerated = names.includes(name.replace(/\.s$/, ".k"));
      const unit = name.endsWith(".h")
        ? this.files.packageAt(file)
        : name.endsWith(".s") && !isGenerated
        ? this.files.assemblyAt(file)
        : undefined;
      return unit ?? [];
    });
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

  /** The body of a function that a header declares, if it has one. */
  private bodyOf(place: Place): Place {
    const { dir, base } = path.parse(place.file);
    const analysis = this.kpl.analysisOfHeader(place.file);
    const span = analysis && definitionAt(analysis, base, place.start);
    const source = span && analysis.source(span.file);
    return span && source
      ? { ...span, file: path.join(dir, span.file), source }
      : place;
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

function makefileOf(
  directory: string
): { file: string; text: string } | undefined {
  for (const name of MAKEFILES) {
    const file = path.join(directory, name);
    const text = readFile(file);
    if (text !== undefined) {
      return { file, text };
    }
  }
  return undefined;
}

function rangeOf({ source, start, end }: Omit<Place, "file">): vscode.Range {
  const from = source.positionAt(start);
  const to = source.positionAt(end);
  return new vscode.Range(from.line, from.character, to.line, to.character);
}
