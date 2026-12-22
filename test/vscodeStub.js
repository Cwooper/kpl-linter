// As much of the "vscode" module as the KPL side of the extension uses, for
// running it outside of VS Code.  Install it before requiring the extension.

const Module = require("node:module");
const path = require("node:path");

class Position {
  constructor(line, character) {
    Object.assign(this, { line, character });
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
}

class Uri {
  constructor(fsPath) {
    Object.assign(this, { scheme: "file", fsPath });
  }
  static file(fsPath) {
    return new Uri(fsPath);
  }
  static parse(text) {
    return new Uri(text.replace(/^file:\/\//, ""));
  }
  toString() {
    return `file://${this.fsPath}`;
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
  value = "";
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

/** An enum whose members are their own names. */
const names = new Proxy({}, { get: (_, name) => name });

function event() {
  const listeners = [];
  const subscribe = (listener) => {
    listeners.push(listener);
    return { dispose() {} };
  };
  return [subscribe, (value) => listeners.forEach((l) => l(value))];
}

function createStub() {
  const [onDidOpenTextDocument, opened] = event();
  const [onDidCloseTextDocument, closed] = event();
  const [onDidChangeTextDocument, changed] = event();
  const [onDidChangeConfiguration] = event();
  const [onDisk, changedOnDisk] = event();
  const noEvent = event()[0];
  const providers = {};
  const collections = {};
  const documents = [];
  const register = (kind) => (language, provider) => {
    providers[`${language} ${kind}`] = provider;
    return { dispose() {} };
  };

  const vscode = {
    ...{ Position, Range, Uri, MarkdownString },
    SnippetString: record("value"),
    Location: record("uri", "range"),
    Diagnostic: record("range", "message", "severity"),
    DiagnosticRelatedInformation: record("location", "message"),
    Hover: record("contents", "range"),
    CompletionItem: record("label", "kind"),
    DocumentSymbol: record("name", "detail", "kind", "range", "selectionRange"),
    ...{ DiagnosticSeverity: names, DiagnosticTag: names, SymbolKind: names },
    CompletionItemKind: names,
    commands: { registerCommand: () => ({ dispose() {} }) },
    window: {},
    languages: {
      createDiagnosticCollection(name) {
        const collection = new Map();
        collections[name] = collection;
        return {
          set: (uri, list) => collection.set(path.basename(uri.fsPath), list),
          clear: () => collection.clear(),
          dispose() {},
        };
      },
      registerCompletionItemProvider: register("completion"),
      registerHoverProvider: register("hover"),
      registerDefinitionProvider: register("definition"),
      registerDocumentSymbolProvider: register("symbols"),
      registerDocumentFormattingEditProvider: register("format"),
    },
    workspace: {
      textDocuments: documents,
      ...{ onDidOpenTextDocument, onDidCloseTextDocument },
      ...{ onDidChangeTextDocument, onDidChangeConfiguration },
      createFileSystemWatcher: () => ({
        onDidChange: onDisk,
        onDidCreate: noEvent,
        onDidDelete: noEvent,
        dispose() {},
      }),
      getConfiguration: () => ({ get: (_name, fallback) => fallback }),
    },
  };

  const load = Module._load;
  Module._load = (request, ...rest) =>
    request === "vscode" ? vscode : load(request, ...rest);

  function open(fsPath, text, languageId = "kpl") {
    const document = {
      ...{ uri: Uri.file(fsPath), languageId, version: 1, text },
      getText: () => document.text,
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

  function edit(document, text) {
    document.text = text;
    document.version++;
    changed({ document, contentChanges: [{}] });
  }

  function close(document) {
    documents.splice(documents.indexOf(document), 1);
    closed(document);
  }

  return { providers, collections, open, edit, close, changedOnDisk, Uri };
}

module.exports = { createStub };
