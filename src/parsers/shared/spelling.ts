/**
 * The name a misspelled one was probably meant to be.  Names such as "i" and
 * "j", or "x1" and "x2", are different on purpose.
 */
export function closestName(
  name: string,
  candidates: Iterable<string>,
  allowed = lettersOf(name) < 2 ? 0 : Math.max(1, Math.floor(name.length / 3))
): string | undefined {
  let best: string | undefined;
  let bestDistance = allowed + 1;
  for (const candidate of candidates) {
    if (candidate === name) {
      continue;
    }
    if (candidate.toLowerCase() === name.toLowerCase()) {
      return candidate;
    }
    if (
      Math.abs(candidate.length - name.length) >= bestDistance ||
      areNumbered(name, candidate)
    ) {
      continue;
    }
    const distance = editDistance(name, candidate);
    if (distance < bestDistance) {
      best = candidate;
      bestDistance = distance;
    }
  }
  return best;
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
