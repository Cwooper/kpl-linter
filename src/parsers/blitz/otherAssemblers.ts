import { FLOAT_REGISTERS, REGISTERS } from "./assembler/operations";

// What people write who know another assembler, or half remember this one.

/** What does the same, or almost, by its name in lowercase. */
export const OTHER_INSTRUCTIONS: ReadonlyMap<string, string> = new Map(
  Object.entries({
    load: "lw ld ldr lwz",
    loadb: "lb lbu ldrb",
    store: "sw st str stw",
    storeb: "sb strb",
    set: "li la lui lea",
    mov: "move movl movq mv cp",
    add: "addi addu addiu addl inc",
    sub: "subi subu subl dec",
    mul: "mult muli imul",
    div: "divu idiv",
    rem: "mod",
    and: "andi",
    or: "ori orr",
    xor: "xori eor",
    sll: "shl lsl slli",
    srl: "shr lsr srli",
    sra: "sar asr srai",
    cmp: "cmpl",
    btst: "test tst",
    jmp: "j b ba bra jump goto jr br",
    call: "jal jalr bsr",
    be: "beq bz beqz je jz",
    bne: "bnz bnez jne jnz",
    bl: "blt jl",
    ble: "jle",
    bg: "bgt jg",
    bge: "jge",
    syscall: "int trap svc",
  }).flatMap(([name, others]) =>
    others.split(" ").map((other): [string, string] => [other, name])
  )
);

const BYTES = "Use '.ascii'; it adds no '\\0', so write that at the end";

/** What to write instead, by the directive in lowercase. */
export const OTHER_DIRECTIVES: ReadonlyMap<string, string> = new Map([
  [".globl", "Use '.export' for a name that other files use"],
  [".global", "Use '.export' for a name that other files use"],
  [".extern", "Use '.import' for a name from another file"],
  [".asciiz", BYTES],
  [".asciz", BYTES],
  [".string", BYTES],
  [".space", "Use '.skip' to leave out a number of bytes"],
  [".zero", "Use '.skip' to leave out a number of bytes"],
  [".long", "Use '.word' for a 32-bit value"],
  [".int", "Use '.word' for a 32-bit value"],
  [".float", "Use '.double' for a floating-point number"],
  [".section", "The segments are '.text', '.data', and '.bss'"],
  [".rodata", "Data that never changes can go into '.text'"],
  [".code", "Instructions go into the '.text' segment"],
  [".equ", "A constant is defined as in 'SIZE = 100'"],
  [".set", "A constant is defined as in 'SIZE = 100'"],
  [".balign", "Use '.align'; it goes to a multiple of 4 bytes"],
  [".p2align", "Use '.align'; it goes to a multiple of 4 bytes"],
]);

const OTHER_REGISTERS = new Map([
  ["sp", "The stack pointer is 'r15'"],
  ["fp", "KPL code has its frame pointer in 'r14'"],
  ["zero", "The register that is always 0 is 'r0'"],
]);

/** For a name that looks like a register, but is none. */
export function registerHint(name: string): string | undefined {
  const lowercase = name.toLowerCase();
  if ([...REGISTERS, ...FLOAT_REGISTERS].includes(lowercase)) {
    return `Did you mean the register '${lowercase}'?`;
  } else if (/^[rf]\d+$/.test(lowercase)) {
    return "The registers are r0 to r15 and f0 to f15";
  }
  return OTHER_REGISTERS.get(lowercase);
}
