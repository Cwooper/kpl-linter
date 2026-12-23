import * as vscode from "vscode";
import type { FormatOptions } from "../formatters/kplLayout";
import type { Closer, Correction, TypingRules } from "../typing/correction";
import { indentOf } from "../typing/correction";
import { formatOptionsFor } from "./formattingProvider";

export interface TypingLanguage {
  readonly rules: TypingRules;
  /** For a setting that makes no sense. */
  readonly defaults: FormatOptions;
  /** Whether a document is really in this language. */
  accepts(document: vscode.TextDocument): boolean;
}

/** Something that was typed and is not dealt with yet. */
interface Mark {
  line: number;
  readonly kind: "new" | "rest" | "changed" | "tab" | "closer";
  /** Where a tab starts and ends in the line. */
  start: number;
  end: number;
}

/** An end that was inserted. */
interface Inserted {
  readonly text: string;
  /** Where the block starts that it was inserted for. */
  start: number;
}

const ENTER = /^\r?\n[ \t]*$/;
const TAB = /^(\t| {2,})$/;

/** If no cursor moved until then, the text did not change by typing. */
const CURSOR_DELAY_MS = 500;

const WITHOUT_UNDO_STOPS = { undoStopBefore: false, undoStopAfter: false };

/**
 * Corrects the text right after it was typed.
 *
 * This is not done by a formatter for typing, which VS Code only asks if a
 * setting is on, and whose answer it drops if one more key was pressed in the
 * meantime.  An edit from here is refused in that case as well, but then the
 * right one for the new text is found.
 */
export class TypingAids implements vscode.Disposable {
  private readonly documents = new WeakMap<
    vscode.TextDocument,
    TypedDocument
  >();
  private readonly disposables: vscode.Disposable[];

  constructor(languages: ReadonlyMap<string, TypingLanguage>) {
    this.disposables = [
      vscode.workspace.onDidChangeTextDocument((event) => {
        const { document, contentChanges } = event;
        const language = languages.get(document.languageId);
        if (!contentChanges.length) {
          return;
        } else if (!language) {
          this.documents.delete(document);
          return;
        }
        const editor = vscode.window.activeTextEditor;
        const known = this.documents.get(document);
        const typed =
          known?.language === language
            ? known
            : new TypedDocument(document, language);
        this.documents.set(document, typed);
        typed.changed(event, editor?.document === document);
      }),
      vscode.window.onDidChangeTextEditorSelection(({ textEditor }) => {
        this.documents.get(textEditor.document)?.cursorsMoved();
      }),
    ];
  }

  dispose(): void {
    this.disposables.forEach((d) => d.dispose());
  }
}

class TypedDocument {
  private marks: Mark[] = [];
  /** The lines that were typed as a whole, with their text. */
  private fresh = new Map<number, string>();
  /** The lines that were indented by hand, and so stay where they are. */
  private byHand = new Map<number, string>();
  /** The lines with an end that was inserted. */
  private closers = new Map<number, Inserted>();
  /** The ends that are about to be inserted. */
  private coming: ReadonlyMap<number, Inserted> = new Map();
  /** The edits that are on their way, as they will come back. */
  private own: ReadonlySet<string> | undefined;
  /**
   * Runs after a change until the editor also tells where the cursors are now,
   * which it does in another message right after that.
   */
  private waiting: NodeJS.Timeout | undefined;
  private isBusy = false;

  constructor(
    private readonly document: vscode.TextDocument,
    readonly language: TypingLanguage
  ) {}

  changed(
    { contentChanges, reason }: vscode.TextDocumentChangeEvent,
    isActive: boolean
  ): void {
    const { document } = this;
    const lineOf = movesOf(
      contentChanges,
      (line) => !this.textAt(line)?.trim()
    );
    const isOwn =
      this.own?.size === contentChanges.length &&
      contentChanges.every((change) => this.own?.has(keyOf(change)));
    // The same objects, since some may be about to be dealt with.
    this.marks = this.marks.filter((mark) => {
      const line = lineOf(mark.line);
      for (const { text, range } of contentChanges) {
        const { start, end } = range;
        if (end.line === mark.line && end.character <= mark.start) {
          const by = text.length - (end.character - start.character);
          mark.start += by;
          mark.end += by;
        }
      }
      mark.line = line ?? mark.line;
      return line !== undefined;
    });
    this.fresh = moved(this.fresh, lineOf);
    this.byHand = moved(this.byHand, lineOf);
    for (const [line, text] of this.byHand) {
      if (text.trim() && !this.textAt(line)?.trim()) {
        this.byHand.delete(line); // What is typed there next is a new line.
      }
    }
    this.closers = moved(this.closers, lineOf);
    for (const [line, { text }] of this.closers) {
      if (this.textAt(line)?.trim() !== text) {
        this.closers.delete(line);
      }
    }
    for (const closer of [...this.closers.values(), ...this.coming.values()]) {
      closer.start = startOfBlockAfter(closer.start, contentChanges);
    }
    if (isOwn) {
      this.closersCame(); // The next change can come before the answer does.
    }
    if (reason !== undefined || !isActive) {
      this.marks = [];
    } else if (isOwn) {
      this.own = undefined;
    } else {
      this.waitForCursors();
      // VS Code removes the spaces on a blank line together with Enter.
      const isEnter = contentChanges.some(({ text }) => ENTER.test(text));
      for (const change of contentChanges) {
        if (!isEnter || change.text) {
          this.classify(change, startAfter(change, contentChanges));
        }
      }
    }
    for (const line of this.fresh.keys()) {
      if (line < document.lineCount) {
        this.fresh.set(line, document.lineAt(line).text);
      } else {
        this.fresh.delete(line);
      }
    }
  }

  private closersCame(): void {
    this.coming.forEach((closer, line) => this.closers.set(line, closer));
    this.coming = new Map();
  }

  cursorsMoved(): void {
    clearTimeout(this.waiting);
    this.waiting = undefined;
    void this.settle();
  }

  private waitForCursors(): void {
    const giveUp = () => {
      this.waiting = undefined;
      this.marks = []; // Such as a line break that saving added.
    };
    clearTimeout(this.waiting);
    this.waiting = setTimeout(() => {
      // The message can be there, and only this process was busy.
      this.waiting = setTimeout(giveUp, 50);
    }, CURSOR_DELAY_MS);
  }

  private classify(
    { text, range }: vscode.TextDocumentContentChangeEvent,
    line: number
  ): void {
    const { rules } = this.language;
    const now = this.textAt(line) ?? "";
    const at = range.start.character;
    const old = this.fresh.get(line);
    if (ENTER.test(text)) {
      const indent = text.length - text.lastIndexOf("\n") - 1;
      const isRest = !!this.textAt(line + 1)?.slice(indent).trim();
      if (isRest && !now.trim()) {
        return; // Only to make room above.
      } else if (now.trim() && this.canMove(line)) {
        this.mark("changed", line);
      }
      this.mark(isRest ? "rest" : "new", line + 1);
      this.fresh.set(line + 1, "");
    } else if (/\n/.test(text)) {
      const last = line + text.split("\n").length - 1;
      if (rules.isSnippet(text)) {
        // The first line may have been there before.
        for (let i = line; i <= last; i++) {
          if (i > line || (!now.slice(0, at).trim() && !this.byHand.has(i))) {
            this.fresh.set(i, "");
          }
          if (this.canMove(i)) {
            this.mark("changed", i);
          }
        }
      }
      this.markDoubles(line, last);
    } else {
      const isIndenting =
        old === undefined
          ? !!now.trim() && !now.slice(0, at + text.length).trim()
          : old.trimStart() === now.trimStart() &&
            indentOf(old) !== indentOf(now);
      if (isIndenting) {
        this.byHand.set(line, now);
        return;
      } else if (!(now.slice(0, at) + now.slice(at + text.length)).trim()) {
        this.fresh.set(line, now);
      }
      const isAtEnd = now.length === at + text.length;
      if (TAB.test(text) && range.isEmpty && isAtEnd) {
        this.mark("tab", line, at, now.length);
      }
      const told = text ? rules.tells(now) : undefined;
      if (told === "always" || (told && this.canMove(line))) {
        this.mark("changed", line);
      }
      this.markDoubles(line, line);
    }
  }

  private mark(kind: Mark["kind"], line: number, start = 0, end = 0): void {
    const isKnown = this.marks.some(
      (mark) => mark.kind === kind && mark.line === line && mark.end === end
    );
    if (!isKnown) {
      this.marks.push({ kind, line, start, end });
    }
  }

  private canMove(line: number): boolean {
    return this.fresh.has(line) && !this.byHand.has(line);
  }

  /** Marks inserted ends below some lines that end with the same word. */
  private markDoubles(first: number, last: number): void {
    /** Whether an inserted end may be about to be removed. */
    const isWaiting = (line: number) =>
      this.marks.some((mark) => mark.kind === "closer" && mark.line === line);
    for (const [closer, { text }] of this.closers) {
      let above = closer - 1;
      while (
        above > first &&
        (!this.textAt(above)?.trim() || isWaiting(above))
      ) {
        above--;
      }
      const word = /\w+$/.exec(this.textAt(above)?.trimEnd() ?? "")?.[0];
      if (first <= above && above <= last && text === word) {
        this.mark("closer", closer);
      }
    }
  }

  private textAt(line: number): string | undefined {
    const { document } = this;
    return line < document.lineCount ? document.lineAt(line).text : undefined;
  }

  /** Corrects what was typed, again and again while more is being typed. */
  async settle(): Promise<void> {
    if (this.isBusy) {
      return;
    }
    this.isBusy = true;
    try {
      let isMore = true;
      for (let n = 0; n < 20 && isMore; n++) {
        isMore = this.marks.length > 0 && (await this.step());
      }
    } catch (error) {
      this.marks = []; // Such as when the editor was closed.
      console.error("kpl-linter: cannot correct what was typed:", error);
    } finally {
      this.isBusy = false;
    }
  }

  /** Whether there may be more to do right now. */
  private async step(): Promise<boolean> {
    const { document, language } = this;
    const editor = vscode.window.activeTextEditor;
    if (editor?.document !== document || !language.accepts(document)) {
      this.marks = [];
      return false;
    }
    if (this.waiting) {
      return false;
    }
    const cursors = editor.selections.map(({ active }) => active.line);
    this.marks = this.marks.filter((mark) => this.isAtCursor(mark, cursors));
    const { marks } = this;
    const done = () => {
      const lines = new Set(marks);
      this.marks = this.marks.filter((mark) => !lines.has(mark));
      return true;
    };

    const { edits, closers: missing } = this.correctionOf(marks);
    const last = document.lineCount - 1;
    // What is inserted at the end of the file pushes a cursor there behind it,
    // and what is typed next as well.  Only a snippet does not, which has to be
    // on its own and leaves one cursor.
    const closers =
      editor.selections.length > 1
        ? missing.filter(({ below }) => below < last)
        : missing;
    if (!edits.length && !closers.length) {
      return done();
    }
    const { version } = document;
    const isAtEnd = closers.some(({ below }) => below === last);
    if (isAtEnd && edits.length) {
      return (
        (await this.apply(editor, { edits, closers: [] })) ||
        document.version !== version
      );
    }
    this.coming = new Map(
      closers.map(({ below, text, start }, i) => {
        const above = closers.filter(
          (other, j) => other.below < below || (other.below === below && j < i)
        );
        const line = below + 1 + above.length;
        return [line, { text: text.trim(), start }];
      })
    );
    const isApplied = isAtEnd
      ? await this.insertAtEnd(editor, closers)
      : await this.apply(editor, { edits, closers });
    if (!isApplied) {
      this.coming = new Map();
      return document.version !== version;
    }
    this.closersCame();
    return done();
  }

  /** Whether a cursor is on a new line, or on one that was typed below it. */
  private isAtCursor({ kind, line }: Mark, cursors: readonly number[]) {
    return (
      (kind !== "new" && kind !== "rest") ||
      cursors.some((cursor) => {
        let last = line;
        while (last < cursor && this.fresh.has(last)) {
          last++;
        }
        return last === cursor;
      })
    );
  }

  private correctionOf(marks: readonly Mark[]): Correction {
    const { document, language } = this;
    const linesOf = (kind: Mark["kind"]) =>
      marks.filter((mark) => mark.kind === kind).map(({ line }) => line);
    const doubtful = new Set(linesOf("closer"));
    const editor = vscode.workspace.getConfiguration("editor", document);
    const correction = language.rules.correct(
      document.getText(),
      {
        newLines: [
          ...linesOf("new").map((line) => ({ line, isRest: false })),
          ...linesOf("rest").map((line) => ({ line, isRest: true })),
        ],
        changed: linesOf("changed"),
        fresh: new Set(
          [...this.fresh.keys()].filter((line) => this.canMove(line))
        ),
        closers: [...this.closers]
          .filter(([line]) => doubtful.has(line))
          .map(([line, { start }]) => ({ line, start })),
        tabs: marks.filter(({ kind }) => kind === "tab"),
        isIndented: editor.get("autoIndent", "full") === "full",
      },
      formatOptionsFor(document, language.defaults)
    );
    const isClosing = vscode.workspace
      .getConfiguration("kpl-linter", document)
      .get<boolean>("autoCloseBlocks", true);
    return isClosing ? correction : { ...correction, closers: [] };
  }

  /** Not for a closer below the last line. */
  private async apply(
    editor: vscode.TextEditor,
    { edits, closers }: Correction
  ): Promise<boolean> {
    const { document } = this;
    const lineBreak = document.eol === vscode.EndOfLine.CRLF ? "\r\n" : "\n";
    const inserted = new Map<number, string>();
    for (const { below, text } of closers) {
      inserted.set(below, `${inserted.get(below) ?? ""}${text}${lineBreak}`);
    }
    const replacements = edits.map(({ start, end, text }) => ({
      text,
      range: new vscode.Range(
        document.positionAt(start),
        document.positionAt(end)
      ),
    }));
    for (const [below, text] of inserted) {
      const position = new vscode.Position(below + 1, 0);
      replacements.push({ text, range: new vscode.Range(position, position) });
    }
    this.own = new Set(replacements.map(keyOf));
    const isApplied = await editor.edit(
      (builder) =>
        replacements.forEach(({ range, text }) => builder.replace(range, text)),
      WITHOUT_UNDO_STOPS
    );
    this.own = undefined;
    return isApplied;
  }

  private async insertAtEnd(
    editor: vscode.TextEditor,
    closers: readonly Closer[]
  ): Promise<boolean> {
    const { active } = editor.selection;
    const { text, range } = this.document.lineAt(active.line);
    const plain = (part: string) => part.replace(/[\\$}]/g, "\\$&");
    const [before, after] = [
      text.slice(0, active.character),
      text.slice(active.character),
    ].map(plain);
    const lines = [
      `${before}$0${after}`,
      ...closers.map((closer) => plain(closer.text)),
    ];
    return editor.insertSnippet(
      new vscode.SnippetString(lines.join("\n")),
      range,
      WITHOUT_UNDO_STOPS
    );
  }
}

/** Tells changes from each other. */
function keyOf({
  text,
  range: { start, end },
}: {
  readonly text: string;
  readonly range: vscode.Range;
}): string {
  const { line, character } = start;
  return `${line}:${character}-${end.line}:${end.character}:${text}`;
}

type Changes = readonly vscode.TextDocumentContentChangeEvent[];

function addedLines({ text, range }: Changes[number]): number {
  return text.split("\n").length - 1 - (range.end.line - range.start.line);
}

/** The line where a change starts in the new text. */
function startAfter(change: Changes[number], changes: Changes): number {
  const { start } = change.range;
  return changes
    .filter((other) => other !== change && !other.range.end.isAfter(start))
    .reduce((line, other) => line + addedLines(other), start.line);
}

/**
 * Tells where a line is after some changes; undefined if it is gone.  "isBlank"
 * is about the new text.
 */
function movesOf(
  changes: Changes,
  isBlank: (line: number) => boolean
): (line: number) => number | undefined {
  /** Enter on a blank line starts a new one below it, also in column 0. */
  const isBelow = (change: Changes[number]) =>
    ENTER.test(change.text) && isBlank(startAfter(change, changes) + 1);
  return (line) => {
    let result = line;
    for (const change of changes) {
      const { start, end } = change.range;
      const isWhole =
        change.text === "" ||
        (change.text.endsWith("\n") && !isBelow(change));
      if (
        end.line < line ||
        (end.line === line &&
          end.character === 0 &&
          (start.line === line || start.character === 0) &&
          isWhole)
      ) {
        result += addedLines(change);
      } else if (
        start.line < line ||
        (start.line === line && start.character === 0 && end.line > line)
      ) {
        return undefined;
      }
    }
    return result;
  };
}

function moved<T>(
  lines: ReadonlyMap<number, T>,
  lineOf: (line: number) => number | undefined
): Map<number, T> {
  return new Map(
    [...lines].flatMap(([line, value]) => {
      const now = lineOf(line);
      return now === undefined ? [] : [[now, value] as const];
    })
  );
}

/**
 * Where a block starts after some changes.  This is too far up rather than too
 * far down if its start was changed, so that its end is not taken for another's.
 */
function startOfBlockAfter(start: number, changes: Changes): number {
  return changes
    .filter(({ rangeOffset }) => rangeOffset < start)
    .reduce(
      (now, { rangeOffset, rangeLength, text }) =>
        rangeOffset + rangeLength <= start
          ? now + text.length - rangeLength
          : now + rangeOffset - start,
      start
    );
}
