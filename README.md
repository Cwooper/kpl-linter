# KPL and Blitz Assembly

[![CI](https://github.com/Cwooper/kpl-linter/actions/workflows/ci-cd.yml/badge.svg)](https://github.com/Cwooper/kpl-linter/actions/workflows/ci-cd.yml) [![License: MIT](https://img.shields.io/badge/license-MIT-blue)](LICENSE)

Full editor support for KPL (the Kernel Programming Language) and Blitz assembly, the languages of Harry H. Porter III's [Blitz system](https://web.cecs.pdx.edu/~harry/Blitz/). You see the errors of the real compiler and assembler while you type, with more detail than they print in the terminal.

![A misspelled field in a KPL file, with the message "'Account' has no field 'balence'. Did you mean 'balance'?"](docs/images/kpl-errors.png)

## Features

| | KPL (`.k`, `.h`) | Blitz assembly (`.s`) |
| --- | --- | --- |
| **Errors** | Syntax, names, types, and constants, across all packages that a file uses | Syntax, operands, symbols, segments, and alignment |
| **Warnings** | Code that compiles but may fail when it runs | Names that the linker will not find, and definitions with no effect |
| **Quick fixes** | Names, keywords, missing ends, habits from C, and headers that do not match their code | Op-codes, operands, comments, and directives, also from other assemblers |
| **Completion** | Keywords, types, names, whole calls, and the fields and methods after a `.` | Op-codes, directives, registers, labels, constants, and the names to `.import` |
| **Parameter hints** | The signature, current parameter, and comment of what you call, also in unfinished code | The forms of an instruction, with the current operand |
| **Hover** | Signature, comment, offset, and size of a name, and what each keyword does | What an op-code does and its operands; the value and comment of a name; where a function finds its arguments |
| **Navigation** | Definition, implementations, references, rename, and outline, across packages and into assembly | Definition, references, rename, and outline, across files and into KPL |
| **Formatting** | Indentation, spacing, and aligned columns, for a file, a selection, or while you type | Columns for labels, op-codes, operands, and comments, for the same |
| **Highlighting** | A color each for constants, fields, parameters, locals, globals, and functions; the words of the block at the cursor | Op-codes, directives, registers, labels, and constants |
| **Snippets and folding** | `if`, `while`, `class`, and all other blocks | N/A |

### The compiler's errors, with more detail

The checks are not an approximation. They are ports of the KPL compiler's front end and of the Blitz assembler, tested against the originals on hundreds of thousands of broken programs. If your code compiles, the editor shows no errors. If it does not, you see why before you run `make`.

On top of what the compiler reports, you get:

- **The exact place:** the words that are wrong are underlined, not only the line.
- **The reason:** which type was expected and which one was found, or which fields a class has.
- **A suggestion:** the name, op-code, or operand that you probably meant.
- **Links:** the declaration that an error is about is one click away.
- **One error per mistake:** what only follows from an earlier error is left out.

For the misspelled field above, the compiler prints this:

```text
Bank.k:9: *****  ERROR at 'balence': In field access 'ObjectExpr.field', this field is not in this class
Bank.k:6:              The class of ObjectExpr is: Account
Bank.k:9: *****  ERROR at "+": The expression on the righthand side of this assignment does not have the correct type
Bank.k:0:              The type of the expression is: void
Bank.k:7:              The expected type is: int
```

The extension shows one error:

```text
'Account' has no field 'balence'
Did you mean 'balance'?  Its fields are: balance, owner, next
```

It works the same way for Blitz assembly. [What is checked](docs/checks.md) has the details, and the few places where the number of errors differs.

![A misspelled op-code in a Blitz assembly file, with the message "Did you mean 'load'?"](docs/images/blitz-errors.png)

Most messages come with a quick fix (`Ctrl+.`). Each one is tried first, and only offered if it removes the error and causes no new one.

Change a header, and Problems shows what that breaks in the packages that use it, open or not. A package that you have not finished yet stays quiet.

### Mistakes that only show at run time

The extension also warns about code that compiles but may fail when it runs: a mutex that stays locked, an object that is never created, a null pointer, or a loop that goes one too far. Each warning says what happens and links to the cause. [All of these warnings](docs/checks.md#warnings-about-kpl-code-that-compiles) are in the docs.

### Build and run

The run button builds your program with its `makefile` and starts it in the Blitz emulator, in the terminal. The targets of the makefile are also tasks, and build errors show up under Problems. Click a line of a stack trace in the terminal to go to that place in your code.

### Completion

Completion knows your program, so it offers what fits at the cursor: the members of an object after a `.`, or only labels after a jump. Accepting a function fills in its parentheses and shows its parameters. Functions and methods that your header declares but your code lacks are offered whole.

![Completion of the fields and methods of an object in KPL](docs/images/kpl-completion.png)

### Navigation

Press `Alt+O` (`Alt+Cmd+O` on a Mac) to switch between a header and its code, at the same function, method, or class. From an `external` function it goes to the assembly routine, and back.

Everything else works by meaning, in all files of a program, and between KPL and Blitz assembly:

- **Go to Definition** (`F12`) on the name of a package opens its header, and from there its code.
- **Go to Implementations** (`Ctrl+F12`) opens the body of a function or method, with all methods that override it. From an interface it goes to its classes, and from a class to its subclasses.
- **Go to Symbol in Workspace** (`Ctrl+T`) finds any class, method, function, constant, or label in the folder, open or not.
- **Rename Symbol** (`F2`) changes a name everywhere. A rename that would change what the program does is refused, and the message says why.

In assembly, `.import` offers what the linked files export, and a hover shows how KPL declares a routine and where its arguments are. In a KPL header, `external` offers the assembly routines that are not declared yet.

### Typing

Press Enter after `if`, `while`, `function`, or any other block, and its end appears below the cursor if it is missing. Each line goes where the formatter would put it, in the style of the code around it.

### Formatting

"Format Document" lines up your code and never changes what it means. For Blitz assembly, the assembled `.o` file stays the same, byte for byte. See [the rules of both formatters](docs/formatting.md).

![A Blitz assembly file before and after formatting](docs/images/blitz-format.png)

To format files when you save them, add this to your `settings.json`:

```json
"[kpl]": { "editor.formatOnSave": true },
"[blitz-asm]": { "editor.formatOnSave": true }
```

In a repository that you share, add `"editor.formatOnSaveMode": "modificationsIfAvailable"`. Saving then formats only the lines that you changed.

### Performance

Checks run when you pause typing, and are done before you notice:

| | Size | Time |
| --- | ---: | ---: |
| Check a KPL kernel with everything it uses | 7,200 lines | 17 ms |
| Check the assembly that the compiler makes of it | 74,000 lines | 35 ms |
| Format the kernel | 6,300 lines | 22 ms |
| Format that assembly | 74,000 lines | 112 ms |

Medians on a Ryzen 7 9800X3D. The first check after a file is opened takes longer, up to about 80 ms for these.

## Getting Started

1. **[Install KPL and Blitz Assembly from the Visual Studio Marketplace](https://marketplace.visualstudio.com/items?itemName=CwooperDev.kpl-linter)**, or search for "KPL and Blitz Assembly" in the Extensions view of VS Code.
2. Open the folder with your code and its `makefile`.
3. Open a `.k`, `.h`, or `.s` file.

To install it by hand instead, press `Ctrl+P` (`Cmd+P` on a Mac) in VS Code and enter `ext install CwooperDev.kpl-linter`.

You need VS Code 1.96 or later. The Blitz tools do not have to be installed, except to build and run your program.

In a folder that you do not trust yet, everything that only reads your code works, but files outside of it are not read. To check packages that use such files, and to build and run programs, trust the folder.

## Settings

| Setting | Default | What it does |
| --- | --- | --- |
| `kpl-linter.unsafe` | `true` | Allows unsafe constructs, as the compiler's `-unsafe` option does. Only used if the `makefile` does not settle it. |
| `kpl-linter.runtimeWarnings` | `true` | Warns about code that compiles but may fail when it runs. |
| `kpl-linter.autoCloseBlocks` | `true` | Inserts the missing end of a block when you press Enter after its first line. |
| `kpl-linter.parameterNames` | `false` | Shows the name of the parameter in front of values such as `0`, `true`, or `null`. |
| `kpl-linter.blitzOptions` | `-g` | The options that the run button starts `blitz` with. Use `-g -wait` for a program that waits for input. |

KPL files are indented by 2 spaces, and new `.k` files get LF line ends, since the compiler accepts no others; for a header, there is a quick fix. Blitz assembly files use tabs that are 8 wide, and get a line break at the end when you save them, since the assembler needs it. You can change this under `[kpl]` and `[blitz-asm]` in your settings.

Names are colored by what they are, even if you turned that off for other languages. To turn it off here too, set `"editor.semanticHighlighting.enabled": false` under `[kpl]` and `[blitz-asm]`.

KPL headers and Blitz assembly files are recognized by what is in them, also if another extension claims `.h` or `.s`. C headers are left alone.

## Learning KPL and Blitz

- [KPL overview](https://web.cecs.pdx.edu/~harry/Blitz/BlitzDoc/KPLOverview.pdf) and [grammar](https://web.cecs.pdx.edu/~harry/Blitz/BlitzDoc/Syntax.pdf)
- [Blitz instruction set](https://web.cecs.pdx.edu/~harry/Blitz/BlitzDoc/InstructionSet.pdf)
- [Example programs](https://web.cecs.pdx.edu/~harry/Blitz/OSProject/p2/)

## Feedback

Is an error wrong, missing, or hard to understand? [Open an issue](https://github.com/Cwooper/kpl-linter/issues) with the lines that it is about. To work on the extension, see [CONTRIBUTING.md](CONTRIBUTING.md). What is new is in the [changelog](CHANGELOG.md).

## License

[MIT](LICENSE), except for `src/parsers/kpl/compiler`, which is ported from the KPL compiler, Copyright 2002-2007, Harry H. Porter III, and `src/parsers/blitz/assembler`, which is ported from the BLITZ assembler, Copyright 2000-2007, Harry H. Porter III. His terms are at the top of each file there.
