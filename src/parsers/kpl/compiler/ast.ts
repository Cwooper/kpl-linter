// Ported from ast.h of the KPL Compiler.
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
import type { Token } from "./lexer";
import type { Mapping } from "./mapping";
import { g } from "./state";
import { NULL, Op } from "./symbols";

export class AstNode {
  /** Where the node is reported; for declarations and uses, the name. */
  tokn: Token;
  /** Last token of a construct with a body.  Not in the C++; may be NULL. */
  endTokn: Token = NULL;
  /**
   * For the value of a constant that was put in place of its name: where the
   * name was.  The compiler reports errors at the constant itself.  Not in
   * the C++; otherwise NULL.
   */
  usedAt: Token = NULL;
  /** What "checkTypes" returned for this node.  Not in the C++. */
  checkedType: Type = NULL;
  constructor(public op: Op) {
    this.tokn = g.token;
    if (g.parsing) g.parsedNodes.push(this);
  }
  positionAt(node: AstNode): void {
    this.tokn = node.tokn;
    this.usedAt = node.usedAt;
  }
  positionAtToken(tok: Token): void {
    this.tokn = tok;
  }
}

/** Dispatch table offsets, shared so that they can be keys in a Mapping. */
export class Offset {
  ivalue: number = 0;
  nextOffset: Offset = NULL;
}

export class AbstractStack {
  element: Abstract = NULL;
  next: AbstractStack = NULL;
}

export class Header extends AstNode {
  next: Header = NULL;
  packageName: string = NULL;
  uses: Uses = NULL;
  consts: ConstDecl = NULL;
  errors: ErrorDecl = NULL;
  globals: Global = NULL;
  typeDefs: TypeDef = NULL;
  functionProtos: FunctionProto = NULL;
  interfaces: Interface = NULL;
  classes: ClassDef = NULL;
  /** A hash of the token sequence. */
  hashVal: number = 0;
  /** 0=unseen, 1=processing, 2=done */
  mark: number = 0;
  /** Used in topoProcessAllPackages */
  tempNext: Header = NULL;
  /** The FunctionProtos, Interfaces, and ClassDefs by name. */
  packageMapping: Mapping<string, AstNode> = NULL;
  errorMapping: Mapping<string, ErrorDecl> = NULL;
  /** For the main header: the same list as in the code file. */
  functions: FunctionDef = NULL;
  closures: FunctionDef = NULL;
  constructor() {
    super(Op.HEADER);
  }
}

export class Code extends AstNode {
  packageName: string = NULL;
  consts: ConstDecl = NULL;
  errors: ErrorDecl = NULL;
  globals: Global = NULL;
  typeDefs: TypeDef = NULL;
  functions: FunctionDef = NULL;
  interfaces: Interface = NULL;
  classes: ClassDef = NULL;
  behaviors: Behavior = NULL;
  hashVal: number = 0;
  constructor() {
    super(Op.CODE);
  }
}

export class Uses extends AstNode {
  next: Uses = NULL;
  id: string = NULL;
  renamings: Renaming = NULL;
  /** NULL if the header has errors. */
  myDef: Header = NULL;
  constructor() {
    super(Op.USES);
  }
}

export class Renaming extends AstNode {
  next: Renaming = NULL;
  /** e.g., "foo" or "++" */
  from: string = NULL;
  /** e.g., "superFoo" or "^++" */
  to: string = NULL;
  constructor() {
    super(Op.RENAMING);
  }
}

export class Abstract extends AstNode {
  id: string = NULL;
  /** Never NULL. */
  myHeader: Header = NULL;
  /** Chains all classes and interfaces. */
  nextAbstract: Abstract = NULL;
  /** Including itself. */
  knownSubAbstracts: Mapping<Abstract, Abstract> = NULL;
  /** Including itself. */
  superAbstractsInThisPackage: Mapping<Abstract, Abstract> = NULL;
  supersAbstractsInOtherPackages: Mapping<Abstract, Abstract> = NULL;
  /**
   * For a class this includes copies of the MethodProtos of its superclass.  An
   * interface has only its own until "checkExtends" adds the inherited ones.
   */
  selectorMapping: Mapping<string, MethodProto> = NULL;
  offsetToSelector: Mapping<Offset, string> = NULL;
  selectorToOffset: Mapping<string, Offset> = NULL;
  /**
   * The offsets that a related class or interface uses, and for which message.
   * This one may not have the message, but cannot use the offset either.
   */
  unavailableOffsets: Mapping<Offset, string> = NULL;
  /** A label: the dispatch table of a class, the descriptor of an interface. */
  newName: string = NULL;
  constructor(op: Op) {
    super(op);
  }
}

export class Interface extends Abstract {
  next: Interface = NULL;
  typeParms: TypeParm = NULL;
  /** NamedTypes. */
  extends: TypeArg = NULL;
  /** Only its own. */
  methodProtos: MethodProto = NULL;
  /** Copies. */
  inheritedMethodProtos: MethodProto = NULL;
  /** 0=unseen, 1=processing, 2=done */
  mark: number = 0;
  /** Used in topological sorting. */
  tempNext: Interface = NULL;
  /** 1=from the code file, 0=from the header file */
  isPrivate: number = 0;
  constructor() {
    super(Op.INTERFACE);
  }
}

export class ClassDef extends Abstract {
  next: ClassDef = NULL;
  typeParms: TypeParm = NULL;
  implements: TypeArg = NULL;
  /** NULL means "Object". */
  superclass: NamedType = NULL;
  fields: ClassField = NULL;
  /** Copies of the inherited ones come first. */
  methodProtos: MethodProto = NULL;
  inheritedMethodProtos: MethodProto = NULL;
  /** 0=unseen, 1=processing, 2=done */
  mark: number = 0;
  /** Used in topological sorting. */
  tempNext: ClassDef = NULL;
  /** 1=from the code file, 0=from the header file */
  isPrivate: number = 0;
  /** Its own only, moved here from the Behavior. */
  methods: Method = NULL;
  /** NULL if there is none, or after an error. */
  superclassDef: ClassDef = NULL;
  /**
   * From the type parameters of the superclass to the types in our "superclass"
   * clause.
   */
  superclassMapping: Mapping<TypeParm, Type> = NULL;
  /** Includes copies of the inherited ClassFields. */
  classMapping: Mapping<string, AstNode> = NULL;
  /** Its own only. */
  localMethodMapping: Mapping<string, Method> = NULL;
  /** Includes the class pointer; -1 after an error. */
  sizeInBytes: number = -1;
  /** e.g., "Person" or "Person[T]" */
  typeOfSelf: Type = NULL;
  constructor() {
    super(Op.CLASS_DEF);
  }
}

export class Behavior extends AstNode {
  next: Behavior = NULL;
  id: string = NULL;
  methods: Method = NULL;
  constructor() {
    super(Op.BEHAVIOR);
  }
}

export class TypeDef extends AstNode {
  next: TypeDef = NULL;
  id: string = NULL;
  type: Type = NULL;
  mark: number = 0;
  constructor() {
    super(Op.TYPE_DEF);
  }
}

export class ConstDecl extends AstNode {
  next: ConstDecl = NULL;
  id: string = NULL;
  expr: Expression = NULL;
  /** 1=from the code file, 0=from the header file */
  isPrivate: number = 0;
  constructor() {
    super(Op.CONST_DECL);
  }
}

export class ErrorDecl extends AstNode {
  next: ErrorDecl = NULL;
  id: string = NULL;
  parmList: Parameter = NULL;
  /** E.g., "_Error_P_MyPackageName_OriginalName" */
  newName: string = NULL;
  totalParmSize: number = 0;
  constructor() {
    super(Op.ERROR_DECL);
  }
}

export class FunctionProto extends AstNode {
  next: FunctionProto = NULL;
  id: string = NULL;
  parmList: Parameter = NULL;
  /** Never NULL. */
  retType: Type = NULL;
  isExternal: number = 0;
  /** 1=only in the code file, 0=in the header file */
  isPrivate: number = 0;
  myHeader: Header = NULL;
  myFunction: FunctionDef = NULL;
  /** E.g., "bar", "_function_123_foo", "_closure_321" */
  newName: string = NULL;
  /** Includes padding. */
  totalParmSize: number = 0;
  /** -1 for void.  A char or bool is 1 byte, not rounded up to 4. */
  retSize: number = 0;
  constructor() {
    super(Op.FUNCTION_PROTO);
  }
}

export class MethodProto extends AstNode {
  next: MethodProto = NULL;
  /** INFIX, PREFIX, KEYWORD, or NORMAL */
  kind: number = Op.EOF;
  /** e.g., "foo", "+", "at:put:" */
  selector: string = NULL;
  parmList: Parameter = NULL;
  /** Never NULL. */
  retType: Type = NULL;
  /**
   * For a class, NULL only after an error, and it may be a Method of a
   * superclass.  For an interface, always NULL.
   */
  myMethod: Method = NULL;
  /** Includes padding. */
  totalParmSize: number = 0;
  /** See FunctionProto. */
  retSize: number = 0;
  /** Into the dispatch table. */
  offset: number = -1;
  constructor() {
    super(Op.METHOD_PROTO);
  }
}

export class MethOrFunction extends AstNode {
  parmList: Parameter = NULL;
  /** Never NULL. */
  retType: Type = NULL;
  locals: Local = NULL;
  stmts: Statement = NULL;
  frameSize: number = -1;
  /**
   * Methods: e.g., "_Method_P_MyPackageName_47".  Functions: see FunctionProto.
   */
  newName: string = NULL;
  /** 0 if it calls nothing. */
  maxArgBytes: number = -1;
  /** Includes padding. */
  totalParmSize: number = 0;
  containsTry: number = 0;
  /** Where the catch stack is saved. */
  catchStackSave: Local = NULL;
  /** Linked by "nextInMethOrFunction". */
  catchList: Catch = NULL;
  /** First token after the parameters.  Not in the C++. */
  localsTokn: Token = NULL;
  /** First token after the variables.  Not in the C++. */
  bodyTokn: Token = NULL;
  constructor(op: Op) {
    super(op);
  }
}

export class FunctionDef extends MethOrFunction {
  next: FunctionDef = NULL;
  /** NULL for a closure. */
  id: string = NULL;
  /** NULL for a closure, or after an error. */
  myProto: FunctionProto = NULL;
  constructor() {
    super(Op.FUNCTION);
  }
}

export class Method extends MethOrFunction {
  next: Method = NULL;
  /** INFIX, PREFIX, KEYWORD, or NORMAL */
  kind: number = 0;
  /** e.g., "foo", "+", "at:put:" */
  selector: string = NULL;
  /** NULL only after an error. */
  myMethodProto: MethodProto = NULL;
  myClass: ClassDef = NULL;
  constructor() {
    super(Op.METHOD);
  }
}

export class TypeParm extends AstNode {
  next: TypeParm = NULL;
  id: string = NULL;
  type: Type = NULL;
  /** 1=used as the type of a field, local, or parameter */
  fourByteRestricted: number = 0;
  constructor() {
    super(Op.TYPE_PARM);
  }
}

export class TypeArg extends AstNode {
  next: TypeArg = NULL;
  type: Type = NULL;
  /** This and the size are only for the arguments of a FunctionType. */
  offset: number = -1;
  sizeInBytes: number = -1;
  constructor() {
    super(Op.TYPE_ARG);
  }
}

export class Type extends AstNode {
  constructor(op: Op) {
    super(op);
  }
}

export class CharType extends Type {
  constructor() {
    super(Op.CHAR_TYPE);
  }
}

export class IntType extends Type {
  constructor() {
    super(Op.INT_TYPE);
  }
}

export class DoubleType extends Type {
  constructor() {
    super(Op.DOUBLE_TYPE);
  }
}

export class BoolType extends Type {
  constructor() {
    super(Op.BOOL_TYPE);
  }
}

export class VoidType extends Type {
  constructor() {
    super(Op.VOID_TYPE);
  }
}

export class TypeOfNullType extends Type {
  constructor() {
    super(Op.TYPE_OF_NULL_TYPE);
  }
}

export class AnyType extends Type {
  constructor() {
    super(Op.ANY_TYPE);
  }
}

export class PtrType extends Type {
  baseType: Type = NULL;
  constructor() {
    super(Op.PTR_TYPE);
  }
}

export class ArrayType extends Type {
  /** NULL for "array [*] of ...". */
  sizeExpr: Expression = NULL;
  baseType: Type = NULL;
  /** -1 for "array [*] of ...", or after an error. */
  sizeInBytes: number = -1;
  sizeOfElements: number = -1;
  constructor() {
    super(Op.ARRAY_TYPE);
  }
}

export class RecordType extends Type {
  /** NULL only after a syntax error. */
  fields: RecordField = NULL;
  /** Always a multiple of 4. */
  sizeInBytes: number = -1;
  fieldMapping: Mapping<string, RecordField> = NULL;
  constructor() {
    super(Op.RECORD_TYPE);
  }
}

export class FunctionType extends Type {
  parmTypes: TypeArg = NULL;
  /** Never NULL. */
  retType: Type = NULL;
  /** The size of the parameters or of the return value, whichever is greater. */
  totalParmSize: number = -1;
  /** See FunctionProto. */
  retSize: number = 0;
  constructor() {
    super(Op.FUNCTION_TYPE);
  }
}

export class NamedType extends Type {
  id: string = NULL;
  typeArgs: TypeArg = NULL;
  /** Interface, ClassDef, TypeParm, or TypeDef; NULL after an error. */
  myDef: AstNode = NULL;
  /** Only for a class or interface. */
  subst: Mapping<TypeParm, Type> = NULL;
  constructor() {
    super(Op.NAMED_TYPE);
  }
}

export class Statement extends AstNode {
  next: Statement = NULL;
  constructor(op: Op) {
    super(op);
  }
}

export class IfStmt extends Statement {
  expr: Expression = NULL;
  thenStmts: Statement = NULL;
  elseStmts: Statement = NULL;
  constructor() {
    super(Op.IF_STMT);
  }
}

export class AssignStmt extends Statement {
  lvalue: Expression = NULL;
  expr: Expression = NULL;
  /** How much to copy. */
  sizeInBytes: number = -1;
  /** Which check "checkAssignment" found is needed at run time, or 0. */
  dynamicCheck: number = 0;
  /** For dynamicCheck 2 and 3. */
  classDef: ClassDef = NULL;
  /** The number of elements, or for dynamicCheck 7 the size of each. */
  arraySize: number = -1;
  constructor() {
    super(Op.ASSIGN_STMT);
  }
}

export class CallStmt extends Statement {
  expr: CallExpr = NULL;
  constructor() {
    super(Op.CALL_STMT);
  }
}

export class SendStmt extends Statement {
  expr: SendExpr = NULL;
  constructor() {
    super(Op.SEND_STMT);
  }
}

export class WhileStmt extends Statement {
  expr: Expression = NULL;
  stmts: Statement = NULL;
  containsAnyBreaks: number = 0;
  containsAnyContinues: number = 0;
  topLabel: string = NULL;
  exitLabel: string = NULL;
  constructor() {
    super(Op.WHILE_STMT);
  }
}

export class DoStmt extends Statement {
  stmts: Statement = NULL;
  expr: Expression = NULL;
  containsAnyBreaks: number = 0;
  containsAnyContinues: number = 0;
  exitLabel: string = NULL;
  testLabel: string = NULL;
  constructor() {
    super(Op.DO_STMT);
  }
}

export class BreakStmt extends Statement {
  /** A FOR_STMT, DO_STMT, WHILE_STMT, or SWITCH_STMT. */
  enclosingStmt: Statement = NULL;
  constructor() {
    super(Op.BREAK_STMT);
  }
}

export class ContinueStmt extends Statement {
  /** A FOR_STMT, DO_STMT, or WHILE_STMT. */
  enclosingStmt: Statement = NULL;
  constructor() {
    super(Op.CONTINUE_STMT);
  }
}

export class ReturnStmt extends Statement {
  expr: Expression = NULL;
  /** Never NULL. */
  enclosingMethOrFunction: MethOrFunction = NULL;
  /** See FunctionProto. */
  retSize: number = 0;
  constructor() {
    super(Op.RETURN_STMT);
  }
}

export class ForStmt extends Statement {
  lvalue: Expression = NULL;
  expr1: Expression = NULL;
  expr2: Expression = NULL;
  /** NULL means a step of 1. */
  expr3: Expression = NULL;
  stmts: Statement = NULL;
  containsAnyBreaks: number = 0;
  containsAnyContinues: number = 0;
  incrLabel: string = NULL;
  exitLabel: string = NULL;
  constructor() {
    super(Op.FOR_STMT);
  }
}

export class SwitchStmt extends Statement {
  expr: Expression = NULL;
  caseList: Case = NULL;
  defaultStmts: Statement = NULL;
  containsAnyBreaks: number = 0;
  /** Without one, an unexpected value is an error at run time. */
  defaultIncluded: number = 0;
  /** The range of the case values. */
  lowValue: number = 0x7fffffff;
  highValue: number = -2147483648;
  exitLabel: string = NULL;
  constructor() {
    super(Op.SWITCH_STMT);
  }
}

export class TryStmt extends Statement {
  stmts: Statement = NULL;
  /** NULL only after an error. */
  catchList: Catch = NULL;
  constructor() {
    super(Op.TRY_STMT);
  }
}

export class ThrowStmt extends Statement {
  id: string = NULL;
  argList: Argument = NULL;
  myDef: ErrorDecl = NULL;
  constructor() {
    super(Op.THROW_STMT);
  }
}

export class FreeStmt extends Statement {
  expr: Expression = NULL;
  constructor() {
    super(Op.FREE_STMT);
  }
}

export class DebugStmt extends Statement {
  constructor() {
    super(Op.DEBUG_STMT);
  }
}

export class Case extends AstNode {
  next: Case = NULL;
  expr: Expression = NULL;
  ivalue: number = 0;
  stmts: Statement = NULL;
  label: string = NULL;
  constructor() {
    super(Op.CASE);
  }
}

export class Catch extends AstNode {
  /** The catches of a TryStmt. */
  next: Catch = NULL;
  /** The catches of a function or method. */
  nextInMethOrFunction: Catch = NULL;
  id: string = NULL;
  parmList: Parameter = NULL;
  stmts: Statement = NULL;
  myDef: ErrorDecl = NULL;
  label: string = NULL;
  enclosingMethOrFunction: MethOrFunction = NULL;
  constructor() {
    super(Op.CATCH);
  }
}

export class VarDecl extends AstNode {
  id: string = NULL;
  next: VarDecl = NULL;
  /** NULL for temporaries. */
  type: Type = NULL;
  /** Not for a Global. */
  offset: number = -1;
  sizeInBytes: number = -1;
  varDescLabel: string = NULL;
  constructor(op: Op) {
    super(op);
  }
}

export class Global extends VarDecl {
  initExpr: Expression = NULL;
  /** 1=from the code file, 0=from the header file */
  isPrivate: number = 0;
  constructor() {
    super(Op.GLOBAL);
  }
}

export class Local extends VarDecl {
  initExpr: Expression = NULL;
  wasUsed: number = 0;
  constructor() {
    super(Op.LOCAL);
  }
}

export class Parameter extends VarDecl {
  /** Only in a Catch: where a throw puts the value. */
  throwSideOffset: number = -1;
  constructor() {
    super(Op.PARAMETER);
  }
}

export class ClassField extends VarDecl {
  constructor() {
    super(Op.CLASS_FIELD);
  }
}

export class RecordField extends VarDecl {
  constructor() {
    super(Op.RECORD_FIELD);
  }
}

export class Expression extends AstNode {
  constructor(op: Op) {
    super(op);
  }
}

export class Constant extends Expression {
  constructor(op: Op) {
    super(op);
  }
}

export class IntConst extends Constant {
  ivalue: number = 0;
  constructor() {
    super(Op.INT_CONST);
  }
}

export class DoubleConst extends Constant {
  rvalue: number = 0.0;
  next: DoubleConst = NULL;
  nameOfConstant: string = NULL;
  constructor() {
    super(Op.DOUBLE_CONST);
  }
}

export class CharConst extends Constant {
  ivalue: number = 63;
  constructor() {
    super(Op.CHAR_CONST);
  }
}

export class StringConst extends Constant {
  svalue: string = NULL;
  next: StringConst = NULL;
  nameOfConstant: string = NULL;
  constructor() {
    super(Op.STRING_CONST);
  }
}

export class BoolConst extends Constant {
  constructor(public ivalue: number) {
    super(Op.BOOL_CONST);
  }
}

export class NullConst extends Constant {
  constructor() {
    super(Op.NULL_CONST);
  }
}

export class CallExpr extends Expression {
  id: string = NULL;
  argList: Argument = NULL;
  /**
   * A FunctionProto, Local, Global, Parameter, or ClassField; NULL for a
   * primitive, or after an error.
   */
  myDef: AstNode = NULL;
  /** 0 if it is not a primitive. */
  primitiveSymbol: number = 0;
  /** See FunctionProto; also -1 for a primitive. */
  retSize: number = -1;
  constructor() {
    super(Op.CALL_EXPR);
  }
}

export class SendExpr extends Expression {
  /** e.g., "meth", "+", "at:put:" */
  selector: string = NULL;
  receiver: Expression = NULL;
  argList: Argument = NULL;
  /** INFIX, PREFIX, KEYWORD, or NORMAL */
  kind: number = Op.EOF;
  /** 0 if it is not a primitive. */
  primitiveSymbol: number = 0;
  /** NULL for a primitive. */
  myProto: MethodProto = NULL;
  constructor() {
    super(Op.SEND_EXPR);
  }
}

export class SelfExpr extends Expression {
  constructor() {
    super(Op.SELF_EXPR);
  }
}

export class SuperExpr extends Expression {
  constructor() {
    super(Op.SUPER_EXPR);
  }
}

export class FieldAccess extends Expression {
  expr: Expression = NULL;
  id: string = NULL;
  /** The field.  Not in the C++. */
  myDef: VarDecl = NULL;
  offset: number = 0;
  constructor() {
    super(Op.FIELD_ACCESS);
  }
}

export class ArrayAccess extends Expression {
  arrayExpr: Expression = NULL;
  indexExpr: Expression = NULL;
  sizeOfElements: number = -1;
  constructor() {
    super(Op.ARRAY_ACCESS);
  }
}

export class Constructor extends Expression {
  /** An array, class, or record type. */
  type: Type = NULL;
  countValueList: CountValue = NULL;
  fieldInits: FieldInit = NULL;
  /** Of the whole object. */
  sizeInBytes: number = -1;
  /** NULL if it is not of a class. */
  myClass: ClassDef = NULL;
  /** CLASS, RECORD, or ARRAY */
  kind: number = -1;
  /** NEW or ALLOC */
  allocKind: number = 0;
  constructor() {
    super(Op.CONSTRUCTOR);
  }
}

export class ClosureExpr extends Expression {
  function: FunctionDef = NULL;
  constructor() {
    super(Op.CLOSURE_EXPR);
  }
}

export class VariableExpr extends Expression {
  id: string = NULL;
  myDef: AstNode = NULL;
  constructor() {
    super(Op.VARIABLE_EXPR);
  }
}

export class AsPtrToExpr extends Expression {
  expr: Expression = NULL;
  type: Type = NULL;
  constructor() {
    super(Op.AS_PTR_TO_EXPR);
  }
}

export class AsIntegerExpr extends Expression {
  expr: Expression = NULL;
  constructor() {
    super(Op.AS_INTEGER_EXPR);
  }
}

export class ArraySizeExpr extends Expression {
  expr: Expression = NULL;
  constructor() {
    super(Op.ARRAY_SIZE_EXPR);
  }
}

export class IsInstanceOfExpr extends Expression {
  expr: Expression = NULL;
  type: Type = NULL;
  classDef: ClassDef = NULL;
  constructor() {
    super(Op.IS_INSTANCE_OF_EXPR);
  }
}

export class IsKindOfExpr extends Expression {
  expr: Expression = NULL;
  type: Type = NULL;
  classOrInterface: Abstract = NULL;
  constructor() {
    super(Op.IS_KIND_OF_EXPR);
  }
}

export class SizeOfExpr extends Expression {
  type: Type = NULL;
  constructor() {
    super(Op.SIZE_OF_EXPR);
  }
}

export class DynamicCheck extends Expression {
  expr: Expression = NULL;
  /**
   * What is being copied:
   *    8: an object, ... := *objPtr
   *    9: an array, arr[10] := arr[10]
   *   10: an array, arr[10] := arr[*]
   */
  kind: number = -1;
  /** This and the size are only for kinds 9 and 10. */
  expectedArraySize: number = -1;
  arraySizeInBytes: number = -1;
  /** Only for kind 8. */
  expectedClassDef: ClassDef = NULL;
  constructor() {
    super(Op.DYNAMIC_CHECK);
  }
}

export class Argument extends AstNode {
  next: Argument = NULL;
  expr: Expression = NULL;
  tempName: AstNode = NULL;
  offset: number = -1;
  sizeInBytes: number = -1;
  constructor() {
    super(Op.ARGUMENT);
  }
}

export class CountValue extends AstNode {
  /** NULL means 1. */
  count: Expression = NULL;
  value: Expression = NULL;
  next: CountValue = NULL;
  countTemp: AstNode = NULL;
  valueTemp: AstNode = NULL;
  constructor() {
    super(Op.COUNT_VALUE);
  }
}

export class FieldInit extends AstNode {
  next: FieldInit = NULL;
  id: string = NULL;
  expr: Expression = NULL;
  /** The field.  Not in the C++. */
  myDef: VarDecl = NULL;
  offset: number = -1;
  sizeInBytes: number = -1;
  constructor() {
    super(Op.FIELD_INIT);
  }
}
