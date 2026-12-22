import { FLOAT_REGISTERS, REGISTERS } from "./assembler/operations";

// What people write who know another assembler, or half remember this one.

/** What does the same, or almost, by its name in lowercase. */
export const OTHER_INSTRUCTIONS: ReadonlyMap<string, string> = new Map(
  Object.entries({
    load: "lw ld ldr lwz",
    loadb: "lb lbu ldrb",
    store: "sw st str stw",
    storeb: "sb strb",
    set: "li la",
    sethi: "lui",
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
    btst: "test tst",
    jmp: "j b ba bra jump goto jr br",
    call: "jal jalr bsr bal",
    ret: "return rts",
    reti: "iret eret rti mret sret uret",
    be: "beq bz beqz je jz",
    bne: "bnz bnez jne jnz",
    bl: "blt jl",
    ble: "jle",
    bg: "bgt jg",
    bge: "jge",
    bns: "bmi js",
    bnc: "bpl jns",
    syscall: "int trap svc",
    cleari: "cli",
    seti: "sti",
    wait: "hlt wfi",
    debug: "halt break brk bkpt ebreak",
  }).flatMap(([name, others]) =>
    others.split(" ").map((other): [string, string] => [other, name])
  )
);

/** Not misspelled, but instructions of others that do something else. */
export const NOT_HERE: ReadonlySet<string> = new Set(
  (
    "slt slti sltu seq sne sge sgt nor nand ror rol bcs bcc bls bhs jbe " +
    "bgeu bleu bfc bics bsf btc cset sbc seh sete setg setz sta swl " +
    "fmov vmov ecall pusha popa"
  ).split(" ")
);

const BYTES = "Use '.ascii'; it adds no '\\0', so write that at the end";

const ALIGN = "Use only '.align'; it goes to a multiple of 4 bytes";
const HALF = "There are only '.byte', for 8 bits, and '.word', for 32 bits";
const CONSTANT = "A constant is defined as in 'SIZE = 100'";
const READ_ONLY = "Data that never changes can go into '.text'";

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
  [".4byte", "Use '.word' for a 32-bit value"],
  [".half", HALF],
  [".hword", HALF],
  [".short", HALF],
  [".2byte", HALF],
  [".dword", HALF],
  [".quad", HALF],
  [".float", "Use '.double' for a floating-point number"],
  [".section", "The segments are '.text', '.data', and '.bss'"],
  [".rodata", READ_ONLY],
  [".rdata", READ_ONLY],
  [".code", "Instructions go into the '.text' segment"],
  [".equ", CONSTANT],
  [".eqv", CONSTANT],
  [".set", CONSTANT],
  [".balign", ALIGN],
  [".p2align", ALIGN],
]);

const OTHER_REGISTERS = new Map([
  ["sp", "The stack pointer is 'r15'"],
  ["fp", "KPL code has its frame pointer in 'r14'"],
  ["zero", "The register that is always 0 is 'r0'"],
]);

/** For a name that looks like a register, but is none. */
export function registerMeant(
  name: string
): { kind: "register" | "floatRegister"; hint: string } | undefined {
  const lowercase = name.toLowerCase();
  const isKnown = [...REGISTERS, ...FLOAT_REGISTERS].includes(lowercase);
  const hint = isKnown
    ? `Did you mean the register '${lowercase}'?`
    : /^[rf]\d+$/.test(lowercase)
    ? "The registers are r0 to r15 and f0 to f15"
    : OTHER_REGISTERS.get(lowercase);
  const kind = /^f\d/.test(lowercase) ? "floatRegister" : "register";
  return hint ? { kind, hint } : undefined;
}
