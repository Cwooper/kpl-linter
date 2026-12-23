// src/providers/kplCompletionProvider.ts
import * as path from "path";
import * as vscode from "vscode";
import {
  BLOCK_STATEMENTS,
  SPECIAL_STATEMENTS,
  PRIMITIVE_TYPES,
  SPECIAL_TYPES,
} from "../constants/kplStatements";
import { BUILT_IN_FUNCTIONS, builtInSignature } from "../parsers/kpl/builtIns";
import { FunctionProto } from "../parsers/kpl/compiler/ast";
import { keywords } from "../parsers/kpl/compiler/lexer";
import { Op } from "../parsers/kpl/compiler/symbols";
import { completionsAt, Message } from "../parsers/kpl/completion";
import type { MissingRoutine } from "../parsers/kpl/missing";
import {
  UndeclaredRoutine,
  undeclaredRoutines,
} from "../parsers/linker/offers";
import { Named, signatureOf } from "../parsers/kpl/program";
import type { LinkService } from "./linkService";
import { KplLanguageService } from "./kplLanguageService";

const COMPLETION_KINDS = new Map<Op, vscode.CompletionItemKind>([
  [Op.CLASS_DEF, vscode.CompletionItemKind.Class],
  [Op.INTERFACE, vscode.CompletionItemKind.Interface],
  [Op.TYPE_DEF, vscode.CompletionItemKind.Struct],
  [Op.TYPE_PARM, vscode.CompletionItemKind.TypeParameter],
  [Op.CLASS_FIELD, vscode.CompletionItemKind.Field],
  [Op.RECORD_FIELD, vscode.CompletionItemKind.Field],
  [Op.METHOD_PROTO, vscode.CompletionItemKind.Method],
  [Op.FUNCTION_PROTO, vscode.CompletionItemKind.Function],
  [Op.CONST_DECL, vscode.CompletionItemKind.Constant],
  [Op.ERROR_DECL, vscode.CompletionItemKind.Event],
]);

/** What a type can start with, besides a name. */
const TYPE_KEYWORDS = ["ptr", "array", "record", "function"];

/** Inserts a snippet, and shows the parameter hints if it has arguments. */
function addArguments(item: vscode.CompletionItem, snippet: string): void {
  item.insertText = new vscode.SnippetString(snippet);
  if (snippet.includes("$")) {
    item.command = {
      title: "Show the parameters",
      command: "editor.action.triggerParameterHints",
    };
  }
}

export class KPLCompletionProvider implements vscode.CompletionItemProvider {
  constructor(
    private readonly service: KplLanguageService,
    private readonly links: LinkService
  ) {}

  provideCompletionItems(
    document: vscode.TextDocument,
    position: vscode.Position,
    _token: vscode.CancellationToken,
    { triggerCharacter }: vscode.CompletionContext
  ): vscode.CompletionItem[] {
    const items: vscode.CompletionItem[] = [];
    const analysis = this.service.analysisOf(document);
    // A period is also part of a number, a comment, and the text of a C header.
    const isAfterPeriod = triggerCharacter === ".";
    const code = document
      .getText()
      // Nothing can be completed in a comment that has no end, so it stays.
      .replace(/--.*|\/\*[^]*?(\*\/|$)/g, (all, end) => (end === "" ? all : ""))
      .trim();
    if (!isAfterPeriod && /^\w*$/.test(code)) {
      return [this.skeletonCompletion(document)];
    }
    if (!analysis) {
      if (isAfterPeriod) {
        return items;
      }
      this.addBlockCompletions(items);
      this.addTypeCompletions(items, false);
      this.addSpecialStatementCompletions(items);
      this.addOtherKeywords(items);
      return items;
    }

    const file = path.basename(document.uri.fsPath);
    const completion = completionsAt(
      analysis,
      file,
      document.offsetAt(position)
    );
    const { context, names, words } = completion;
    const { localCount = names.length } = completion;
    if (isAfterPeriod && context !== "member") {
      return items;
    }
    const { line, character } = position;
    const { text } = document.lineAt(position);
    const rest = text.slice(character);
    const isCalled = !completion.takesFunction && !/^\w*\s*\(/.test(rest);
    // "x.at: i" is not KPL, but the period is where people look for methods.
    const period = text.slice(0, character).search(/\.\s*\w*$/);
    const replaced =
      context === "member" && period >= 0
        ? new vscode.Range(line, period, line, period + 1)
        : undefined;
    const named = names.map((name) => this.nameCompletion(name, isCalled));
    for (const item of named.slice(localCount)) {
      item.sortText = `0b-${item.label as string}`;
    }
    items.push(
      ...completion.missing.map((routine) => this.missingCompletion(routine)),
      ...named,
      ...completion.messages.map((message) =>
        this.messageCompletion(message, /^\w*\s*:/.test(rest), replaced)
      )
    );
    if (context === "package") {
      for (const name of this.service.packagesNextTo(document)) {
        items.push(
          new vscode.CompletionItem(name, vscode.CompletionItemKind.Module)
        );
      }
    } else if (context === "external") {
      const { units } = this.links.neighborsOf(document);
      const hasParameters = /^\w*\s*\(/.test(rest);
      items.push(
        ...undeclaredRoutines(
          units,
          document.uri.fsPath,
          document.offsetAt(position)
        ).map((routine) => this.routineCompletion(routine, hasParameters))
      );
    } else if (context === "type") {
      this.addTypeCompletions(items, true);
      this.addOtherKeywords(items, TYPE_KEYWORDS);
    } else if (context === "any") {
      const others: vscode.CompletionItem[] = [];
      if (isCalled) {
        this.addBuiltInFunctions(others);
      }
      this.addBlockCompletions(others);
      this.addTypeCompletions(others, false);
      this.addSpecialStatementCompletions(others);
      this.addOtherKeywords(others);
      for (const item of others) {
        if (item.label === words?.missingEnd) {
          item.sortText = "0";
        }
      }
      items.push(
        ...others.filter(({ label }) => words?.allows(label as string) ?? true)
      );
    }
    return items;
  }

  /** All that a new file needs, with the name that it has to have. */
  private skeletonCompletion(
    document: vscode.TextDocument
  ): vscode.CompletionItem {
    const { name, ext } = path.parse(document.uri.fsPath);
    const word = ext === ".h" ? "header" : "code";
    const end = ext === ".h" ? "endHeader" : "endCode";
    const uses =
      ext === ".h" && this.service.packagesNextTo(document).includes("System")
        ? "\tuses System\n\n"
        : "";
    const packageName = /^\w+$/.test(name) ? name : "${1:Name}";
    const item = new vscode.CompletionItem(
      word,
      vscode.CompletionItemKind.Snippet
    );
    item.insertText = new vscode.SnippetString(
      `${word} ${packageName}\n\n${uses}\t$0\n\n${end}\n`
    );
    item.detail = `${word} ${/^\w+$/.test(name) ? name : "Name"} ... ${end}`;
    return item;
  }

  private nameCompletion(
    { name, node }: Named,
    isCalled: boolean
  ): vscode.CompletionItem {
    const item = new vscode.CompletionItem(
      name,
      COMPLETION_KINDS.get(node.op) ?? vscode.CompletionItemKind.Variable
    );
    item.detail = signatureOf(node);
    // Names from the program come before keywords and snippets.
    item.sortText = `0-${name}`;
    if (
      isCalled &&
      [Op.FUNCTION_PROTO, Op.METHOD_PROTO, Op.ERROR_DECL].includes(node.op)
    ) {
      const { parmList } = node as FunctionProto;
      addArguments(item, parmList ? `${name} ($1)` : `${name} ()`);
    }
    return item;
  }

  private messageCompletion(
    { node, parts }: Message,
    hasArguments: boolean,
    period: vscode.Range | undefined
  ): vscode.CompletionItem {
    const label = parts.map(({ word }) => `${word}:`).join("");
    const item = new vscode.CompletionItem(
      label,
      vscode.CompletionItemKind.Method
    );
    item.detail = signatureOf(node);
    item.sortText = `0-${label}`;
    if (period) {
      item.additionalTextEdits = [vscode.TextEdit.replace(period, " ")];
    }
    if (hasArguments) {
      item.insertText = parts[0].word;
    } else {
      const words = parts.map(
        ({ word, parameter }, i) => `${word}: \${${i + 1}:${parameter}}`
      );
      addArguments(item, words.join(" "));
    }
    return item;
  }

  /** The whole head of a function or method, and its end. */
  private missingCompletion({
    node,
    keyword,
    head,
    end,
  }: MissingRoutine): vscode.CompletionItem {
    const item = new vscode.CompletionItem(
      keyword + head,
      COMPLETION_KINDS.get(node.op)
    );
    item.detail = end ? "Declared, but not written yet" : "Not declared yet";
    item.sortText = `0- ${head}`;
    const text = (keyword + head).replace(/[\\$}]/g, "\\$&");
    item.insertText = new vscode.SnippetString(
      end ? `${text}\n\t$0\n${end}` : text
    );
    return item;
  }

  private routineCompletion(
    { name, parameters, file, comment }: UndeclaredRoutine,
    hasParameters: boolean
  ): vscode.CompletionItem {
    const item = new vscode.CompletionItem(
      name,
      vscode.CompletionItemKind.Function
    );
    item.detail = `Exported by ${file}, and not declared yet`;
    item.documentation = comment;
    if (!hasParameters) {
      item.insertText = parameters
        ? `${name} ${parameters}`
        : new vscode.SnippetString(`${name} ($1)`);
    }
    return item;
  }

  private addBuiltInFunctions(items: vscode.CompletionItem[]): void {
    for (const [name, { parameter, text }] of BUILT_IN_FUNCTIONS) {
      const item = new vscode.CompletionItem(
        name,
        vscode.CompletionItemKind.Function
      );
      item.detail = builtInSignature(name);
      item.documentation = text;
      item.sortText = `2-${name}`;
      addArguments(item, parameter ? `${name} ($1)` : `${name} ()`);
      items.push(item);
    }
  }

  private addBlockCompletions(items: vscode.CompletionItem[]): void {
    for (const statement of BLOCK_STATEMENTS) {
      const startCompletion = new vscode.CompletionItem(
        statement.start,
        vscode.CompletionItemKind.Snippet
      );
      startCompletion.insertText = new vscode.SnippetString(statement.snippet);
      startCompletion.documentation = new vscode.MarkdownString(
        statement.end
          ? `Creates a ${statement.start} block with matching ${statement.end}`
          : `Creates a ${statement.start} statement`
      );
      // Lower priority for block statements when typing short things like "i"
      startCompletion.sortText = `3-${statement.start}`;
      items.push(startCompletion);

      if (statement.end) {
        const endCompletion = new vscode.CompletionItem(
          statement.end,
          vscode.CompletionItemKind.Keyword
        );
        endCompletion.commitCharacters = ["\n"];
        endCompletion.sortText = `3-${statement.end}`;
        items.push(endCompletion);
      }
    }
  }

  private addTypeCompletions(
    items: vscode.CompletionItem[],
    highPriority: boolean
  ): void {
    // Add primitive types
    for (const type of PRIMITIVE_TYPES) {
      const completion = new vscode.CompletionItem(
        type.name,
        vscode.CompletionItemKind.TypeParameter
      );
      completion.documentation = new vscode.MarkdownString(type.documentation);
      completion.insertText = new vscode.SnippetString(type.snippet);
      // Higher priority for types in type contexts
      completion.sortText = highPriority ? `1-${type.name}` : `2-${type.name}`;
      items.push(completion);
    }

    // Add special types with slightly lower priority
    for (const type of SPECIAL_TYPES) {
      const completion = new vscode.CompletionItem(
        type.name,
        vscode.CompletionItemKind.TypeParameter
      );
      completion.documentation = new vscode.MarkdownString(type.documentation);
      completion.insertText = new vscode.SnippetString(type.snippet);
      completion.sortText = highPriority ? `2-${type.name}` : `3-${type.name}`;
      items.push(completion);
    }
  }

  private addSpecialStatementCompletions(items: vscode.CompletionItem[]): void {
    for (const statement of SPECIAL_STATEMENTS) {
      const completion = new vscode.CompletionItem(
        statement.keyword,
        vscode.CompletionItemKind.Keyword
      );
      completion.insertText = new vscode.SnippetString(statement.snippet);
      completion.sortText = `3-${statement.keyword}`;
      items.push(completion);
    }
  }

  /** The keywords that are not offered yet, such as "return". */
  private addOtherKeywords(
    items: vscode.CompletionItem[],
    words = keywords
  ): void {
    const offered = new Set(items.map(({ label }) => label));
    for (const keyword of words.filter((word) => !offered.has(word))) {
      const completion = new vscode.CompletionItem(
        keyword,
        vscode.CompletionItemKind.Keyword
      );
      completion.sortText = `3-${keyword}`;
      items.push(completion);
    }
  }
}
