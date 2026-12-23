// As much of the "vscode" module as the extension uses, for running it outside
// of VS Code.  Install it before requiring the extension.

const fs = require("node:fs");
const Module = require("node:module");
const path = require("node:path");

class Position {
  constructor(line, character) {
    Object.assign(this, { line, character });
  }
  isAfter({ line, character }) {
    return this.line === line ? this.character > character : this.line > line;
  }
}

class Range {
  constructor(startLine, startCharacter, endLine, endCharacter) {
    if (typeof startLine === "object") {
      Object.assign(this, { start: startLine, end: startCharacter });
    } else {
      this.start = new Position(startLine, startCharacter);
      this.end = new Position(endLine, endCharacter);
    }
  }
  get isEmpty() {
    return !this.start.isAfter(this.end) && !this.end.isAfter(this.start);
  }
}

class Selection extends Range {
  constructor(anchor, active) {
    super(anchor, active);
    Object.assign(this, { anchor, active });
  }
}

class Uri {
  constructor(fsPath, scheme = "file") {
    Object.assign(this, { scheme, fsPath, path: fsPath });
  }
  with({ path }) {
    return new Uri(path, this.scheme);
  }
  static file(fsPath) {
    return new Uri(fsPath);
  }
  static parse(text) {
    return new Uri(text.replace(/^file:\/\//, ""));
  }
  toString() {
    return `${this.scheme}://${this.fsPath}`;
  }
}

/** A class that only holds its constructor's arguments. */
function record(...fields) {
  return class {
    constructor(...values) {
      fields.forEach((field, i) => (this[field] = values[i]));
    }
  };
}

class MarkdownString {
  constructor(value = "") {
    this.value = value;
  }
  appendCodeblock(code, language) {
    this.value += `\n\`\`\`${language}\n${code}\n\`\`\`\n`;
  }
  appendMarkdown(text) {
    this.value += text;
  }
  appendText(text) {
    this.value += text;
  }
}

class EventEmitter {
  constructor() {
    [this.event, this.fire] = event();
  }
  dispose() {}
}

/** Keeps them as [line, character, length, type, modifiers]. */
class SemanticTokensBuilder {
  data = [];
  push(...token) {
    this.data.push(token);
  }
  build() {
    return { data: this.data };
  }
}

class WorkspaceEdit {
  edits = [];
  replace(uri, range, newText) {
    this.edits.push({ uri, range, newText });
  }
  set(uri, edits) {
    this.edits.push(...edits.map((edit) => ({ uri, ...edit })));
  }
}

/** An enum whose members are their own names. */
const names = new Proxy({}, { get: (_, name) => name });

function event() {
  const listeners = new Set();
  const subscribe = (listener) => {
    listeners.add(listener);
    return { dispose: () => listeners.delete(listener) };
  };
  return [subscribe, (value) => listeners.forEach((l) => l(value))];
}

function isInside(folder, fsPath) {
  return !path.relative(folder, fsPath).startsWith("..");
}

function createStub() {
  const [onDidOpenTextDocument, opened] = event();
  const [onDidCloseTextDocument, closed] = event();
  const [onDidChangeTextDocument, changed] = event();
  const [onDidSaveTextDocument, saved] = event();
  const [onDidChangeConfiguration, configured] = event();
  const [onDidEndTask, taskEnded] = event();
  const [onDidEndTaskProcess, taskProcessEnded] = event();
  const [onDidChangeTextEditorSelection, selected] = event();
  const [onDidGrantWorkspaceTrust, granted] = event();
  const noEvent = event()[0];
  const watchers = new Set();
  const workspaceFolders = [];
  const settings = {};
  const providers = {};
  const collections = {};
  const documents = [];
  const extensions = { all: [] };
  const commands = {};
  /** What a search finds, by path. */
  const files = [];
  /** What the user was told or asked, and the tasks that ran. */
  const shown = [];
  const ran = [];
  /** What the user picks, and how the next tasks end. */
  const answers = [];
  const exitCodes = [];
  const register = (kind) => (selector, provider) => {
    for (const filter of [selector].flat()) {
      providers[`${filter.language ?? filter} ${kind}`] = provider;
    }
    return { dispose() {} };
  };

  const vscode = {
    ...{ Position, Range, Selection, Uri, MarkdownString, WorkspaceEdit },
    ...{ EventEmitter, SemanticTokensBuilder, extensions },
    SemanticTokensLegend: record("tokenTypes", "tokenModifiers"),
    SnippetString: record("value"),
    RelativePattern: record("baseUri", "pattern"),
    Location: record("uri", "range"),
    TextEdit: {
      replace: (range, newText) => ({ range, newText }),
      setEndOfLine: (newEol) => ({ newEol }),
    },
    WorkspaceEdit,
    Disposable: {
      from: (...all) => ({ dispose: () => all.forEach((d) => d.dispose()) }),
    },
    CodeAction: record("title", "kind"),
    Diagnostic: record("range", "message", "severity"),
    DiagnosticRelatedInformation: record("location", "message"),
    DocumentHighlight: record("range"),
    Hover: record("contents", "range"),
    CompletionItem: record("label", "kind"),
    SignatureHelp: record(),
    SignatureInformation: record("label", "documentation"),
    ParameterInformation: record("label", "documentation"),
    InlayHint: record("position", "label", "kind"),
    EventEmitter: class {
      constructor() {
        [this.event, this.fire] = event();
      }
      dispose() {}
    },
    SymbolInformation: record("name", "kind", "containerName", "location"),
    DocumentSymbol: record("name", "detail", "kind", "range", "selectionRange"),
    Task: record(
      ...["definition", "scope", "name", "source", "execution"],
      "problemMatchers"
    ),
    ShellExecution: record("command", "args", "options"),
    ...{ TaskScope: names, TaskGroup: names },
    commands: {
      registerCommand(name, run) {
        commands[name] = run;
        return { dispose() {} };
      },
      async executeCommand() {},
    },
    tasks: {
      ...{ onDidEndTask, onDidEndTaskProcess },
      registerTaskProvider: register("tasks"),
      async executeTask(task) {
        const { command, args, options } = task.execution;
        ran.push([command, ...args].join(" "));
        const execution = { options, terminate: () => end(undefined) };
        const end = (exitCode) => {
          taskProcessEnded({ execution, exitCode });
          taskEnded({ execution });
        };
        const exitCode = exitCodes.shift();
        if (exitCode !== "runs on") {
          setImmediate(() => end(exitCode ?? 0));
        }
        return execution;
      },
    },
    ...{ DiagnosticSeverity: names, DiagnosticTag: names, SymbolKind: names },
    ...{ CompletionItemKind: names, SignatureHelpTriggerKind: names },
    ...{ InlayHintKind: names, TextEditorRevealType: names },
    ...{ CodeActionKind: names, EndOfLine: names },
    languages: {
      createDiagnosticCollection(name) {
        const collection = new Map();
        collections[name] = collection;
        return {
          set(first, second) {
            const entries = Array.isArray(first) ? first : [[first, second]];
            for (const [{ fsPath }, list] of entries) {
              const name = path.basename(fsPath);
              if (list?.length) {
                collection.set(name, list);
              } else {
                collection.delete(name);
              }
            }
          },
          delete: ({ fsPath }) => collection.delete(path.basename(fsPath)),
          dispose() {},
        };
      },
      setTextDocumentLanguage: async (d, language) => setLanguage(d, language),
      match: ({ pattern }, { uri }) =>
        path.matchesGlob(uri.fsPath, pattern) ? 10 : 0,
      registerCompletionItemProvider: register("completion"),
      registerHoverProvider: register("hover"),
      registerSignatureHelpProvider: register("signature"),
      registerInlayHintsProvider: register("inlay"),
      registerDefinitionProvider: register("definition"),
      registerImplementationProvider: register("implementations"),
      registerDocumentSymbolProvider: register("symbols"),
      registerDocumentFormattingEditProvider: register("format"),
      registerDocumentRangeFormattingEditProvider: register("format range"),
      registerReferenceProvider: register("references"),
      registerRenameProvider: register("rename"),
      registerWorkspaceSymbolProvider(provider) {
        providers["workspace symbols"] = provider;
        return { dispose() {} };
      },
      registerDocumentHighlightProvider: register("highlights"),
      registerDocumentSemanticTokensProvider: register("semanticTokens"),
      registerCodeActionsProvider: register("fixes"),
    },
    window: {
      visibleTextEditors: [],
      onDidChangeVisibleTextEditors: noEvent,
      onDidChangeTextEditorSelection,
      registerTerminalLinkProvider(provider) {
        providers["terminal links"] = provider;
        return { dispose() {} };
      },
      showErrorMessage: async (message) => void shown.push(message),
      async showInformationMessage(...texts) {
        shown.push(texts.join(" | "));
        return texts.slice(1).find((button) => button === answers[0]);
      },
      setStatusBarMessage: (message) => void shown.push(message),
      async showTextDocument(target, { selection }) {
        if (selection) {
          const line = selection.start.line + 1;
          return shown.push(`${path.basename(target.fsPath)}:${line}`);
        }
        return (vscode.window.activeTextEditor = editorOf(target));
      },
      async showQuickPick(items) {
        shown.push(items.map(({ label }) => label));
        const answer = answers.shift();
        return items.find(({ label }) => label === answer);
      },
    },
    workspace: {
      isTrusted: true,
      onDidGrantWorkspaceTrust,
      get workspaceFolders() {
        return workspaceFolders.map((folder) => ({ uri: new Uri(folder) }));
      },
      saveAll: async () => true,
      openTextDocument: async ({ fsPath }) =>
        documents.find(({ uri }) => uri.fsPath === fsPath) ??
        open(fsPath, fs.readFileSync(fsPath, "utf8")),
      async applyEdit({ edits }) {
        for (const { uri, range, newText } of edits) {
          const document = await vscode.workspace.openTextDocument(uri);
          const { start, end } = range;
          const [from, to] = [start, end].map((p) => document.offsetAt(p));
          const { text } = document;
          const after = text.slice(0, from) + newText + text.slice(to);
          edit(document, after, { range, text: newText });
        }
      },
      textDocuments: documents,
      ...{ onDidOpenTextDocument, onDidCloseTextDocument },
      onDidSaveTextDocument,
      ...{ onDidChangeTextDocument, onDidChangeConfiguration },
      createFileSystemWatcher(pattern) {
        const [onDidChange, changed] = event();
        const [onDidCreate, created] = event();
        const [onDidDelete, deleted] = event();
        const watcher = { pattern, changed, created, deleted };
        watchers.add(watcher);
        return {
          ...{ onDidChange, onDidCreate, onDidDelete },
          dispose: () => watchers.delete(watcher),
        };
      },
      findFiles: async () => files.map((file) => Uri.file(file)),
      onDidChangeWorkspaceFolders: noEvent,
      getWorkspaceFolder({ fsPath }) {
        const found = workspaceFolders.find((f) => isInside(f, fsPath));
        return found && { uri: new Uri(found) };
      },
      getConfiguration: (section) => ({
        get: (name, fallback) => settings[`${section}.${name}`] ?? fallback,
        inspect: (name) => ({ globalValue: settings[`${section}.${name}`] }),
      }),
    },
  };

  /** Like VS Code, it knows where the cursor was the last time. */
  const editors = new Map();
  function editorOf(document) {
    const start = new Position(0, 0);
    const selection = new Selection(start, start);
    const known = editors.get(document) ?? { document, selection };
    editors.set(document, known);
    known.revealRange = () => {};
    return known;
  }

  const load = Module._load;
  Module._load = (request, ...rest) =>
    request === "vscode" ? vscode : load(request, ...rest);

  function open(fsPath, text, languageId = "kpl", scheme = "file") {
    const document = {
      ...{ uri: new Uri(fsPath, scheme), languageId, version: 1, text },
      isDirty: false,
      getText: () => document.text,
      lineAt: ({ line }) => ({ text: document.text.split("\n")[line] }),
      offsetAt({ line, character }) {
        const lines = document.text.split("\n").slice(0, line);
        return lines.reduce((sum, l) => sum + l.length + 1, character);
      },
      positionAt(offset) {
        const lines = document.text.slice(0, offset).split("\n");
        return new Position(lines.length - 1, lines[lines.length - 1].length);
      },
    };
    documents.push(document);
    opened(document);
    return document;
  }

  /** Unsaved text from the last session: the document opens as if saved. */
  function restore(fsPath, text) {
    const document = open(fsPath, text);
    document.isDirty = true;
    changed({ document, contentChanges: [] });
    return document;
  }

  function edit(document, text, change = {}) {
    document.text = text;
    document.version++;
    document.isDirty = true;
    changed({ document, contentChanges: [change] });
  }

  /** After the file on disk was written. */
  function save(document) {
    if (document.isDirty) {
      document.isDirty = false;
      changed({ document, contentChanges: [] });
    }
    saved(document);
  }

  /** After another program wrote the file, if there are no unsaved changes. */
  function reload(document, text) {
    document.text = text;
    document.version++;
    changed({ document, contentChanges: [{}] });
  }

  function close(document) {
    documents.splice(documents.indexOf(document), 1);
    closed(document);
  }

  /** The document only leaves "textDocuments" when it is really closed. */
  function setLanguage(document, languageId) {
    closed(document);
    document.languageId = languageId;
    opened(document);
  }

  /** A pattern that is only a string is for the folders of the workspace. */
  function changedOnDisk(fsPath, event = "changed") {
    for (const { pattern, [event]: happened } of watchers) {
      const isWatched =
        typeof pattern === "string"
          ? workspaceFolders.some(
              (folder) =>
                isInside(folder, fsPath) &&
                path.matchesGlob(path.relative(folder, fsPath), pattern)
            )
          : pattern.baseUri.fsPath === path.dirname(fsPath);
      if (isWatched) {
        happened(Uri.file(fsPath));
      }
    }
  }

  function configure(name, value) {
    settings[name] = value;
    configured({ affectsConfiguration: (section) => name.startsWith(section) });
  }

  function setTrusted(isTrusted) {
    vscode.workspace.isTrusted = isTrusted;
    if (isTrusted) {
      granted();
    }
  }

  return {
    ...{ vscode, providers, collections, workspaceFolders, extensions },
    ...{ window: vscode.window, workspace: vscode.workspace },
    ...{ files, commands, shown, ran, answers, exitCodes, watchers },
    ...{ changed, selected },
    ...{
      open,
      restore,
      edit,
      save,
      reload,
      close,
      setLanguage,
      changedOnDisk,
      configure,
      setTrusted,
    },
  };
}

module.exports = { createStub };
