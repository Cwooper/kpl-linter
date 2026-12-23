# Contributing

Issues and pull requests are welcome.

```sh
npm install
npm test          # Compiles, lints, and runs all tests
```

To try a change, press `F5` in VS Code, which opens a window with the extension.

## How the code is organized

`src/parsers/kpl/compiler` is a port of the compiler's C++ source, function by function and with its names, so that the two can be read side by side. The comments are our own. Its errors are meant to be exactly the compiler's: anything the compiler does not say belongs outside of that directory. `syntaxWording.ts`, `typeWording.ts`, and `lexicalWording.ts` have our words for each error, by the compiler's text; `followOn.ts` and `syntaxMistakes.ts` find the errors that only follow from an earlier one. `runtimeWarnings.ts` and the files that it uses find mistakes that the compiler accepts. A new rule there has to be right nearly every time on real programs.

`npm test` compares the port with recorded output of the original compiler and does not need the compiler. To change a case in `test/compiler/cases`, or to compare the two on more programs, build the compiler as described in `test/compiler/oracle.js`, then:

```sh
node test/compiler/record.js path/to/kpl     # Record its output
node test/compiler/compare.js path/to/kpl    # Compare on mutated programs
```

`src/parsers/blitz/assembler` is a port of the checks of the BLITZ assembler, `asm.c`, under the same rule, and `test/assembler` works like `test/compiler`. Next to it, `wording.ts` has our words for each error, and `followOn.ts` leaves out what only follows from an earlier one.

`changes.ts` on both sides has the edits that messages suggest, and `src/parsers/shared/fixes.ts` tries each one before it is offered.

`src/parsers/linker` finds what the linker would reject, and `src/typing` decides what to change while someone types. `src/project` finds which files share a name and checks a rename; it does not depend on VS Code. `src/formatters` has the two formatters, and `src/providers` connects all of it to VS Code.
