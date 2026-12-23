// src/extension.ts
import * as vscode from "vscode";
import { formatBlitz } from "./formatters/blitzFormatter";
import { formatKpl } from "./formatters/kplFormatter";
import { BlitzLanguageService } from "./providers/blitzLanguageService";
import {
  BlitzCompletionProvider,
  BlitzDefinitionProvider,
  BlitzHoverProvider,
  BlitzOutlineProvider,
} from "./providers/blitzProviders";
import { FormattingProvider } from "./providers/formattingProvider";
import { applyIndentation } from "./providers/indentation";
import { KPLCompletionProvider } from "./providers/kplCompletionProvider";
import { KplLanguageService } from "./providers/kplLanguageService";
import {
  KplDefinitionProvider,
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
    ...registerFormatter(
      "kpl",
      new FormattingProvider(formatKpl, { tabSize: 2, insertSpaces: true })
    )
  );

  // Blitz assembly
  applyIndentation(vscode.window.visibleTextEditors, "blitz-asm");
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
    ),
    ...registerFormatter(
      "blitz-asm",
      new FormattingProvider(formatBlitz, { tabSize: 8, insertSpaces: false })
    )
  );
}

function registerFormatter(
  language: string,
  provider: FormattingProvider
): vscode.Disposable[] {
  return [
    vscode.languages.registerDocumentFormattingEditProvider(language, provider),
    vscode.languages.registerDocumentRangeFormattingEditProvider(
      language,
      provider
    ),
  ];
}

export function deactivate() {}
