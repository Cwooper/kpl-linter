import { Edit, withEdits } from "../shared/fixes";
import { SourceText } from "../shared/sourceText";
import {
  AstNode,
  Behavior,
  CallExpr,
  Catch,
  FieldAccess,
  FieldInit,
  FunctionDef,
  FunctionProto,
  Method,
  MethodProto,
  NamedType,
  SendExpr,
  ThrowStmt,
  Uses,
  VariableExpr,
} from "./compiler/ast";
import { compile } from "./compiler/compiler";
import { extractFileIndex, Token } from "./compiler/lexer";
import type { CompilerState } from "./compiler/state";
import { Op } from "./compiler/symbols";

export interface AnalysisOptions {
  packageName: string;
  unsafe: boolean;
  /** Returns the text of a file such as "List.h", or undefined. */
  readonly readFile: (name: string) => string | undefined;
}

/** A span of a file, in UTF-16 offsets. */
export interface Span {
  readonly file: string;
  readonly start: number;
  readonly end: number;
}

/** A name in the source, and the node that declares or uses it. */
export interface NameAt {
  readonly span: Span;
  readonly node: AstNode;
}

const DECLARATIONS = new Set<Op>([
  Op.GLOBAL,
  Op.LOCAL,
  Op.PARAMETER,
  Op.CLASS_FIELD,
  Op.RECORD_FIELD,
  Op.CONST_DECL,
  Op.ERROR_DECL,
  Op.TYPE_DEF,
  Op.TYPE_PARM,
  Op.FUNCTION_PROTO,
  Op.FUNCTION,
  Op.METHOD_PROTO,
  Op.METHOD,
  Op.CLASS_DEF,
  Op.INTERFACE,
]);

const USES = new Set<Op>([
  Op.VARIABLE_EXPR,
  Op.CALL_EXPR,
  Op.SEND_EXPR,
  Op.FIELD_ACCESS,
  Op.FIELD_INIT,
  Op.NAMED_TYPE,
  Op.THROW_STMT,
  Op.CATCH,
  Op.BEHAVIOR,
  Op.USES,
]);

/** The result of running the compiler's front end over one package. */
export class Analysis {
  readonly state: CompilerState;
  private readonly sources = new Map<string, SourceText>();
  /** The text of every file it asked for; undefined for a missing one. */
  private readonly texts = new Map<string, string | undefined>();
  private names: Map<string, NameAt[]> | undefined;

  constructor(readonly options: AnalysisOptions) {
    this.state = compile({
      packageName: options.packageName,
      unsafe: options.unsafe,
      keepGoing: true,
      readFile: (name) => {
        const text = options.readFile(name);
        this.texts.set(name, text);
        if (text === undefined) {
          return undefined;
        }
        const source = new SourceText(text);
        this.sources.set(name, source);
        return source.forCompiler;
      },
    });
  }

  /** The files that the result depends on, with those that are missing. */
  get wantedFiles(): string[] {
    return [...this.texts.keys()];
  }

  /** Whether running it again with these options would change nothing. */
  isCurrent({ packageName, unsafe, readFile }: AnalysisOptions): boolean {
    return (
      packageName === this.options.packageName &&
      unsafe === this.options.unsafe &&
      [...this.texts].every(([name, text]) => readFile(name) === text)
    );
  }

  /** Of the same files after some changes. */
  edited(edits: readonly (Edit & { readonly file: string })[]): Analysis {
    const { readFile } = this.options;
    const texts = new Map(this.texts);
    for (const file of new Set(edits.map((edit) => edit.file))) {
      const source = this.sources.get(file);
      if (source) {
        const inFile = edits.filter((edit) => edit.file === file);
        const mark = source.hasByteOrderMark ? "\ufeff" : "";
        texts.set(file, mark + withEdits(source.text, inFile));
      }
    }
    return new Analysis({
      ...this.options,
      readFile: (name) => (texts.has(name) ? texts.get(name) : readFile(name)),
    });
  }

  source(name: string): SourceText | undefined {
    return this.sources.get(name);
  }

  get fileNames(): string[] {
    return [...this.sources.keys()];
  }

  /** Where a token is; undefined for the nodes of built-in types. */
  spanOf(token: Token | null | undefined): Span | undefined {
    if (!token || token.tokenPos === 0) {
      return undefined;
    }
    const file = this.state.files[extractFileIndex(token)]?.name;
    const source = file === undefined ? undefined : this.sources.get(file);
    if (file === undefined || !source) {
      return undefined;
    }
    const start = source.offsetOf(token.start);
    let end = source.offsetOf(token.end);
    if (end === start && token.end > token.start) {
      // One byte of a longer character.
      end += String.fromCodePoint(source.text.codePointAt(start) ?? 0).length;
    }
    return { file, start, end };
  }

  /** The names in a file, in order. */
  namesIn(file: string): NameAt[] {
    this.names ??= this.findNames();
    return this.names.get(file) ?? [];
  }

  nameAt(file: string, offset: number): NameAt | undefined {
    const names = this.namesIn(file);
    return (
      names.find(({ span }) => span.start <= offset && offset < span.end) ??
      names.find(({ span }) => span.end === offset)
    );
  }

  private findNames(): Map<string, NameAt[]> {
    const names = new Map<string, NameAt[]>();
    const seen = new Set<string>();
    for (const node of this.state.parsedNodes) {
      if (!DECLARATIONS.has(node.op) && !USES.has(node.op)) {
        continue;
      }
      const span = this.spanOf(node.tokn);
      if (!span) {
        continue;
      }
      // The parser adds nodes of its own at the position of an existing one,
      // for example for "x, y: int = 0"; the first one is from the source.
      const key = `${span.file}:${span.start}`;
      if (seen.has(key)) {
        continue;
      }
      seen.add(key);
      const inFile = names.get(span.file) ?? [];
      inFile.push({ span, node });
      names.set(span.file, inFile);
    }
    for (const inFile of names.values()) {
      inFile.sort((a, b) => a.span.start - b.span.start);
    }
    return names;
  }
}

export function isDeclaration(node: AstNode): boolean {
  return DECLARATIONS.has(node.op);
}

/** What a name refers to: itself for a declaration, or undefined. */
export function declarationOf(
  node: AstNode,
  state: CompilerState
): AstNode | undefined {
  switch (node.op) {
    case Op.VARIABLE_EXPR:
      return (node as VariableExpr).myDef ?? undefined;
    case Op.CALL_EXPR:
      return (node as CallExpr).myDef ?? undefined;
    case Op.SEND_EXPR:
      return (node as SendExpr).myProto ?? undefined;
    case Op.FIELD_ACCESS:
      return (node as FieldAccess).myDef ?? undefined;
    case Op.FIELD_INIT:
      return (node as FieldInit).myDef ?? undefined;
    case Op.NAMED_TYPE:
      return (node as NamedType).myDef ?? undefined;
    case Op.THROW_STMT:
      return (node as ThrowStmt).myDef ?? undefined;
    case Op.CATCH:
      return (node as Catch).myDef ?? undefined;
    case Op.USES:
      return (node as Uses).myDef ?? undefined;
    case Op.BEHAVIOR:
      return (
        state.mainHeader?.packageMapping?.find((node as Behavior).id) ??
        undefined
      );
    default:
      return isDeclaration(node) ? node : undefined;
  }
}

/** The body for a prototype, and the prototype for a body. */
export function counterpartOf(node: AstNode): AstNode | undefined {
  switch (node.op) {
    case Op.FUNCTION_PROTO:
      return (node as FunctionProto).myFunction ?? undefined;
    case Op.FUNCTION:
      return (node as FunctionDef).myProto ?? undefined;
    case Op.METHOD_PROTO:
      return (node as MethodProto).myMethod ?? undefined;
    case Op.METHOD:
      return (node as Method).myMethodProto ?? undefined;
    default:
      return undefined;
  }
}
