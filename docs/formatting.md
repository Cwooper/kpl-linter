# Formatting

"Format Document" formats a whole file by the rules below. "Format Selection" changes only the lines that you select, and fits them to the code around them. While you type, each line goes where the formatter would put it.

To keep the diff of a shared repository small, let VS Code format only the lines that you changed when you save:

```json
"editor.formatOnSave": true,
"editor.formatOnSaveMode": "modificationsIfAvailable"
```

## Formatting KPL

The formatter changes spaces and blank lines, never what is on a line: where a line ends is up to you, and to the compiler a `(` or a `*` at the start of a line can mean something else than at the end of the one before.

- Each block goes in by one level, and its end lines up with its start. That includes functions and methods, whose bodies go in twice in most KPL code.
- Declarations go below the word that starts their list, such as `fields`, or below the first one if it is on the same line as that word.
- There is one space around operators, after commas, and before the `(` of a call, but none after a prefix operator or before the `[` of an index.
- Comments behind code stay aligned with each other, and so do columns that you aligned in lines next to each other with more than one space, also before a `:`. Lines that continue a statement stay where they are aligned.
- Comments go with the code that they were level with. One in the first column stays there, unless the code next to it is there as well.
- There is at most one blank line in a row, and a line break at the end of the file.

A level is `editor.tabSize` wide, which is 2 for KPL unless you change it under `[kpl]` in your settings. The formatter goes by the settings alone, not by the indentation that VS Code detects in a file or that you pick in the status bar, so that all files of a project get the same. A file with syntax errors is not formatted.

## Formatting Blitz Assembly

The formatter changes spaces and tabs only. It never adds, removes, or joins lines: their numbers are a part of what the assembler writes, so the `.o` file stays the same, byte for byte.

- Labels and equates start in the first column, op-codes at the first tab stop, and operands at the second. A label too long for that moves its op-code to the next tab stop.
- Comments behind code line up at column 40 (counting from 0), or at 48 if one of the lines around them needs it. A line that is even longer has its comment right behind it, unless most of the lines are that long, up to column 120. Two lines in a row that are blank or have a comment in the first column end what is lined up.
- In a table of data with labels, such as `count: .word 0`, the op-codes line up behind the longest label. The names and values of equates line up as well.
- There are no spaces after commas or in brackets, as in `load [r1+4],r2`. Around the operators of other expressions there is one on both sides or on none, as you had it.
- A comment on a line of its own stays if it is in the first column. Others go to the column of what they were nearest to: the op-code below, the one above, the comment behind the code on the line right above, or the next one above or below if they were level with it. Such comments on lines right below each other move together and keep their shape, but for lines at the start that continue the comment behind the code, which move with that.
- The text of a comment never changes, and neither does a line that the assembler cannot read, such as one with an open string or a comment that starts with `//` or `--`.

Tabs are 8 wide and are used for all of this, unless `editor.tabSize` or `editor.insertSpaces` under `[blitz-asm]` in your settings say otherwise. If the tab stops are closer than 8, the columns further to the right leave as much room as before. The editor goes by the same settings: `editor.detectIndentation` is off for `.s` files, since tabs that are shown with another width do not line up.
