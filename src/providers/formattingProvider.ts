import * as vscode from "vscode";
import type { Edit } from "../formatters/edits";
import type { FormatOptions } from "../formatters/kplLayout";

/**
 * From the settings, and not from the options that VS Code passes along: those
 * are what "editor.detectIndentation" guesses from each file, so the files of
 * one package would come out with levels of 2, 3, and 6 spaces.
 */
function formatOptionsFor(
  document: vscode.TextDocument,
  defaults: FormatOptions
): FormatOptions {
  const editor = vscode.workspace.getConfiguration("editor", document);
  // Settings come as they were written, such as "4" for 4.  These are the
  // rules that VS Code has for them.
  const widthOf = (name: string) => {
    const width = Math.trunc(Number(editor.get(name)));
    return width ? Math.min(Math.max(width, 1), 100) : undefined;
  };
  const setting = editor.get<boolean | string>(
    "insertSpaces",
    defaults.insertSpaces
  );
  const insertSpaces = setting !== "false" && !!setting;
  return {
    // With tabs, only "tabSize" says how wide one looks.  "indentSize" is
    // "tabSize" by default.
    tabSize:
      (insertSpaces ? widthOf("indentSize") : undefined) ??
      widthOf("tabSize") ??
      defaults.tabSize,
    insertSpaces,
  };
}

export class FormattingProvider
  implements vscode.DocumentFormattingEditProvider
{
  /** The defaults are for a setting that makes no sense. */
  constructor(
    private readonly format: (text: string, options: FormatOptions) => Edit[],
    private readonly defaults: FormatOptions
  ) {}

  provideDocumentFormattingEdits(
    document: vscode.TextDocument
  ): vscode.TextEdit[] {
    const options = formatOptionsFor(document, this.defaults);
    return this.format(document.getText(), options).map(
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
