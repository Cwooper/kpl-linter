// An editor to type in, which like VS Code runs next to the extension: each only
// hears later what the other one did.

const { createStub } = require("./vscodeStub");

const stub = createStub();
const { vscode } = stub;
const { TypingAids } = require("../out/providers/typingAids");
const { blitzTyping } = require("../out/typing/blitzTyping");
const { kplTyping } = require("../out/typing/kplTyping");

const LANGUAGES = new Map([
  [
    "kpl",
    {
      rules: kplTyping,
      defaults: { tabSize: 2, insertSpaces: true },
      accepts: () => true,
    },
  ],
  [
    "blitz-asm",
    {
      rules: blitzTyping,
      defaults: { tabSize: 8, insertSpaces: false },
      accepts: () => true,
    },
  ],
]);
new TypingAids(LANGUAGES);

const wait = () => new Promise((resolve) => setImmediate(resolve));

/** The extension's view of a text. */
function createDocument(text, languageId) {
  const document = {
    ...{ text, languageId, version: 1, eol: "LF" },
    uri: vscode.Uri.file(`/typed.${languageId}`),
    getText: () => document.text,
    get lineCount() {
      return document.text.split("\n").length;
    },
    lineAt(line) {
      const content = document.text.split("\n")[line];
      const range = new vscode.Range(line, 0, line, content.length);
      return { text: content, range };
    },
    positionAt: (offset) => positionIn(document.text, offset),
  };
  return document;
}

function positionIn(text, offset) {
  const lines = text.slice(0, offset).split("\n");
  return new vscode.Position(lines.length - 1, lines.at(-1).length);
}

function offsetIn(text, { line, character }) {
  const lines = text.split("\n").slice(0, line);
  return lines.reduce((sum, l) => sum + l.length + 1, character);
}

/** Opens a text with cursors where it has a "|". */
function open(marked, languageId = "kpl") {
  const parts = marked.split("|");
  let text = parts.join("");
  let cursors = parts
    .slice(0, -1)
    .map((_, i) => parts.slice(0, i + 1).join("").length);
  let version = 1;
  const document = createDocument(text, languageId);
  const selectionsOf = () =>
    cursors.map((offset) => {
      const position = positionIn(text, offset);
      return new vscode.Selection(position, position);
    });
  /** What the extension has not heard yet. */
  const messages = [];
  /** What the extension asked for. */
  const requests = [];

  /** The steps that can be undone, each with the text and cursors before it. */
  const past = [];
  /** Those that were undone, with what was after them. */
  const undone = [];

  /** Replaces parts of the text.  A cursor at the end of one is pushed. */
  function replace(edits, { cursorsAfter, reason, isSameStep } = {}) {
    if (reason === undefined && !isSameStep) {
      past.push({ text, cursors });
    }
    if (reason === undefined) {
      undone.length = 0;
    }
    const before = text;
    const sorted = [...edits].sort(
      (a, b) => b.end - a.end || b.start - a.start
    );
    const changes = sorted.map(({ start, end, text: by }) => ({
      range: new vscode.Range(
        positionIn(before, start),
        positionIn(before, end)
      ),
      rangeOffset: start,
      rangeLength: end - start,
      text: by,
    }));
    for (const { start, end, text: by } of sorted) {
      text = text.slice(0, start) + by + text.slice(end);
      cursors = cursors.map((c) =>
        c >= end ? c + by.length - (end - start) : Math.min(c, start)
      );
    }
    cursors = cursorsAfter ?? cursors;
    version++;
    const now = { text, version };
    const selections = selectionsOf();
    messages.push(
      () => {
        Object.assign(document, now);
        stub.changed({ document, contentChanges: changes, reason });
      },
      () => {
        editor.current = selections;
        stub.selected({ textEditor: editor });
      }
    );
  }

  /** Undoes a step, or does it again. */
  function travel(from, to, reason) {
    const target = from.pop();
    const old = text;
    to.push({ text, cursors });
    let start = 0;
    while (start < old.length && old[start] === target.text[start]) {
      start++;
    }
    let same = 0;
    const longest = Math.min(old.length, target.text.length) - start;
    while (same < longest && old.at(-1 - same) === target.text.at(-1 - same)) {
      same++;
    }
    const by = target.text.slice(start, target.text.length - same);
    replace([{ start, end: old.length - same, text: by }], {
      cursorsAfter: target.cursors,
      reason,
    });
  }

  const request = (run) => {
    const seen = document.version;
    return new Promise((resolve) => {
      requests.push(() => {
        const isCurrent = seen === version;
        if (isCurrent) {
          run();
        }
        messages.push(() => resolve(isCurrent));
      });
    });
  };
  const editor = {
    document,
    current: selectionsOf(),
    get selections() {
      return editor.current;
    },
    get selection() {
      return editor.current[0];
    },
    edit(callback, { undoStopBefore = true } = {}) {
      const edits = [];
      callback({
        replace: ({ start, end }, by) =>
          edits.push({
            start: offsetIn(document.text, start),
            end: offsetIn(document.text, end),
            text: by,
          }),
      });
      return request(() => replace(edits, { isSameStep: !undoStopBefore }));
    },
    insertSnippet({ value }, { start, end }, { undoStopBefore = true } = {}) {
      const [from, to] = [start, end].map((p) => offsetIn(document.text, p));
      const [before, after] = value.split("$0");
      const edit = { start: from, end: to, text: before + after };
      return request(() =>
        replace([edit], {
          cursorsAfter: [from + before.length],
          isSameStep: !undoStopBefore,
        })
      );
    },
  };
  vscode.window.activeTextEditor = editor;

  function press(key) {
    replace(
      cursors.map((offset) => {
        const line = text.slice(text.lastIndexOf("\n", offset - 1) + 1, offset);
        const indent = key === "\n" ? /^[ \t]*/.exec(line)[0] : "";
        return { start: offset, end: offset, text: key + indent };
      })
    );
  }

  /** Until neither has anything to say any more. */
  async function settle() {
    for (let quiet = 0; quiet < 3; quiet++) {
      await wait();
      if (requests.length || messages.length) {
        quiet = 0;
      }
      requests.splice(0).forEach((run) => run());
      messages.splice(0).forEach((run) => run());
    }
  }

  return {
    settle,
    /**
     * Types so many keys at once.  With more than one, the answers to the first
     * ones come too late.
     */
    async type(keys, atOnce = 1) {
      for (let i = 0; i < keys.length; i += atOnce) {
        [...keys.slice(i, i + atOnce)].forEach(press);
        if (atOnce === 1) {
          await settle();
        } else {
          await wait();
          messages.splice(0).forEach((run) => run());
          requests.splice(0).forEach((run) => run());
        }
      }
      await settle();
    },
    /** What another extension or a command does, or typing with a menu. */
    async replace(...edits) {
      replace(edits);
      await settle();
    },
    /** What was corrected goes together with the key that it was for. */
    async undo() {
      travel(past, undone, "Undo");
      await settle();
    },
    async redo() {
      travel(undone, past, "Redo");
      await settle();
    },
    changeLanguage(language) {
      document.languageId = language;
    },
    cursor: () => cursors[0],
    show: () =>
      cursors
        .toSorted((a, b) => b - a)
        .reduce((all, c) => `${all.slice(0, c)}|${all.slice(c)}`, text),
  };
}

module.exports = { open, configure: stub.configure };
