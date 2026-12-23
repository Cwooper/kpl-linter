import * as path from "path";
import type { SourceText } from "../parsers/shared/sourceText";

/** Says in plain words why a name cannot be changed. */
export class RenameRefused extends Error {}

export function refuse(message: string): never {
  throw new RenameRefused(message);
}

/** Such as "Kernel.k, line 12". */
export function placeOf(
  file: string,
  source: SourceText,
  { start }: { readonly start: number }
): string {
  const { line } = source.positionAt(source.offsetOf(start));
  return `${path.basename(file)}, line ${line + 1}`;
}
