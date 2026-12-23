// What a name can be, for highlighting: the standard types and modifiers of the
// editor that KPL and Blitz have a use for.

export const NAME_TYPES = [
  ...(["namespace", "class", "interface", "type", "typeParameter"] as const),
  ...(["variable", "parameter", "property", "enumMember"] as const),
  ...(["function", "method", "event"] as const),
] as const;

export const NAME_MODIFIERS = [
  ...(["declaration", "readonly", "static", "defaultLibrary"] as const),
] as const;

export interface NameClass {
  readonly type: (typeof NAME_TYPES)[number];
  readonly modifiers: readonly (typeof NAME_MODIFIERS)[number][];
}
