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
  const setting = editor.get<boolean | string>("insertSpaces", false);
  const insertSpaces = setting !== "false" && !!setting;
  return {
    // With tabs, only "tabSize" says how wide one looks.
    tabSize:
      (insertSpaces ? widthOf("indentSize") : undefined) ??
      widthOf("tabSize") ??
      DEFAULT_TAB_SIZE,
    insertSpaces,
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
