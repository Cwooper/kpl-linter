# KPL Language Support

[![CI](https://github.com/Cwooper/kpl-linter/actions/workflows/ci-cd.yml/badge.svg)](https://github.com/Cwooper/kpl-linter/actions/workflows/ci-cd.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue)](LICENSE)

Write KPL and Blitz assembly in VS Code with the errors of the real compiler and
assembler as you type, in words that say what to do about them.

KPL, the Kernel Programming Language, and Blitz assembly are the languages of the
[Blitz system](https://web.cecs.pdx.edu/~harry/Blitz/) by Harry H. Porter III, a
small computer for writing your own operating system kernel in a course.

![A misspelled field in a KPL file, with the message "'Account' has no field 'balence'. Did you mean 'balance'?"](docs/images/kpl-errors.png)

## Features

| | KPL (`.k`, `.h`) | Blitz assembly (`.s`) |
| --- | :---: | :---: |
| Errors as you type | Yes | Yes |
| Completion | Yes | Yes |
| Hover, go to definition, outline | Yes | Yes |
| Formatter | Yes | Yes |
| Syntax highlighting | Yes | Yes |
| Folding, block ends, and snippets | Yes | |

### Errors you can act on

The checks are ports of the KPL compiler's front end and of the BLITZ assembler,
and they are tested against the originals. So you see the errors that you would
get in the terminal, type errors included, but on the exact words, once per
mistake, and in plain language:

| You write | The original says | The extension says |
| --- | --- | --- |
| `if total` | The conditional expression in this IF statement does not have type 'bool' | An 'if' condition must be 'bool', but this is 'int' |
| `load [r2-4],r1` | Expecting + or ] | Expected ']' or '+' after 'r2', but found '-'. A negative offset is written as in '[r2+-4]' |
| `loop sub r1,1,r1` | Invalid op-code or missing colon after label | Expected an instruction or a label, but found 'loop'. A label needs a ':' after it, as in 'loop:' |

![A Blitz assembly file with three mistakes, one of them explained: a label cannot be used as an address in 'store'](docs/images/blitz-errors.png)

[What is checked, and where the words or the number of errors differ](docs/checks.md)

### Completion that knows your program

Fields and methods after a `.`, the names in your packages, op-codes, registers,
and labels: only what fits at the cursor.

![Completion of the fields and methods of an object in KPL](docs/images/kpl-completion.png)

### Formatting

"Format Document" lines up your code without ever changing what it means. For
Blitz assembly, the `.o` file stays the same, byte for byte.

![A Blitz assembly file before and after formatting](docs/images/blitz-format.png)

To format files when you save them, add this to your `settings.json`:

```json
"[kpl]": { "editor.formatOnSave": true },
"[blitz-asm]": { "editor.formatOnSave": true }
```

[The rules of both formatters](docs/formatting.md)

## Getting Started

1. Install the extension: press `Ctrl+P` (`Cmd+P` on a Mac), and enter
   `ext install CwooperDev.kpl-linter`.
2. Open the folder with your code and its `makefile`. The extension finds the
   packages that a file uses the way the compiler does.
3. Open a `.k`, `.h`, or `.s` file.

It needs VS Code 1.96 or later, and nothing else: neither the compiler nor the
assembler has to be installed.

## Settings

| Setting | Default | What it does |
| --- | --- | --- |
| `kpl-linter.unsafe` | `true` | Allows unsafe constructs, as the compiler's `-unsafe` option does. Only used if the `makefile` does not settle it. |

KPL files are indented by 2 spaces. Blitz assembly files use tabs that are 8 wide,
and get a line break at the end when you save them, since the assembler needs it.
You can change this under `[kpl]` and `[blitz-asm]` in your settings.

`.h` files open as KPL. In a C project, turn that off with
`"files.associations": { "*.h": "c" }`.

## Learning KPL and Blitz

- [KPL overview](https://web.cecs.pdx.edu/~harry/Blitz/BlitzDoc/KPLOverview.pdf)
  and [grammar](https://web.cecs.pdx.edu/~harry/Blitz/BlitzDoc/Syntax.pdf)
- [Blitz instruction set](https://web.cecs.pdx.edu/~harry/Blitz/BlitzDoc/InstructionSet.pdf)
- [Example programs](https://web.cecs.pdx.edu/~harry/Blitz/OSProject/p2/)

## Feedback

Is an error wrong, missing, or hard to understand?
[Open an issue](https://github.com/Cwooper/kpl-linter/issues) with the lines that
it is about. To work on the extension, see [CONTRIBUTING.md](CONTRIBUTING.md). What
is new is in the [changelog](CHANGELOG.md).

## License

[MIT](LICENSE), except for `src/parsers/kpl/compiler`, which is ported from the
KPL compiler, Copyright 2002-2007, Harry H. Porter III, and
`src/parsers/blitz/assembler`, which is ported from the BLITZ assembler,
Copyright 2000-2007, Harry H. Porter III. His terms are at the top of each file
there.
