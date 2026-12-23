import { applyEdits, Edit } from "../../formatters/edits";

export type { Edit };

/** A change to the program that does what a message suggests. */
export interface Fix<E extends Edit = Edit> {
  /** Such as "Change to 'load'", for a menu. */
  readonly title: string;
  readonly edits: readonly E[];
  /** It may not be what was meant, so nobody should make it without a look. */
  readonly isGuess?: boolean;
  /** Only worth a try if none of the fixes before it helps. */
  readonly isFallback?: boolean;
  /**
   * It is for a habit from another language, such as a ";" at the end of a line.
   * If another fix only works with it, that takes it along.
   */
  readonly isForHabit?: boolean;
}

/** An error or warning, for comparing a program with a changed one. */
export interface Finding<E extends Edit = Edit> {
  /** In the words of the original, which do not depend on the names around. */
  readonly what: string;
  /** Undefined if there is only one file. */
  readonly file?: string;
  readonly start: number;
  readonly end: number;
  /** Where the places that it links to start. */
  readonly links: readonly number[];
  /** Whether it can keep others from being found. */
  readonly hidesOthers: boolean;
  /** It is only that something is not used yet. */
  readonly isUnused?: boolean;
  readonly fixes: readonly Fix<E>[];
}

/** A program that a fix can be tried on. */
export interface Fixable<E extends Edit = Edit> {
  /** What the editor shows. */
  readonly findings: readonly Finding<E>[];
  /** What else is wrong, and only not shown because of an earlier error. */
  readonly notShown: readonly Pick<Finding, "what" | "file" | "start">[];
  edited(edits: readonly E[]): Fixable<E>;
}

/** A file can have the same mistake in more places than the parser gets to. */
const MAX_STEPS = 20;

/**
 * The fixes for a finding that really help: after each, the finding is gone,
 * and there is none that was not there before.
 */
export function workingFixes<E extends Edit>(
  finding: Finding<E>,
  program: Fixable<E>
): Fix<E>[] {
  const fixes = new Map<string, Fix<E>>();
  for (const fix of finding.fixes) {
    if (fix.isFallback && fixes.size) {
      continue;
    }
    const tried = tryFix(fix, [finding], program);
    if (tried) {
      fixes.set(JSON.stringify(tried.edits), tried);
    }
  }
  return [...fixes.values()];
}

/** One fix for all findings in a file that have the same one. */
export function fixForAll<E extends Edit>(
  { title, isGuess }: Fix<E>,
  file: string | undefined,
  program: Fixable<E>
): { fix: Fix<E>; count: number } | undefined {
  const same = isGuess
    ? []
    : program.findings.flatMap((finding) => {
        const [fix, ...others] = finding.fixes;
        const isSame = finding.file === file && fix?.title === title;
        return isSame && others.every((other) => other.isFallback)
          ? [{ finding, fix }]
          : [];
      });
  const edits = unique(same.flatMap(({ fix }) => fix.edits));
  if (same.length < 2 || edits.length === same[0].fix.edits.length) {
    return undefined;
  }
  const findings = same.map(({ finding }) => finding);
  const fix = tryFix({ title, edits }, findings, program);
  return fix && { fix, count: findings.length };
}

/** The fix, or undefined if it does not help. */
function tryFix<E extends Edit>(
  fix: Fix<E>,
  targets: readonly Finding<E>[],
  program: Fixable<E>
): Fix<E> | undefined {
  const known = new Set(
    [...program.findings, ...program.notShown].map((f) => keyOf(f, f.start))
  );
  const wrong = new Set(
    targets.map((f) => JSON.stringify([keyOf(f, f.start), f.links]))
  );
  let edits = [...fix.edits];
  for (let i = 0; i < MAX_STEPS; i++) {
    if (!edits.length || haveOverlap(edits)) {
      return undefined;
    }
    const after = program.edited(edits);
    const files = new Map<string | undefined, EditedText>();
    const textOf = (file: string | undefined) => {
      const inFile = edits.filter((edit) => fileOf(edit) === file);
      const text = files.get(file) ?? new EditedText(inFile);
      files.set(file, text);
      return text;
    };
    const isWrongStill = after.findings.some((f) => {
      const origin = (at: number) => textOf(f.file).originOf(at);
      const links = f.links.map(origin);
      return wrong.has(JSON.stringify([keyOf(f, origin(f.start)), links]));
    });
    if (isWrongStill) {
      return undefined;
    }
    const added = after.findings.find((f) => {
      const text = textOf(f.file);
      const wasHidden =
        targets.some((target) => target.hidesOthers) &&
        !f.hidesOthers &&
        (f.isUnused || !text.isAtNewText(f));
      return !wasHidden && !known.has(keyOf(f, text.originOf(f.start)));
    });
    if (!added) {
      return { ...fix, edits };
    }
    // The parser may only get to the next mistake once the first is gone, or
    // miss an end because of one before it.
    const same =
      added.fixes.find(({ title }) => title === fix.title) ??
      after.findings
        .filter((f) => f.file === added.file && f.start <= added.start)
        .sort((a, b) => b.start - a.start)
        .flatMap((f) => f.fixes)
        .find(({ isForHabit }) => isForHabit);
    const more = same?.edits.map((edit) => textOf(fileOf(edit)).original(edit));
    if (!more?.length || more.includes(undefined)) {
      return undefined;
    }
    edits = [...edits, ...(more as E[])];
  }
  return undefined;
}

const keyOf = (
  { what, file }: Pick<Finding, "what" | "file">,
  start: number
): string => JSON.stringify([what, file, start]);

const fileOf = (edit: Edit): string | undefined =>
  (edit as Edit & { file?: string }).file;

function inOrder<E extends Edit>(edits: readonly E[]): E[] {
  return [...edits].sort((a, b) => a.start - b.start || a.end - b.end);
}

function haveOverlap(edits: readonly Edit[]): boolean {
  return inOrder(edits).some((edit, i, sorted) => {
    const next = sorted
      .slice(i + 1)
      .find((other) => fileOf(other) === fileOf(edit));
    return next && next.start < edit.end;
  });
}

/** Two findings can need the same line, such as an import. */
function unique<E extends Edit>(edits: readonly E[]): E[] {
  const keys = new Set<string>();
  return edits.filter((edit) => {
    const { start, end, text } = edit;
    const key = JSON.stringify([fileOf(edit), start, end, text]);
    return !keys.has(key) && keys.add(key);
  });
}

export function withEdits(text: string, edits: readonly Edit[]): string {
  return applyEdits(text, inOrder(edits));
}

/** Where the places in an edited text were in the original one. */
class EditedText {
  private readonly pieces: { start: number; end: number; edit: Edit }[] = [];

  constructor(edits: readonly Edit[]) {
    let shift = 0;
    for (const edit of inOrder(edits)) {
      const start = edit.start + shift;
      this.pieces.push({ start, end: start + edit.text.length, edit });
      shift += edit.text.length - (edit.end - edit.start);
    }
  }

  originOf(offset: number): number {
    let shift = 0;
    for (const { start, end, edit } of this.pieces) {
      if (offset < start) {
        break;
      } else if (offset < end) {
        return edit.start;
      }
      shift = edit.end - end;
    }
    return offset + shift;
  }

  /** Whether a span has a part of what was added, or is right next to it. */
  isAtNewText({ start, end }: Pick<Finding, "start" | "end">): boolean {
    return this.pieces.some(
      (piece) =>
        piece.start < piece.end && piece.start <= end && start <= piece.end
    );
  }

  /** An edit for the original text; undefined if it changes what was added. */
  original<E extends Edit>(edit: E): E | undefined {
    const isInNew = this.pieces.some(
      ({ start, end }) => edit.start < end && start < edit.end
    );
    const start = this.originOf(edit.start);
    const end = edit.end === edit.start ? start : this.originOf(edit.end - 1) + 1;
    return isInNew ? undefined : { ...edit, start, end };
  }
}
