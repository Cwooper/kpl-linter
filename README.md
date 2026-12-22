# KPL Language Support

Syntax highlighting and language support for the Kernel Programming Language
(kpl) and the compiled Blitz Assembly Language (blitz-asm) from the
[Blitz System](https://web.cecs.pdx.edu/~harry/Blitz/) (v2.0) in Visual
Studio Code.

Links:
[Code Examples](https://web.cecs.pdx.edu/~harry/Blitz/OSProject/p2/),
[KPL Overview](https://web.cecs.pdx.edu/~harry/Blitz/BlitzDoc/KPLOverview.pdf),
[Context Free Language](https://web.cecs.pdx.edu/~harry/Blitz/BlitzDoc/Syntax.pdf), and
[Instruction Set](https://web.cecs.pdx.edu/~harry/Blitz/BlitzDoc/InstructionSet.pdf),

## Features

- Full syntax highlighting for KPL (`.k`, `.h`) and Blitz Assembly (`.s`) files
- Smart bracket matching and autoclosing
- Code folding
- Comment toggling
- Auto-indentation for code blocks
- Syntax Highlighting Support for:
  - Classes and interfaces
  - Functions and methods
  - Control structures
  - Type declarations
  - Error handling
  - Parameterized classes
  - Function types and pointers
- Formatters for KPL and for Blitz Assembly, by "Format Document" or on save
- For KPL, a port of the front end of the KPL compiler:
  - The errors that the compiler reports, as you type, in plain words, with
    links to the declarations involved and the name you probably meant
  - Completion, including the fields and methods after a `.`
  - Hover, go to definition, and an outline
- For Blitz Assembly, a port of the checks of the BLITZ assembler:
  - The errors and warnings that the assembler reports, as you type, in plain
    words, with hints for habits from other assemblers
  - Completion of op-codes, registers, and names, where each can be
  - Hover, go to definition, and an outline

### Errors in KPL files

Each error is one that the compiler reports, on the same line and token, but
the words differ. For `if total`, the compiler says that "the conditional
expression in this IF statement does not have type 'bool'"; the extension says
that "an 'if' condition must be 'bool', but this is 'int'".

An error about the value of a constant is the exception: the compiler reports it
where the constant is defined, and the extension shows it where it is used.

The compiler often reports one mistake several times: without an `endFunction`,
the rest of the file makes no sense to it. The extension shows the first error
of each mistake, so there can be fewer errors than the compiler prints.

A package is checked the way `kpl Package` would compile it, with the header
files of the packages it uses. Whether the `-unsafe` option applies is taken
from the line in the `makefile` next to the files that compiles the package.
If the makefile does not settle that, the setting `kpl-linter.unsafe`
decides; it is on by default.

The compiler checks types only once a package has no syntax errors. The
extension does the same, with one exception: if all the syntax errors are
inside functions or methods, the errors in the other ones are still shown.

### Errors in Blitz Assembly files

A file that the assembler accepts shows no errors, and one that it rejects shows
at least one, unless there is nothing in it but comments. As for KPL, the words
differ: for `load [r2-4],r1`, the assembler says "Expecting + or ]"; the
extension says "Expected ']' or '+' after 'r2', but found '-'", and that a
negative offset is written as `[r2+-4]`.

An error that only follows from another one is left out. A name that is not
defined, for example, is one error, with links to its other uses.

The extension also warns about two mistakes that the assembler says nothing
about:

- A second definition such as `SIZE = 8` has no effect if the name already has a
  value.
- In a definition such as `x = -SIZE`, the minus sign gives 0 if `SIZE` is only
  defined further down.

The assembler rejects a file whose last line does not end with a line break, so
VS Code adds one when it saves a `.s` file. While there are unsaved changes, the
extension does not report a missing one. If you turn `files.insertFinalNewline`
off under `[blitz-asm]` in your settings, it always does.

Each file is checked by itself. Whether another file really exports what this
one imports is up to the linker, `lddd`. Of a file with more than 4 million
characters, only the start is checked.

### Formatting KPL

The formatter changes spaces and blank lines, never what is on a line: where a
line ends is up to you, and to the compiler a `(` or a `*` at the start of a line
can mean something else than at the end of the one before.

- Each block goes in by one level, and its end lines up with its start. That
  includes functions and methods, whose bodies go in twice in most KPL code.
- Declarations go below the word that starts their list, such as `fields`, or
  below the first one if it is on the same line as that word.
- There is one space around operators, after commas, and before the `(` of a
  call, but none after a prefix operator or before the `[` of an index.
- Comments behind code stay aligned with each other, and so do columns that you
  aligned in lines next to each other with more than one space, also before a
  `:`. Lines that continue a statement stay where they are aligned.
- Comments go with the code that they were level with. One in the first column
  stays there, unless the code next to it is there as well.
- There is at most one blank line in a row, and a line break at the end of the
  file.

A level is `editor.tabSize` wide, which is 2 for KPL unless you change it under
`[kpl]` in your settings. The formatter goes by the settings alone, not by the
indentation that VS Code detects in a file or that you pick in the status bar,
so that all files of a project get the same. A file with syntax errors is not
formatted.

The settings for `[kpl]` also apply while you type in the headers of C, since
`.h` files open as KPL; `"files.associations": { "*.h": "c" }` in the settings
of a C project avoids that.

### Formatting Blitz Assembly

The formatter changes spaces and tabs only. It never adds, removes, or joins
lines: their numbers are a part of what the assembler writes, so the `.o` file
stays the same, byte for byte.

- Labels and equates start in the first column, op-codes at the first tab stop,
  and operands at the second. A label too long for that moves its op-code to the
  next tab stop.
- Comments behind code line up at column 40 (counting from 0), or at 48 if one of
  the lines around them needs it. A line that is even longer has its comment right
  behind it, unless most of the lines are that long, up to column 120. Two lines in a row that are
  blank or have a comment in the first column end what is lined up.
- In a table of data with labels, such as `count: .word 0`, the op-codes line up
  behind the longest label. The names and values of equates line up as well.
- There are no spaces after commas or in brackets, as in `load [r1+4],r2`. Around
  the operators of other expressions there is one on both sides or on none, as
  you had it.
- A comment on a line of its own stays if it is in the first column. Others go to
  the column of what they were nearest to: the op-code below, the one above, the
  comment behind the code on the line right above, or the next one above or below
  if they were level with it. Such comments on lines
  right below each other move together and keep their shape, but for lines at the
  start that continue the comment behind the code, which move with that.
- The text of a comment never changes, and neither does a line that the assembler
  cannot read, such as one with an open string or a comment that starts with `//`
  or `--`.

Tabs are 8 wide and are used for all of this, unless `editor.tabSize` or
`editor.insertSpaces` under `[blitz-asm]` in your settings say otherwise. If the
tab stops are closer than 8, the columns further to the right leave as much room
as before.

## Installation

1. Open VS Code
2. Press `Ctrl+P` / `Cmd+P` to open the Quick Open dialog
3. Type `ext install kpl-linter`
4. Press Enter

## Requirements

VS Code 1.96.0 or higher

## Known Issues

Please report any issues on the [GitHub repository](https://github.com/Cwooper/kpl-linter).

## Contributing

Contributions are welcome! Please feel free to submit a Pull Request.

`src/parsers/kpl/compiler` is a port of the compiler's C++ source, function by
function and with its names, so that the two can be read side by side. The
comments are our own. Its errors are meant to be exactly the compiler's:
anything the compiler does not say belongs outside of that directory.
`syntaxWording.ts`, `typeWording.ts`, and `lexicalWording.ts` have our words
for each error, by the compiler's text; `followOn.ts` and `syntaxMistakes.ts`
find the errors that only follow from an earlier one.

`npm test` compares the port with recorded output of the original compiler and
does not need the compiler. To change a case in `test/compiler/cases`, or to
compare the two on more programs, build the compiler as described in
`test/compiler/oracle.js`, then:

```sh
node test/compiler/record.js path/to/kpl     # Record its output
node test/compiler/compare.js path/to/kpl    # Compare on mutated programs
```

`src/parsers/blitz/assembler` is a port of the checks of the BLITZ assembler,
`asm.c`, under the same rule, and `test/assembler` works like `test/compiler`.
Next to it, `wording.ts` has our words for each error, and `followOn.ts` leaves
out what only follows from an earlier one.

## Release Notes

### 1.0.0

Basic `kpl` parsing and validation

### 0.1.0

Added `kpl` autocompletion features, fixed `clr` command

### 0.0.9

Added constants checking to the KPL language syntax highlighting

### 0.0.8

Added single quote string to the Blitz Assembly Language syntax highlighting

### 0.0.7

Added `btst` instruction hotfix

### 0.0.6

Added basic linting and hover support for Blitz Assembly files

### 0.0.5

Added CI/CD for faster development

### 0.0.4

Added Blitz Assembly formatter with support for:

- Comment alignment and label-based indentation
- Formatting instructions, labels, and comments with customizable tab spacing
- Automatic handling of label lines and in-line comments

### 0.0.3

Added Blitz Assembly support with syntax highlighting, smart indentation, and more.

### 0.0.2

Fixed package extensions

### 0.0.1

Initial release of KPL Language Support:

- Basic syntax highlighting
- Code block detection
- Smart indentation
- Bracket matching

## TODO

Features

- [x] Auto-closing statements (e.g., `if` and `endIf`)
- [x] Auto-completion for common statements/fields
- [x] `kpl` formatter
- [x] Parse and check `kpl` as the compiler does
- [x] Code auto-completion, hover support, and go to definition

Bugs

- [x] add `clr` `blitz-asm` command
- [x] fix duplicating labels in `blitz-asm`

## License

[MIT](LICENSE), except for `src/parsers/kpl/compiler`, which is ported from the
KPL compiler, Copyright 2002-2007, Harry H. Porter III, and
`src/parsers/blitz/assembler`, which is ported from the BLITZ assembler,
Copyright 2000-2007, Harry H. Porter III. His terms are at the top of each file
there.
