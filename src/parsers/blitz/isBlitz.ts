import type { Verdict } from "../shared/verdict";
import { assemble } from "./assembler/assembler";

/** Other assemblers have these too, so they say nothing. */
const COMMON = new Set(
  ".text .data .bss .byte .word .ascii .align .double push pop ret nop".split(
    " "
  )
);
/** A few lines are the same for ARM and MSP430. */
const MIN_ACCEPTED = 3;
/** A beginner's first lines may be all wrong. */
const MIN_REJECTED = 8;

/**
 * For the start of a ".s" file, by which lines the assembler accepts: nearly
 * all of a Blitz file, and less than a third of one for another processor.
 */
export function isBlitz(text: string): Verdict {
  // Outside of a segment it would accept nothing.
  const { statements } = assemble(`\t.text\n${text}\n`, { keepGoing: true });
  const telling = statements.filter(
    ({ kind, operation }) =>
      kind !== "label" && !COMMON.has(operation?.name ?? "")
  );
  const accepted = telling.filter(({ complete }) => complete).length;
  const rejected = telling.length - accepted;
  if (accepted >= MIN_ACCEPTED && accepted >= 3 * rejected) {
    return "ours";
  }
  return rejected >= MIN_REJECTED && rejected >= 3 * accepted
    ? "other"
    : undefined;
}
