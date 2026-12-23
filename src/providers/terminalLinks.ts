import * as fs from "fs";
import * as path from "path";
import * as vscode from "vscode";
import { assemble } from "../parsers/blitz/assembler/assembler";
import { SourceText } from "../parsers/shared/sourceText";
import type { LinkService } from "./linkService";

interface ErrorLink extends vscode.TerminalLink {
  readonly find: () => vscode.Location | undefined;
}

/**
 * Makes the errors of the assembler and the linker clickable, which name no
 * file, or only an object file.  VS Code itself does it for the compiler's.
 */
export class ErrorLinkProvider
  implements vscode.TerminalLinkProvider<ErrorLink>
{
  constructor(private readonly links: LinkService) {}

  provideTerminalLinks({
    line,
    terminal,
  }: vscode.TerminalLinkContext): ErrorLink[] {
    const linkTo = (text: string, find: ErrorLink["find"]): ErrorLink[] => [
      {
        ...{ startIndex: line.indexOf(text), length: text.length },
        ...{ tooltip: "Go to the place of this error", find },
      },
    ];
    const directories = directoriesOf(terminal);
    const inAssembly = /^((?:Error|Warning) on line \d+): /.exec(line);
    if (inAssembly) {
      return linkTo(inAssembly[1], () =>
        findReport(line.trimEnd(), directories)
      );
    }
    const atLine = /\(File = (.+)\.o, source line number = (\d+)\)/.exec(line);
    if (atLine) {
      const file = existing(directories, `${atLine[1]}.s`);
      return file ? linkTo(atLine[0], () => at(file, +atLine[2] - 1)) : [];
    }
    const symbol =
      /^BLITZ Linker Error: .*?symbol "(.+?)".* file "(.+)\.o"/i.exec(line);
    if (symbol) {
      const [, name, unit] = symbol;
      return linkTo(`"${name}"`, () =>
        directories
          .map((d) => this.links.placeOf(path.resolve(d, unit), name))
          .find(Boolean)
      );
    }
    return [];
  }

  async handleTerminalLink({ find }: ErrorLink): Promise<void> {
    const location = find();
    if (location) {
      await vscode.window.showTextDocument(location.uri, {
        selection: location.range,
      });
    } else {
      void vscode.window.showInformationMessage(
        "Could not find the place of this error. If it is gone by now, build " +
          "again to see what is left."
      );
    }
  }
}

/** Where the command probably ran, the most likely first. */
function directoriesOf(terminal: vscode.Terminal): string[] {
  const { cwd } = terminal.creationOptions as vscode.TerminalOptions;
  const files = [
    vscode.window.activeTextEditor?.document,
    ...vscode.workspace.textDocuments,
  ].flatMap((d) =>
    d?.uri.scheme === "file" ? path.dirname(d.uri.fsPath) : []
  );
  const folders = vscode.workspace.workspaceFolders ?? [];
  const known = [
    terminal.shellIntegration?.cwd?.fsPath,
    typeof cwd === "object" ? cwd.fsPath : cwd,
    ...files,
    ...folders.map(({ uri }) => uri.fsPath),
  ];
  return [...new Set(known.filter((d) => d !== undefined))];
}

function existing(
  directories: readonly string[],
  file: string
): string | undefined {
  return directories
    .map((directory) => path.resolve(directory, file))
    .find((f) => fs.existsSync(f));
}

/**
 * The assembler does not say which file an error is in, but it is one for which
 * it would say just this.
 */
function findReport(
  report: string,
  directories: readonly string[]
): vscode.Location | undefined {
  for (const directory of directories) {
    const names = fs.existsSync(directory) ? fs.readdirSync(directory) : [];
    for (const name of names.filter((n) => n.endsWith(".s"))) {
      const file = path.join(directory, name);
      const source = new SourceText(fs.readFileSync(file, "utf8"), "asIs");
      const found = assemble(source.text).reports.find(
        ({ text }) => text === report
      );
      if (found) {
        const { line } = source.positionAt(source.offsetOf(found.start));
        return at(file, line);
      }
    }
  }
  return undefined;
}

function at(file: string, line: number): vscode.Location {
  return new vscode.Location(
    vscode.Uri.file(file),
    new vscode.Range(line, 0, line, 0)
  );
}
