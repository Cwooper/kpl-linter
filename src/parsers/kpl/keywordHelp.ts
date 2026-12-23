// What the words of KPL do, for a hover.  Every example has to compile; see the
// test, which has the names that they use.

export interface WordHelp {
  /** A short example, or how a built-in function is declared. */
  readonly code: string;
  readonly text: string;
}

/** For a keyword, or the name of a built-in function. */
export function describeWord(word: string): WordHelp | undefined {
  const help = HELP.get(word);
  return help && { code: help[0], text: help[1] };
}

export function isBuiltInFunction(word: string): boolean {
  return BUILT_IN_FUNCTIONS.has(word);
}

const CONVERSION = "KPL does this by itself where it is needed.";

const BUILT_IN_FUNCTIONS = new Map<string, [code: string, text: string]>([
  [
    "charToInt",
    [
      "function charToInt (c: char) returns int",
      `The code of a character, from -128 to 127.  ${CONVERSION}`,
    ],
  ],
  [
    "doubleToInt",
    [
      "function doubleToInt (d: double) returns int",
      "Leaves out what is behind the decimal point: 4.9 gives 4, and -4.9 gives -4.",
    ],
  ],
  [
    "intToChar",
    [
      "function intToChar (i: int) returns char",
      "The character with this code.  Only the lowest 8 bits are used.",
    ],
  ],
  [
    "intToDouble",
    ["function intToDouble (i: int) returns double", CONVERSION],
  ],
  [
    "negInf",
    ["function negInf () returns double", "Negative infinity, as a 'double'."],
  ],
  [
    "negZero",
    [
      "function negZero () returns double",
      "The 'double' -0.0, whose bits differ from those of 0.0.",
    ],
  ],
  [
    "posInf",
    ["function posInf () returns double", "Positive infinity, as a 'double'."],
  ],
  [
    "ptrToBool",
    [
      "function ptrToBool (p: ptr to anyType) returns bool",
      `Is false for 'null' and true for any other pointer.  ${CONVERSION}`,
    ],
  ],
]);

const HELP = new Map<string, [code: string, text: string]>([
  ...BUILT_IN_FUNCTIONS,
  [
    "alloc",
    [
      "p = alloc Person\nnumbers = alloc array of int { 10 of 0 }",
      "Makes an object, a record, or an array in the heap, and gives a pointer to it.  Fields without a value are zero, but the elements of an array need values in braces.",
    ],
  ],
  [
    "anyType",
    [
      "class Box [T: anyType]\n  superclass Object\nendClass",
      "Any type at all.  It is used for type parameters and behind 'ptr to', but a variable cannot have it, since its size is not known.",
    ],
  ],
  [
    "array",
    [
      "var line: array [80] of char",
      "Elements of one type, counted from 0.  How many there are is stored in front of them, and each index is checked against it when the program runs.",
    ],
  ],
  [
    "arraySize",
    [
      "for i = 0 to numbers arraySize - 1\n  sum = sum + numbers [i]\nendFor",
      "The number of elements, which every array has stored in front of them.  It is 0 for an array that was never given a value.",
    ],
  ],
  [
    "asInteger",
    ["address = p asInteger", "The address in a pointer, as an 'int'."],
  ],
  [
    "asPtrTo",
    [
      "p = address asPtrTo Person",
      "Takes an address, or another pointer, as a pointer to this type.  Nothing checks that there is such a thing at that address, so this needs the option -unsafe.",
    ],
  ],
  [
    "behavior",
    [
      "behavior Counter\n  method next () returns int\n      count = count + 1\n      return count\n    endMethod\nendBehavior",
      "The code of a class: one method for each that the 'class' lists.  It goes into the code file.",
    ],
  ],
  ["bool", ["var done: bool = false", "Either 'true' or 'false', in 1 byte."]],
  [
    "break",
    [
      "while true\n  i = i + 1\n  if i == 10\n    break\n  endIf\nendWhile",
      "Leaves the innermost loop or 'switch'.",
    ],
  ],
  [
    "by",
    [
      "for i = 0 to 100 by 10\n  sum = sum + i\nendFor",
      "How much a 'for' adds each time.  Without it, that is 1.",
    ],
  ],
  [
    "case",
    [
      "switch i\n  case 1:\n  case 2:\n    sum = 10\n    break\n  default:\n    sum = 0\nendSwitch",
      "Where a 'switch' goes on for this value.  Without a 'break' at the end, the statements of the next one run too.",
    ],
  ],
  [
    "catch",
    [
      "try\n  risky ()\ncatch TooMany (count: int):\n  sum = count\nendTry",
      "What to do if the statements after 'try', or anything they call, throw this error.  After that, the program goes on behind 'endTry'.",
    ],
  ],
  [
    "char",
    [
      "var letter: char = 'a'",
      "A character, in 1 byte.  Where an 'int' is needed, it turns into its code; the other way takes 'intToChar'.",
    ],
  ],
  [
    "class",
    [
      "class Counter\n  superclass Object\n  fields\n    count: int\n  methods\n    next () returns int\nendClass",
      "The fields and methods that objects of this class have.  The code of the methods is in a 'behavior'.",
    ],
  ],
  [
    "code",
    [
      "code Main\n  function main ()\n    endFunction\nendCode",
      "The code file of a package, 'Main.k' here.  What is only in it, and not in the header file, cannot be used by other packages.",
    ],
  ],
  [
    "const",
    [
      "const\n  SIZE = 100\n  LAST = SIZE - 1",
      "Names for values that are worked out when the program is compiled.",
    ],
  ],
  [
    "continue",
    [
      "for i = 1 to 10\n  if i % 2 == 0\n    continue\n  endIf\n  sum = sum + i\nendFor",
      "Skips the rest of the innermost loop's body and goes on with its next round.",
    ],
  ],
  [
    "debug",
    [
      "i = 5\ndebug\ni = i + 1",
      "Stops the program here and gives you the prompt of the BLITZ emulator.  Enter 'go' there to go on.",
    ],
  ],
  [
    "default",
    [
      "switch i\n  case 1:\n    sum = 10\n    break\n  default:\n    sum = 0\nendSwitch",
      "Where a 'switch' goes on for a value that no 'case' has.  Without it, nothing happens then.",
    ],
  ],
  [
    "do",
    [
      "do\n  i = i / 2\nuntil i == 0",
      "A loop that checks its condition at the end, so its body runs at least once.",
    ],
  ],
  [
    "double",
    [
      "var ratio: double = 0.5",
      "A floating-point number, in 8 bytes.  Where one is needed, an 'int' turns into it; the other way takes 'doubleToInt'.",
    ],
  ],
  [
    "else",
    [
      "if i > 0\n  sum = i\nelse\n  sum = 0\nendIf",
      "What to do if the condition of the 'if', and of every 'elseIf', is false.",
    ],
  ],
  [
    "elseIf",
    [
      "if i > 0\n  sum = 1\nelseIf i < 0\n  sum = -1\nendIf",
      "Another condition, which is only checked if those above it are false.  It needs no 'endIf' of its own.",
    ],
  ],
  [
    "enum",
    [
      "enum READY = 1, RUNNING, BLOCKED",
      "Names for the numbers from this one on: RUNNING is 2 here, and BLOCKED is 3.  Without a first number, they start at 1.",
    ],
  ],
  [
    "errors",
    [
      "errors\n  DiskFull (sector: int)",
      "The errors that can be used with 'throw' and 'catch', with what they pass on.",
    ],
  ],
  [
    "extends",
    [
      "interface Sized\n  extends Named\n  messages\n    size () returns int\nendInterface",
      "Adds all messages of these other interfaces to this one.",
    ],
  ],
  [
    "external",
    [
      "functions\n  external Swap (a, b: ptr to int)",
      "This function is written in assembly.  When it starts, its first argument is at [r15+4], which is also where its result goes.",
    ],
  ],
  ["false", ["done = false", "One of the two values of a 'bool'."]],
  [
    "fields",
    [
      "class Point\n  superclass Object\n  fields\n    x, y: int\nendClass",
      "The variables that each object of the class has, after those of its superclass.",
    ],
  ],
  [
    "for",
    [
      "for i = 1 to 10\n  sum = sum + i\nendFor\nfor (i = 1; i <= 10; i = i + 1)\n  sum = sum + i\nendFor",
      "Counts up to the last value, which is included and only worked out once.  The other way to write it is that of C.",
    ],
  ],
  [
    "free",
    [
      "free p",
      "Gives the memory of something made with 'alloc' back to the heap.  No pointer to it may be used after that, so this needs the option -unsafe.",
    ],
  ],
  [
    "function",
    [
      "function twice (i: int) returns int\n    return i * 2\n  endFunction",
      "A function.  A header file lists those that other packages can use under 'functions'.  As a type, as in 'ptr to function (int)', it stands for any function with these parameters.",
    ],
  ],
  [
    "functions",
    [
      "functions\n  main ()\n  countLegs (a: int) returns int",
      "In a header file, the functions that other packages can use.  Their code is in the code file.",
    ],
  ],
  [
    "header",
    [
      "header Main\n  uses System\n  functions\n    main ()\nendHeader",
      "The header file of a package, 'Main.h' here: what other packages can use of it.",
    ],
  ],
  [
    "if",
    [
      "if i > 0 && p\n  sum = i\nendIf",
      "The condition is a 'bool'.  A pointer can be one too, and is true unless it is 'null'.",
    ],
  ],
  [
    "implements",
    [
      "class Dog\n  implements Named\n  superclass Object\n  methods\n    name () returns ptr to array of char\nendClass",
      "The class has a method for every message of these interfaces, so that a 'ptr to Named' can point to its objects.",
    ],
  ],
  [
    "infix",
    [
      "class Vector\n  superclass Object\n  methods\n    infix ** (other: ptr to Vector) returns int\nendClass",
      "A method that is written between two values, as in 'a ** b'.  It has one parameter and returns a value.",
    ],
  ],
  [
    "int",
    [
      "var count: int = 0x10",
      "A number from -2147483648 to 2147483647, in 4 bytes.",
    ],
  ],
  [
    "interface",
    [
      "interface Named\n  messages\n    name () returns ptr to array of char\nendInterface",
      "Messages that objects of different classes understand.  A class says with 'implements' that it has a method for each of them.",
    ],
  ],
  [
    "isInstanceOf",
    [
      "if p isInstanceOf Student\n  sum = sum + 1\nendIf",
      "Whether an object is of exactly this class; a subclass does not count, but does for 'isKindOf'.  The program stops if the pointer is 'null'.",
    ],
  ],
  [
    "isKindOf",
    [
      "if p isKindOf Student\n  s = p asPtrTo Student\nendIf",
      "Whether an object is of this class or a subclass of it, or of a class that implements this interface.  The program stops if the pointer is 'null'.",
    ],
  ],
  [
    "messages",
    [
      "interface Named\n  messages\n    name () returns ptr to array of char\nendInterface",
      "What the objects of an interface understand.  In a class, these are its 'methods'.",
    ],
  ],
  [
    "method",
    [
      "behavior Counter\n  method next () returns int\n      count = count + 1\n      return count\n    endMethod\nendBehavior",
      "The code of one of the methods that the class lists.  It can use the fields of its object by their names.",
    ],
  ],
  [
    "methods",
    [
      "class Counter\n  superclass Object\n  fields\n    count: int\n  methods\n    next () returns int\nendClass",
      "The methods that the class adds, or has its own version of, besides those of its superclass.  Their code is in the 'behavior'.",
    ],
  ],
  [
    "new",
    [
      "person = new Person\nten = new array of int { 10 of 0 }",
      "Makes an object, a record, or an array to store in a variable.  'alloc' puts it into the heap instead and gives a pointer to it.",
    ],
  ],
  [
    "null",
    [
      "p = null",
      "The pointer that points to nothing.  The program stops with an error if it is followed.",
    ],
  ],
  [
    "of",
    [
      "numbers = alloc array of int { 1, 2, 8 of 0 }",
      "Stands in front of the type of an array's elements, or between a count and the value to repeat.",
    ],
  ],
  [
    "prefix",
    [
      "class Vector\n  superclass Object\n  methods\n    prefix ~ () returns int\nendClass",
      "A method that is written in front of a value, as in '~a'.  It has no parameters and returns a value.",
    ],
  ],
  [
    "ptr",
    [
      "var first: ptr to Person = null",
      "The address of something of this type, in 4 bytes, or 'null'.  '&x' is the address of a variable, and '*p' is what a pointer points to.",
    ],
  ],
  [
    "record",
    [
      "type Pair = record\n  first: int\n  second: int\nendRecord",
      "Fields that are stored one after the other.  Unlike an object, a record has no methods.",
    ],
  ],
  [
    "renaming",
    [
      "header Main\n  uses System renaming print to printText\nendHeader",
      "Another name in this package for something from a used one, for when two packages have the same name.",
    ],
  ],
  [
    "return",
    [
      "function half (i: int) returns int\n    return i / 2\n  endFunction",
      "Leaves the function or method, with a value if its heading has 'returns'.",
    ],
  ],
  [
    "returns",
    [
      "function half (i: int) returns int\n    return i / 2\n  endFunction",
      "The type of the result.  A function or method without it has none.",
    ],
  ],
  [
    "self",
    [
      "self.next ()",
      "In a method, a pointer to the object that it was called on.  The fields of that object can be used without it.",
    ],
  ],
  [
    "sizeOf",
    [
      "i = sizeOf Person",
      "The size of a type in bytes, worked out when the program is compiled.",
    ],
  ],
  [
    "super",
    [
      "super.next ()",
      "Calls the method of the superclass, even if this class has its own version of it.",
    ],
  ],
  [
    "superclass",
    [
      "class Student\n  superclass Person\n  fields\n    grade: int\nendClass",
      "The class whose fields and methods this one has as well.  Every class but 'Object' needs one.",
    ],
  ],
  [
    "switch",
    [
      "switch i\n  case 1:\n  case 2:\n    sum = 10\n    break\n  default:\n    sum = 0\nendSwitch",
      "Goes on at the 'case' with this value.  Without a 'break' at the end, the statements of the next one run too.",
    ],
  ],
  [
    "throw",
    [
      "if i > 100\n  throw TooMany (i)\nendIf",
      "Goes on at the innermost 'catch' for this error, in this function or in one that called it, and leaves everything in between.",
    ],
  ],
  [
    "to",
    [
      "for i = 1 to 10\n  sum = sum + i\nendFor",
      "In a 'for', the last value, which is included.  In 'ptr to', it is followed by the type of what is there.",
    ],
  ],
  ["true", ["done = true", "One of the two values of a 'bool'."]],
  [
    "try",
    [
      "try\n  risky ()\ncatch TooMany (count: int):\n  sum = count\nendTry",
      "Runs these statements.  If one of them, or anything they call, throws an error that has a 'catch' here, the program goes on there.",
    ],
  ],
  [
    "type",
    [
      "type\n  Name = array [20] of char\n  Names = array [10] of Name",
      "Names for types.  They mean the same as what they stand for.",
    ],
  ],
  [
    "typeOfNull",
    ["var nothing: typeOfNull = null", "The type of 'null', and of nothing else."],
  ],
  [
    "until",
    [
      "do\n  i = i / 2\nuntil i == 0",
      "Ends the loop once this condition is true, unlike a 'while' in C.",
    ],
  ],
  [
    "uses",
    [
      "header Main\n  uses System, List\nendHeader",
      "What is in the header files of these packages can be used here, and so can what they use themselves, except for their errors.",
    ],
  ],
  [
    "var",
    [
      "var\n  count: int = 1\n  name: ptr to array of char",
      "Variables, each with a type.  Those without a value start out as zero, 'false', or 'null'.",
    ],
  ],
  [
    "void",
    [
      "var anything: ptr to void",
      "Only used in 'ptr to void', a pointer that can be stored in any other one, and the other way around.  Nothing checks that, so it needs the option -unsafe.",
    ],
  ],
  [
    "while",
    [
      "while p\n  p = p.next\nendWhile",
      "Repeats its body as long as the condition is true.  A pointer is true unless it is 'null'.",
    ],
  ],
]);
