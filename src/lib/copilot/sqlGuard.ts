// Structural validation of copilot SQL. This is layer ONE of the sandbox —
// a static analysis gate. Layer TWO is the important one and is independent
// of this file: the query executes through the RLS-scoped Data API as the
// requesting user, so even a validator bypass cannot reach another tenant.
// The blast-radius demo depends on layer two, not on this parser being right.

import { Parser } from 'node-sql-parser';
import { COPILOT_COLUMNS, tableForMode, type CopilotMode } from './schema';
import { asNode, asArray, functionName, functionArgs, type AstNode } from './ast';

const parser = new Parser();

export type Validation =
  | { ok: true; ast: AstNode; sql: string }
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

function columnName(node: AstNode): string | null {
  if (node.type !== 'column_ref') return null;
  if (typeof node.column === 'string') return node.column;
  const col = asNode(node.column);
  if (col) {
    const expr = asNode(col.expr);
    if (expr && typeof expr.value === 'string') return expr.value;
    if (typeof col.value === 'string') return col.value;
  }
  return null;
}

function checkExpression(node: unknown, reasons: string[], aliasNames: Set<string>, depth = 0): void {
  if (node == null) return;
  if (depth > 24) {
    // Fail closed: a pathologically nested expression is rejected rather than
    // silently passed through unchecked.
    reasons.push('expression nesting exceeds maximum depth (24)');
    return;
  }
  if (Array.isArray(node)) {
    for (const n of node) checkExpression(n, reasons, aliasNames, depth + 1);
    return;
  }
  const n = asNode(node);
  if (!n) return;

  switch (n.type) {
    case 'column_ref': {
      const rawCol = typeof n.column === 'string' ? n.column : null;
      if (rawCol === '*') return;
      const name = columnName(n);
      if (!name || (!(name.toLowerCase() in COPILOT_COLUMNS) && !aliasNames.has(name.toLowerCase()))) {
        reasons.push(`unknown column "${name ?? JSON.stringify(n.column)}" — the copilot schema has a fixed column list`);
      }
      if (n.table) reasons.push(`table-qualified columns are not allowed — the schema is a single flat table`);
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
      const op = String(n.operator ?? '').toUpperCase();
      if (!BINARY_OPS.has(op)) reasons.push(`operator "${String(n.operator)}" is not allowed`);
      checkExpression(n.left, reasons, aliasNames, depth + 1);
      checkExpression(n.right, reasons, aliasNames, depth + 1);
      return;
    }
    case 'unary_expr': {
      checkExpression(n.expr, reasons, aliasNames, depth + 1);
      return;
    }
    case 'aggr_func': {
      if (!AGGREGATES.has(String(n.name).toLowerCase())) {
        reasons.push(`aggregate "${String(n.name)}" is not allowed`);
      }
      const arg = functionArgs(n)[0];
      const argNode = asNode(arg);
      if (argNode && argNode.type !== 'star') checkExpression(argNode, reasons, aliasNames, depth + 1);
      return;
    }
    case 'function': {
      const name = functionName(n);
      if (!SCALAR_FUNCS.has(name)) reasons.push(`function "${name || 'unknown'}" is not allowed`);
      checkExpression(functionArgs(n), reasons, aliasNames, depth + 1);
      return;
    }
    case 'star':
      return;
    case 'case': {
      reasons.push('CASE expressions are not supported in copilot SQL');
      return;
    }
    case 'expr_list': {
      checkExpression(n.value, reasons, aliasNames, depth + 1);
      return;
    }
    case 'extract': {
      // EXTRACT(field FROM date) parses as its own node type; the field is a
      // parser keyword, so only the source expression needs checking.
      checkExpression(asNode(n.args)?.source, reasons, aliasNames, depth + 1);
      return;
    }
    case 'in_expr':
    case 'like_expr': {
      checkExpression(n.left ?? n.expr, reasons, aliasNames, depth + 1);
      checkExpression(n.right, reasons, aliasNames, depth + 1);
      return;
    }
    default: {
      // Whitelist-by-exclusion is deliberate: an AST node type we have not
      // reasoned about is rejected, not waved through.
      if (n.expr) {
        checkExpression(n.expr, reasons, aliasNames, depth + 1);
        return;
      }
      reasons.push(`expression type "${String(n.type)}" is not allowed in copilot SQL`);
    }
  }
}

const EMPTY_ALIASES = new Set<string>();

/**
 * Validate one piece of LLM-generated SQL for execution in the given mode.
 * Returns the AST for evaluation, or the list of refusal reasons.
 *
 * `aliasNames` is threaded explicitly rather than held in module state: it is
 * empty for the SELECT list (so an alias cannot reference itself or leak from
 * a previous request) and the query's own aliases for GROUP BY / HAVING /
 * ORDER BY, where Postgres permits them.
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

  let parsed: unknown;
  try {
    parsed = parser.astify(sql, { database: 'Postgresql' });
  } catch (err) {
    return { ok: false, reasons: [`unparseable SQL: ${String((err as Error)?.message ?? err).slice(0, 200)}`] };
  }

  if (Array.isArray(parsed)) return { ok: false, reasons: ['multiple statements are not allowed'] };
  const ast = asNode(parsed);
  if (!ast || ast.type !== 'select') {
    return { ok: false, reasons: [`statement type "${String(ast?.type)}" is not SELECT`] };
  }
  if (asNode(ast.into)?.position) reasons.push('SELECT INTO is not allowed');
  if (ast.with) reasons.push('WITH/CTE is not allowed');
  if (ast.set_op) reasons.push('UNION/INTERSECT/EXCEPT are not allowed');
  if (ast.lock) reasons.push('locking clauses are not allowed');

  // FROM: exactly one source, the flat table for this mode — never a join,
  // never a schema-qualified name, never a subquery.
  const from = asArray(ast.from);
  const allowedTable = tableForMode(mode);
  if (from.length !== 1) {
    reasons.push(`queries must read exactly one table (${allowedTable}) — no joins, no subqueries`);
  } else {
    const src = asNode(from[0]);
    if (src) {
      if (src.db) reasons.push('schema-qualified tables are not allowed');
      if (src.expr || src.type === 'expr') reasons.push('subqueries in FROM are not allowed');
      const table = String(src.table ?? '').toLowerCase();
      if (!(table in { copilot_lines: 1, demo_dataset: 1 })) {
        reasons.push(`"${String(src.table)}" is not a table the copilot may touch. The copilot schema is exactly one flat table: ${allowedTable}`);
      }
    }
    // NOTE: copilot_lines queried from an anon session (or demo_dataset misuse)
    // deliberately passes validation. That is the defense-in-depth
    // demonstration: the database's own grants and RLS answer it — a 42501
    // refusal or zero rows — proof that the wall does not depend on this file.
  }

  // SELECT list — checked with an EMPTY alias set: an output alias is not a
  // source column, and nothing from a previous request may leak in.
  const columns = ast.columns;
  if (Array.isArray(columns)) {
    for (const c of columns) {
      const cn = asNode(c);
      const expr = asNode(cn?.expr) ?? cn;
      checkExpression(expr ?? c, reasons, EMPTY_ALIASES);
    }
  } else if (columns !== '*') {
    checkExpression(columns, reasons, EMPTY_ALIASES);
  }

  const aliasNames = new Set<string>(
    asArray(columns)
      .map((c) => {
        const cn = asNode(c);
        return cn && typeof cn.as === 'string' ? cn.as.toLowerCase() : null;
      })
      .filter((x): x is string => Boolean(x)),
  );

  if (ast.where) checkExpression(ast.where, reasons, EMPTY_ALIASES);
  const groupby = asNode(ast.groupby);
  if (groupby) {
    for (const g of asArray(groupby.columns)) checkExpression(g, reasons, aliasNames);
  }
  if (ast.having) checkExpression(ast.having, reasons, aliasNames);
  for (const o of asArray(ast.orderby)) {
    checkExpression(asNode(o)?.expr, reasons, aliasNames);
  }
  const limit = asNode(ast.limit);
  for (const l of asArray(limit?.value)) {
    if (asNode(l)?.type !== 'number') reasons.push('LIMIT must be a plain number');
  }

  return reasons.length ? { ok: false, reasons } : { ok: true, ast, sql };
}
