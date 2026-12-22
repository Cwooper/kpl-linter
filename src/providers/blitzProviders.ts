import * as vscode from "vscode";
import {
  Completion,
  completionsAt,
  definitionAt,
  hoverAt,
  OutlineItem,
  outlineOf,
} from "../parsers/blitz/features";
import { BlitzLanguageService, rangeOf } from "./blitzLanguageService";

const COMPLETION_KINDS: Record<Completion["kind"], vscode.CompletionItemKind> =
  {
    instruction: vscode.CompletionItemKind.Keyword,
    synthetic: vscode.CompletionItemKind.Keyword,
    directive: vscode.CompletionItemKind.Keyword,
    register: vscode.CompletionItemKind.Variable,
    label: vscode.CompletionItemKind.Function,
    constant: vscode.CompletionItemKind.Constant,
  };

const SYMBOL_KINDS: Record<OutlineItem["kind"], vscode.SymbolKind> = {
  code: vscode.SymbolKind.Function,
  data: vscode.SymbolKind.Variable,
  constant: vscode.SymbolKind.Constant,
};

export class BlitzHoverProvider implements vscode.HoverProvider {
  constructor(private readonly service: BlitzLanguageService) {}

  provideHover(
    document: vscode.TextDocument,
    position: vscode.Position
  ): vscode.Hover | undefined {
    const analysis = this.service.analysisOf(document);
    const info = analysis && hoverAt(analysis, document.offsetAt(position));
    if (!info) {
      return undefined;
    }
    const content = new vscode.MarkdownString();
    content.appendCodeblock(info.code, "blitz-asm");
    content.appendMarkdown(`*${info.kind}*`);
    if (info.text) {
      content.appendMarkdown("\n\n");
      content.appendText(info.text);
    }
    return new vscode.Hover(content, rangeOf(document, info.span));
  }
}

export class BlitzDefinitionProvider implements vscode.DefinitionProvider {
  constructor(private readonly service: BlitzLanguageService) {}

  provideDefinition(
    document: vscode.TextDocument,
    position: vscode.Position
  ): vscode.Location | undefined {
    const analysis = this.service.analysisOf(document);
    const span =
      analysis && definitionAt(analysis, document.offsetAt(position));
    return span && new vscode.Location(document.uri, rangeOf(document, span));
  }
}

export class BlitzOutlineProvider implements vscode.DocumentSymbolProvider {
  constructor(private readonly service: BlitzLanguageService) {}

  provideDocumentSymbols(
    document: vscode.TextDocument
  ): vscode.DocumentSymbol[] {
    const analysis = this.service.analysisOf(document);
    return (analysis ? outlineOf(analysis) : []).map(
      ({ name, detail, kind, span, nameSpan }) =>
        new vscode.DocumentSymbol(
          name,
          detail,
          SYMBOL_KINDS[kind],
          rangeOf(document, span),
          rangeOf(document, nameSpan)
        )
    );
  }
}

export class BlitzCompletionProvider implements vscode.CompletionItemProvider {
  constructor(private readonly service: BlitzLanguageService) {}

  provideCompletionItems(
    document: vscode.TextDocument,
    position: vscode.Position
  ): vscode.CompletionItem[] {
    const analysis = this.service.analysisOf(document);
    if (!analysis) {
      return [];
    }
    const offset = document.offsetAt(position);
    const { typed, replaced, items } = completionsAt(analysis, offset);
    // The editor's own idea of a word leaves out a period that is alone.
    const range = {
      inserting: rangeOf(document, typed),
      replacing: rangeOf(document, replaced),
    };
    return items.map(({ name, kind, detail, text }, i) => {
      const item = new vscode.CompletionItem(name, COMPLETION_KINDS[kind]);
      item.detail = detail;
      item.documentation = text;
      item.range = range;
      item.sortText = String(i).padStart(6, "0");
      return item;
    });
  }
}
