// src/extension.ts
import * as vscode from "vscode";
import { BlitzFormatter } from "./formatters/blitzFormatter";
import { BlitzLanguageService } from "./providers/blitzLanguageService";
import {
  BlitzCompletionProvider,
  BlitzDefinitionProvider,
  BlitzHoverProvider,
  BlitzOutlineProvider,
} from "./providers/blitzProviders";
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
  const blitzFormatter = new BlitzFormatter();
  context.subscriptions.push(
    vscode.languages.registerDocumentFormattingEditProvider(
      "blitz-asm",
      blitzFormatter
    )
  );

  const blitz = new BlitzLanguageService();
  context.subscriptions.push(
    blitz,
    vscode.languages.registerCompletionItemProvider(
      "blitz-asm",
      new BlitzCompletionProvider(blitz),
      "."
    ),
    vscode.languages.registerHoverProvider(
      "blitz-asm",
      new BlitzHoverProvider(blitz)
    ),
    vscode.languages.registerDefinitionProvider(
      "blitz-asm",
      new BlitzDefinitionProvider(blitz)
    ),
    vscode.languages.registerDocumentSymbolProvider(
      "blitz-asm",
      new BlitzOutlineProvider(blitz)
    )
  );
}

export function deactivate() {}
