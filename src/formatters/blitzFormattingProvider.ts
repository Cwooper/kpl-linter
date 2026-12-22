import * as vscode from "vscode";
import { formatBlitz } from "./blitzFormatter";
import type { FormatOptions } from "./kplLayout";

/** As in the "configurationDefaults" of package.json. */
const DEFAULT_TAB_SIZE = 8;

/**
 * From the settings, not from what "editor.detectIndentation" guesses, for the
 * same reasons as in the KPL formatter.
 */
function formatOptionsFor(document: vscode.TextDocument): FormatOptions {
  const editor = vscode.workspace.getConfiguration("editor", document);
  const widthOf = (name: string) => {
    const width = Math.trunc(Number(editor.get(name)));
    return width ? Math.min(Math.max(width, 1), 100) : undefined;
  };
  const insertSpaces = editor.get<boolean | string>("insertSpaces", false);
  return {
    tabSize: widthOf("indentSize") ?? widthOf("tabSize") ?? DEFAULT_TAB_SIZE,
    insertSpaces: insertSpaces !== "false" && !!insertSpaces,
  };
}

export class BlitzFormattingProvider
  implements vscode.DocumentFormattingEditProvider
{
  provideDocumentFormattingEdits(
    document: vscode.TextDocument
  ): vscode.TextEdit[] {
    return formatBlitz(document.getText(), formatOptionsFor(document)).map(
      ({ start, end, text }) =>
        vscode.TextEdit.replace(
          new vscode.Range(
            document.positionAt(start),
            document.positionAt(end)
          ),
          text
        )
    );
  }
}
