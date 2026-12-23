import * as path from "path";
import * as vscode from "vscode";
import {
  ALL_MAKEFILES,
  DISK,
  Program,
  programsToStart,
  rulesOf,
} from "../parsers/shared/makefile";
import { makeTask, readMakefile } from "./makeTasks";

/** In the storage of the workspace: the program to start, by directory. */
const CHOSEN = "chosenPrograms";
/** What a shell exits with if there is no such program. */
const NOT_FOUND = 127;

/**
 * The button that builds a program with make and starts it in the emulator, in
 * the terminal.  Nothing here runs before someone presses it.
 */
export class ProgramRunner implements vscode.Disposable {
  private readonly disposables: vscode.Disposable[];
  /** By directory; an emulator runs until someone quits it. */
  private readonly running = new Map<string, vscode.TaskExecution>();
  /** The directories where a press of the button has yet to start something. */
  private readonly starting = new Set<string>();

  constructor(private readonly storage: vscode.Memento) {
    const { commands, window, workspace } = vscode;
    const watcher = workspace.createFileSystemWatcher(ALL_MAKEFILES);
    const update = () => this.updateButton();
    this.disposables = [
      commands.registerCommand("kpl-linter.run", (uri) => this.run(uri)),
      commands.registerCommand("kpl-linter.runOther", (uri) =>
        this.run(uri, true)
      ),
      window.onDidChangeVisibleTextEditors(update),
      watcher,
      watcher.onDidChange(update),
      watcher.onDidCreate(update),
      watcher.onDidDelete(update),
    ];
    update();
  }

  dispose(): void {
    this.disposables.forEach((d) => d.dispose());
  }

  /** The "when" clauses in package.json look the directories up. */
  private updateButton(): void {
    const directories = new Set(
      vscode.window.visibleTextEditors
        .filter(({ document }) => document.uri.scheme === "file")
        .map(({ document }) => path.dirname(document.uri.fsPath))
    );
    const withPrograms = [...directories]
      .map((directory) => ({
        directory,
        programs: programsToStart(readMakefile(directory) ?? ""),
      }))
      .filter(({ programs }) => programs.length > 0);
    const set = (key: string, found: typeof withPrograms) =>
      vscode.commands.executeCommand(
        "setContext",
        `kpl-linter.${key}`,
        found.map(({ directory }) => directory)
      );
    void set("canRun", withPrograms);
    void set(
      "canRunOther",
      withPrograms.filter(({ programs }) => programs.length > 1)
    );
  }

  private async run(uri?: vscode.Uri, asks = false): Promise<void> {
    const { window, workspace } = vscode;
    const file = uri ?? window.activeTextEditor?.document.uri;
    if (file?.scheme !== "file") {
      void window.showErrorMessage(
        "Open a file of your program first, and save it next to its makefile."
      );
      return;
    } else if (!workspace.isTrusted) {
      const manage = "Manage Workspace Trust";
      const picked = await window.showErrorMessage(
        "Programs only run in a folder that you trust.",
        manage
      );
      if (picked) {
        await vscode.commands.executeCommand("workbench.trust.manage");
      }
      return;
    }
    const directory = path.dirname(file.fsPath);
    if (!(await workspace.saveAll(false))) {
      void window.showErrorMessage("Not all files could be saved.");
      return;
    }
    const makefile = readMakefile(directory);
    if (makefile === undefined) {
      void window.showErrorMessage(
        `There is no makefile next to ${path.basename(file.fsPath)}, so it ` +
          "is not known how to build the program."
      );
      return;
    }
    const programs = programsToStart(makefile);
    if (programs.length === 0) {
      void window.showErrorMessage(
        "The makefile links no program that the emulator could start. It " +
          "needs a line such as 'lddd Runtime.o Main.o -o os'."
      );
      return;
    }
    const program = await this.choose(file.fsPath, programs, asks);
    if (program) {
      await this.start(directory, makefile, program);
    }
  }

  /** Only asks if the file does not tell, and only once for a directory. */
  private async choose(
    file: string,
    programs: readonly Program[],
    asks: boolean
  ): Promise<Program | undefined> {
    const { dir, name } = path.parse(file);
    const isPartOf = ({ objects }: Program) =>
      objects?.some(
        (object) => path.resolve(dir, object) === `${dir}${path.sep}${name}.o`
      );
    const withFile = programs.filter(isPartOf);
    const possible = withFile.length && !asks ? withFile : programs;
    const chosen = this.storage.get<Record<string, string>>(CHOSEN, {});
    const known =
      possible.length === 1
        ? possible[0]
        : possible.find((program) => program.file === chosen[dir]);
    if (known && !asks) {
      return known;
    }
    const picked = await vscode.window.showQuickPick(
      possible.map((program) => ({ label: program.file, program })),
      { placeHolder: "Which program should run?" }
    );
    if (picked) {
      const all = { ...chosen, [dir]: picked.label };
      await this.storage.update(CHOSEN, all);
    }
    return picked?.program;
  }

  private async start(
    directory: string,
    makefile: string,
    { target, file }: Program
  ): Promise<void> {
    // Such as for a double click.
    if (this.starting.has(directory)) {
      return;
    }
    this.starting.add(directory);
    const old = this.running.get(directory);
    if (old) {
      this.running.delete(directory);
      const ended = endOf(old);
      old.terminate();
      await ended;
    }
    // The kernel wants its simulated disk, with the latest programs on it.
    const hasDisk = rulesOf(makefile).some((rule) => rule.target === DISK);
    const build = makeTask(directory, hasDisk ? [target, DISK] : [target]);
    build.presentationOptions = { showReuseMessage: false, clear: true };
    const built = await this.finish(directory, build);
    if (built === NOT_FOUND) {
      void vscode.window.showErrorMessage(
        "Could not find 'make', which builds the program. Install it, or add " +
          "its directory to your PATH and start VS Code again."
      );
    } else if (built === 0) {
      const ended = await this.finish(directory, emulator(directory, file));
      if (ended === NOT_FOUND) {
        void vscode.window.showErrorMessage(
          "The program is built, but 'blitz', the emulator that runs it, " +
            "could not be found. Add its directory to your PATH and start " +
            "VS Code again."
        );
      }
    }
  }

  /** Runs a task, and returns its exit code unless it was stopped. */
  private async finish(
    directory: string,
    task: vscode.Task
  ): Promise<number | undefined> {
    this.starting.add(directory);
    let execution: vscode.TaskExecution;
    try {
      execution = await vscode.tasks.executeTask(task);
      this.running.set(directory, execution);
    } finally {
      this.starting.delete(directory);
    }
    const code = await endOf(execution);
    if (this.running.get(directory) !== execution) {
      // Another press has stopped it, maybe too late to change how it ended.
      return undefined;
    }
    this.running.delete(directory);
    return code;
  }
}

function emulator(directory: string, file: string): vscode.Task {
  const options = vscode.workspace
    .getConfiguration("kpl-linter", vscode.Uri.file(directory))
    .get<string>("blitzOptions", "-g");
  const task = new vscode.Task(
    { type: "blitz-run", file },
    vscode.workspace.getWorkspaceFolder(vscode.Uri.file(directory)) ??
      vscode.TaskScope.Workspace,
    file,
    "blitz",
    new vscode.ShellExecution(
      "blitz",
      [...options.split(/\s+/).filter(Boolean), file],
      { cwd: directory }
    ),
    []
  );
  // The terminal of "make", with what it printed.
  task.presentationOptions = { focus: true, clear: false };
  return task;
}

/** Undefined if the task was stopped, or never got to run anything. */
function endOf(execution: vscode.TaskExecution): Promise<number | undefined> {
  return new Promise((resolve) => {
    let exitCode: number | undefined;
    const disposables = [
      vscode.tasks.onDidEndTaskProcess((e) => {
        if (e.execution === execution) {
          exitCode = e.exitCode;
        }
      }),
      vscode.tasks.onDidEndTask((e) => {
        if (e.execution === execution) {
          disposables.forEach((d) => d.dispose());
          resolve(exitCode);
        }
      }),
    ];
  });
}
