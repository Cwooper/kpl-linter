import { expand, variablesOf } from "../kpl/buildOptions";

/** One target with what it is made from, and how. */
export interface Rule {
  readonly target: string;
  readonly prerequisites: readonly string[];
  /** As words, such as ["asm", "Switch.s"]. */
  readonly commands: string[][];
}

/**
 * The rules of a makefile, as far as they can be read without running make.
 * What only make can tell still has a "$" in it.
 */
export function rulesOf(makefile: string): Rule[] {
  const text = makefile.replace(/\\\r?\n/g, " ");
  const variables = variablesOf(text);
  const rules: Rule[] = [];
  let current: Rule[] = [];
  for (const line of text.split(/\r?\n/)) {
    if (/^\t/.test(line)) {
      for (const { target, prerequisites, commands } of current) {
        const command = line
          .replace(/\$@/g, () => target)
          .replace(/\$</g, () => prerequisites[0] ?? "")
          .replace(/\$[\^+]/g, () => prerequisites.join(" "));
        commands.push(...commandsIn(expand(command, variables)));
      }
      continue;
    }
    const [, targets, prerequisites] =
      /^([^#=:]+)::?(?!=)([^#=;]*)(?:#.*)?$/.exec(expand(line, variables)) ??
      [];
    if (targets !== undefined) {
      current = wordsOf(targets).map((target) => ({
        target,
        prerequisites: wordsOf(prerequisites),
        commands: [],
      }));
      rules.push(...current);
    } else if (/^[^#\s]/.test(line)) {
      current = [];
    }
  }
  return rules;
}

function commandsIn(line: string): string[][] {
  return line
    .replace(/\s#.*/, "")
    .split(/[;&|]+/)
    .map((command) => wordsOf(command.replace(/^\s*[-@+]+/, "")))
    .filter((words) => words.length > 0);
}

function wordsOf(text: string): string[] {
  return text.trim().split(/\s+/).filter(Boolean);
}

/** Whether a makefile runs the compiler, the assembler, or the linker. */
export function isForBlitz(makefile: string): boolean {
  return rulesOf(makefile).some(({ commands }) =>
    commands.some(([program]) => /^(kpl|asm|lddd)$/.test(program))
  );
}
