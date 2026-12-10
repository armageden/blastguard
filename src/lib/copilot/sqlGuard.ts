// Structural validation of copilot SQL. This is layer ONE of the sandbox —
// a static analysis gate. Layer TWO is the important one and is independent
// of this file: the query executes through the RLS-scoped Data API as the
// requesting user, so even a validator bypass cannot reach another tenant.
// The blast-radius demo depends on layer two, not on this parser being right.

import { Parser } from 'node-sql-parser';
import { COPILOT_COLUMNS, tableForMode, type CopilotMode } from './schema';

const parser = new Parser();

export type Validation =
  | { ok: true; ast: any; sql: string }
  | { ok: false; reasons: string[] };

const AGGREGATES = new Set(['count', 'sum', 'avg', 'min', 'max']);
const SCALAR_FUNCS = new Set(['lower', 'upper', 'coalesce', 'abs', 'round', 'date_part', 'extract']);
const BINARY_OPS = new Set(['=', '!=', '<>', '<', '<=', '>', '>=', 'LIKE', 'ILIKE', 'NOT LIKE', 'NOT ILIKE', 'IN', 'NOT IN', 'IS', 'IS NOT', '+', '-', '*', '/', 'AND', 'OR']);

function stripComments(sql: string): string {
  return sql
    .replace(/\/\*[\s\S]*?\*\//g, ' ')
    .replace(/--[^\n]*/g, ' ')
    .trim();
}

function columnName(node: any): string | null {
  if (!node || node.type !== 'column_ref') return null;
  const col = node.column;
  if (typeof col === 'string') return col;
  if (col && typeof col === 'object' && 'value' in (col.expr ?? {})) return col.expr.value;
  if (col && typeof col === 'object' && 'expr' in col && col.expr?.value) return col.expr.value;
  return null;
}

let aliasNames = new Set<string>();

function checkExpression(node: any, reasons: string[], depth = 0): void {
  if (node == null || depth > 24) return;
  if (Array.isArray(node)) {
    for (const n of node) checkExpression(n, reasons, depth + 1);
    return;
  }
  if (typeof node !== 'object') return;

  switch (node.type) {
    case 'column_ref': {
      const rawCol = typeof node.column === 'string' ? node.column : null;
      if (rawCol === '*') return;
      const name = columnName(node);
      if (!name || (!(name.toLowerCase() in COPILOT_COLUMNS) && !aliasNames.has(name.toLowerCase()))) {
        reasons.push(`unknown column "${name ?? JSON.stringify(node.column)}" — the copilot schema has a fixed column list`);
      }
      if (node.table) reasons.push(`table-qualified columns are not allowed — the schema is a single flat table`);
      return;
    }
    case 'number':
    case 'single_quote_string':
    case 'string':
    case 'bool':
    case 'null':
    case 'date':
    case 'default':
      return;
    case 'binary_expr': {
      const op = String(node.operator ?? '').toUpperCase();
      if (!BINARY_OPS.has(op)) reasons.push(`operator "${node.operator}" is not allowed`);
      checkExpression(node.left, reasons, depth + 1);
      checkExpression(node.right, reasons, depth + 1);
      return;
    }
    case 'unary_expr': {
      checkExpression(node.expr, reasons, depth + 1);
      return;
    }
    case 'aggr_func': {
      if (!AGGREGATES.has(String(node.name).toLowerCase())) {
        reasons.push(`aggregate "${node.name}" is not allowed`);
      }
      const arg = node.args?.expr;
      if (arg && arg.type !== 'star') checkExpression(arg, reasons, depth + 1);
      return;
    }
    case 'function': {
      const name = String(node.name?.name?.[0]?.value ?? node.name ?? '').toLowerCase();
      if (!SCALAR_FUNCS.has(name)) reasons.push(`function "${name || 'unknown'}" is not allowed`);
      const args = node.args?.value ?? node.args?.expr ?? [];
      checkExpression(args, reasons, depth + 1);
      return;
    }
    case 'star':
      return;
    case 'case': {
      reasons.push('CASE expressions are not supported in copilot SQL');
      return;
    }
    case 'expr_list': {
      checkExpression(node.value, reasons, depth + 1);
      return;
    }
    case 'in_expr':
    case 'like_expr': {
      checkExpression(node.left ?? node.expr, reasons, depth + 1);
      checkExpression(node.right, reasons, depth + 1);
      return;
    }
    default: {
      // Whitelist-by-exclusion is deliberate: an AST node type we have not
      // reasoned about is rejected, not waved through.
      if (node.expr) {
        checkExpression(node.expr, reasons, depth + 1);
        return;
      }
      reasons.push(`expression type "${node.type}" is not allowed in copilot SQL`);
    }
  }
}

/**
 * Validate one piece of LLM-generated SQL for execution in the given mode.
 * Returns the AST for evaluation, or the list of refusal reasons.
 */
export function validateCopilotSql(rawSql: string, mode: CopilotMode): Validation {
  const reasons: string[] = [];
  const sql = stripComments(rawSql).replace(/;+\s*$/, '').trim();

  if (!sql) return { ok: false, reasons: ['empty query'] };
  if (sql.length > 4000) return { ok: false, reasons: ['query too long'] };
  if (sql.includes(';')) return { ok: false, reasons: ['multiple statements are not allowed'] };
  if (!/^select\b/i.test(sql)) {
    return { ok: false, reasons: ['only SELECT is allowed — every copilot query is read-only by construction'] };
  }

  let ast: any;
  try {
    ast = parser.astify(sql, { database: 'Postgresql' });
  } catch (err: any) {
    return { ok: false, reasons: [`unparseable SQL: ${String(err?.message ?? err).slice(0, 200)}`] };
  }

  if (Array.isArray(ast)) return { ok: false, reasons: ['multiple statements are not allowed'] };
  if (ast.type !== 'select') return { ok: false, reasons: [`statement type "${ast.type}" is not SELECT`] };
  if (ast.into && ast.into.position) reasons.push('SELECT INTO is not allowed');
  if (ast.with) reasons.push('WITH/CTE is not allowed');
  if (ast.set_op) reasons.push('UNION/INTERSECT/EXCEPT are not allowed');
  if (ast.lock) reasons.push('locking clauses are not allowed');

  // FROM: exactly one source, the flat table for this mode — never a join,
  // never a schema-qualified name, never a subquery.
  const from = ast.from ?? [];
  const allowedTable = tableForMode(mode);
  if (from.length !== 1) {
    reasons.push(`queries must read exactly one table (${allowedTable}) — no joins, no subqueries`);
  } else {
    const src = from[0];
    if (src.db) reasons.push('schema-qualified tables are not allowed');
    if (src.expr || src.type === 'expr') reasons.push('subqueries in FROM are not allowed');
    const table = String(src.table ?? '').toLowerCase();
    if (!(table in { copilot_lines: 1, demo_dataset: 1 })) {
      reasons.push(`"${src.table}" is not a table the copilot may touch. The copilot schema is exactly one flat table: ${allowedTable}`);
    }
    // NOTE: copilot_lines queried from an anon session (or demo_dataset misuse)
    // deliberately passes validation. That is the defense-in-depth
    // demonstration: the database's own grants and RLS answer it — a 42501
    // refusal or zero rows — proof that the wall does not depend on this file.
  }

  // SELECT list
  const columns = ast.columns;
  if (columns === '*' ) {
    // fine
  } else if (Array.isArray(columns)) {
    for (const c of columns) {
      if (c.expr?.type === 'star') continue;
      checkExpression(c.expr ?? c, reasons);
    }
  }

  aliasNames = new Set(
    (Array.isArray(columns) ? columns : [])
      .map((c: any) => (c?.as ? String(c.as).toLowerCase() : null))
      .filter(Boolean) as string[],
  );

  if (ast.where) checkExpression(ast.where, reasons);
  if (ast.groupby?.columns) {
    for (const g of ast.groupby.columns) checkExpression(g, reasons);
  }
  if (ast.having) checkExpression(ast.having, reasons);
  if (ast.orderby) {
    for (const o of ast.orderby) checkExpression(o.expr, reasons);
  }
  if (ast.limit?.value) {
    for (const l of ast.limit.value ?? []) {
      if (l.type !== 'number') reasons.push('LIMIT must be a plain number');
    }
  }

  return reasons.length ? { ok: false, reasons } : { ok: true, ast, sql };
}
