import * as vscode from "vscode";
import {
  NAME_MODIFIERS,
  NAME_TYPES,
  NameClass,
} from "../parsers/shared/nameClass";
import type { SourceText } from "../parsers/shared/sourceText";

export const LEGEND = new vscode.SemanticTokensLegend(
  [...NAME_TYPES],
  [...NAME_MODIFIERS]
);

export interface ClassifiedName extends NameClass {
  /** In bytes, as are the tokens of both languages. */
  readonly start: number;
  readonly end: number;
}

/** The names have to be in order. */
export function encodeNames(
  names: Iterable<ClassifiedName>,
  source: SourceText
): vscode.SemanticTokens {
  const builder = new vscode.SemanticTokensBuilder(LEGEND);
  for (const { start, end, type, modifiers } of names) {
    const from = source.offsetOf(start);
    const { line, character } = source.positionAt(from);
    const bits = modifiers.reduce(
      (sum, modifier) => sum + (1 << NAME_MODIFIERS.indexOf(modifier)),
      0
    );
    const length = source.offsetOf(end) - from;
    builder.push(line, character, length, NAME_TYPES.indexOf(type), bits);
  }
  return builder.build();
}
