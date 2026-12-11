// A deliberately permissive structural view of a node-sql-parser AST node.
//
// The parser's own `.d.ts` is deep and only partly exported, and it spells
// many fields `any` internally. The copilot touches a handful of fields off
// each node and rejects any node type it has not reasoned about
// (whitelist-by-exclusion in sqlGuard), so a structural shape is honest about
// what this code actually relies on and keeps the lint rule on explicit `any`
// satisfiable without a blanket suppression.

export type AstNode = {
  type?: string;
  [key: string]: unknown;
};

/** Narrow an unknown value to an object-shaped AST node, or null. */
export function asNode(value: unknown): AstNode | null {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as AstNode)
    : null;
}

/** Coerce an unknown value to an array of AST children. */
export function asArray(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

/**
 * The function name carried by a parser `function` node, which may be a bare
 * string or a `{ name: [{ value }] }` wrapper depending on the dialect.
 */
export function functionName(node: AstNode): string {
  if (typeof node.name === 'string') return node.name.toLowerCase();
  const nameNode = asNode(node.name);
  if (!nameNode) return '';
  const inner = nameNode.name;
  if (Array.isArray(inner)) {
    const first = asNode(inner[0]);
    if (first && typeof first.value === 'string') return first.value.toLowerCase();
  }
  if (typeof inner === 'string') return inner.toLowerCase();
  return '';
}

/** The positional argument nodes of a `function`/`aggr_func` node. */
export function functionArgs(node: AstNode): unknown[] {
  const args = asNode(node.args);
  if (!args) return [];
  const raw = args.value ?? args.expr ?? [];
  return Array.isArray(raw) ? raw : [raw];
}
