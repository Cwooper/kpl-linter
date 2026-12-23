import * as vscode from "vscode";
import { LanguageDetection } from "./providers/languageDetection";
import { MakeTaskProvider } from "./providers/makeTasks";

/**
 * This runs in every window with a file, to find ours among those that open as
 * another language, so it has to be next to nothing.  All that is about KPL
 * and Blitz is only loaded once there is such a file.
 */
export function activate(context: vscode.ExtensionContext) {
  let isLoaded = false;
  const load = async ({ languageId }: vscode.TextDocument) => {
    if (!isLoaded && /^(kpl|blitz-asm)$/.test(languageId)) {
      isLoaded = true;
      const { activate: activateLanguages } = await import("./extension");
      activateLanguages(context);
    }
  };
  context.subscriptions.push(
    vscode.workspace.onDidOpenTextDocument(load),
    new LanguageDetection(context.workspaceState),
    MakeTaskProvider.register()
  );
  return Promise.all(vscode.workspace.textDocuments.map(load));
}
