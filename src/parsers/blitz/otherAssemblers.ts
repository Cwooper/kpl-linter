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

/** What to say about a directive, and its name here if it has one. */
interface OtherDirective {
  readonly hint: string;
  readonly name?: string;
}

const BYTES = {
  hint: "Use '.ascii'; it adds no '\\0', so write that at the end",
  name: ".ascii",
};
const EXPORT = {
  hint: "Use '.export' for a name that other files use",
  name: ".export",
};
const SKIP = {
  hint: "Use '.skip' to leave out a number of bytes",
  name: ".skip",
};
const WORD = { hint: "Use '.word' for a 32-bit value", name: ".word" };
const ALIGN = {
  hint: "Use only '.align'; it goes to a multiple of 4 bytes",
  name: ".align",
};
const HALF = {
  hint: "There are only '.byte', for 8 bits, and '.word', for 32 bits",
};
const CONSTANT = { hint: "A constant is defined as in 'SIZE = 100'" };
const READ_ONLY = { hint: "Data that never changes can go into '.text'" };

/** What to write instead, by the directive in lowercase. */
export const OTHER_DIRECTIVES: ReadonlyMap<string, OtherDirective> = new Map(
  Object.entries({
    ".globl": EXPORT,
    ".global": EXPORT,
    ".extern": {
      hint: "Use '.import' for a name from another file",
      name: ".import",
    },
    ".asciiz": BYTES,
    ".asciz": BYTES,
    ".string": BYTES,
    ".space": SKIP,
    ".zero": SKIP,
    ".long": WORD,
    ".int": WORD,
    ".4byte": WORD,
    ".half": HALF,
    ".hword": HALF,
    ".short": HALF,
    ".2byte": HALF,
    ".dword": HALF,
    ".quad": HALF,
    ".float": {
      hint: "Use '.double' for a floating-point number",
      name: ".double",
    },
    ".section": { hint: "The segments are '.text', '.data', and '.bss'" },
    ".rodata": READ_ONLY,
    ".rdata": READ_ONLY,
    ".code": {
      hint: "Instructions go into the '.text' segment",
      name: ".text",
    },
    ".equ": CONSTANT,
    ".eqv": CONSTANT,
    ".set": CONSTANT,
    ".balign": ALIGN,
    ".p2align": ALIGN,
  })
);

const OTHER_REGISTERS = new Map([
  ["sp", { name: "r15", hint: "The stack pointer is 'r15'" }],
  ["fp", { name: "r14", hint: "KPL code has its frame pointer in 'r14'" }],
  ["zero", { name: "r0", hint: "The register that is always 0 is 'r0'" }],
]);

export interface RegisterMeant {
  readonly kind: "register" | "floatRegister";
  readonly hint: string;
  /** Undefined if there is no such register. */
  readonly name?: string;
}

/** For a name that looks like a register, but is none. */
export function registerMeant(name: string): RegisterMeant | undefined {
  const lowercase = name.toLowerCase();
  const kind = /^f\d/.test(lowercase) ? "floatRegister" : "register";
  if ([...REGISTERS, ...FLOAT_REGISTERS].includes(lowercase)) {
    const hint = `Did you mean the register '${lowercase}'?`;
    return { kind, hint, name: lowercase };
  } else if (/^[rf]\d+$/.test(lowercase)) {
    return { kind, hint: "The registers are r0 to r15 and f0 to f15" };
  }
  const other = OTHER_REGISTERS.get(lowercase);
  return other && { kind, ...other };
}
