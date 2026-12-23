/**
 * The name a misspelled one was probably meant to be.  Names such as "i" and
 * "j", or "x1" and "x2", are different on purpose.
 */
export function closestName(
  name: string,
  candidates: Iterable<string>,
  allowed?: number
): string | undefined {
  return closestNames(name, candidates, allowed)[0];
}

/** All that are as close as the closest one. */
export function closestNames(
  name: string,
  candidates: Iterable<string>,
  allowed = lettersOf(name) < 2 ? 0 : Math.max(1, Math.floor(name.length / 3))
): string[] {
  let best: string[] = [];
  let bestDistance = allowed + 1;
  for (const candidate of candidates) {
    if (candidate === name) {
      continue;
    }
    if (candidate.toLowerCase() === name.toLowerCase()) {
      return [candidate];
    }
    if (
      Math.abs(candidate.length - name.length) > bestDistance ||
      areNumbered(name, candidate)
    ) {
      continue;
    }
    const distance = editDistance(name, candidate);
    if (distance < bestDistance) {
      best = [candidate];
      bestDistance = distance;
    } else if (best.length && distance === bestDistance) {
      best.push(candidate);
    }
  }
  return best;
}

/** Whether a close name can take the place of another one without asking. */
export function isSurelyMeant(name: string, meant: string): boolean {
  const digits = (text: string) => text.replace(/\D/g, "");
  const sorted = (text: string) =>
    Array.from(text.toLowerCase()).sort().join("");
  return (
    sorted(name) === sorted(meant) ||
    (digits(name) === digits(meant) &&
      editDistance(name, meant) <= Math.max(1, Math.floor(name.length / 5)))
  );
}

const ALIKE = [/^([,;:.=]|==)$/, /^[([{<]$/, /^[)\]}>]$/];

/** Whether one sign is easily written for another, such as "(" for "[". */
export function areAlike(a: string, b: string): boolean {
  return ALIKE.some((some) => some.test(a) && some.test(b));
}

function lettersOf(name: string): number {
  return name.replace(/\d/g, "").length;
}

/** Whether two names are the same but for their numbers, as in "x1" and "x2". */
function areNumbered(a: string, b: string): boolean {
  const number = /\d+/g;
  return (
    /\d/.test(a) &&
    /\d/.test(b) &&
    a.replace(number, "0") === b.replace(number, "0")
  );
}

/** Insertions, deletions, substitutions, and swaps of adjacent letters. */
function editDistance(a: string, b: string): number {
  const rows = [Array.from({ length: b.length + 1 }, (_, j) => j)];
  for (let i = 1; i <= a.length; i++) {
    const row = [i];
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      let d = Math.min(
        rows[i - 1][j] + 1,
        row[j - 1] + 1,
        rows[i - 1][j - 1] + cost
      );
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) {
        d = Math.min(d, rows[i - 2][j - 2] + 1);
      }
      row.push(d);
    }
    rows.push(row);
  }
  return rows[a.length][b.length];
}
