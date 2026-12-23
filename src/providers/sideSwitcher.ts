import * as path from "path";
import * as vscode from "vscode";
import type { Analysis } from "../parsers/kpl/analysis";
import type { KplFix } from "../parsers/kpl/changes";
import { Op } from "../parsers/kpl/compiler/symbols";
import { addFunction, addMethod } from "../parsers/kpl/declarationFixes";
import { forEditor } from "../parsers/kpl/diagnostics";
import {
  onBothSides,
  Part,
  partsOfAssembly,
  partsOfKpl,
  Thing,
  thingAt,
  thingWith,
} from "../project/bothSides";
import { withoutExtension } from "../project/project";
import { exists } from "./files";
import { KplLanguageService, readFile } from "./kplLanguageService";
import type { LinkService } from "./linkService";
import { toKplEdit } from "./quickFixProviders";

const STATUS_MS = 5000;

/**
 * The command that goes from a header to its code and back, to the same thing
 * in the other file.  The code of an "external" function is an assembly file.
 */
export class SideSwitcher implements vscode.Disposable {
  private readonly command: vscode.Disposable;
  /** Where a switch led that found nothing alike, and where it came from. */
  private last: { file: string; offset: number; from: string } | undefined;

  constructor(
    private readonly kpl: KplLanguageService,
    private readonly links: LinkService
  ) {
    this.command = vscode.commands.registerCommand(
      "kpl-linter.switchSides",
      (uri) => this.run(uri)
    );
  }

  dispose(): void {
    this.command.dispose();
  }

  /** The button in the title of an editor gives the file. */
  private async run(uri?: vscode.Uri): Promise<void> {
    const { activeTextEditor, visibleTextEditors } = vscode.window;
    const editor = [activeTextEditor, ...visibleTextEditors].find(
      (e) => e && (!uri || e.document.uri.toString() === uri.toString())
    );
    const { scheme, fsPath: file } = editor?.document.uri ?? {};
    if (!editor || !file || scheme !== "file" || !/\.[khs]$/.test(file)) {
      inform("Open a KPL or Blitz assembly file first, and save it.");
      return;
    }
    const offset = offsetIn(editor);
    const { last } = this;
    this.last = undefined;
    if (last?.file === file && last.offset === offset) {
      await open(last.from);
      return;
    }
    const parts = this.partsOf(file);
    const thing = thingAt(parts, offset);
    for (const other of this.filesFor(thing, editor.document)) {
      const key = onBothSides(parts, offset, this.partsOf(other))?.here.key;
      if (key !== undefined) {
        await this.show(other, key, parts);
        if (thing && thing.key !== key) {
          this.explain(thing, editor.document, other);
        }
        return;
      }
    }
    await this.showAnyway(thing, editor.document);
  }

  /** For something that only one of the files has. */
  private async showAnyway(
    thing: Thing | undefined,
    document: vscode.TextDocument
  ): Promise<void> {
    const file = document.uri.fsPath;
    const other = this.otherFileOf(document);
    if (!other) {
      inform(
        thing
          ? `No header of this program declares '${thing.name}' as 'external'.`
          : "The cursor is not in a routine that this file exports."
      );
    } else if (readFile(other) !== undefined) {
      const editor = await open(other);
      this.last = { file: other, offset: offsetIn(editor), from: file };
      if (thing) {
        this.explain(thing, document, other);
      }
    } else if (thing?.kind === "external") {
      this.explain(thing, document, other);
    } else {
      const names = [other, file].map((f) => path.basename(f));
      inform(`There is no ${names[0]} next to ${names[1]}.`);
    }
  }

  private partsOf(file: string): Part[] {
    if (file.endsWith(".s")) {
      const unit = this.links.assemblyAt(file);
      return unit ? partsOfAssembly(unit) : [];
    }
    const text = (readFile(file) ?? "").replace(/^\ufeff/, "");
    return partsOfKpl(path.basename(file), text);
  }

  /** Those that can have the same thing. */
  private filesFor(
    thing: Thing | undefined,
    document: vscode.TextDocument
  ): string[] {
    const other = this.otherFileOf(document);
    if (other && thing?.kind !== "external") {
      return [other];
    }
    const ending = document.uri.fsPath.endsWith(".s") ? ".h" : ".s";
    const { units } = this.links.neighborsOf(document);
    return units.map(({ file }) => file).filter((f) => f.endsWith(ending));
  }

  /** Of a package; for assembly only if the compiler wrote it. */
  private otherFileOf(document: vscode.TextDocument): string | undefined {
    const { fsPath } = document.uri;
    const unit = withoutExtension(fsPath);
    if (fsPath.endsWith(".k")) {
      return this.kpl.uriOf(document, `${path.basename(unit)}.h`).fsPath;
    }
    const code = `${unit}.k`;
    return fsPath.endsWith(".h") || exists(code) ? code : undefined;
  }

  /** Leaves the cursor where it was if that is a part of the same thing. */
  private async show(
    file: string,
    key: string,
    others: readonly Part[]
  ): Promise<void> {
    const editor = await open(file);
    // Only now, since the editor can change the line ends of a file.
    const parts = this.partsOf(file);
    const there = thingWith(parts, key);
    const known = onBothSides(parts, offsetIn(editor), others);
    if (there && known?.here.key !== key) {
      const at = editor.document.positionAt(there.nameStart);
      editor.selection = new vscode.Selection(at, at);
    }
    editor.revealRange(
      editor.selection,
      vscode.TextEditorRevealType.InCenterIfOutsideViewport
    );
  }

  /** Says why the cursor is not at the thing where it was. */
  private explain(
    thing: Thing,
    { uri }: vscode.TextDocument,
    other: string
  ): void {
    const file = path.basename(uri.fsPath);
    if (file.endsWith(".k")) {
      const text = `'${thing.name}' is only in ${file}`;
      vscode.window.setStatusBarMessage(text, STATUS_MS);
    } else if (file.endsWith(".h") && thing.kind === "external") {
      inform(`No assembly file of this program exports '${thing.name}'.`);
    } else if (file.endsWith(".h")) {
      void this.offerToWrite(thing, uri.fsPath, other);
    }
  }

  private async offerToWrite(
    thing: Thing,
    header: string,
    code: string
  ): Promise<void> {
    const { key, name, kind } = thing;
    if (!this.routineFor(key, header)) {
      return; // A class without methods needs no behavior.
    }
    const [declaring, missing] = [header, code].map((f) => path.basename(f));
    const title = (await this.fixFor(key, header))?.fix.title;
    const answer = await vscode.window.showInformationMessage(
      kind === "class"
        ? `The class '${name}' has no behavior in ${missing} yet.`
        : `'${name}' is declared in ${declaring}, but not written in ${missing} yet.`,
      ...(title ? [title] : [])
    );
    if (!answer) {
      return;
    }
    // The files can have changed since.
    if (!thingWith(this.partsOf(code), key)) {
      const found = await this.fixFor(key, header);
      if (!found) {
        return;
      }
      const { fix, analysis, document } = found;
      await vscode.workspace.applyEdit(
        toKplEdit(fix, analysis, document, this.kpl)
      );
    }
    await this.show(code, key, []);
  }

  /** What a header lists that has to be written; for a class its first method. */
  private routineFor(key: string, header: string): Thing | undefined {
    return this.partsOf(header).find(
      ({ thing }) =>
        thing?.kind === "routine" &&
        (thing.key === key || thing.owner?.key === key)
    )?.thing;
  }

  /** The quick fix that adds an empty body, or for a class all of them. */
  private async fixFor(
    key: string,
    header: string
  ): Promise<
    | { fix: KplFix; analysis: Analysis; document: vscode.TextDocument }
    | undefined
  > {
    const uri = vscode.Uri.file(header);
    const document = await vscode.workspace.openTextDocument(uri);
    const analysis = this.kpl.analysisOf(document);
    const routine = this.routineFor(key, header);
    const isBroken = analysis?.state.reports.some(({ kind }) =>
      ["syntax", "lexical"].includes(kind)
    );
    const node =
      routine &&
      analysis?.nameAt(path.basename(header), routine.nameStart)?.node;
    if (!node || isBroken) {
      return undefined;
    }
    const [fix] = (node.op === Op.METHOD_PROTO ? addMethod : addFunction)(
      node.tokn,
      analysis
    );
    return fix && { fix: forEditor(fix, analysis), analysis, document };
  }
}

/** In the editor that shows the file already, or else in the active one. */
async function open(file: string): Promise<vscode.TextEditor> {
  const uri = vscode.Uri.file(file);
  const document = await vscode.workspace.openTextDocument(uri);
  const { visibleTextEditors, showTextDocument } = vscode.window;
  const shown = visibleTextEditors.find((e) => e.document === document);
  return showTextDocument(document, { viewColumn: shown?.viewColumn });
}

function offsetIn({ document, selection }: vscode.TextEditor): number {
  return document.offsetAt(selection.active);
}

function inform(message: string): void {
  void vscode.window.showInformationMessage(message);
}
