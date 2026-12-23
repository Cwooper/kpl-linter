# Change Log

All notable changes to the KPL and Blitz Assembly extension will be documented in this file.

## [2.0.1] 2026-12-22

### Changed

- A new icon

## [2.0.0] 2026-12-22

### Added

- KPL files are checked by a port of the KPL compiler's front end: its errors, including type errors, on the token that the compiler names, in plain words, with links to the declarations involved and the name that was probably meant
- Errors about the value of a constant are shown where the constant is used
- Of several errors that come from one mistake, only the first is shown
- A formatter for KPL files, for "Format Document" and format on save
- Completion of the names in the program and of the members after a `.`, and of all keywords
- Hover, go to definition, and an outline for KPL files
- The `kpl-linter.unsafe` setting
- Blitz assembly files are checked by a port of the BLITZ assembler: all of its errors and warnings, operands included, in plain words, with hints for habits from other assemblers
- Warnings for a definition in a Blitz assembly file that has no effect, and for a minus sign in a definition that gives 0 because the name after it is defined further down
- Completion, go to definition, and an outline for Blitz assembly files
- Quick fixes for KPL and Blitz assembly, also for all mistakes of a kind in a file; they can add a missing `uses`, or list a method in its class
- Warnings about KPL code that compiles but may fail when it runs, such as a `return` with a mutex locked; the setting `kpl-linter.runtimeWarnings` turns them off
- Find All References, Rename Symbol, and highlighting by meaning, in all files of a program and between KPL and Blitz assembly; a rename that would change what the program does is refused, with the reason
- `Alt+O` (`Alt+Cmd+O` on a Mac) switches between a header and its code, at the same place in both, and offers to add a body that is still missing
- Go to Implementations, Go to Symbol in Workspace, and go to definition on the name of a package
- Parameter hints for KPL calls and Blitz operands, and the setting `kpl-linter.parameterNames` to show names in front of plain values
- Completion fills in calls, keyword methods, and the heads of functions and methods that are still to be written, and offers a skeleton in an empty file
- `.import` in Blitz assembly and `external` in KPL headers offer what the other language exports, and a missing `.import` has a quick fix
- A run button that builds a program with its `makefile` and starts it in the emulator; the targets of the makefile are tasks, and build errors show up under Problems
- Warnings for what the linker will not find, before you build
- Links in the terminal to the places that stack traces, the assembler, and the linker name
- Errors, completion, hovers, and formatting also work in Restricted Mode, without reading files outside of the folder
- Enter inserts the missing end of a block; the setting `kpl-linter.autoCloseBlocks` turns this off
- Format Selection, and formatting only the changed lines on save
- Hovers show offsets and sizes in KPL, numbers in decimal and hex, what each keyword does, and where an assembly function finds its arguments
- Constants, fields, parameters, locals, globals, and functions each have their own color, and all words of the block at the cursor are marked

### Changed

- A level of indentation in KPL files is 2 spaces, unless the settings for `[kpl]` say otherwise
- New `.k` files get LF line ends, also on Windows, since the compiler accepts no others
- `else`, `elseIf`, and `catch` line up with the start of their block while typing, and the snippet for `try` puts `catch` there
- Each line goes where the formatter would put it while you type, and Enter in the middle of a comment continues it
- KPL headers and Blitz assembly files are recognized by what is in them, so C headers no longer open as KPL
- Only packages with an open file, and those that a change to a header can break, are checked, not the whole workspace
- Hover in Blitz assembly files shows the value and comment of a name wherever it is used
- Blitz assembly files get a line break at the end when they are saved, which the assembler needs; a missing one is only an error if saving does not add it
- The formatter for Blitz assembly is new: op-codes, operands, comments, equates, and tables of data line up, and what the assembler writes stays the same. It no longer splits a label from the operation on its line
- Blitz assembly files use tabs that are 8 wide, unless the settings for `[blitz-asm]` say otherwise, and not what VS Code guesses from a file

### Fixed

- The snippets for `class` and `for` compile
- Records and blocks on one line no longer upset the folding of KPL files
- Correct Blitz assembly is no longer marked, such as `bset`, `neg`, and `not`
- Names in one Blitz assembly file no longer count as defined in another
- The highlighting of Blitz assembly has all op-codes and directives, and only those; `fp` and `sp` are not registers
- The formatter for Blitz assembly no longer puts tabs into a string that has a `!` after an escaped quote

## [1.0.0] 2025-02-01

Basic `kpl` parsing support

## [0.1.0] 2025-01-31

Added `kpl` autocompletion features, fixed `clr` command

## [0.0.9] 2025-01-28

Added constants highlighting to the KPL language syntax highlighting

## [0.0.8] 2025-01-24

Added single quote string to blitz-asm tmLanguage

## [0.0.7] 2025-01-23

Added `btst` instruction hotfix

## [0.0.6] 2025-01-23

Added basic linting and hover support for Blitz Assembly files

## [0.0.5] - 2025-01-21

Added CI/CD for faster development and deployment

## [0.0.4] - 2025-01-21

### Added

- Formatter for Blitz Assembly (.s):
- Aligns comments to a defined column (TAB_SIZE and COMMENT_COLUMN rules).
- Handles labels, instructions, and comment-only lines.
- Supports multi-line formatting for instructions and comments.
- Improved code readability and alignment for Blitz Assembly files.

## [0.0.3] - 2025-01-20

### Added

- Support for Blitz Assembly (.s) files
  - Syntax highlighting for instructions, labels, registers, and comments
  - Label-based indentation
  - Bracket matching and auto-closing
  - Smart highlighting for memory access patterns
  - Additional instructions: mov, cmp
  - Special handling for section header comments

## [0.0.2] - 2025-01-18

- Fixed package extensions

## [0.0.1] - 2025-01-18

### Added

- Initial syntax highlighting support
- Basic language configuration
  - Comment toggling
  - Bracket matching
  - Auto-closing pairs
  - Code block detection
- Smart indentation for:
  - Code blocks
  - Class definitions
  - Function definitions
  - Control structures
