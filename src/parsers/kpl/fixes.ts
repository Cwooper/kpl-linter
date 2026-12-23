import type { Finding, Fixable } from "../shared/fixes";
import { closestNames } from "../shared/spelling";
import { Analysis } from "./analysis";
import type { FileEdit, KplFix } from "./changes";
import { useFixes } from "./declarationFixes";
import { diagnosticsOf, forEditor, KplDiagnostic } from "./diagnostics";

export interface KplFinding extends Finding<FileEdit> {
  readonly file: string;
  readonly diagnostic: KplDiagnostic;
  readonly fixes: readonly KplFix[];
}

/** The texts of the headers next to a package, by the names of the packages. */
export type Headers = () => ReadonlyMap<string, string>;

/** What another package may declare. */
const NOT_DECLARED =
  /^(This (type|variable) name is undefined|There is no (function with|corresponding class|declaration for the error)|This (superclass|interface) could not)/;

/** A KPL package, to try fixes on. */
export class FixableKpl implements Fixable<FileEdit> {
  readonly findings: readonly KplFinding[];

  constructor(private readonly analysis: Analysis) {
    const mistakes = diagnosticsOf(analysis).filter(({ isNote }) => !isNote);
    this.findings = mistakes.map((diagnostic) => {
      const { span, message, said, related, unnecessary } = diagnostic;
      const { hidesOthers, fixes } = diagnostic;
      return {
        ...{ what: said ?? message, ...span, hidesOthers, fixes, diagnostic },
        line: analysis.source(span.file)?.positionAt(span.start).line ?? 0,
        links: related.map((link) => link.span.start),
        isUnused: unnecessary,
      };
    });
  }

  get notShown(): readonly Pick<Finding, "what" | "file" | "start">[] {
    const { analysis } = this;
    return analysis.state.reports.flatMap(
      ({ kind, message, token, usedAt }) => {
        const span = analysis.spanOf(usedAt ?? token);
        const isError = ["syntax", "lexical", "error"].includes(kind);
        return span && isError
          ? [{ what: message, file: span.file, start: span.start }]
          : [];
      }
    );
  }

  /** Also those that need to know the other files next to the package. */
  withHeaders(finding: KplFinding, headers: Headers): KplFinding {
    const { analysis } = this;
    const { what, file, start, end } = finding;
    const text = analysis.source(file)?.text.slice(start, end) ?? "";
    const missing = /^File could not be opened/.test(what);
    const more = missing
      ? closestNames(text, headers().keys()).map((name) => ({
          title: `Change to '${name}'`,
          edits: [{ file, start, end, text: name }],
        }))
      : NOT_DECLARED.test(what)
      ? useFixes(text, file, headers(), analysis).map((fix) =>
          forEditor(fix, analysis)
        )
      : [];
    return { ...finding, fixes: [...finding.fixes, ...more] };
  }

  edited(edits: readonly FileEdit[]): FixableKpl {
    return new FixableKpl(this.analysis.edited(edits));
  }
}
