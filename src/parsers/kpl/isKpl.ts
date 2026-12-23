import type { Verdict } from "../shared/verdict";

/** For the start of a ".k" or ".h" file. */
export function isKpl(text: string): Verdict {
  const code = text.replace(/^(?:\s+|\/\*[^]*?(?:\*\/|$))+/, "");
  // C does not start with "--", which is a comment in KPL.
  if (/^--|^(header|code)\s+[a-z]\w*(\s|$)/i.test(code)) {
    return "ours";
  }
  return /[#;{}]|\/\//.test(code) ? "other" : undefined;
}
