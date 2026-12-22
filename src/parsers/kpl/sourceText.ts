/**
 * A file as the user sees it, and as the compiler reads it.  The compiler
 * counts bytes and does not know CRLF line endings, so offsets in its tokens
 * have to be mapped back.
 */
export class SourceText {
  /** What to give the compiler. */
  readonly forCompiler: string;
  readonly hasCarriageReturns: boolean;
  /** Offsets in "text" by byte offset; undefined if they are equal. */
  private readonly offsets: Uint32Array | undefined;

  constructor(readonly text: string) {
    this.hasCarriageReturns = text.includes("\r\n");
    this.forCompiler = this.hasCarriageReturns
      ? text.replace(/\r\n/g, "\n")
      : text;
    // eslint-disable-next-line no-control-regex
    if (this.hasCarriageReturns || !/^[\x00-\x7f]*$/.test(text)) {
      this.offsets = this.mapOffsets();
    }
  }

  /** The offset in the text for an offset in one of the compiler's tokens. */
  offsetOf(byteOffset: number): number {
    if (!this.offsets) {
      return Math.min(byteOffset, this.text.length);
    }
    return this.offsets[Math.min(byteOffset, this.offsets.length - 1)];
  }

  private mapOffsets(): Uint32Array {
    const offsets = new Uint32Array(
      Buffer.byteLength(this.forCompiler, "utf8") + 1
    );
    let byte = 0;
    let offset = 0;
    for (const char of this.text) {
      const dropped = char === "\r" && this.text[offset + 1] === "\n";
      if (!dropped) {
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
