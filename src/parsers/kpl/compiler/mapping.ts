// Ported from mapping.cc of the KPL Compiler.
//
// Copyright 2002-2007, Harry H. Porter III
//
// This file may be freely copied, modified and compiled, on the sole
// condition that if you modify it...
//   (1) Your name and the date of modification is added to this comment
//       under "Modifications by", and
//   (2) Your name and the date of modification is added to the printHelp()
//       routine in file "main.cc" under "Modifications by".
//
// Original Author:
//   06/15/02 - Harry H. Porter III
//
// Modifications by:
//   03/15/06 - Harry H. Porter III
//   12/22/26 - Cooper Morgan - Ported to TypeScript for the kpl-linter extension

import { programLogicError } from "./reporting";
import { NULL } from "./symbols";

/**
 * A symbol table scope, chained to the scope around it.  Iteration follows
 * insertion order, which decides the order some errors are reported in.
 */
export class Mapping<Key, Value> {
  private readonly entries = new Map<Key, Value>();
  private readonly inserted: [Key, Value][] = [];
  private position = 0;

  constructor(readonly superMap: Mapping<Key, Value>) {}

  enter(key: Key, value: Value): void {
    this.inserted.push([key, value]);
    this.entries.set(key, value);
  }

  /** Searches all scopes; NULL if not found. */
  find(key: Key): Value {
    // eslint-disable-next-line @typescript-eslint/no-this-alias
    let map: Mapping<Key, Value> = this;
    while (map !== NULL) {
      if (map.entries.has(key)) {
        return map.entries.get(key) as Value;
      }
      map = map.superMap;
    }
    return NULL;
  }

  /** Searches this scope only; NULL if not found. */
  findInTopScope(key: Key): Value {
    return this.entries.get(key) ?? NULL;
  }

  alreadyDefined(key: Key): boolean {
    return this.entries.has(key);
  }

  // The mapping holds its own iterator, so nested loops over one mapping
  // disturb each other, just as in the C++.
  getFirst(): Value {
    this.position = 0;
    return this.current();
  }

  getNext(): Value {
    if (this.position >= this.inserted.length) {
      programLogicError(
        "Mapping getNext called after end of list already reached",
      );
    }
    this.position++;
    return this.current();
  }

  getItsKey(): Key {
    if (this.position >= this.inserted.length) {
      programLogicError("Mapping getItsKey called but last was NULL");
    }
    return this.inserted[this.position][0];
  }

  values(): IterableIterator<Value> {
    return this.entries.values();
  }

  private current(): Value {
    if (this.position >= this.inserted.length) {
      return NULL;
    }
    return this.inserted[this.position][1];
  }
}
