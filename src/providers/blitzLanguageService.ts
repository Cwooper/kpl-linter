import * as fs from "fs";
import * as vscode from "vscode";
import { Analysis } from "../parsers/blitz/analysis";
import type { Span } from "../parsers/blitz/assembler/reporting";
import { diagnosticsOf } from "../parsers/blitz/diagnostics";

const TYPING_PAUSE_MS = 250;

interface OpenDocument {
  /** The editor does not show it, but the assembler reports it. */
  hasByteOrderMark: boolean;
  analysis: Analysis | undefined;
  /** The version of the document that the analysis is of. */
  version: number | undefined;
  timer: NodeJS.Timeout | undefined;
}

/** Keeps an analysis of every open Blitz file, and shows its errors. */
export class BlitzLanguageService implements vscode.Disposable {
  private readonly documents = new Map<string, OpenDocument>();
  private readonly collection =
    vscode.languages.createDiagnosticCollection("blitz-asm");
  private readonly disposables: vscode.Disposable[] = [this.collection];

  constructor() {
    this.disposables.push(
      vscode.workspace.onDidOpenTextDocument((d) => this.opened(d)),
      // A document whose language changes is closed and opened again.
      vscode.workspace.onDidCloseTextDocument((d) => this.closed(d)),
      vscode.workspace.onDidChangeTextDocument((e) => {
        if (e.contentChanges.length > 0) {
          this.schedule(e.document, TYPING_PAUSE_MS);
        }
      }),
      // It can be saved with another encoding.
      vscode.workspace.onDidSaveTextDocument((d) => this.saved(d))
    );
    vscode.workspace.textDocuments.forEach((d) => this.opened(d));
  }

  dispose(): void {
    this.documents.forEach(({ timer }) => clearTimeout(timer));
    this.disposables.forEach((d) => d.dispose());
  }

  /** Of the document as it is now; undefined if it is not checked. */
  analysisOf(document: vscode.TextDocument): Analysis | undefined {
    const open = this.documents.get(document.uri.toString());
    if (open && open.version !== document.version) {
      const mark = open.hasByteOrderMark ? "\ufeff" : "";
      open.analysis = new Analysis(mark + document.getText());
      open.version = document.version;
    }
    return open?.analysis;
  }

  private opened(document: vscode.TextDocument): void {
    const { languageId, uri } = document;
    // Others are not files that people edit, such as one side of a diff.
    if (languageId === "blitz-asm" && /^(file|untitled)$/.test(uri.scheme)) {
      this.documents.set(uri.toString(), {
        hasByteOrderMark: hasByteOrderMark(uri),
        analysis: undefined,
        version: undefined,
        timer: undefined,
      });
      this.schedule(document, 0);
    }
  }

  private closed({ uri }: vscode.TextDocument): void {
    const open = this.documents.get(uri.toString());
    if (open) {
      clearTimeout(open.timer);
      this.documents.delete(uri.toString());
      this.collection.delete(uri);
    }
  }

  private saved(document: vscode.TextDocument): void {
    const open = this.documents.get(document.uri.toString());
    const isMarked = !!open && hasByteOrderMark(document.uri);
    if (open && open.hasByteOrderMark !== isMarked) {
      open.hasByteOrderMark = isMarked;
      open.version = undefined;
      this.schedule(document, 0);
    }
  }

  private schedule(document: vscode.TextDocument, delay: number): void {
    const open = this.documents.get(document.uri.toString());
    if (open) {
      clearTimeout(open.timer);
      open.timer = setTimeout(() => this.check(document), delay);
    }
  }

  private check(document: vscode.TextDocument): void {
    const { uri } = document;
    const analysis = this.analysisOf(document);
    const found = analysis ? diagnosticsOf(analysis) : [];
    this.collection.set(
      uri,
      found.map((problem) => {
        const diagnostic = new vscode.Diagnostic(
          rangeOf(document, problem.span),
          problem.message,
          problem.severity === "error"
            ? vscode.DiagnosticSeverity.Error
            : vscode.DiagnosticSeverity.Warning
        );
        diagnostic.source = "blitz";
        diagnostic.relatedInformation = problem.related.map(
          ({ span, message }) =>
            new vscode.DiagnosticRelatedInformation(
              new vscode.Location(uri, rangeOf(document, span)),
              message
            )
        );
        if (problem.unnecessary) {
          diagnostic.tags = [vscode.DiagnosticTag.Unnecessary];
        }
        return diagnostic;
      })
    );
  }
}

export function rangeOf(
  document: vscode.TextDocument,
  { start, end }: Span
): vscode.Range {
  return new vscode.Range(document.positionAt(start), document.positionAt(end));
}

function hasByteOrderMark({ scheme, fsPath }: vscode.Uri): boolean {
  try {
    // Reading a named pipe would block forever.
    if (scheme !== "file" || !fs.statSync(fsPath).isFile()) {
      return false;
    }
    const file = fs.openSync(fsPath, "r");
    try {
      const start = Buffer.alloc(3);
      fs.readSync(file, start);
      return start.toString("hex") === "efbbbf";
    } finally {
      fs.closeSync(file);
    }
  } catch {
    return false;
  }
}
