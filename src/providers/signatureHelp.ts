import * as vscode from "vscode";
import { SignatureHelp } from "../parsers/shared/signature";
import { asMarkdown } from "./hoverText";

export function toSignatureHelp(
  help: SignatureHelp | undefined
): vscode.SignatureHelp | undefined {
  if (!help) {
    return undefined;
  }
  const result = new vscode.SignatureHelp();
  result.signatures = help.signatures.map(
    ({ label, parameters, active, text }) => {
      const signature = new vscode.SignatureInformation(
        label,
        new vscode.MarkdownString(asMarkdown(text))
      );
      signature.parameters = parameters.map(
        (parameter) =>
          new vscode.ParameterInformation(
            [parameter.start, parameter.end],
            parameter.text || undefined
          )
      );
      // Past the last one, the editor marks none.
      signature.activeParameter = active ?? parameters.length;
      return signature;
    }
  );
  result.activeSignature = help.best;
  result.activeParameter = result.signatures[help.best].activeParameter ?? 0;
  return result;
}
