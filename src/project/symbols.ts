import { Analysis as AssemblyAnalysis } from "../parsers/blitz/analysis";
import {
  OutlineItem as AssemblyItem,
  outlineOf as outlineOfAssembly,
} from "../parsers/blitz/features";
import { Analysis } from "../parsers/kpl/analysis";
import { Op } from "../parsers/kpl/compiler/symbols";
import { OutlineItem, outlineOf } from "../parsers/kpl/features";
import type { SourceText } from "../parsers/shared/sourceText";

// The names to search for in a whole folder.

export interface FoundSymbol<Kind> {
  readonly name: string;
  readonly kind: Kind;
  /** The class or interface of a method; else empty. */
  readonly container: string;
  /** Such as "Kernel.k". */
  readonly file: string;
  readonly start: Position;
  readonly end: Position;
}

type Position = ReturnType<SourceText["positionAt"]>;

/** What only announces something that can also be written out elsewhere. */
const ANNOUNCED = new Set<Op>([Op.FUNCTION_PROTO, Op.METHOD_PROTO]);

/**
 * What a package declares at the top, and the methods of its classes.  One that
 * is in both files is only there once: where it is written out, or for a class
 * in the header.
 */
export function symbolsOfPackage(
  packageName: string,
  /** Only the texts of its own two files are needed. */
  texts: ReadonlyMap<string, string>
): FoundSymbol<Op>[] {
  const analysis = new Analysis({
    ...{ packageName, unsafe: true },
    readFile: (file) => texts.get(file),
  });
  const found: (FoundSymbol<Op> & { readonly key: string })[] = [];
  for (const file of texts.keys()) {
    const source = analysis.source(file)!;
    const add = (items: readonly OutlineItem[], container: string) => {
      for (const { name, op, nameSpan, children } of items) {
        if (op !== Op.CLASS_FIELD) {
          const places = placeIn(source, nameSpan);
          const key = `${container}.${name}`;
          found.push({ name, kind: op, container, file, ...places, key });
        }
        add(children, name);
      }
    };
    add(outlineOf(analysis, file), "");
  }
  const bodies = keysOf(found.filter(({ kind }) => !ANNOUNCED.has(kind)));
  const classes = keysOf(found.filter(({ kind }) => kind === Op.CLASS_DEF));
  return found.filter(({ kind, key }) =>
    ANNOUNCED.has(kind)
      ? !bodies.has(key)
      : kind !== Op.BEHAVIOR || !classes.has(key)
  );
}

export function symbolsOfAssembly(
  file: string,
  text: string
): FoundSymbol<AssemblyItem["kind"]>[] {
  const analysis = new AssemblyAnalysis(text);
  return outlineOfAssembly(analysis).map(({ name, kind, nameSpan }) => ({
    ...{ name, kind, container: "", file },
    ...placeIn(analysis.source, nameSpan),
  }));
}

/**
 * Whether the letters of the first word are in a name in this order.  The editor
 * ranks what is left, and looks for the other words in the class and the path.
 */
export function matcherOf(query: string): (name: string) => boolean {
  const [word] = query.trim().toLowerCase().split(/\s+/);
  return (name) => {
    const letters = name.toLowerCase();
    let at = 0;
    for (const letter of word) {
      at = letters.indexOf(letter, at) + 1;
      if (!at) {
        return false;
      }
    }
    return true;
  };
}

function placeIn(
  source: SourceText,
  { start, end }: { readonly start: number; readonly end: number }
): { start: Position; end: Position } {
  return { start: source.positionAt(start), end: source.positionAt(end) };
}

function keysOf(symbols: readonly { readonly key: string }[]): Set<string> {
  return new Set(symbols.map(({ key }) => key));
}
