import * as fs from "fs";
import * as vscode from "vscode";
import { Analysis } from "../parsers/blitz/analysis";
import type { Span } from "../parsers/blitz/assembler/reporting";
import { BlitzDiagnostic, diagnosticsOf } from "../parsers/blitz/diagnostics";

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
      // Also if only "isDirty" changes.
      vscode.workspace.onDidChangeTextDocument((e) =>
        this.schedule(e.document, TYPING_PAUSE_MS)
      ),
      vscode.workspace.onDidSaveTextDocument((d) => this.schedule(d, 0))
    );
    vscode.workspace.textDocuments.forEach((d) => this.opened(d));
  }

  dispose(): void {
    this.documents.forEach(({ timer }) => clearTimeout(timer));
    this.documents.clear();
    this.disposables.forEach((d) => d.dispose());
  }

  /** Of the document as it is now; undefined if it is not checked. */
  analysisOf(document: vscode.TextDocument): Analysis | undefined {
    const open = this.documents.get(document.uri.toString());
    if (open && open.version !== document.version) {
      open.analysis = undefined; // There may not be memory for two.
      const mark = open.hasByteOrderMark ? "\ufeff" : "";
      open.analysis = new Analysis(mark + document.getText());
      open.version = document.version;
    }
    return open?.analysis;
  }

  /** Not if the editor puts it right when it saves the file. */
  isShown(
    { isMissingLineBreak }: BlitzDiagnostic,
    document: vscode.TextDocument
  ): boolean {
    const willAddLineBreak =
      document.isDirty &&
      vscode.workspace
        .getConfiguration("files", document)
        .get<boolean>("insertFinalNewline");
    return !(isMissingLineBreak && willAddLineBreak);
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

  private schedule(document: vscode.TextDocument, delay: number): void {
    const open = this.documents.get(document.uri.toString());
    if (open) {
      clearTimeout(open.timer);
      open.timer = setTimeout(() => this.check(document), delay);
    }
  }

  private check(document: vscode.TextDocument): void {
    const { uri, isDirty } = document;
    const open = this.documents.get(uri.toString());
    // Another program or another encoding can change it, but not the text.
    if (open && !isDirty && open.hasByteOrderMark !== hasByteOrderMark(uri)) {
      open.hasByteOrderMark = !open.hasByteOrderMark;
      open.version = undefined;
    }
    const analysis = this.analysisOf(document);
    const found = (analysis ? diagnosticsOf(analysis) : []).filter((problem) =>
      this.isShown(problem, document)
    );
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
    if (scheme !== "file") {
      return false;
    }
    // Otherwise a named pipe would block forever.
    const { O_RDONLY, O_NONBLOCK } = fs.constants;
    const file = fs.openSync(fsPath, O_RDONLY | O_NONBLOCK);
    try {
      const start = Buffer.alloc(3);
      const isFile = fs.fstatSync(file).isFile();
      return (
        isFile &&
        fs.readSync(file, start) === 3 &&
        start.toString("hex") === "efbbbf"
      );
    } finally {
      fs.closeSync(file);
    }
  } catch {
    return false;
  }
}
