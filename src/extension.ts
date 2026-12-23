// src/extension.ts
import * as vscode from "vscode";
import { formatBlitz } from "./formatters/blitzFormatter";
import { formatKpl } from "./formatters/kplFormatter";
import { BlitzLanguageService } from "./providers/blitzLanguageService";
import {
  BlitzCompletionProvider,
  BlitzDefinitionProvider,
  BlitzHighlightProvider,
  BlitzHoverProvider,
  BlitzOutlineProvider,
  BlitzSignatureProvider,
  BlitzSemanticTokensProvider,
} from "./providers/blitzProviders";
import { ClosedPackages } from "./providers/closedPackages";
import { FormattingProvider } from "./providers/formattingProvider";
import { applyIndentation } from "./providers/indentation";
import { KPLCompletionProvider } from "./providers/kplCompletionProvider";
import { isKpl, KplLanguageService } from "./providers/kplLanguageService";
import { TypingAids, TypingLanguage } from "./providers/typingAids";
import { blitzTyping } from "./typing/blitzTyping";
import { kplTyping } from "./typing/kplTyping";
import {
  KplDefinitionProvider,
  KplHighlightProvider,
  KplHoverProvider,
  KplInlayHintsProvider,
  KplOutlineProvider,
  KplSignatureProvider,
  KplSemanticTokensProvider,
} from "./providers/kplProviders";
import { LinkService } from "./providers/linkService";
import { NameProvider } from "./providers/nameProviders";
import { ProgramRunner } from "./providers/programRunner";
import {
  BlitzQuickFixProvider,
  KplQuickFixProvider,
} from "./providers/quickFixProviders";
import { LEGEND } from "./providers/semanticTokens";
import { SideSwitcher } from "./providers/sideSwitcher";
import { ErrorLinkProvider } from "./providers/terminalLinks";
import { WorkspaceSymbolProvider } from "./providers/workspaceSymbols";

const KPL_INDENTATION = { tabSize: 2, insertSpaces: true };
const BLITZ_INDENTATION = { tabSize: 8, insertSpaces: false };

export function activate(context: vscode.ExtensionContext) {
  const kpl = new KplLanguageService();
  const blitz = new BlitzLanguageService();
  const inlayHints = new KplInlayHintsProvider(kpl);
  const links = new LinkService(blitz);
  context.subscriptions.push(
    kpl,
    new ClosedPackages(kpl),
    links,
    new ProgramRunner(context.workspaceState),
    inlayHints,
    vscode.languages.registerInlayHintsProvider("kpl", inlayHints),
    vscode.window.registerTerminalLinkProvider(new ErrorLinkProvider(links)),
    vscode.languages.registerCompletionItemProvider(
      "kpl",
      new KPLCompletionProvider(kpl, links),
      "."
    ),
    vscode.languages.registerSignatureHelpProvider(
      "kpl",
      new KplSignatureProvider(kpl),
      ...["(", ",", ":", "{"]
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
    vscode.languages.registerDocumentHighlightProvider(
      "kpl",
      new KplHighlightProvider(kpl)
    ),
    vscode.languages.registerDocumentSemanticTokensProvider(
      "kpl",
      new KplSemanticTokensProvider(kpl),
      LEGEND
    ),
    vscode.languages.registerCodeActionsProvider(
      "kpl",
      new KplQuickFixProvider(kpl),
      KplQuickFixProvider.metadata
    ),
    ...registerFormatter(
      "kpl",
      new FormattingProvider(formatKpl, KPL_INDENTATION)
    )
  );

  // Blitz assembly
  applyIndentation(vscode.window.visibleTextEditors, "blitz-asm");
  context.subscriptions.push(
    blitz,
    vscode.languages.registerCompletionItemProvider(
      "blitz-asm",
      new BlitzCompletionProvider(blitz, links),
      "."
    ),
    vscode.languages.registerSignatureHelpProvider(
      "blitz-asm",
      new BlitzSignatureProvider(blitz),
      ...[" ", "\t", ",", "[", "+"]
    ),
    vscode.languages.registerHoverProvider(
      "blitz-asm",
      new BlitzHoverProvider(blitz, kpl)
    ),
    vscode.languages.registerDefinitionProvider(
      "blitz-asm",
      new BlitzDefinitionProvider(blitz, kpl)
    ),
    vscode.languages.registerDocumentSymbolProvider(
      "blitz-asm",
      new BlitzOutlineProvider(blitz)
    ),
    vscode.languages.registerDocumentHighlightProvider(
      "blitz-asm",
      new BlitzHighlightProvider(blitz)
    ),
    vscode.languages.registerDocumentSemanticTokensProvider(
      "blitz-asm",
      new BlitzSemanticTokensProvider(blitz),
      LEGEND
    ),
    vscode.languages.registerCodeActionsProvider(
      "blitz-asm",
      new BlitzQuickFixProvider(blitz, links),
      BlitzQuickFixProvider.metadata
    ),
    ...registerFormatter(
      "blitz-asm",
      new FormattingProvider(formatBlitz, BLITZ_INDENTATION)
    ),
    new TypingAids(
      new Map<string, TypingLanguage>([
        [
          "kpl",
          {
            rules: kplTyping,
            defaults: KPL_INDENTATION,
            accepts: (document) =>
              !document.uri.path.endsWith(".h") || isKpl(document),
          },
        ],
        [
          "blitz-asm",
          {
            rules: blitzTyping,
            defaults: BLITZ_INDENTATION,
            accepts: () => true,
          },
        ],
      ])
    )
  );

  // Names are the same ones in both languages.
  const both = [
    { language: "kpl", scheme: "file", pattern: "**/*.{k,h}" },
    { language: "blitz-asm", scheme: "file" },
    { language: "blitz-asm", scheme: "untitled" },
  ];
  const names = new NameProvider(kpl);
  const symbols = new WorkspaceSymbolProvider();
  context.subscriptions.push(
    new SideSwitcher(kpl, links),
    symbols,
    vscode.languages.registerWorkspaceSymbolProvider(symbols),
    vscode.languages.registerReferenceProvider(both, names),
    vscode.languages.registerRenameProvider(both, names),
    vscode.languages.registerImplementationProvider(both, names)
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
