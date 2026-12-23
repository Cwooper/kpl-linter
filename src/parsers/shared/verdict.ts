/**
 * What the start of a file says about whether it is one of ours; undefined if
 * it does not say, such as for an empty one.
 */
export type Verdict = "ours" | "other" | undefined;
