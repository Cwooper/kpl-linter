import * as fs from "fs";
import * as path from "path";
import * as vscode from "vscode";
import { Project, ProjectFiles } from "../project/project";
import { renamableAt, rename } from "../project/rename";
import {
  Occurrence,
  referencesAt,
  referencesInAssembly,
  referencesInKpl,
} from "../project/sharedName";
import { BlitzLanguageService } from "./blitzLanguageService";
import { KplLanguageService, locate, readFile } from "./kplLanguageService";

// The names of KPL and of Blitz assembly go together, so one provider answers
// for both.

export class NameProvider
  implements vscode.ReferenceProvider, vscode.RenameProvider
{
  constructor(private readonly service: KplLanguageService) {}

  async provideReferences(
    document: vscode.TextDocument,
    position: vscode.Position,
    { includeDeclaration }: vscode.ReferenceContext
  ): Promise<vscode.Location[]> {
    const project = await this.projectOf(document);
    return referencesAt(project, document.offsetAt(position))
      .filter(({ isDeclaration }) => includeDeclaration || !isDeclaration)
      .map((o) => new vscode.Location(uriOf(o, document), rangeOf(o)));
  }

  /** The editor shows the message of an error that this throws. */
  async prepareRename(
    document: vscode.TextDocument,
    position: vscode.Position
  ): Promise<{ range: vscode.Range; placeholder: string }> {
    const project = await this.projectOf(document);
    const word = renamableAt(project, document.offsetAt(position));
    return { range: rangeOf(word), placeholder: word.text };
  }

  async provideRenameEdits(
    document: vscode.TextDocument,
    position: vscode.Position,
    newName: string
  ): Promise<vscode.WorkspaceEdit> {
    const project = await this.projectOf(document);
    const edit = new vscode.WorkspaceEdit();
    const offset = document.offsetAt(position);
    for (const place of rename(project, offset, newName)) {
      edit.replace(uriOf(place, document), rangeOf(place), newName);
    }
    return edit;
  }

  private async projectOf(document: vscode.TextDocument): Promise<Project> {
    const { fsPath, scheme } = document.uri;
    const makefiles = await vscode.workspace.findFiles("**/[mM]akefile");
    return new Project(
      new EditorFiles(
        this.service,
        scheme === "file" ? undefined : document,
        makefiles.map((uri) => path.dirname(uri.fsPath))
      ),
      fsPath
    );
  }
}

/** The files as they are in the editor, each read once. */
class EditorFiles implements ProjectFiles {
  private readonly texts = new Map<string, string | undefined>();
  private readonly names = new Map<string, readonly string[]>();

  constructor(
    private readonly service: KplLanguageService,
    /** One that is not a file yet, and so has no others next to it. */
    private readonly untitled: vscode.TextDocument | undefined,
    readonly otherDirectories: readonly string[]
  ) {}

  read(file: string): string | undefined {
    if (this.untitled) {
      return this.untitled.getText();
    }
    if (!this.texts.has(file)) {
      this.texts.set(file, readFile(file));
    }
    return this.texts.get(file);
  }

  list(directory: string): readonly string[] {
    let names = this.names.get(directory);
    if (!names) {
      try {
        names = this.untitled ? [] : fs.readdirSync(directory);
      } catch {
        names = [];
      }
      this.names.set(directory, names);
    }
    return names;
  }

  buildOptions(
    directory: string,
    packageName: string
  ): ReturnType<ProjectFiles["buildOptions"]> {
    return this.service.buildOptions(directory, packageName);
  }

  locate(
    directory: string,
    file: string,
    searchPrefix: string | undefined
  ): string {
    return locate(directory, file, searchPrefix);
  }
}

/** Marks the other places in the file that mean what is at the cursor. */
export class HighlightProvider implements vscode.DocumentHighlightProvider {
  constructor(
    private readonly kpl: KplLanguageService,
    private readonly blitz: BlitzLanguageService
  ) {}

  provideDocumentHighlights(
    document: vscode.TextDocument,
    position: vscode.Position
  ): vscode.DocumentHighlight[] {
    const offset = document.offsetAt(position);
    const file = path.basename(document.uri.fsPath);
    const kpl = this.kpl.analysisOf(document);
    const blitz = this.blitz.analysisOf(document);
    const found = kpl
      ? referencesInKpl(kpl, file, offset)
      : blitz
      ? referencesInAssembly({ path: file, analysis: blitz }, offset)
      : [];
    return found.map((o) => new vscode.DocumentHighlight(rangeOf(o)));
  }
}

function uriOf(
  { path: file }: Occurrence,
  { uri }: vscode.TextDocument
): vscode.Uri {
  return file === uri.fsPath ? uri : vscode.Uri.file(file);
}

function rangeOf({ source, span }: Occurrence): vscode.Range {
  const start = source.positionAt(span.start);
  const end = source.positionAt(span.end);
  return new vscode.Range(start.line, start.character, end.line, end.character);
}
