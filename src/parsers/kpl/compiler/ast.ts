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
  /** e.g., "MyPack" */
  packageName: string = NULL;
  /** Linked list, may be NULL */
  uses: Uses = NULL;
  /** Linked list, may be NULL */
  consts: ConstDecl = NULL;
  /** Linked list, may be NULL */
  errors: ErrorDecl = NULL;
  /** Linked list, may be NULL */
  globals: Global = NULL;
  /** Linked list, may be NULL */
  typeDefs: TypeDef = NULL;
  /** Linked list, may be NULL */
  functionProtos: FunctionProto = NULL;
  /** Linked list, may be NULL */
  interfaces: Interface = NULL;
  /** Linked list, may be NULL */
  classes: ClassDef = NULL;
  /** The pseudo-random code for this token sequence */
  hashVal: number = 0;
  /** 0=unseen, 1=processing, 2=done */
  mark: number = 0;
  /** Used in topoProcessAllPackages */
  tempNext: Header = NULL;
  /** FunctionProto, Interface, ClassDef */
  packageMapping: Mapping<string, AstNode> = NULL;
  errorMapping: Mapping<string, ErrorDecl> = NULL;
  /** For mainHeader; same as in code file */
  functions: FunctionDef = NULL;
  /** All closures we have encountered; */
  closures: FunctionDef = NULL;
  constructor() {
    super(Op.HEADER);
  }
}

export class Code extends AstNode {
  /** e.g., "MyPack" */
  packageName: string = NULL;
  /** Linked list, may be NULL */
  consts: ConstDecl = NULL;
  /** Linked list, may be NULL */
  errors: ErrorDecl = NULL;
  /** Linked list, may be NULL */
  globals: Global = NULL;
  /** Linked list, may be NULL */
  typeDefs: TypeDef = NULL;
  /** Linked list, may be NULL */
  functions: FunctionDef = NULL;
  /** Linked list, may be NULL */
  interfaces: Interface = NULL;
  /** Linked list, may be NULL */
  classes: ClassDef = NULL;
  /** Linked list, may be NULL */
  behaviors: Behavior = NULL;
  /** The pseudo-random code for this token sequence */
  hashVal: number = 0;
  constructor() {
    super(Op.CODE);
  }
}

export class Uses extends AstNode {
  next: Uses = NULL;
  /** name of package (e.g., "SysPack") */
  id: string = NULL;
  /** Linked list, may be NULL */
  renamings: Renaming = NULL;
  /** Null if errors in topoProcessing Headers */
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
  /** E.g., "MyClass" or "MyInterface" */
  id: string = NULL;
  /** Never NULL (set in topoProcessClasses / Interfaces) */
  myHeader: Header = NULL;
  /** A list of all classes & interfaces */
  nextAbstract: Abstract = NULL;
  /** . (including self) */
  knownSubAbstracts: Mapping<Abstract, Abstract> = NULL;
  /** . (including self) */
  superAbstractsInThisPackage: Mapping<Abstract, Abstract> = NULL;
  /** . not in this package */
  supersAbstractsInOtherPackages: Mapping<Abstract, Abstract> = NULL;
  /** For Classes: This includes copies of MethodProtos inherited from our superclass For Interfaces: Initially this includes only the local MethodProtos from this interface; after "checkExtends" it includes inherited MethodProtos, too */
  selectorMapping: Mapping<string, MethodProto> = NULL;
  /** . */
  offsetToSelector: Mapping<Offset, string> = NULL;
  /** . */
  selectorToOffset: Mapping<string, Offset> = NULL;
  /** . in this Abstract (and for which message); (The message may not be in this Abstract, but the offset in nonetheless occupied.) */
  unavailableOffsets: Mapping<Offset, string> = NULL;
  /** ClassDef: label on dispatch table Interface: label on Interface Descriptor */
  newName: string = NULL;
  constructor(op: Op) {
    super(op);
  }
}

export class Interface extends Abstract {
  next: Interface = NULL;
  /** Linked list, may be NULL */
  typeParms: TypeParm = NULL;
  /** Linked list of NamedTypes, may be NULL */
  extends: TypeArg = NULL;
  /** Linked list, may be NULL (locals only) */
  methodProtos: MethodProto = NULL;
  /** A list of (copies of) inherited messages */
  inheritedMethodProtos: MethodProto = NULL;
  /** 0=unseen, 1=processing, 2=done */
  mark: number = 0;
  /** temp, used in topo-sorting */
  tempNext: Interface = NULL;
  /** 1=from code file, 0=from header file */
  isPrivate: number = 0;
  constructor() {
    super(Op.INTERFACE);
  }
}

export class ClassDef extends Abstract {
  next: ClassDef = NULL;
  /** Linked list, may be NULL */
  typeParms: TypeParm = NULL;
  /** Linked list, may be NULL */
  implements: TypeArg = NULL;
  /** NULL means class = "Object" */
  superclass: NamedType = NULL;
  /** Linked list, may be NULL */
  fields: ClassField = NULL;
  /** Linked list, may be NULL, in order (copies of inherited protos added at front) */
  methodProtos: MethodProto = NULL;
  /** A list of (copies of) inherited messages */
  inheritedMethodProtos: MethodProto = NULL;
  /** 0=unseen, 1=processing, 2=done */
  mark: number = 0;
  /** temp var, used in topo-sorting */
  tempNext: ClassDef = NULL;
  /** 1=from code file, 0=from header file */
  isPrivate: number = 0;
  /** From Behavior, may be NULL; Does not include inherited methods. */
  methods: Method = NULL;
  /** To our superclass, NULL if errors or none */
  superclassDef: ClassDef = NULL;
  /** superclass's ClassDef to types in our 'superclass' clause */
  superclassMapping: Mapping<TypeParm, Type> = NULL;
  /** Includes copies of inherited ClassFields */
  classMapping: Mapping<string, AstNode> = NULL;
  /** (not inherited methods) */
  localMethodMapping: Mapping<string, Method> = NULL;
  /** Size, including class ptr; -1 = problems */
  sizeInBytes: number = -1;
  /** e.g., "Person" or Person[T]" */
  typeOfSelf: Type = NULL;
  constructor() {
    super(Op.CLASS_DEF);
  }
}

export class Behavior extends AstNode {
  next: Behavior = NULL;
  id: string = NULL;
  /** Linked list, may be NULL */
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
  /** 1=in code file, 0=in header file */
  isPrivate: number = 0;
  constructor() {
    super(Op.CONST_DECL);
  }
}

export class ErrorDecl extends AstNode {
  next: ErrorDecl = NULL;
  id: string = NULL;
  /** Linked list, may be NULL */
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
  /** Linked list, may be NULL */
  parmList: Parameter = NULL;
  /** Never NULL */
  retType: Type = NULL;
  /** 1=external */
  isExternal: number = 0;
  /** 0=not in header file, 1=in header file */
  isPrivate: number = 0;
  /** The package containing this function */
  myHeader: Header = NULL;
  /** NULL if none or if error */
  myFunction: FunctionDef = NULL;
  /** E.g., "bar", "_function_123_foo", "_closure_321" */
  newName: string = NULL;
  /** Size of all parms, including padding */
  totalParmSize: number = 0;
  /** Size of return result (-1 = void, could be 1) */
  retSize: number = 0;
  constructor() {
    super(Op.FUNCTION_PROTO);
  }
}

export class MethodProto extends AstNode {
  next: MethodProto = NULL;
  /** INFIX, PREFIX, KEYWORD, NORMAL */
  kind: number = Op.EOF;
  /** e.g., "foo", "+", "at:put:" */
  selector: string = NULL;
  /** Linked list, may be NULL */
  parmList: Parameter = NULL;
  /** Never NULL */
  retType: Type = NULL;
  /** For Classes: Only NULL when errors; may point to Methods in a superclass For interfaces: Always NULL */
  myMethod: Method = NULL;
  /** Size of all parms, including padding */
  totalParmSize: number = 0;
  /** Size of return result (-1 = void, could be 1) */
  retSize: number = 0;
  /** The offset in the dispatch table */
  offset: number = -1;
  constructor() {
    super(Op.METHOD_PROTO);
  }
}

export class MethOrFunction extends AstNode {
  /** Linked list, may be NULL */
  parmList: Parameter = NULL;
  /** Never NULL */
  retType: Type = NULL;
  /** Linked list, may be NULL */
  locals: Local = NULL;
  /** Linked list, may be NULL */
  stmts: Statement = NULL;
  /** Frame size in bytes */
  frameSize: number = -1;
  /** Methods: e.g., "_Method_P_MyPackageName_47" Funs: "bar", "_function_123_foo", "_closure_321" */
  newName: string = NULL;
  /** Minimum is zero if we call no funs or meths */
  maxArgBytes: number = -1;
  /** Size of all parms, including padding */
  totalParmSize: number = 0;
  /** 1=there is a TRY stmt in this function */
  containsTry: number = 0;
  /** The temp where the catch stack will be saved */
  catchStackSave: Local = NULL;
  /** List of all catches in this function */
  catchList: Catch = NULL;
  /** First token after the parameters.  Not in the C++; may be NULL. */
  localsTokn: Token = NULL;
  /** First token after the variables.  Not in the C++; may be NULL. */
  bodyTokn: Token = NULL;
  constructor(op: Op) {
    super(op);
  }
}

export class FunctionDef extends MethOrFunction {
  next: FunctionDef = NULL;
  /** NULL = Closure */
  id: string = NULL;
  /** Null if error or closure */
  myProto: FunctionProto = NULL;
  constructor() {
    super(Op.FUNCTION);
  }
}

export class Method extends MethOrFunction {
  next: Method = NULL;
  /** INFIX, PREFIX, KEYWORD, NORMAL */
  kind: number = 0;
  /** e.g., "foo", "+", "at:put:" */
  selector: string = NULL;
  /** Only NULL when errors */
  myMethodProto: MethodProto = NULL;
  /** Class in which this code appeared */
  myClass: ClassDef = NULL;
  constructor() {
    super(Op.METHOD);
  }
}

export class TypeParm extends AstNode {
  next: TypeParm = NULL;
  id: string = NULL;
  type: Type = NULL;
  /** 1=used in field, local, or parm decl */
  fourByteRestricted: number = 0;
  constructor() {
    super(Op.TYPE_PARM);
  }
}

export class TypeArg extends AstNode {
  next: TypeArg = NULL;
  type: Type = NULL;
  /** Only for typeArgs in FunctionTypes */
  offset: number = -1;
  /** Only for typeArgs in FunctionTypes */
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
  /** May be NULL */
  sizeExpr: Expression = NULL;
  baseType: Type = NULL;
  /** -1 = error or "array [*] of ..." */
  sizeInBytes: number = -1;
  /** size of each element */
  sizeOfElements: number = -1;
  constructor() {
    super(Op.ARRAY_TYPE);
  }
}

export class RecordType extends Type {
  /** Null only if syntax error */
  fields: RecordField = NULL;
  /** Always a mulitple of 4 */
  sizeInBytes: number = -1;
  fieldMapping: Mapping<string, RecordField> = NULL;
  constructor() {
    super(Op.RECORD_TYPE);
  }
}

export class FunctionType extends Type {
  /** may be NULL */
  parmTypes: TypeArg = NULL;
  /** never NULL */
  retType: Type = NULL;
  /** Size of all parms, including return value! */
  totalParmSize: number = -1;
  /** Size of return result (-1 = void, could be 1) */
  retSize: number = 0;
  constructor() {
    super(Op.FUNCTION_TYPE);
  }
}

export class NamedType extends Type {
  id: string = NULL;
  /** May be NULL */
  typeArgs: TypeArg = NULL;
  /** Interface, ClassDef, TypeParm, or TypeDef, or NULL if error */
  myDef: AstNode = NULL;
  /** Used only for class and interfaces; may be NULL */
  subst: Mapping<TypeParm, Type> = NULL;
  constructor() {
    super(Op.NAMED_TYPE);
  }
}

export class Statement extends AstNode {
  /** Statements are kept on linked lists */
  next: Statement = NULL;
  constructor(op: Op) {
    super(op);
  }
}

export class IfStmt extends Statement {
  expr: Expression = NULL;
  /** may be NULL */
  thenStmts: Statement = NULL;
  /** may be NULL */
  elseStmts: Statement = NULL;
  constructor() {
    super(Op.IF_STMT);
  }
}

export class AssignStmt extends Statement {
  lvalue: Expression = NULL;
  expr: Expression = NULL;
  /** The number of bytes to be copied */
  sizeInBytes: number = -1;
  /** 0 means no special check is needed */
  dynamicCheck: number = 0;
  /** For dynamicCheck == 2 or 3 */
  classDef: ClassDef = NULL;
  /** For dynamicCheck == 5, 6, or 7 */
  arraySize: number = -1;
  constructor() {
    super(Op.ASSIGN_STMT);
  }
}

export class CallStmt extends Statement {
  /** NULL if error */
  expr: CallExpr = NULL;
  constructor() {
    super(Op.CALL_STMT);
  }
}

export class SendStmt extends Statement {
  /** NULL if error */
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
  /** A FOR_STMT, DO_STMT, WHILE_STMT, or SWITCH_STMT */
  enclosingStmt: Statement = NULL;
  constructor() {
    super(Op.BREAK_STMT);
  }
}

export class ContinueStmt extends Statement {
  /** A FOR_STMT, DO_STMT, or WHILE_STMT */
  enclosingStmt: Statement = NULL;
  constructor() {
    super(Op.CONTINUE_STMT);
  }
}

export class ReturnStmt extends Statement {
  /** may be NULL */
  expr: Expression = NULL;
  /** not NULL */
  enclosingMethOrFunction: MethOrFunction = NULL;
  /** Size of return result (-1 = void, could be 1) */
  retSize: number = 0;
  constructor() {
    super(Op.RETURN_STMT);
  }
}

export class ForStmt extends Statement {
  lvalue: Expression = NULL;
  expr1: Expression = NULL;
  expr2: Expression = NULL;
  /** may be NULL */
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
  /** may be NULL */
  caseList: Case = NULL;
  /** may be NULL */
  defaultStmts: Statement = NULL;
  containsAnyBreaks: number = 0;
  /** 1="default:" clause is present if absent, must check for runtime error */
  defaultIncluded: number = 0;
  /** The range of values seen */
  lowValue: number = 0x7fffffff;
  /** . */
  highValue: number = -2147483648;
  /** Used for break stmts */
  exitLabel: string = NULL;
  constructor() {
    super(Op.SWITCH_STMT);
  }
}

export class TryStmt extends Statement {
  /** may be NULL */
  stmts: Statement = NULL;
  /** NULL only if errors */
  catchList: Catch = NULL;
  constructor() {
    super(Op.TRY_STMT);
  }
}

export class ThrowStmt extends Statement {
  /** aaaa */
  id: string = NULL;
  /** may be NULL */
  argList: Argument = NULL;
  /** NULL iff errors */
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
  /** The value of the case expression */
  ivalue: number = 0;
  /** may be NULL */
  stmts: Statement = NULL;
  label: string = NULL;
  constructor() {
    super(Op.CASE);
  }
}

export class Catch extends AstNode {
  /** ... in list for each try stmt */
  next: Catch = NULL;
  /** ... in list for this function/method */
  nextInMethOrFunction: Catch = NULL;
  id: string = NULL;
  /** may be NULL */
  parmList: Parameter = NULL;
  /** may be NULL */
  stmts: Statement = NULL;
  /** NULL iff errors */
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
  /** NULL for temporaries */
  type: Type = NULL;
  /** Only for Local, Parameter, ClassField, RecordField; not for Global */
  offset: number = -1;
  sizeInBytes: number = -1;
  /** Used in generating VarDesc info */
  varDescLabel: string = NULL;
  constructor(op: Op) {
    super(op);
  }
}

export class Global extends VarDecl {
  /** may be NULL */
  initExpr: Expression = NULL;
  /** 0=in header file, 1=in code file */
  isPrivate: number = 0;
  constructor() {
    super(Op.GLOBAL);
  }
}

export class Local extends VarDecl {
  /** may be NULL */
  initExpr: Expression = NULL;
  wasUsed: number = 0;
  constructor() {
    super(Op.LOCAL);
  }
}

export class Parameter extends VarDecl {
  /** Only for catch parms; offset used during throw. */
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
  /** e.g., "foo" */
  id: string = NULL;
  /** may be NULL */
  argList: Argument = NULL;
  /** Points to a FunctionProto, Local, Global, Parameter, or ClassField; NULL if error or primitive */
  myDef: AstNode = NULL;
  /** 0=not a primitive; e.g., PRIMITIVE_DOUBLE_TO_INT, etc... */
  primitiveSymbol: number = 0;
  /** Size of returned value (0 if void), -1 for primitives */
  retSize: number = -1;
  constructor() {
    super(Op.CALL_EXPR);
  }
}

export class SendExpr extends Expression {
  /** e.g., "meth", "+", "at:put:" */
  selector: string = NULL;
  receiver: Expression = NULL;
  /** may be NULL */
  argList: Argument = NULL;
  /** INFIX, PREFIX, KEYWORD, NORMAL */
  kind: number = Op.EOF;
  /** 0=not a primitive; e.g., PRIMITIVE_I_ADD, etc... */
  primitiveSymbol: number = 0;
  /** NULL for primitives */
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
  /** The field; NULL if errors.  Not in the C++. */
  myDef: VarDecl = NULL;
  offset: number = 0;
  constructor() {
    super(Op.FIELD_ACCESS);
  }
}

export class ArrayAccess extends Expression {
  arrayExpr: Expression = NULL;
  indexExpr: Expression = NULL;
  /** This is the multiplication scale factor */
  sizeOfElements: number = -1;
  constructor() {
    super(Op.ARRAY_ACCESS);
  }
}

export class Constructor extends Expression {
  /** should be Array, Class, or Record type */
  type: Type = NULL;
  /** may be NULL */
  countValueList: CountValue = NULL;
  /** may be NULL */
  fieldInits: FieldInit = NULL;
  /** Classes, records, array: size of whole */
  sizeInBytes: number = -1;
  /** Null if not a Class constructor */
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
  /** 8 == OBJECT COPY: ... := *objPtr 9 == ARRAY COPY: arr[10] := arr[10] 10 == ARRAY COPY: arr[10] := arr[*] 11 == ARRAY COPY: arr[*] := arr[10] (will not occur) 12 == ARRAY COPY: arr[*] := arr[*] (will not occur) */
  kind: number = -1;
  /** Cases 9 and 10 only */
  expectedArraySize: number = -1;
  /** Cases 9 and 10 only */
  arraySizeInBytes: number = -1;
  /** Case 8 only */
  expectedClassDef: ClassDef = NULL;
  constructor() {
    super(Op.DYNAMIC_CHECK);
  }
}

export class Argument extends AstNode {
  next: Argument = NULL;
  expr: Expression = NULL;
  /** Used in code gen */
  tempName: AstNode = NULL;
  offset: number = -1;
  sizeInBytes: number = -1;
  constructor() {
    super(Op.ARGUMENT);
  }
}

export class CountValue extends AstNode {
  /** may be Null */
  count: Expression = NULL;
  /** not NULL */
  value: Expression = NULL;
  next: CountValue = NULL;
  /** may be NULL, which means 1 */
  countTemp: AstNode = NULL;
  /** not NULL */
  valueTemp: AstNode = NULL;
  constructor() {
    super(Op.COUNT_VALUE);
  }
}

export class FieldInit extends AstNode {
  next: FieldInit = NULL;
  id: string = NULL;
  expr: Expression = NULL;
  /** The field; NULL if errors.  Not in the C++. */
  myDef: VarDecl = NULL;
  offset: number = -1;
  sizeInBytes: number = -1;
  constructor() {
    super(Op.FIELD_INIT);
  }
}
