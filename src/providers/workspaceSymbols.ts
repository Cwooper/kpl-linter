import * as path from "path";
import * as vscode from "vscode";
import { isBlitz } from "../parsers/blitz/isBlitz";
import { isKplHeader } from "../parsers/kpl/sourceTokens";
import { withoutExtension } from "../project/project";
import {
  FoundSymbol,
  matcherOf,
  symbolsOfAssembly,
  symbolsOfPackage,
} from "../project/symbols";
import { ASSEMBLY_SYMBOL_KINDS } from "./blitzProviders";
import { readFile } from "./kplLanguageService";
import { KPL_SYMBOL_KINDS } from "./kplProviders";

/** Enough to tell whether an assembly file is one of ours. */
const START = 20_000;

/** The files of a package, or an assembly file. */
interface Unit {
  readonly files: readonly string[];
  /** Undefined if one of the files changed. */
  symbols: vscode.SymbolInformation[] | undefined;
}

/**
 * Finds the names of all files in the workspace, open or not.  Nothing is read
 * before someone searches, and then each file only once until it changes.
 */
export class WorkspaceSymbolProvider
  implements vscode.WorkspaceSymbolProvider, vscode.Disposable
{
  private units: ReadonlyMap<string, Unit> = new Map();
  /** Undefined if files may have come or gone. */
  private listing: Promise<void> | undefined;
  private readonly disposables: vscode.Disposable[];

  constructor() {
    const { workspace } = vscode;
    // For a folder that is moved or deleted, only the folder is reported.
    const watcher = workspace.createFileSystemWatcher("**");
    const changed = ({ scheme, fsPath }: vscode.Uri) => {
      const unit = this.units.get(keyOf(fsPath));
      if (unit && scheme === "file") {
        unit.symbols = undefined;
      }
    };
    const cameOrWent = (uri: vscode.Uri) => {
      changed(uri);
      this.listing = undefined;
    };
    this.disposables = [
      watcher,
      watcher.onDidChange(changed),
      watcher.onDidCreate(cameOrWent),
      watcher.onDidDelete(cameOrWent),
      workspace.onDidChangeWorkspaceFolders(() => (this.listing = undefined)),
      workspace.onDidOpenTextDocument((d) => changed(d.uri)),
      workspace.onDidChangeTextDocument((e) => changed(e.document.uri)),
      // Text that was never saved is gone then.
      workspace.onDidCloseTextDocument((d) => changed(d.uri)),
    ];
  }

  dispose(): void {
    this.disposables.forEach((d) => d.dispose());
  }

  async provideWorkspaceSymbols(
    query: string
  ): Promise<vscode.SymbolInformation[]> {
    await (this.listing ??= this.list());
    const matches = matcherOf(query);
    return [...this.units.values()]
      .flatMap((unit) => (unit.symbols ??= symbolsOf(unit)))
      .filter(({ name }) => matches(name));
  }

  private async list(): Promise<void> {
    const found = await vscode.workspace.findFiles(
      "**/*.{k,h,s}",
      "**/node_modules/**"
    );
    const files = new Set(found.map(({ fsPath }) => fsPath));
    const directories = new Set(
      [...files].filter((f) => f.endsWith(".k")).map((f) => path.dirname(f))
    );
    const units = new Map<string, Unit>();
    for (const file of files) {
      const hasCode = files.has(`${withoutExtension(file)}.k`);
      // The compiler writes the assembly file next to a package, and headers
      // without any package around are for C.
      const isOurs = file.endsWith(".s")
        ? !hasCode
        : hasCode || directories.has(path.dirname(file));
      if (isOurs) {
        const key = keyOf(file);
        const others = units.get(key)?.files ?? [];
        units.set(key, { files: [...others, file], symbols: undefined });
      }
    }
    for (const [key, unit] of units) {
      const known = this.units.get(key);
      if (known?.files.join() === unit.files.join()) {
        units.set(key, known);
      }
    }
    this.units = units;
  }
}

/** The two files of a package have the same. */
function keyOf(file: string): string {
  return file.endsWith(".s") ? file : withoutExtension(file);
}

function symbolsOf({ files }: Unit): vscode.SymbolInformation[] {
  const texts = new Map(
    files.map((file) => [path.basename(file), readFile(file) ?? ""])
  );
  const [[first, text]] = texts;
  const { dir, name, ext } = path.parse(files[0]);
  if (ext === ".s") {
    return isBlitz(text.slice(0, START)) === "other"
      ? []
      : symbolsOfAssembly(first, text).map((symbol) =>
          toSymbol(symbol, ASSEMBLY_SYMBOL_KINDS[symbol.kind], dir)
        );
  }
  return texts.size === 1 && ext === ".h" && !isKplHeader(name, text)
    ? []
    : symbolsOfPackage(name, texts).map((symbol) =>
        toSymbol(symbol, KPL_SYMBOL_KINDS.get(symbol.kind)!, dir)
      );
}

function toSymbol(
  { name, container, file, start, end }: FoundSymbol<unknown>,
  kind: vscode.SymbolKind,
  directory: string
): vscode.SymbolInformation {
  const range = new vscode.Range(
    ...([start.line, start.character, end.line, end.character] as const)
  );
  const uri = vscode.Uri.file(path.join(directory, file));
  const location = new vscode.Location(uri, range);
  return new vscode.SymbolInformation(name, kind, container, location);
}
