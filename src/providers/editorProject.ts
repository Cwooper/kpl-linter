import * as fs from "fs";
import * as vscode from "vscode";
import { Project, ProjectFiles } from "../project/project";
import type { Occurrence } from "../project/sharedName";
import { mayLookAt } from "./files";
import { KplLanguageService, locate, readFile } from "./kplLanguageService";

/** The files around a document as they are now. */
export function projectOf(
  document: vscode.TextDocument,
  service: KplLanguageService,
  /** Where a package may be that uses files next to the document. */
  otherDirectories: readonly string[] = []
): Project {
  const { fsPath, scheme } = document.uri;
  const untitled = scheme === "file" ? undefined : document;
  return new Project(
    new EditorFiles(service, untitled, otherDirectories),
    fsPath
  );
}

/** The files as they are in the editor, each read once. */
export class EditorFiles implements ProjectFiles {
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
        names =
          this.untitled || !mayLookAt(directory)
            ? []
            : fs.readdirSync(directory);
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

/** In the document that was asked about, or in a file. */
export function locationOf(
  occurrence: Occurrence,
  { uri }: vscode.TextDocument
): vscode.Location {
  const file = occurrence.path;
  return new vscode.Location(
    file === uri.fsPath ? uri : vscode.Uri.file(file),
    rangeOf(occurrence)
  );
}

export function rangeOf({ source, span }: Occurrence): vscode.Range {
  const start = source.positionAt(span.start);
  const end = source.positionAt(span.end);
  return new vscode.Range(start.line, start.character, end.line, end.character);
}
