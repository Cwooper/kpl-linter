/**
 * A file as the user sees it, and as the compiler reads it.  The compiler
 * counts bytes and does not know CRLF line endings, so offsets in its tokens
 * have to be mapped back.  The assembler counts bytes too, but does know them.
 */
export class SourceText {
  /** What to give the compiler. */
  readonly forCompiler: string;
  /** As in the editor, which does not show a byte order mark. */
  readonly text: string;
  readonly hasByteOrderMark: boolean;
  readonly hasCarriageReturns: boolean;
  /** Offsets in "text" by byte offset; undefined if they are equal. */
  private readonly offsets: Uint32Array | undefined;
  private lineStarts: number[] | undefined;

  constructor(source: string, crlf: "asLf" | "asIs" = "asLf") {
    this.hasByteOrderMark = source.startsWith("\ufeff");
    const text = this.hasByteOrderMark ? source.slice(1) : source;
    this.text = text;
    this.hasCarriageReturns = text.includes("\r\n");
    const joinsLineEnds = this.hasCarriageReturns && crlf === "asLf";
    this.forCompiler = joinsLineEnds ? text.replace(/\r\n/g, "\n") : text;
    if (joinsLineEnds || !/^[\x00-\x7f]*$/.test(text)) {
      this.offsets = this.mapOffsets(joinsLineEnds);
    }
  }

  /** The offset in the text for an offset in one of the compiler's tokens. */
  offsetOf(byteOffset: number): number {
    if (!this.offsets) {
      return Math.min(byteOffset, this.text.length);
    }
    return this.offsets[Math.min(byteOffset, this.offsets.length - 1)];
  }

  /** The other way around: the first byte at or after an offset in the text. */
  byteOffsetOf(offset: number): number {
    if (!this.offsets) {
      return Math.min(offset, this.text.length);
    }
    let low = 0;
    let high = this.offsets.length - 1;
    while (low < high) {
      const middle = Math.floor((low + high) / 2);
      if (this.offsets[middle] < offset) {
        low = middle + 1;
      } else {
        high = middle;
      }
    }
    return low;
  }

  /** The line and column, from 0, of an offset in the text. */
  positionAt(offset: number): { line: number; character: number } {
    if (!this.lineStarts) {
      this.lineStarts = [0];
      for (const { index = 0, 0: end } of this.text.matchAll(/\r?\n/g)) {
        this.lineStarts.push(index + end.length);
      }
    }
    let low = 0;
    let high = this.lineStarts.length - 1;
    while (low < high) {
      const middle = Math.ceil((low + high) / 2);
      if (this.lineStarts[middle] <= offset) {
        low = middle;
      } else {
        high = middle - 1;
      }
    }
    return { line: low, character: offset - this.lineStarts[low] };
  }

  private mapOffsets(joinsLineEnds: boolean): Uint32Array {
    const offsets = new Uint32Array(
      Buffer.byteLength(this.forCompiler, "utf8") + 1
    );
    let byte = 0;
    let offset = 0;
    for (const char of this.text) {
      if (joinsLineEnds && char === "\n" && this.text[offset - 1] === "\r") {
        // The compiler's newline is where the CRLF starts, so that a token
        // before it does not end inside of it.
        offsets[byte++] = offset - 1;
      } else if (char < "\x80" && char !== "\r") {
        offsets[byte++] = offset; // Only for speed: most are like this.
      } else if (
        !joinsLineEnds ||
        char !== "\r" ||
        this.text[offset + 1] !== "\n"
      ) {
        const bytes = Buffer.byteLength(char, "utf8");
        offsets.fill(offset, byte, byte + bytes);
        byte += bytes;
      }
      offset += char.length;
    }
    offsets[byte] = offset;
    return offsets;
  }
}
