// src/extension.ts
import * as vscode from "vscode";
import { BlitzFormatter } from "./formatters/blitzFormatter";
import {
  BlitzLanguageService,
  BlitzHoverProvider,
} from "./providers/blitzProvider";
import { BlitzParser } from "./parsers/blitz/parser";
import { KPLCompletionProvider } from "./providers/kplCompletionProvider";
import { KplLanguageService } from "./providers/kplLanguageService";
import {
  KplDefinitionProvider,
  KplFormattingProvider,
  KplHoverProvider,
  KplOutlineProvider,
} from "./providers/kplProviders";

export function activate(context: vscode.ExtensionContext) {
  const kpl = new KplLanguageService();
  context.subscriptions.push(
    kpl,
    vscode.languages.registerCompletionItemProvider(
      "kpl",
      new KPLCompletionProvider(kpl),
      "."
    ),
    vscode.languages.registerHoverProvider("kpl", new KplHoverProvider(kpl)),
    vscode.languages.registerDefinitionProvider(
      "kpl",
      new KplDefinitionProvider(kpl)
    ),
    vscode.languages.registerDocumentSymbolProvider(
      "kpl",
      new KplOutlineProvider(kpl)
    ),
    vscode.languages.registerDocumentFormattingEditProvider(
      "kpl",
      new KplFormattingProvider()
    )
  );

  // Blitz assembly
  const parser = new BlitzParser();
  const blitzFormatter = new BlitzFormatter();
  context.subscriptions.push(
    vscode.languages.registerDocumentFormattingEditProvider(
      "blitz-asm",
      blitzFormatter
    )
  );

  const hoverProvider = new BlitzHoverProvider(parser);
  context.subscriptions.push(
    vscode.languages.registerHoverProvider("blitz-asm", hoverProvider)
  );

  context.subscriptions.push(
    vscode.commands.registerCommand("kpl-linter.formatBlitzAssembly", () => {
      const editor = vscode.window.activeTextEditor;
      if (editor && editor.document.languageId === "blitz-asm") {
        vscode.commands.executeCommand("editor.action.formatDocument");
      }
    })
  );

  const languageService = new BlitzLanguageService(parser);
  languageService.subscribeToDocumentChanges(context);
}

export function deactivate() {}
