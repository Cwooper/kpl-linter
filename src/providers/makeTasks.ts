import * as path from "path";
import * as vscode from "vscode";
import { isForBlitz, makefileIn, rulesOf } from "../parsers/shared/makefile";
import { readFromDisk } from "./files";

const TYPE = "blitz-make";
/** These are in package.json. */
const PROBLEM_MATCHERS = [
  ...["$kpl", "$blitz-asm", "$lddd", "$lddd-symbol", "$blitz-makefile"],
];
/** The start of a value that tells "taskDirectory" about a task of ours. */
const OURS = `\${${TYPE}:`;

/**
 * Offers the targets of the makefile next to the open file, or of the one in
 * the folder that is open, if it is for Blitz.
 */
export class MakeTaskProvider implements vscode.TaskProvider {
  static register(): vscode.Disposable {
    return vscode.Disposable.from(
      vscode.tasks.registerTaskProvider(TYPE, new MakeTaskProvider()),
      vscode.commands.registerCommand("kpl-linter.taskDirectory", taskDirectory)
    );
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
    new vscode.ShellExecution("make", [...targets], {
      cwd: directory,
      env: { BLITZ_MAKE: `${OURS}${directory}}` },
    }),
    PROBLEM_MATCHERS
  );
}

export function readMakefile(directory: string): string | undefined {
  return makefileIn(directory, readFromDisk)?.text;
}

/**
 * Where the files are that a task is about to name, for the problem matchers in
 * package.json.  VS Code does not say which task it is, only the values of the
 * variables in it.  One of ours has its directory there, as a variable that VS
 * Code does not know; the others are looked up in tasks.json.
 */
function taskDirectory(values?: unknown): string {
  const known = (Array.isArray(values) ? values : []).map(String);
  const ours = known.find((value) => value.startsWith(OURS));
  if (ours) {
    return ours.slice(OURS.length, -1);
  }
  const uri = vscode.window.activeTextEditor?.document.uri;
  const active = uri?.scheme === "file" ? path.dirname(uri.fsPath) : undefined;
  const folders = vscode.workspace.workspaceFolders ?? [];
  const folder =
    folders.find((f) =>
      known.some((value) => path.relative(value, f.uri.fsPath) === "")
    ) ?? folders[0];
  if (!folder) {
    return active ?? ".";
  }
  const root = folder.uri.fsPath;
  const isActiveMeant =
    active !== undefined &&
    // Such as by "make -C ${fileDirname}", or "make -C p2" without a file.
    (known.some((value) => path.relative(value, active) === "") ||
      (vscode.workspace.getWorkspaceFolder(uri!)?.uri.fsPath === root &&
        readMakefile(root) === undefined &&
        readMakefile(active) !== undefined));
  const usual = isActiveMeant ? active : root;
  const directories = directoriesInTasksJson(folder, active, usual);
  // If there are several, it can only be guessed.
  return directories.find((d) => d === active) ?? directories[0] ?? usual;
}

/** What a task looks like there, as far as it matters here. */
interface TaskInJson {
  readonly problemMatcher?: MatcherInJson | null | readonly MatcherInJson[];
  readonly options?: { readonly cwd?: string };
}

type MatcherInJson =
  | string
  | { readonly base?: string; readonly fileLocation?: unknown };

/** Where the tasks run that people wrote with our problem matchers. */
function directoriesInTasksJson(
  { uri }: vscode.WorkspaceFolder,
  active: string | undefined,
  /** For a task that only says to run in the folder, or nothing. */
  usual: string
): string[] {
  const json = vscode.workspace.getConfiguration("tasks", uri);
  const shared = json.get<TaskInJson["options"]>("options")?.cwd;
  const isOurs = (matcher: MatcherInJson | null | undefined) =>
    matcher && typeof matcher === "object"
      ? !matcher.fileLocation && PROBLEM_MATCHERS.includes(matcher.base ?? "")
      : PROBLEM_MATCHERS.includes(matcher ?? "");
  return json
    .get<TaskInJson[]>("tasks", [])
    .filter(({ problemMatcher }) => [problemMatcher].flat().some(isOurs))
    .map(({ options }) => options?.cwd ?? shared ?? "")
    .map((cwd) =>
      cwd.replace(/\$\{(workspaceFolder|workspaceRoot|cwd)\}/g, () => uri.fsPath)
    )
    .map((cwd) =>
      path.resolve(uri.fsPath, cwd) === uri.fsPath
        ? usual
        : path.resolve(
            uri.fsPath,
            cwd.replace(/\$\{fileDirname\}/g, () => active ?? "")
          )
    );
}
