import * as vscode from "vscode";

/**
 * Works around a bug in VS Code (seen in 1.151): a file that is on the screen
 * while it starts keeps the indentation for plain text, not our default for the
 * language, so columns made with tabs are crooked.
 */
export function applyIndentation(
  editors: readonly vscode.TextEditor[],
  languageId: string
): void {
  for (const editor of editors) {
    const { document } = editor;
    const settings = vscode.workspace.getConfiguration("editor", document);
    // Otherwise it goes by what is in the file.
    if (
      document.languageId === languageId &&
      !settings.get<boolean>("detectIndentation")
    ) {
      editor.options = {
        tabSize: settings.get<number>("tabSize"),
        insertSpaces: settings.get<boolean>("insertSpaces"),
      };
    }
  }
}
