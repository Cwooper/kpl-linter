// Ported from asm.c, the BLITZ Assembler.
//
// Copyright 2000-2007, Harry H. Porter III
//
// This file may be freely copied, modified and compiled, on the sole
// condition that if you modify it...
//   (1) Your name and the date of modification is added to this comment
//       under "Modifications by", and
//   (2) Your name and the date of modification is added to the printHelp()
//       routine under "Modifications by".
//
// Original Author:
//   11/12/00 - Harry H. Porter III
//
// Modifications by:
//   03/15/06 - Harry H. Porter III
//   04/25/07 - Harry H. Porter III - Support for little endian added
//   12/22/26 - Cooper Morgan - Ported to TypeScript for the kpl-linter extension

/**
 * The operands that go together, as the assembler's own messages write them:
 * "data16" is an expression that has to fit into 16 bits.  An empty form is an
 * op-code without operands.
 */
export const FORMS = {
  none: [""],
  arithmetic: ["Ra,Rb,Rc", "Ra,data16,Rc"],
  load: ["[Ra],Rc", "[Ra+Rb],Rc", "[Ra+data16],Rc"],
  store: ["Rc,[Ra]", "Rc,[Ra+Rb]", "Rc,[Ra+data16]"],
  setHalf: ["data16,Rc"],
  jump: ["data24", "Ra", "Ra+Rc"],
  push: ["Rc", "Rc,[--Ra]"],
  pop: ["Rc", "[Ra++],Rc"],
  pageTable: ["Rc"],
  testAndSet: ["[Ra],Rc"],
  readUser: ["Rc,Ra", "Rc,[Ra]", "Rc,[Ra+data16]"],
  writeUser: ["Ra,Rc", "[Ra],Rc", "[Ra+data16],Rc"],
  syscall: ["data16", "Rc", "Rc+data16"],
  set: ["data32,Rc"],
  move: ["Ra,Rc", "data16,Rc"],
  compare: ["Ra,Rb", "Ra,data16"],
  negate: ["Rc", "Rb,Rc"],
  not: ["Rc", "Ra,Rc"],
  clear: ["Rc"],
  testBits: ["Ra,Rb", "data16,Rb"],
  changeBits: ["Rb,Rc", "data16,Rc"],
  loadAddress: ["data16,Rc"],
  floatToInt: ["Fa,Rc"],
  intToFloat: ["Ra,Fc"],
  floatArithmetic: ["Fa,Fb,Fc"],
  floatPair: ["Fa,Fc"],
  loadFloat: ["[Ra],Fc", "[Ra+Rb],Fc", "[Ra+data16],Fc"],
  storeFloat: ["Fc,[Ra]", "Fc,[Ra+Rb]", "Fc,[Ra+data16]"],
  string: ["string"],
  expression: ["expression"],
  floatConstant: ["constant"],
  symbol: ["symbol"],
} as const;

export type Shape = keyof typeof FORMS;

export interface Operation {
  readonly name: string;
  /** A synthetic instruction stands for one or two real ones. */
  readonly kind: "instruction" | "synthetic" | "directive";
  /** Its operands; see "FORMS". */
  readonly shape: Shape;
  /** One sentence, with the names of the operands as in the forms. */
  readonly description: string;
}

type Row = readonly [name: string, shape: Shape, description: string];

const SYSTEM_ONLY = "Only allowed in system mode.";

// Unlike the names and shapes, the descriptions are not from asm.c.  They say
// what the instructions do in the emulator, blitz.c.
const INSTRUCTIONS: readonly Row[] = [
  ["add", "arithmetic", "Adds the second operand to Ra, into Rc."],
  ["sub", "arithmetic", "Subtracts the second operand from Ra, into Rc."],
  ["mul", "arithmetic", "Multiplies Ra by the second operand, into Rc."],
  ["div", "arithmetic", "Divides Ra by the second operand, into Rc."],
  [
    "rem",
    "arithmetic",
    "The remainder of Ra divided by the second operand, into Rc.",
  ],
  ["sll", "arithmetic", "Shifts Ra left by the second operand, into Rc."],
  [
    "srl",
    "arithmetic",
    "Shifts Ra right by the second operand, filling with zeros, into Rc.",
  ],
  [
    "sra",
    "arithmetic",
    "Shifts Ra right by the second operand, filling with the sign bit, into Rc.",
  ],
  ["or", "arithmetic", "Bitwise OR of Ra and the second operand, into Rc."],
  ["and", "arithmetic", "Bitwise AND of Ra and the second operand, into Rc."],
  [
    "andn",
    "arithmetic",
    "Bitwise AND of Ra and the complement of the second operand, into Rc.",
  ],
  [
    "xor",
    "arithmetic",
    "Bitwise exclusive OR of Ra and the second operand, into Rc.",
  ],

  ["load", "load", "Loads a word from memory into Rc."],
  [
    "loadb",
    "load",
    "Loads a byte from memory into Rc; the other bits become 0.",
  ],
  [
    "loadv",
    "load",
    `Loads a word into Rc from an address that is mapped by the page table, even if paging is off. ${SYSTEM_ONLY}`,
  ],
  [
    "loadbv",
    "load",
    `Loads a byte into Rc from an address that is mapped by the page table, even if paging is off. ${SYSTEM_ONLY}`,
  ],
  ["store", "store", "Stores the word in Rc into memory."],
  ["storeb", "store", "Stores the low byte of Rc into memory."],
  [
    "storev",
    "store",
    `Stores the word in Rc at an address that is mapped by the page table, even if paging is off. ${SYSTEM_ONLY}`,
  ],
  [
    "storebv",
    "store",
    `Stores the low byte of Rc at an address that is mapped by the page table, even if paging is off. ${SYSTEM_ONLY}`,
  ],
  [
    "push",
    "push",
    "Subtracts 4 from Ra, then stores Rc there. Without Ra it uses r15, the stack pointer.",
  ],
  [
    "pop",
    "pop",
    "Loads Rc from where Ra points, then adds 4 to Ra. Without Ra it uses r15, the stack pointer.",
  ],
  [
    "tset",
    "testAndSet",
    "Loads the word at Ra into Rc and sets it to 1 in memory, as one step.",
  ],
  [
    "ldaddr",
    "loadAddress",
    "Puts the address of a label near the instruction into Rc.",
  ],
  [
    "sethi",
    "setHalf",
    "Puts the upper 16 bits of a 32-bit value into the upper half of Rc.",
  ],
  [
    "setlo",
    "setHalf",
    "Puts the lower 16 bits of a value into the lower half of Rc.",
  ],

  ["call", "jump", "Pushes the address of the next instruction, then jumps."],
  ["ret", "none", "Returns from a call: pops an address and jumps to it."],
  ["jmp", "jump", "Jumps."],
  ["be", "jump", "Branches if equal (Z is 1)."],
  ["bne", "jump", "Branches if not equal (Z is 0)."],
  ["bl", "jump", "Branches if less."],
  ["ble", "jump", "Branches if less or equal."],
  ["bg", "jump", "Branches if greater."],
  ["bge", "jump", "Branches if greater or equal."],
  ["bvs", "jump", "Branches if there was an overflow (V is 1)."],
  ["bvc", "jump", "Branches if there was no overflow (V is 0)."],
  ["bns", "jump", "Branches if the result was negative (N is 1)."],
  ["bnc", "jump", "Branches if the result was not negative (N is 0)."],
  ["bss", "jump", "Branches if in system mode (S is 1)."],
  ["bsc", "jump", "Branches if in user mode (S is 0)."],
  ["bis", "jump", "Branches if interrupts are enabled (I is 1)."],
  ["bic", "jump", "Branches if interrupts are disabled (I is 0)."],
  ["bps", "jump", "Branches if paging is on (P is 1)."],
  ["bpc", "jump", "Branches if paging is off (P is 0)."],

  [
    "syscall",
    "syscall",
    "Traps into the kernel; the operand is the number of the system call.",
  ],
  [
    "reti",
    "none",
    `Returns from an interrupt handler: restores the status register and the program counter. ${SYSTEM_ONLY}`,
  ],
  ["cleari", "none", `Disables interrupts. ${SYSTEM_ONLY}`],
  ["seti", "none", `Enables interrupts. ${SYSTEM_ONLY}`],
  ["clearp", "none", `Turns paging off. ${SYSTEM_ONLY}`],
  ["setp", "none", `Turns paging on. ${SYSTEM_ONLY}`],
  ["clears", "none", `Switches to user mode. ${SYSTEM_ONLY}`],
  ["wait", "none", `Enables interrupts and waits for one. ${SYSTEM_ONLY}`],
  ["nop", "none", "Does nothing, but the emulator stops at it with a warning."],
  ["debug", "none", "Stops the emulator, which can then go on from here."],
  [
    "debug2",
    "none",
    "Has the emulator do a special function, such as printing; r1 says which.",
  ],
  [
    "readu",
    "readUser",
    `Copies the user register Rc to the system register Ra, or to memory. ${SYSTEM_ONLY}`,
  ],
  [
    "writeu",
    "writeUser",
    `Copies the system register Ra, or a word from memory, to the user register Rc. ${SYSTEM_ONLY}`,
  ],
  [
    "ldptbr",
    "pageTable",
    `Loads the page table base register from Rc. ${SYSTEM_ONLY}`,
  ],
  [
    "ldptlr",
    "pageTable",
    `Loads the page table length register from Rc. ${SYSTEM_ONLY}`,
  ],

  [
    "ftoi",
    "floatToInt",
    "Converts the floating point number in Fa to an integer, into Rc.",
  ],
  [
    "itof",
    "intToFloat",
    "Converts the integer in Ra to a floating point number, into Fc.",
  ],
  ["fadd", "floatArithmetic", "Adds Fb to Fa, into Fc."],
  ["fsub", "floatArithmetic", "Subtracts Fb from Fa, into Fc."],
  ["fmul", "floatArithmetic", "Multiplies Fa by Fb, into Fc."],
  ["fdiv", "floatArithmetic", "Divides Fa by Fb, into Fc."],
  ["fcmp", "floatPair", "Compares Fa with Fc, for the branch instructions."],
  ["fsqrt", "floatPair", "The square root of Fa, into Fc."],
  ["fneg", "floatPair", "Negates Fa, into Fc."],
  ["fabs", "floatPair", "The absolute value of Fa, into Fc."],
  [
    "fload",
    "loadFloat",
    "Loads a floating point number (8 bytes) from memory into Fc.",
  ],
  [
    "fstore",
    "storeFloat",
    "Stores the floating point number in Fc (8 bytes) into memory.",
  ],
];

const SYNTHETIC: readonly Row[] = [
  ["mov", "move", "Copies a register or a 16-bit value into Rc."],
  [
    "set",
    "set",
    "Puts a 32-bit value or an address into Rc; it becomes sethi and setlo.",
  ],
  [
    "cmp",
    "compare",
    "Compares Ra with the second operand, for the branch instructions.",
  ],
  ["neg", "negate", "Negates Rb, or Rc itself, into Rc."],
  ["not", "not", "Inverts each bit of Ra, or of Rc itself, into Rc."],
  ["clr", "clear", "Sets Rc to 0."],
  [
    "btst",
    "testBits",
    "Tests bits of the last register: the result is zero (Z is 1) if none of the bits in the first operand are set.",
  ],
  [
    "bset",
    "changeBits",
    "Sets the bits of Rc that are set in the first operand.",
  ],
  [
    "bclr",
    "changeBits",
    "Clears the bits of Rc that are set in the first operand.",
  ],
  [
    "btog",
    "changeBits",
    "Inverts the bits of Rc that are set in the first operand.",
  ],
];

const DIRECTIVES: readonly Row[] = [
  [
    ".text",
    "none",
    "What follows goes into the text segment: instructions and read-only data.",
  ],
  [
    ".data",
    "none",
    "What follows goes into the data segment, which the program can change.",
  ],
  [
    ".bss",
    "none",
    "What follows goes into the bss segment, which starts out as zeros; only .skip and .align are allowed in it.",
  ],
  [".ascii", "string", "The bytes of a string, without a \\0 at the end."],
  [".byte", "expression", "One byte: the low 8 bits of the value."],
  [".word", "expression", "A 32-bit word."],
  [
    ".double",
    "floatConstant",
    "A floating point number of 8 bytes, such as 1.2 or -3.4e-21.",
  ],
  [
    ".export",
    "symbol",
    "Lets other files use a symbol that this file defines.",
  ],
  [".import", "symbol", "Uses a symbol that another file defines and exports."],
  [
    ".align",
    "none",
    "Skips up to 3 bytes, to an address that is a multiple of 4.",
  ],
  [".skip", "expression", "Skips a number of bytes."],
];

const TABLES = [
  ["instruction", INSTRUCTIONS],
  ["synthetic", SYNTHETIC],
  ["directive", DIRECTIVES],
] as const;

/** Every op-code by its name; those of directives start with a period. */
export const OPERATIONS: ReadonlyMap<string, Operation> = new Map(
  TABLES.flatMap(([kind, rows]) =>
    rows.map(([name, shape, description]) => [
      name,
      { name, kind, shape, description },
    ])
  )
);

const numbered = (letter: string) =>
  Array.from({ length: 16 }, (_, i) => `${letter}${i}`);

export const REGISTERS: readonly string[] = numbered("r");
export const FLOAT_REGISTERS: readonly string[] = numbered("f");
