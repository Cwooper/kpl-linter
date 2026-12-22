// src/providers/kplCompletionProvider.ts
import * as path from 'path';
import * as vscode from 'vscode';
import { 
    BLOCK_STATEMENTS, 
    SPECIAL_STATEMENTS,
    PRIMITIVE_TYPES,
    SPECIAL_TYPES
} from '../constants/kplStatements';
import { FunctionProto } from '../parsers/kpl/compiler/ast';
import { Op } from '../parsers/kpl/compiler/symbols';
import { completionsAt } from '../parsers/kpl/completion';
import { Named, signatureOf } from '../parsers/kpl/program';
import { KplLanguageService } from './kplLanguageService';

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

export class KPLCompletionProvider implements vscode.CompletionItemProvider {
    constructor(private readonly service: KplLanguageService) {}

    provideCompletionItems(
        document: vscode.TextDocument,
        position: vscode.Position
    ): vscode.CompletionItem[] {
        const items: vscode.CompletionItem[] = [];
        const analysis = this.service.analysisOf(document);
        if (!analysis) {
            this.addBlockCompletions(items);
            this.addTypeCompletions(items, false);
            this.addSpecialStatementCompletions(items);
            return items;
        }

        const file = path.basename(document.uri.fsPath);
        const { context, names } = completionsAt(
            analysis,
            file,
            document.offsetAt(position)
        );
        items.push(...names.map((named) => this.nameCompletion(named)));
        if (context === 'package') {
            for (const name of this.service.packagesNextTo(document)) {
                items.push(
                    new vscode.CompletionItem(name, vscode.CompletionItemKind.Module)
                );
            }
        } else if (context === 'type') {
            this.addTypeCompletions(items, true);
        } else if (context === 'any') {
            this.addBlockCompletions(items);
            this.addTypeCompletions(items, false);
            this.addSpecialStatementCompletions(items);
        }
        return items;
    }

    private nameCompletion({ name, node }: Named): vscode.CompletionItem {
        const item = new vscode.CompletionItem(
            name,
            COMPLETION_KINDS.get(node.op) ?? vscode.CompletionItemKind.Variable
        );
        item.detail = signatureOf(node);
        // Names from the program come before keywords and snippets.
        item.sortText = `0-${name}`;
        const { parmList } = node as FunctionProto;
        if ([Op.FUNCTION_PROTO, Op.METHOD_PROTO, Op.ERROR_DECL].includes(node.op)) {
            item.insertText = new vscode.SnippetString(
                parmList ? `${name} ($1)` : `${name} ()`
            );
        }
        return item;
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
                endCompletion.commitCharacters = ['\n'];
                endCompletion.sortText = `3-${statement.end}`;
                items.push(endCompletion);
            }
        }
    }

    private addTypeCompletions(items: vscode.CompletionItem[], highPriority: boolean): void {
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
}
