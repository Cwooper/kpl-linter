import * as path from "path";
import * as vscode from "vscode";
import { ALL_MAKEFILES } from "../parsers/shared/makefile";
import { implementationsAt } from "../project/implementations";
import type { Project } from "../project/project";
import { renamableAt, rename } from "../project/rename";
import { referencesAt } from "../project/sharedName";
import { locationOf, projectOf, rangeOf } from "./editorProject";
import type { KplLanguageService } from "./kplLanguageService";

// The names of KPL and of Blitz assembly go together, so one provider answers
// for both.

export class NameProvider
  implements
    vscode.ReferenceProvider,
    vscode.RenameProvider,
    vscode.ImplementationProvider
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
      .map((o) => locationOf(o, document));
  }

  async provideImplementation(
    document: vscode.TextDocument,
    position: vscode.Position
  ): Promise<vscode.Location[]> {
    const project = await this.projectOf(document);
    return implementationsAt(project, document.offsetAt(position)).map((o) =>
      locationOf(o, document)
    );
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
      const { uri, range } = locationOf(place, document);
      edit.replace(uri, range, newName);
    }
    return edit;
  }

  private async projectOf(document: vscode.TextDocument): Promise<Project> {
    const makefiles = await vscode.workspace.findFiles(ALL_MAKEFILES);
    const directories = makefiles.map((uri) => path.dirname(uri.fsPath));
    return projectOf(document, this.service, directories);
  }
}
