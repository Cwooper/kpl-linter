import * as fs from "fs";
import * as path from "path";
import * as vscode from "vscode";
import { assemble } from "../parsers/blitz/assembler/assembler";
import { SourceText } from "../parsers/shared/sourceText";
import { exists, readFromDisk } from "./files";
import type { LinkService } from "./linkService";

interface ErrorLink extends vscode.TerminalLink {
  readonly find: () => vscode.Location | undefined;
}

/** Lines with a place as "Main.k, line 9" or "Main.k:9". */
const PLACES = [
  // The emulator, for "st", "t", and "u".
  /^ {3}\S.{26,} [\dA-F]{8} {4}((\S+\.[ks]), line (\d+))\s*$/,
  / \(((\S+\.[ks]), line (\d+))\)  time = \d/,
  // System.k, for an error that is thrown but not caught.
  /^ {3}(?: {2}|Location at time of THROW = )((\S+\.k):(\d+))(?::|\s*$)/,
  // The compiler.
  /^((\S+\.[kh]):(\d+)):(?: \*{5} | {6})/,
];

/**
 * Makes the errors of the assembler and the linker clickable, which name no
 * file, or only an object file.  VS Code itself does it for places as above,
 * unless it cannot tell which directory they are from.
 */
export class ErrorLinkProvider
  implements vscode.TerminalLinkProvider<ErrorLink>
{
  constructor(private readonly links: LinkService) {}

  async provideTerminalLinks({
    line,
    terminal,
  }: vscode.TerminalLinkContext): Promise<ErrorLink[]> {
    const linkTo = (
      text: string,
      find: ErrorLink["find"],
      tooltip = "Go to the place of this error"
    ): ErrorLink[] => [
      {
        ...{ startIndex: line.indexOf(text), length: text.length },
        ...{ tooltip, find },
      },
    ];
    const place = PLACES.map((p) => p.exec(line)).find((found) => found);
    if (place) {
      const [, text, name, number] = place;
      const file = await fileUnknownToEditor(terminal, name);
      return file
        ? linkTo(text, () => at(file, +number - 1), "Go to this line")
        : [];
    }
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

/**
 * A file that is named in a terminal, if VS Code would look for it in another
 * directory: after "cd p2 && blitz -g os", or after any "cd" in a shell that
 * does not report them.  Our links come before those of VS Code.
 */
async function fileUnknownToEditor(
  terminal: vscode.Terminal,
  name: string
): Promise<string | undefined> {
  try {
    // Only Linux has this, and only while the shell runs.
    const cwd = fs.readlinkSync(`/proc/${await terminal.processId}/cwd`);
    const isCwd = (d: string) => fs.existsSync(d) && fs.realpathSync(d) === cwd;
    const { cwd: initial } = terminal.creationOptions as vscode.TerminalOptions;
    const known =
      terminal.shellIntegration?.cwd ??
      initial ??
      vscode.workspace.workspaceFolders?.[0]?.uri;
    if (known && isCwd(typeof known === "object" ? known.fsPath : known)) {
      return undefined;
    }
    // Rather than the target of a link, which would open a second time.
    return existing([directoriesOf(terminal).find(isCwd) ?? cwd], name);
  } catch {
    return undefined;
  }
}

function existing(
  directories: readonly string[],
  file: string
): string | undefined {
  return directories
    .map((directory) => path.resolve(directory, file))
    .find(exists);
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
      const source = new SourceText(readFromDisk(file) ?? "", "asIs");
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
