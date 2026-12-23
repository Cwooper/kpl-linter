/** What the editor makes a link of; punctuation at its end is not a part. */
const ADDRESS =
  /(?:(?:ftp|https?):\/\/|www\.)(?=[a-z\d])(?:[^\s<>()\\]|\([^\s<>()\\]*\))*(?<![[\]{}?!.,:;*_~'"`|])/;

const SPECIAL = /[\\`*_{}[\]()#+\-!~<>&|@]/;

/**
 * Plain text as Markdown.  Unlike "MarkdownString.appendText", this leaves spaces
 * at which a long line can wrap; the others of a run only keep columns aligned.
 */
export function asMarkdown(text: string): string {
  return text
    .replace(new RegExp(`${ADDRESS.source}|${SPECIAL.source}`, "gi"), (found) =>
      found.length === 1 ? `\\${found}` : asLink(found)
    )
    .replace(/^(\s*\d+)\./gm, "$1\\.")
    .replace(/^[ \t]+/gm, (run) => "&nbsp;".repeat(run.length))
    .replace(/[ \t]+/g, (run) => "&nbsp;".repeat(run.length - 1) + " ")
    .replace(/\n/g, "\n\n");
}

/** The editor would take the escapes in a plain address for a part of it. */
function asLink(address: string): string {
  const escaped = address.replace(new RegExp(SPECIAL, "g"), "\\$&");
  const scheme = /^www/i.test(address) ? "http://" : "";
  return `[${escaped}](<${scheme}${escaped}>)`;
}
