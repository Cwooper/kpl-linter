// How a hover shows a number.  Both languages have 32-bit integers with a sign,
// and write them in hex without one.

export const hex = (value: number) => `0x${(value >>> 0).toString(16)}`;

/** Whether what was written, such as "1 << 5", is about bits. */
export function isAboutBits(written: string): boolean {
  return /\b0x[\da-f]|<</i.test(written);
}

/** Whether a number has the value 0 only because it is out of range. */
export function isOutOfRange(written: string, value: number): boolean {
  return value === 0 && /^-?(0x)?0*[1-9a-f]/i.test(written);
}

/** In decimal and in hex, with the one in which it was written first. */
export function bothWays(value: number, isHex: boolean): string {
  return isHex ? `${hex(value)} = ${value}` : `${value} = ${hex(value)}`;
}

export interface NumberHover {
  /** Such as "0xffffe000 = -8192"; what was written in hex is so first. */
  readonly code: string;
  readonly kind: "number" | "character";
  /** Such as "Bits 13-31 are set.", or an empty string. */
  readonly text: string;
}

/** For a number or a character in single quotes, as written. */
export function describeNumber(written: string, value: number): NumberHover {
  if (written.startsWith("'")) {
    const code = `${written} = ${value} = ${hex(value)}`;
    const text = CONTROL_CHARACTERS.get(value) ?? "";
    return { code, kind: "character", text };
  }
  const isHex = isAboutBits(written);
  return {
    code: bothWays(value, isHex),
    kind: "number",
    text: isHex ? describeBits(value) : "",
  };
}

const CONTROL_CHARACTERS = new Map([
  [0, "The null character."],
  [7, "The bell."],
  [8, "Backspace."],
  [9, "Tab."],
  [10, "Line feed, which starts a new line."],
  [11, "Vertical tab."],
  [12, "Form feed."],
  [13, "Carriage return."],
  [32, "Space."],
]);

/**
 * Which bits are set, or the characters in a number that has four, such as a
 * magic number.  Empty if the bits are all over the place.
 */
export function describeBits(value: number): string {
  const bytes = [24, 16, 8, 0].map((shift) => (value >>> shift) & 0xff);
  if (bytes.every((byte) => byte > 32 && byte < 127)) {
    return `The characters "${String.fromCharCode(...bytes)}".`;
  }
  const ranges: string[] = [];
  for (let first = 0; first < 32; first++) {
    let last = first - 1;
    while (last < 31 && (value >>> (last + 1)) & 1) {
      last++;
    }
    if (last >= first) {
      ranges.push(last > first ? `${first}-${last}` : `${first}`);
      first = last;
    }
  }
  if (!ranges.length || ranges.length > 4) {
    return "";
  } else if (ranges.length === 1) {
    const isOne = !ranges[0].includes("-");
    return isOne ? `Bit ${ranges[0]} is set.` : `Bits ${ranges[0]} are set.`;
  }
  const last = ranges.pop();
  const comma = ranges.length > 1 ? "," : "";
  return `Bits ${ranges.join(", ")}${comma} and ${last} are set.`;
}
