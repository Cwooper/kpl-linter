import * as vscode from "vscode";
import {
  classifyNames,
  Completion,
  completionsAt,
  definitionAt,
  hoverAt,
  linkedNameAt,
  OutlineItem,
  outlineOf,
  signatureAt,
} from "../parsers/blitz/features";
import {
  hoverFromKpl,
  linkedDefinitionsOf,
  referencesInAssembly,
} from "../project/sharedName";
import { importsFrom } from "../parsers/linker/offers";
import { BlitzLanguageService, rangeOf } from "./blitzLanguageService";
import { locationOf, projectOf, rangeOf as rangeOfName } from "./editorProject";
import { asMarkdown } from "./hoverText";
import type { LinkService } from "./linkService";
import type { KplLanguageService } from "./kplLanguageService";
import { toMarkdown } from "./kplProviders";
import { toSignatureHelp } from "./signatureHelp";
import { encodeNames } from "./semanticTokens";

const COMPLETION_KINDS: Record<Completion["kind"], vscode.CompletionItemKind> =
  {
    instruction: vscode.CompletionItemKind.Keyword,
    synthetic: vscode.CompletionItemKind.Keyword,
    directive: vscode.CompletionItemKind.Keyword,
    register: vscode.CompletionItemKind.Variable,
    label: vscode.CompletionItemKind.Function,
    constant: vscode.CompletionItemKind.Constant,
  };

export const ASSEMBLY_SYMBOL_KINDS: Record<OutlineItem["kind"], vscode.SymbolKind> = {
  code: vscode.SymbolKind.Function,
  data: vscode.SymbolKind.Variable,
  constant: vscode.SymbolKind.Constant,
};

export class BlitzHoverProvider implements vscode.HoverProvider {
  constructor(
    private readonly service: BlitzLanguageService,
    private readonly kpl: KplLanguageService
  ) {}

  provideHover(
    document: vscode.TextDocument,
    position: vscode.Position
  ): vscode.Hover | undefined {
    const analysis = this.service.analysisOf(document);
    const offset = document.offsetAt(position);
    const info = analysis && hoverAt(analysis, offset);
    if (!info) {
      return undefined;
    }
    const content = new vscode.MarkdownString();
    content.appendCodeblock(info.code, "blitz-asm");
    content.appendMarkdown(`*${info.kind}*`);
    if (info.text) {
      content.appendMarkdown(`\n\n${asMarkdown(info.text)}`);
    }
    const inKpl = linkedNameAt(analysis, offset)
      ? hoverFromKpl(projectOf(document, this.kpl), offset)
      : undefined;
    return new vscode.Hover(
      inKpl ? [content, toMarkdown(inKpl.info, inKpl.analysis)] : content,
      rangeOf(document, info.span)
    );
  }
}

export class BlitzDefinitionProvider implements vscode.DefinitionProvider {
  constructor(
    private readonly service: BlitzLanguageService,
    private readonly kpl: KplLanguageService
  ) {}

  /** From the label of a routine that KPL uses, it is where KPL declares it. */
  provideDefinition(
    document: vscode.TextDocument,
    position: vscode.Position
  ): vscode.Location[] {
    const analysis = this.service.analysisOf(document);
    if (!analysis) {
      return [];
    }
    const offset = document.offsetAt(position);
    const linked = linkedNameAt(analysis, offset);
    const elsewhere =
      linked?.isImported || linked?.isLabel
        ? linkedDefinitionsOf(projectOf(document, this.kpl), offset)
        : [];
    const span = definitionAt(analysis, offset);
    return elsewhere.length || !span
      ? elsewhere.map((place) => locationOf(place, document))
      : [new vscode.Location(document.uri, rangeOf(document, span))];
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
          ASSEMBLY_SYMBOL_KINDS[kind],
          rangeOf(document, span),
          rangeOf(document, nameSpan)
        )
    );
  }
}

export class BlitzHighlightProvider
  implements vscode.DocumentHighlightProvider
{
  constructor(private readonly service: BlitzLanguageService) {}

  provideDocumentHighlights(
    document: vscode.TextDocument,
    position: vscode.Position
  ): vscode.DocumentHighlight[] | undefined {
    const analysis = this.service.analysisOf(document);
    const file = analysis && { path: document.uri.fsPath, analysis };
    const found = file
      ? referencesInAssembly(file, document.offsetAt(position))
      : [];
    // Without an answer, the editor marks the same word in the rest of the text.
    return found.length
      ? found.map((o) => new vscode.DocumentHighlight(rangeOfName(o)))
      : undefined;
  }
}

/** Nothing gets lost while typing, since a line with an error is only that. */
export class BlitzSemanticTokensProvider
  implements vscode.DocumentSemanticTokensProvider
{
  constructor(private readonly service: BlitzLanguageService) {}

  provideDocumentSemanticTokens(
    document: vscode.TextDocument
  ): vscode.SemanticTokens | undefined {
    const analysis = this.service.analysisOf(document);
    return analysis && encodeNames(classifyNames(analysis), analysis.source);
  }
}

export class BlitzCompletionProvider implements vscode.CompletionItemProvider {
  constructor(
    private readonly service: BlitzLanguageService,
    private readonly links: LinkService
  ) {}

  provideCompletionItems(
    document: vscode.TextDocument,
    position: vscode.Position
  ): vscode.CompletionItem[] {
    const analysis = this.service.analysisOf(document);
    if (!analysis) {
      return [];
    }
    const offset = document.offsetAt(position);
    const exported = () => importsFrom(this.links.neighborsOf(document).units);
    return completionsAt(analysis, offset, exported).map((completion, i) => {
      const { name, kind, detail, text } = completion;
      const item = new vscode.CompletionItem(name, COMPLETION_KINDS[kind]);
      item.detail = detail;
      item.documentation = text;
      item.sortText = String(i).padStart(6, "0");
      return item;
    });
  }
}

export class BlitzSignatureProvider implements vscode.SignatureHelpProvider {
  constructor(private readonly service: BlitzLanguageService) {}

  provideSignatureHelp(
    document: vscode.TextDocument,
    position: vscode.Position
  ): vscode.SignatureHelp | undefined {
    const analysis = this.service.analysisOf(document);
    const offset = document.offsetAt(position);
    return toSignatureHelp(analysis && signatureAt(analysis, offset));
  }
}
