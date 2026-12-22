# Change Log

All notable changes to the KPL Language Support extension will be documented in
this file.

## [Unreleased]

### Added

- KPL files are checked by a port of the KPL compiler's front end: its errors,
  including type errors, on the token that the compiler names, in plain words,
  with links to the declarations involved and the name that was probably meant
- Errors about the value of a constant are shown where the constant is used
- Of several errors that come from one mistake, only the first is shown
- A formatter for KPL files, for "Format Document" and format on save
- Completion of the names in the program and of the members after a `.`, and of
  all keywords
- Hover, go to definition, and an outline for KPL files
- The `kpl-linter.unsafe` setting

### Changed

- A level of indentation in KPL files is 2 spaces, unless the settings for
  `[kpl]` say otherwise
- `else`, `elseIf`, and `catch` line up with the start of their block while
  typing, and the snippet for `try` puts `catch` there
- Enter goes in by a level after a word that starts a list, such as `var`
- Only packages with an open file are checked, not the whole workspace

### Fixed

- Records and blocks on one line no longer upset the folding of KPL files
- Labels that are defined twice in a Blitz assembly file are reported

## [1.0.0] 2025-02-01

Basicl `kpl` parsing support

## [0.1.0] 2025-01-31

Added `kpl` autocompletion features, fixed `clr` command

## [0.0.9] 2025-01-28

Added constants highlighting to the KPL language syntax highlighting

## [0.0.8] 2025-01-24

Added single quote string to blitz-asm tmLanguage

## [0.0.7] 2025-01-23

Added `btst` instruction hotfix

### [0.0.6] 2025-01-23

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
