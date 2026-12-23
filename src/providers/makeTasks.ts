import * as fs from "fs";
import * as path from "path";
import * as vscode from "vscode";
import { isForBlitz, MAKEFILES, rulesOf } from "../parsers/shared/makefile";

const TYPE = "blitz-make";
/** These are in package.json. */
const PROBLEM_MATCHERS = [
  ...["$kpl", "$blitz-asm", "$lddd", "$lddd-symbol", "$blitz-makefile"],
];

/**
 * Offers the targets of the makefile next to the open file, or of the one in
 * the folder that is open, if it is for Blitz.
 */
export class MakeTaskProvider implements vscode.TaskProvider {
  static register(): vscode.Disposable {
    return vscode.tasks.registerTaskProvider(TYPE, new MakeTaskProvider());
  }

  provideTasks(): vscode.Task[] {
    const uri = vscode.window.activeTextEditor?.document.uri;
    const folders = vscode.workspace.workspaceFolders ?? [];
    const directories = [
      ...(uri?.scheme === "file" ? [path.dirname(uri.fsPath)] : []),
      ...folders.map((folder) => folder.uri.fsPath),
    ];
    for (const directory of directories) {
      const makefile = readMakefile(directory);
      if (makefile && isForBlitz(makefile)) {
        return targetsOf(makefile).map((target, i) => {
          const task = makeTask(directory, [target]);
          if (i === 0) {
            task.group = vscode.TaskGroup.Build;
            task.detail = "What 'make' alone does";
          } else if (/clean/.test(target)) {
            task.group = vscode.TaskGroup.Clean;
          }
          return task;
        });
      }
    }
    return [];
  }

  /** For one that is in the user's tasks.json. */
  resolveTask({ definition, scope }: vscode.Task): vscode.Task | undefined {
    const { target, directory = "" } = definition;
    const folder =
      typeof scope === "object"
        ? scope
        : vscode.workspace.workspaceFolders?.[0];
    if (!folder || typeof target !== "string") {
      return undefined;
    }
    const cwd = path.resolve(folder.uri.fsPath, String(directory));
    // VS Code takes it only with the very same definition.
    return makeTask(cwd, [target], definition);
  }
}

/** Not the files that are only made on the way. */
function targetsOf(makefile: string): string[] {
  const targets = rulesOf(makefile)
    .map(({ target }) => target)
    .filter((target) => !/^\.|[%$*?]|\.[oskhc]$/.test(target));
  return [...new Set(targets)];
}

export function makeTask(
  directory: string,
  targets: readonly string[],
  definition?: vscode.TaskDefinition
): vscode.Task {
  const folder = vscode.workspace.getWorkspaceFolder(
    vscode.Uri.file(directory)
  );
  const inFolder = folder && path.relative(folder.uri.fsPath, directory);
  const target = targets.join(" ");
  return new vscode.Task(
    definition ?? {
      type: TYPE,
      target,
      ...(inFolder && { directory: inFolder }),
    },
    folder ?? vscode.TaskScope.Workspace,
    target,
    "make",
    new vscode.ShellExecution("make", [...targets], { cwd: directory }),
    PROBLEM_MATCHERS
  );
}

export function readMakefile(directory: string): string | undefined {
  for (const name of MAKEFILES) {
    try {
      const file = path.join(directory, name);
      // Reading a named pipe would block forever.
      if (fs.statSync(file).isFile()) {
        return fs.readFileSync(file, "utf8");
      }
    } catch {
      // Then it is another one, or there is none.
    }
  }
  return undefined;
}
