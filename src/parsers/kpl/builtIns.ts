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
      text: "The character with this code.  Only the lowest 8 bits are used.",
    },
  ],
  [
    "charToInt",
    {
      parameter: "c: char",
      returns: "int",
      text: "The code of a character, from -128 to 127.  KPL does this by itself where an 'int' is needed.",
    },
  ],
  [
    "intToDouble",
    {
      parameter: "i: int",
      returns: "double",
      text: "The same number as a 'double'.  KPL does this by itself where one is needed.",
    },
  ],
  [
    "doubleToInt",
    {
      parameter: "d: double",
      returns: "int",
      text: "Leaves out what is behind the decimal point: 4.9 gives 4, and -4.9 gives -4.",
    },
  ],
  [
    "ptrToBool",
    {
      parameter: "p: ptr to anyType",
      returns: "bool",
      text: "Is false for 'null' and true for any other pointer.  KPL does this by itself where a 'bool' is needed.",
    },
  ],
  ["posInf", { returns: "double", text: "Positive infinity, as a 'double'." }],
  ["negInf", { returns: "double", text: "Negative infinity, as a 'double'." }],
  [
    "negZero",
    {
      returns: "double",
      text: "The 'double' -0.0, whose bits differ from those of 0.0.",
    },
  ],
]);

export function builtInSignature(name: string): string | undefined {
  const { parameter = "", returns } = BUILT_IN_FUNCTIONS.get(name) ?? {};
  return returns && `${name} (${parameter}) returns ${returns}`;
}
