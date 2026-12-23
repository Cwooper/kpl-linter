# What Is Checked

## Errors in KPL files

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

## Errors in Blitz Assembly files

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
