import * as vscode from "vscode";
import type { Edit, IsSelected } from "../formatters/edits";
import type { FormatOptions } from "../formatters/kplLayout";

/**
 * From the settings, and not from the options that VS Code passes along: those
 * are what "editor.detectIndentation" guesses from each file, so the files of
 * one package would come out with levels of 2, 3, and 6 spaces.
 */
export function formatOptionsFor(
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
  implements
    vscode.DocumentFormattingEditProvider,
    vscode.DocumentRangeFormattingEditProvider
{
  /** The defaults are for a setting that makes no sense. */
  constructor(
    private readonly format: (
      text: string,
      options: FormatOptions,
      isSelected?: IsSelected
    ) => Edit[],
    private readonly defaults: FormatOptions
  ) {}

  provideDocumentFormattingEdits(
    document: vscode.TextDocument
  ): vscode.TextEdit[] {
    return this.edits(document);
  }

  provideDocumentRangeFormattingEdits(
    document: vscode.TextDocument,
    range: vscode.Range
  ): vscode.TextEdit[] {
    return this.provideDocumentRangesFormattingEdits(document, [range]);
  }

  /** Formats every line that a range touches as a whole. */
  provideDocumentRangesFormattingEdits(
    document: vscode.TextDocument,
    ranges: vscode.Range[]
  ): vscode.TextEdit[] {
    const spans = ranges.map(({ start, end }) => {
      // The line after the last break is only touched if it has the cursor.
      const isNextLine = end.character === 0 && end.line > start.line;
      return {
        start: document.offsetAt(new vscode.Position(start.line, 0)),
        end: isNextLine
          ? document.offsetAt(end)
          : document.offsetAt(document.lineAt(end.line).range.end),
      };
    });
    return this.edits(document, (start, end) =>
      spans.some((span) => span.start <= start && end <= span.end)
    );
  }

  private edits(
    document: vscode.TextDocument,
    isSelected?: IsSelected
  ): vscode.TextEdit[] {
    const options = formatOptionsFor(document, this.defaults);
    return this.format(document.getText(), options, isSelected).map(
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
