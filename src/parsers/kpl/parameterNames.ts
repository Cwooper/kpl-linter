import { Analysis, declarationOf } from "./analysis";
import { Argument, FunctionProto } from "./compiler/ast";
import { extractFileIndex } from "./compiler/lexer";
import { Op } from "./compiler/symbols";
import { fieldsOf } from "./program";
import { sourceTokens } from "./sourceTokens";

/** The name of a parameter, for the place where its value is written. */
export interface ParameterName {
  readonly offset: number;
  readonly name: string;
}

/** Values that do not say what they are for, unlike a name or a text. */
const PLAIN = new Set<Op>([
  ...[Op.INT_CONST, Op.DOUBLE_CONST, Op.CHAR_CONST],
  ...[Op.TRUE, Op.FALSE, Op.NULL_KEYWORD],
]);

/** The parameters for which a call in a file has a plain value. */
export function parameterNamesIn(
  analysis: Analysis,
  file: string
): ParameterName[] {
  const { state } = analysis;
  const text = analysis.source(file);
  const source = sourceTokens(analysis, file);
  const isPlain = new Set<number>();
  source.tokens.forEach(({ type }, i) => {
    const first = source.textAt(i - 1) === "-" ? i - 1 : i;
    const isWhole =
      [Op.L_PAREN, Op.COMMA].includes(source.type(first - 1)) &&
      [Op.R_PAREN, Op.COMMA].includes(source.type(i + 1));
    if (PLAIN.has(type) && isWhole) {
      isPlain.add(source.tokens[first].start);
    }
  });

  const names: ParameterName[] = [];
  for (const node of state.parsedNodes) {
    if (
      ![Op.CALL_EXPR, Op.SEND_EXPR, Op.THROW_STMT].includes(node.op) ||
      state.files[extractFileIndex(node.tokn)]?.name !== file
    ) {
      continue;
    }
    const { parmList } = (declarationOf(node, state) ??
      {}) as Partial<FunctionProto>;
    let { argList } = node as { argList?: Argument };
    for (const { name } of parmList ? fieldsOf(parmList) : []) {
      if (!argList) {
        break;
      }
      const { start } = argList.tokn;
      // Names such as "i" say nothing.
      if (name.length > 1 && isPlain.has(start)) {
        names.push({ offset: text?.offsetOf(start) ?? start, name });
      }
      argList = argList.next;
    }
  }
  return names;
}
