/** The functions of the language itself, which no file declares. */
export const BUILT_IN_FUNCTIONS: ReadonlyMap<
  string,
  { readonly parameter?: string; readonly returns: string; text: string }
> = new Map([
  [
    "intToChar",
    {
      parameter: "i: int",
      returns: "char",
      text: "The character with this code; only the lowest 8 bits count.",
    },
  ],
  [
    "charToInt",
    {
      parameter: "c: char",
      returns: "int",
      text: "The code of a character. The compiler does this by itself where an int is needed.",
    },
  ],
  [
    "intToDouble",
    {
      parameter: "i: int",
      returns: "double",
      text: "The same number as a double. The compiler does this by itself where a double is needed.",
    },
  ],
  [
    "doubleToInt",
    {
      parameter: "d: double",
      returns: "int",
      text: "The number without its fraction: -4.9 becomes -4.",
    },
  ],
  [
    "ptrToBool",
    {
      parameter: "p: ptr to anyType",
      returns: "bool",
      text: "Whether a pointer is not null. The compiler does this by itself where a bool is needed.",
    },
  ],
  ["posInf", { returns: "double", text: "Positive infinity." }],
  ["negInf", { returns: "double", text: "Negative infinity." }],
  ["negZero", { returns: "double", text: "-0.0, which is not 0.0." }],
]);

export function builtInSignature(name: string): string | undefined {
  const { parameter = "", returns } = BUILT_IN_FUNCTIONS.get(name) ?? {};
  return returns && `${name} (${parameter}) returns ${returns}`;
}
