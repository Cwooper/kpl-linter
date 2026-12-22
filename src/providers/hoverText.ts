/**
 * Plain text as Markdown.  Unlike "MarkdownString.appendText", this leaves spaces
 * at which a long line can wrap; the others of a run only keep columns aligned.
 */
export function asMarkdown(text: string): string {
  return text
    .replace(/[\\`*_{}[\]()#+\-!~<>&|]/g, "\\$&")
    .replace(/^(\s*\d+)\./gm, "$1\\.")
    .replace(/[ \t]+/g, (run) => "&nbsp;".repeat(run.length - 1) + " ")
    .replace(/\n/g, "\n\n");
}
