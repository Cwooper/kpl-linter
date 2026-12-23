import { Op } from "../parsers/kpl/compiler/symbols";
import { selectorAt } from "../parsers/kpl/missing";
import { SourceTokens } from "../parsers/kpl/sourceTokens";
import type { LinkedUnit } from "../parsers/linker/units";

// What a header and its code both have, for switching between the two.  This
// comes from the tokens, since one syntax error can hide a lot from the parser.

/** A class or its behavior, or a function or method, declared or written. */
export interface Thing {
  /** The same on both sides, such as "add", "List.add", or "external print". */
  readonly key: string;
  readonly name: string;
  readonly nameStart: number;
  /** The code of an "external" function is in an assembly file. */
  readonly kind: "class" | "routine" | "external";
  /** The class of a method. */
  readonly owner: Thing | undefined;
}

/** From here to the next part, a file is about this, if about anything. */
export interface Part {
  readonly start: number;
  readonly thing: Thing | undefined;
}

/** What starts a part of a file that only this file can have. */
const ON_ONE_SIDE = new Set<Op>([
  ...[Op.USES, Op.CONST, Op.ENUM, Op.ERRORS, Op.TYPE, Op.VAR, Op.INTERFACE],
]);

/** The parts of a header or of a code file. */
export function partsOfKpl(file: string, text: string): Part[] {
  // Offsets stay those of the editor.
  const source = new SourceTokens(file, text.replace(/[^\t\n -~]/g, " "));
  const parts: Part[] = [];
  const add = (i: number, thing: Thing | undefined) => {
    const { start } = source.tokens[i];
    const first = source.startsLine(i)
      ? withComments(source.text, start, "--")
      : start;
    parts.push({ start: first, thing });
  };
  /** Undefined if there is no name, since someone is about to type it. */
  const named = (i: number, kind: Thing["kind"]): Thing | undefined => {
    const { selector, name } = selectorAt(source, i);
    // An operator comes after "infix" or "prefix".
    const isName = source.type(name) === Op.ID || name > i;
    const token = source.tokens[name];
    const outer = owner ? `${owner.key}.` : "";
    return isName && token
      ? {
          key: kind === "external" ? `external ${selector}` : outer + selector,
          name: selector.replace("_prefix_", ""),
          ...{ nameStart: token.start, kind, owner },
        }
      : undefined;
  };

  let owner: Thing | undefined;
  /** Whether prototypes can follow, and whether bodies can. */
  let isList = false;
  let isCode = false;
  for (let i = 0; i < source.tokens.length; i++) {
    const type = source.type(i);
    const isClass = type === Op.CLASS;
    if (isClass || type === Op.BEHAVIOR) {
      owner = undefined;
      owner = named(i + 1, "class");
      add(i, owner);
      isList = isClass;
      isCode = !isClass;
    } else if (type === Op.METHOD || source.isNamedFunction(i)) {
      owner = type === Op.METHOD ? owner : undefined;
      add(i, named(i + 1, "routine") ?? owner);
      isCode = true;
    } else if ([Op.END_CLASS, Op.END_BEHAVIOR].includes(type)) {
      add(i, owner);
      isList = isCode = false;
    } else if (type === Op.END_FUNCTION && !owner) {
      isCode = false;
    } else if (isCode) {
      continue; // Such as the "var" of a function.
    } else if (type === Op.FUNCTIONS || ON_ONE_SIDE.has(type)) {
      owner = undefined;
      add(i, undefined);
      isList = type === Op.FUNCTIONS;
    } else if ([Op.FIELDS, Op.METHODS].includes(type)) {
      add(i, owner);
    } else if (isList) {
      const isExternal = type === Op.EXTERNAL;
      const first = isExternal ? i + 1 : i;
      const thing = named(first, isExternal ? "external" : "routine");
      const { name, end } = selectorAt(source, first);
      const isKeyword = source.type(name + 1) === Op.COLON;
      if (thing && source.type(name + (isKeyword ? 2 : 1)) === Op.L_PAREN) {
        add(i, thing);
        i = end - 1;
      }
    }
  }
  return parts;
}

/** The parts of an assembly file: the routines that it exports. */
export function partsOfAssembly({ exports }: LinkedUnit): Part[] {
  return [...exports]
    .map(([name, { source, start }]) => ({
      start: withComments(source.text, start, "!"),
      thing: {
        ...{ key: `external ${name}`, name, nameStart: start },
        ...{ kind: "external" as const, owner: undefined },
      },
    }))
    .sort((a, b) => a.start - b.start);
}

/** The start of the line of an offset, or of the comments right above it. */
function withComments(text: string, offset: number, mark: string): number {
  let start = text.lastIndexOf("\n", offset - 1) + 1;
  while (start > 0) {
    const above = text.lastIndexOf("\n", start - 2) + 1;
    if (!text.slice(above, start).trimStart().startsWith(mark)) {
      break;
    }
    start = above;
  }
  return start;
}

export function thingAt(
  parts: readonly Part[],
  offset: number
): Thing | undefined {
  return parts.filter(({ start }) => start <= offset).pop()?.thing;
}

/**
 * The thing at an offset that another file has as well, as it is in both: a
 * method, or else its class.
 */
export function onBothSides(
  parts: readonly Part[],
  offset: number,
  others: readonly Part[]
): { here: Thing; there: Thing } | undefined {
  for (let here = thingAt(parts, offset); here; here = here.owner) {
    const there = thingWith(others, here.key);
    if (there) {
      return { here, there };
    }
  }
  return undefined;
}

export function thingWith(
  parts: readonly Part[],
  key: string
): Thing | undefined {
  return parts.find(({ thing }) => thing?.key === key)?.thing;
}
