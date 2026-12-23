import * as path from "path";
import * as vscode from "vscode";
import type { Analysis } from "../parsers/kpl/analysis";
import { blockPartsAt } from "../parsers/kpl/blockParts";
import { Op } from "../parsers/kpl/compiler/symbols";
import {
  definitionAt,
  externalAt,
  hoverAt,
  HoverInfo,
  OutlineItem,
  outlineOf,
} from "../parsers/kpl/features";
import { parameterNamesIn } from "../parsers/kpl/parameterNames";
import { signatureAt } from "../parsers/kpl/signature";
import { linkedDefinitionsOf, referencesInKpl } from "../project/sharedName";
import { asMarkdown } from "./hoverText";
import { locationOf, projectOf, rangeOf as rangeOfName } from "./editorProject";
import { KplLanguageService, rangeOf } from "./kplLanguageService";
import { toSignatureHelp } from "./signatureHelp";
import { ClassifiedTokens, classifyNames } from "../parsers/kpl/semanticTokens";
import { encodeNames } from "./semanticTokens";

export const KPL_SYMBOL_KINDS = new Map<Op, vscode.SymbolKind>([
  [Op.CLASS_DEF, vscode.SymbolKind.Class],
  [Op.BEHAVIOR, vscode.SymbolKind.Class],
  [Op.INTERFACE, vscode.SymbolKind.Interface],
  [Op.FUNCTION, vscode.SymbolKind.Function],
  [Op.FUNCTION_PROTO, vscode.SymbolKind.Function],
  [Op.METHOD, vscode.SymbolKind.Method],
  [Op.METHOD_PROTO, vscode.SymbolKind.Method],
  [Op.CLASS_FIELD, vscode.SymbolKind.Field],
  [Op.CONST_DECL, vscode.SymbolKind.Constant],
  [Op.ERROR_DECL, vscode.SymbolKind.Event],
  [Op.GLOBAL, vscode.SymbolKind.Variable],
  [Op.TYPE_DEF, vscode.SymbolKind.Struct],
]);

export class KplHoverProvider implements vscode.HoverProvider {
  constructor(private readonly service: KplLanguageService) {}

  provideHover(
    document: vscode.TextDocument,
    position: vscode.Position
  ): vscode.Hover | undefined {
    const analysis = this.service.analysisOf(document);
    const file = path.basename(document.uri.fsPath);
    const info =
      analysis && hoverAt(analysis, file, document.offsetAt(position));
    if (!analysis || !info) {
      return undefined;
    }
    return new vscode.Hover(
      toMarkdown(info, analysis),
      rangeOf(analysis, info.span)
    );
  }
}

export function toMarkdown(
  { signature, declaredAt, kind, facts, comment }: HoverInfo,
  analysis: Analysis
): vscode.MarkdownString {
  const content = new vscode.MarkdownString();
  content.appendCodeblock(signature, "kpl");
  const source = declaredAt && analysis.source(declaredAt.file);
  const where = source
    ? `, ${declaredAt.file}:${source.positionAt(declaredAt.start).line + 1}`
    : "";
  content.appendMarkdown(`*${kind}${asMarkdown(where)}*`);
  for (const text of [facts, comment].filter(Boolean)) {
    content.appendMarkdown(`\n\n${asMarkdown(text)}`);
  }
  return content;
}

export class KplDefinitionProvider implements vscode.DefinitionProvider {
  constructor(private readonly service: KplLanguageService) {}

  provideDefinition(
    document: vscode.TextDocument,
    position: vscode.Position
  ): vscode.Location[] {
    const analysis = this.service.analysisOf(document);
    if (!analysis) {
      return [];
    }
    const file = path.basename(document.uri.fsPath);
    const offset = document.offsetAt(position);
    const routines = externalAt(analysis, file, offset)
      ? linkedDefinitionsOf(projectOf(document, this.service), offset)
      : [];
    const span = definitionAt(analysis, file, offset);
    return routines.length || !span
      ? routines.map((routine) => locationOf(routine, document))
      : [
          new vscode.Location(
            this.service.uriOf(document, span.file),
            rangeOf(analysis, span)
          ),
        ];
  }
}

export class KplOutlineProvider implements vscode.DocumentSymbolProvider {
  constructor(private readonly service: KplLanguageService) {}

  provideDocumentSymbols(
    document: vscode.TextDocument
  ): vscode.DocumentSymbol[] {
    const analysis = this.service.analysisOf(document);
    if (!analysis) {
      return [];
    }
    const toSymbol = (item: OutlineItem): vscode.DocumentSymbol => {
      const symbol = new vscode.DocumentSymbol(
        item.name || "(unnamed)",
        item.detail,
        KPL_SYMBOL_KINDS.get(item.op) ?? vscode.SymbolKind.Variable,
        new vscode.Range(
          document.positionAt(item.start),
          document.positionAt(item.end)
        ),
        rangeOf(analysis, item.nameSpan)
      );
      symbol.children = item.children.map(toSymbol);
      return symbol;
    };
    const file = path.basename(document.uri.fsPath);
    return outlineOf(analysis, file).map(toSymbol);
  }
}

export class KplSignatureProvider implements vscode.SignatureHelpProvider {
  constructor(private readonly service: KplLanguageService) {}

  provideSignatureHelp(
    document: vscode.TextDocument,
    position: vscode.Position,
    _token: vscode.CancellationToken,
    context: vscode.SignatureHelpContext
  ): vscode.SignatureHelp | undefined {
    const analysis = this.service.analysisOf(document);
    const file = path.basename(document.uri.fsPath);
    const offset = document.offsetAt(position);
    const help = analysis && signatureAt(analysis, file, offset);
    // Do not explain a "for" at the end of each call in it, only when asked to
    // or after "for (", and then as long as it is open.
    const { triggerKind, triggerCharacter, activeSignatureHelp } = context;
    const isShown =
      activeSignatureHelp?.signatures[0]?.label === help?.signatures[0]?.label;
    const isWanted =
      isShown ||
      triggerKind === vscode.SignatureHelpTriggerKind.Invoke ||
      triggerCharacter === "(";
    return help?.isStatement && !isWanted ? undefined : toSignatureHelp(help);
  }
}

/** Names of parameters in calls, which are off unless a setting is on. */
export class KplInlayHintsProvider implements vscode.InlayHintsProvider {
  private readonly changed = new vscode.EventEmitter<void>();
  readonly onDidChangeInlayHints = this.changed.event;
  private readonly disposables: vscode.Disposable[];

  constructor(private readonly service: KplLanguageService) {
    this.disposables = [
      this.changed,
      service.onDidCheck(() => this.changed.fire()),
      vscode.workspace.onDidChangeConfiguration((e) => {
        if (e.affectsConfiguration("kpl-linter.parameterNames")) {
          this.changed.fire();
        }
      }),
    ];
  }

  dispose(): void {
    this.disposables.forEach((d) => d.dispose());
  }

  provideInlayHints(
    document: vscode.TextDocument,
    { start, end }: vscode.Range
  ): vscode.InlayHint[] {
    const isOn = vscode.workspace
      .getConfiguration("kpl-linter")
      .get<boolean>("parameterNames", false);
    const analysis = isOn ? this.service.analysisOf(document) : undefined;
    if (!analysis) {
      return [];
    }
    const [from, to] = [document.offsetAt(start), document.offsetAt(end)];
    return parameterNamesIn(analysis, path.basename(document.uri.fsPath))
      .filter(({ offset }) => from <= offset && offset <= to)
      .map(({ offset, name }) => {
        const hint = new vscode.InlayHint(
          document.positionAt(offset),
          `${name}:`,
          vscode.InlayHintKind.Parameter
        );
        hint.paddingRight = true;
        return hint;
      });
  }
}

/** Marks the parts of a block, or the other places with the same name. */
export class KplHighlightProvider implements vscode.DocumentHighlightProvider {
  constructor(private readonly service: KplLanguageService) {}

  provideDocumentHighlights(
    document: vscode.TextDocument,
    position: vscode.Position
  ): vscode.DocumentHighlight[] | undefined {
    const analysis = this.service.analysisOf(document);
    if (!analysis) {
      return undefined;
    }
    const file = path.basename(document.uri.fsPath);
    const offset = document.offsetAt(position);
    const ranges =
      blockPartsAt(analysis, file, offset)?.map((s) => rangeOf(analysis, s)) ??
      referencesInKpl(analysis, file, offset).map(rangeOfName);
    // Without an answer, the editor marks the same word in the rest of the text.
    return ranges.length
      ? ranges.map((range) => new vscode.DocumentHighlight(range))
      : undefined;
  }
}

export class KplSemanticTokensProvider
  implements vscode.DocumentSemanticTokensProvider
{
  readonly onDidChangeSemanticTokens: vscode.Event<void>;
  private readonly answers = new WeakMap<
    vscode.TextDocument,
    {
      readonly analysis: Analysis;
      readonly names: ClassifiedTokens;
      readonly tokens: vscode.SemanticTokens | undefined;
    }
  >();

  constructor(private readonly service: KplLanguageService) {
    this.onDidChangeSemanticTokens = service.onDidCheck;
  }

  provideDocumentSemanticTokens(
    document: vscode.TextDocument
  ): vscode.SemanticTokens | undefined {
    const analysis = this.service.analysisOf(document);
    const before = this.answers.get(document);
    if (!analysis || before?.analysis === analysis) {
      return before?.tokens;
    }
    const file = path.basename(document.uri.fsPath);
    const names = classifyNames(analysis, file, before?.names);
    const source = analysis.source(file);
    const tokens =
      source &&
      encodeNames(
        names.source.tokens.flatMap(({ start, end }, i) => {
          const found = names.classes[i];
          return found ? { ...found, start, end } : [];
        }),
        source
      );
    this.answers.set(document, { analysis, names, tokens });
    return tokens;
  }
}
