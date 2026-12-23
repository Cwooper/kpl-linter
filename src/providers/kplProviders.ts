import * as path from "path";
import * as vscode from "vscode";
import { formatKpl } from "../formatters/kplFormatter";
import { FormatOptions } from "../formatters/kplLayout";
import { Op } from "../parsers/kpl/compiler/symbols";
import {
  definitionAt,
  hoverAt,
  OutlineItem,
  outlineOf,
} from "../parsers/kpl/features";
import { asMarkdown } from "./hoverText";
import { KplLanguageService, rangeOf } from "./kplLanguageService";

const SYMBOL_KINDS = new Map<Op, vscode.SymbolKind>([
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
    const content = new vscode.MarkdownString();
    content.appendCodeblock(info.signature, "kpl");
    const { declaredAt } = info;
    const source = declaredAt && analysis.source(declaredAt.file);
    const where = source
      ? `, ${declaredAt.file}:${source.positionAt(declaredAt.start).line + 1}`
      : "";
    content.appendMarkdown(`*${info.kind}${where}*`);
    if (info.comment) {
      content.appendMarkdown(`\n\n${asMarkdown(info.comment)}`);
    }
    return new vscode.Hover(content, rangeOf(analysis, info.span));
  }
}

export class KplDefinitionProvider implements vscode.DefinitionProvider {
  constructor(private readonly service: KplLanguageService) {}

  provideDefinition(
    document: vscode.TextDocument,
    position: vscode.Position
  ): vscode.Location | undefined {
    const analysis = this.service.analysisOf(document);
    const file = path.basename(document.uri.fsPath);
    const span =
      analysis && definitionAt(analysis, file, document.offsetAt(position));
    return analysis && span
      ? new vscode.Location(
          this.service.uriOf(document, span.file),
          rangeOf(analysis, span)
        )
      : undefined;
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
        SYMBOL_KINDS.get(item.op) ?? vscode.SymbolKind.Variable,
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

/**
 * From the settings, and not from the options that VS Code passes along: those
 * are what "editor.detectIndentation" guesses from each file, so the files of
 * one package would come out with levels of 2, 3, and 6 spaces.
 */
function formatOptionsFor(document: vscode.TextDocument): FormatOptions {
  const editor = vscode.workspace.getConfiguration("editor", document);
  // Settings come as they were written, such as "4" for 4.  These are the
  // rules that VS Code has for them.
  const widthOf = (name: string) => {
    const width = Math.trunc(Number(editor.get(name)));
    return width ? Math.min(Math.max(width, 1), 100) : undefined;
  };
  const insertSpaces = editor.get<boolean | string>("insertSpaces", true);
  return {
    // The first is "tabSize" by default.
    tabSize: widthOf("indentSize") ?? widthOf("tabSize") ?? 2,
    insertSpaces: insertSpaces !== "false" && !!insertSpaces,
  };
}

export class KplFormattingProvider
  implements vscode.DocumentFormattingEditProvider
{
  provideDocumentFormattingEdits(
    document: vscode.TextDocument
  ): vscode.TextEdit[] {
    return formatKpl(document.getText(), formatOptionsFor(document)).map(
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
