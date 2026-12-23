import * as path from "path";
import * as vscode from "vscode";
import type { Analysis as BlitzAnalysis } from "../parsers/blitz/analysis";
import { BlitzFinding, FixableBlitz } from "../parsers/blitz/fixes";
import type { Analysis as KplAnalysis } from "../parsers/kpl/analysis";
import type { FileEdit, KplFix } from "../parsers/kpl/changes";
import { FixableKpl, KplFinding } from "../parsers/kpl/fixes";
import {
  Edit,
  findingsAlike,
  Finding,
  Fix,
  fixForAll,
  Fixable,
  workingFixes,
} from "../parsers/shared/fixes";
import { BlitzLanguageService, rangeOf } from "./blitzLanguageService";
import type { LinkService } from "./linkService";
import {
  KplLanguageService,
  rangeOf as kplRangeOf,
} from "./kplLanguageService";

/** What the provider needs of a language, for a document as it is now. */
interface Opened<E extends Edit, F extends Finding<E>> {
  readonly program: Fixable<E>;
  /** Those that the editor shows in the document. */
  readonly findings: readonly F[];
  messageOf(finding: F): string;
  /** With the fixes that need more than the program itself. */
  complete(finding: F): Finding<E>;
  toWorkspaceEdit(fix: Fix<E>): vscode.WorkspaceEdit;
}

/** Its changes take a while to find, so that waits until it is chosen. */
class FixAllAction extends vscode.CodeAction {
  constructor(
    title: string,
    /** Undefined if a file has changed since. */
    readonly find: () => vscode.WorkspaceEdit | undefined
  ) {
    super(title, vscode.CodeActionKind.QuickFix);
  }
}

abstract class QuickFixProvider<E extends Edit, F extends Finding<E>>
  implements vscode.CodeActionProvider
{
  static readonly metadata: vscode.CodeActionProviderMetadata = {
    providedCodeActionKinds: [vscode.CodeActionKind.QuickFix],
  };
  /**
   * The editor asks again each time that the cursor moves.  "from" is what the
   * fixes were chosen from, which also depends on other files.
   */
  private readonly known = new WeakMap<
    object,
    { readonly from: string; readonly fixes: Fix<E>[] }
  >();

  protected abstract open(
    document: vscode.TextDocument
  ): Opened<E, F> | undefined;

  provideCodeActions(
    document: vscode.TextDocument,
    range: vscode.Range,
    { diagnostics }: vscode.CodeActionContext
  ): vscode.CodeAction[] {
    const opened = this.open(document);
    const from = document.offsetAt(range.start);
    const to = document.offsetAt(range.end);
    return (opened?.findings ?? [])
      .filter(({ start, end }) => start <= to && from <= end)
      .flatMap((finding) => {
        const message = opened!.messageOf(finding);
        const actions = this.actionsFor(finding, opened!, document);
        for (const action of actions) {
          action.diagnostics = diagnostics.filter((d) => d.message === message);
        }
        return actions;
      });
  }

  resolveCodeAction(action: vscode.CodeAction): vscode.CodeAction {
    if (action instanceof FixAllAction) {
      action.edit = action.find();
    }
    return action;
  }

  private actionsFor(
    finding: F,
    opened: Opened<E, F>,
    document: vscode.TextDocument
  ): vscode.CodeAction[] {
    const { program } = opened;
    const completed = opened.complete(finding);
    const from = JSON.stringify(completed.fixes);
    let known = this.known.get(finding);
    if (known?.from !== from) {
      known = { from, fixes: workingFixes(completed, program) };
      this.known.set(finding, known);
    }
    const { fixes } = known;
    return fixes.flatMap((fix) => {
      const { QuickFix } = vscode.CodeActionKind;
      const action = new vscode.CodeAction(fix.title, QuickFix);
      action.edit = opened.toWorkspaceEdit(fix);
      action.isPreferred = fixes.length === 1 && !fix.isGuess;
      const { file } = finding;
      const alike = fix.isGuess ? [] : findingsAlike(fix, file, program);
      // Two of them can have the same fix, such as the quotes of a string.
      const changes = new Set(
        alike.map(({ fixes: [other] }) => JSON.stringify(other.edits))
      );
      return changes.size < 2
        ? [action]
        : [
            action,
            new FixAllAction(
              `${fix.group ?? fix.title} everywhere in this file`,
              () =>
                this.open(document)?.program === program
                  ? opened.toWorkspaceEdit(fixForAll(fix, file, program))
                  : undefined
            ),
          ];
    });
  }
}

export class KplQuickFixProvider extends QuickFixProvider<
  FileEdit,
  KplFinding
> {
  private readonly programs = new WeakMap<KplAnalysis, FixableKpl>();

  constructor(private readonly service: KplLanguageService) {
    super();
  }

  protected open(
    document: vscode.TextDocument
  ): Opened<FileEdit, KplFinding> | undefined {
    const { service, programs } = this;
    const analysis = service.analysisOf(document);
    if (!analysis) {
      return undefined;
    }
    const program = programs.get(analysis) ?? new FixableKpl(analysis);
    programs.set(analysis, program);
    const name = path.basename(document.uri.fsPath);
    return {
      program,
      findings: program.findings.filter(({ file }) => file === name),
      messageOf: ({ diagnostic }) => diagnostic.message,
      complete: (finding) =>
        program.withHeaders(finding, () => service.headersNextTo(document)),
      toWorkspaceEdit: (fix: KplFix) =>
        toKplEdit(fix, analysis, document, service),
    };
  }
}

export function toKplEdit(
  { edits, isForLineEnds }: KplFix,
  analysis: KplAnalysis,
  document: vscode.TextDocument,
  service: KplLanguageService
): vscode.WorkspaceEdit {
  const result = new vscode.WorkspaceEdit();
  if (isForLineEnds) {
    // The editor has no place between the two characters of a CRLF.
    const { LF } = vscode.EndOfLine;
    result.set(document.uri, [vscode.TextEdit.setEndOfLine(LF)]);
    return result;
  }
  for (const edit of edits) {
    const uri = service.uriOf(document, edit.file);
    result.replace(uri, kplRangeOf(analysis, edit), edit.text);
  }
  return result;
}

export class BlitzQuickFixProvider extends QuickFixProvider<
  Edit,
  BlitzFinding
> {
  private readonly programs = new WeakMap<BlitzAnalysis, FixableBlitz>();

  constructor(
    private readonly service: BlitzLanguageService,
    private readonly links: LinkService
  ) {
    super();
  }

  protected open(
    document: vscode.TextDocument
  ): Opened<Edit, BlitzFinding> | undefined {
    const { service, programs } = this;
    const analysis = service.analysisOf(document);
    if (!analysis) {
      return undefined;
    }
    const program = programs.get(analysis) ?? new FixableBlitz(analysis);
    programs.set(analysis, program);
    return {
      program,
      findings: program.findings.filter(({ diagnostic }) =>
        service.isShown(diagnostic, document)
      ),
      messageOf: ({ diagnostic }) => diagnostic.message,
      complete: (finding) => {
        const fix = finding.fixes.find(({ imports }) => imports);
        if (!fix) {
          return finding;
        }
        const { units, areLinked } = this.links.neighborsOf(document);
        const isExported =
          areLinked && units.some(({ exports }) => exports.has(fix.imports!));
        const sure = { ...fix, isGuess: false, isFallback: false };
        return isExported ? { ...finding, fixes: [sure] } : finding;
      },
      toWorkspaceEdit: ({ edits }) => {
        const result = new vscode.WorkspaceEdit();
        for (const edit of edits) {
          result.replace(document.uri, rangeOf(document, edit), edit.text);
        }
        return result;
      },
    };
  }
}
