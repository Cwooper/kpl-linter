/** What the editor shows while someone types the arguments of a call. */
export interface SignatureHelp {
  /** More than one if it is not clear yet which one is meant. */
  readonly signatures: readonly Signature[];
  /** The place in "signatures" of the one that fits best. */
  readonly best: number;
}

export interface Signature {
  readonly label: string;
  /** In the order of the label. */
  readonly parameters: readonly Parameter[];
  /** The place in "parameters" of the current one; undefined for none. */
  readonly active: number | undefined;
  readonly text: string;
}

export interface Parameter {
  /** Offsets in the label. */
  readonly start: number;
  readonly end: number;
  readonly text: string;
}

/** A signature whose label has these parts, in this order. */
export function signature(
  label: string,
  parts: readonly { readonly label: string; readonly text?: string }[],
  active: number | undefined,
  text = "",
  from = 0
): Signature {
  let at = from;
  const parameters = parts.map((part) => {
    const start = label.indexOf(part.label, at);
    at = start + part.label.length;
    return { start, end: at, text: part.text ?? "" };
  });
  const isThere = active !== undefined && active < parts.length;
  return { label, parameters, active: isThere ? active : undefined, text };
}
