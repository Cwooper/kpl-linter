# KPL Language Support

[![CI](https://github.com/Cwooper/kpl-linter/actions/workflows/ci-cd.yml/badge.svg)](https://github.com/Cwooper/kpl-linter/actions/workflows/ci-cd.yml) [![License: MIT](https://img.shields.io/badge/license-MIT-blue)](LICENSE)

Full editor support for KPL (the Kernel Programming Language) and Blitz assembly, the languages of Harry H. Porter III's [Blitz system](https://web.cecs.pdx.edu/~harry/Blitz/). You see the errors of the real compiler and assembler while you type, with more detail than they print in the terminal.

![A misspelled field in a KPL file, with the message "'Account' has no field 'balence'. Did you mean 'balance'?"](docs/images/kpl-errors.png)

## Features

| | KPL (`.k`, `.h`) | Blitz assembly (`.s`) |
| --- | --- | --- |
| **Errors** | Syntax, names, types, and constants, across all packages that a file uses | Syntax, operands, symbols, segments, and alignment |
| **Completion** | Keywords, types, names, and the fields and methods after a `.` | Op-codes, directives, registers, labels, and constants |
| **Hover** | Signature, where it is declared, and its comment | What an op-code does and its operands; the value of a name and its comment |
| **Navigation** | Go to definition and outline, also into other packages | Go to definition and outline |
| **Formatting** | Indentation, spacing, and aligned columns | Columns for labels, op-codes, operands, and comments |
| **Highlighting** | Keywords, types, names, constants, and strings | Op-codes, directives, registers, labels, and constants |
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

### Completion

Completion knows your program, so it offers what fits at the cursor: the members of an object after a `.`, or only labels after a jump.

![Completion of the fields and methods of an object in KPL](docs/images/kpl-completion.png)

### Formatting

"Format Document" lines up your code and never changes what it means. For Blitz assembly, the assembled `.o` file stays the same, byte for byte. See [the rules of both formatters](docs/formatting.md).

![A Blitz assembly file before and after formatting](docs/images/blitz-format.png)

To format files when you save them, add this to your `settings.json`:

```json
"[kpl]": { "editor.formatOnSave": true },
"[blitz-asm]": { "editor.formatOnSave": true }
```

### Performance

Checks run when you pause typing, and are done before you notice:

| | Size | Time |
| --- | ---: | ---: |
| Check a KPL kernel with everything it uses | 7,200 lines | 11 ms |
| Check the assembly that the compiler makes of it | 74,000 lines | 37 ms |
| Format the kernel | 6,300 lines | 18 ms |
| Format that assembly | 74,000 lines | 119 ms |

Medians on a Ryzen 7 9800X3D. The first check after a file is opened takes longer, up to about 70 ms for these.

## Getting Started

1. **[Install KPL Language Support from the Visual Studio Marketplace](https://marketplace.visualstudio.com/items?itemName=CwooperDev.kpl-linter)**, or search for "KPL Language Support" in the Extensions view of VS Code.
2. Open the folder with your code and its `makefile`.
3. Open a `.k`, `.h`, or `.s` file.

To install it by hand instead, press `Ctrl+P` (`Cmd+P` on a Mac) in VS Code and enter `ext install CwooperDev.kpl-linter`.

You need VS Code 1.96 or later. The compiler and the assembler do not have to be installed.

## Settings

| Setting | Default | What it does |
| --- | --- | --- |
| `kpl-linter.unsafe` | `true` | Allows unsafe constructs, as the compiler's `-unsafe` option does. Only used if the `makefile` does not settle it. |

KPL files are indented by 2 spaces. Blitz assembly files use tabs that are 8 wide, and get a line break at the end when you save them, since the assembler needs it. You can change this under `[kpl]` and `[blitz-asm]` in your settings.

`.h` files open as KPL. In a C project, turn that off with `"files.associations": { "*.h": "c" }`.

## Learning KPL and Blitz

- [KPL overview](https://web.cecs.pdx.edu/~harry/Blitz/BlitzDoc/KPLOverview.pdf) and [grammar](https://web.cecs.pdx.edu/~harry/Blitz/BlitzDoc/Syntax.pdf)
- [Blitz instruction set](https://web.cecs.pdx.edu/~harry/Blitz/BlitzDoc/InstructionSet.pdf)
- [Example programs](https://web.cecs.pdx.edu/~harry/Blitz/OSProject/p2/)

## Feedback

Is an error wrong, missing, or hard to understand? [Open an issue](https://github.com/Cwooper/kpl-linter/issues) with the lines that it is about. To work on the extension, see [CONTRIBUTING.md](CONTRIBUTING.md). What is new is in the [changelog](CHANGELOG.md).

## License

[MIT](LICENSE), except for `src/parsers/kpl/compiler`, which is ported from the KPL compiler, Copyright 2002-2007, Harry H. Porter III, and `src/parsers/blitz/assembler`, which is ported from the BLITZ assembler, Copyright 2000-2007, Harry H. Porter III. His terms are at the top of each file there.
