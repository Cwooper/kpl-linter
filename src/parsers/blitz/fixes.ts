import { Edit, Finding, Fixable, withEdits } from "../shared/fixes";
import { Analysis } from "./analysis";
import { BlitzDiagnostic, diagnosticsOf, whatItSays } from "./diagnostics";

export interface BlitzFinding extends Finding {
  readonly diagnostic: BlitzDiagnostic;
}

/** A Blitz file, to try fixes on. */
export class FixableBlitz implements Fixable {
  readonly findings: readonly BlitzFinding[];

  constructor(private readonly analysis: Analysis) {
    const mistakes = diagnosticsOf(analysis).filter(({ isNote }) => !isNote);
    this.findings = mistakes.map((diagnostic) => {
      const { span, message, said, related, hidesOthers, fixes } = diagnostic;
      const links = related.map((link) => link.span.start);
      const what = said ?? message;
      const { line } = analysis.source.positionAt(span.start);
      return { what, ...span, line, links, hidesOthers, fixes, diagnostic };
    });
  }

  get notShown(): readonly Pick<Finding, "what" | "start">[] {
    const { assembly, source } = this.analysis;
    return assembly.reports.map((report) => ({
      what: whatItSays(report),
      start: source.offsetOf(report.start),
    }));
  }

  edited(edits: readonly Edit[]): FixableBlitz {
    const { text, hasByteOrderMark } = this.analysis.source;
    const mark = hasByteOrderMark ? "\ufeff" : "";
    return new FixableBlitz(new Analysis(mark + withEdits(text, edits)));
  }
}
