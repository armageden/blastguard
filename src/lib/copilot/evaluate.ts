// In-memory evaluation of a VALIDATED copilot SQL AST over rows that were
// already fetched through the RLS-scoped Data API. Nothing in this file
// touches a database; it is pure computation over rows Postgres already
// decided the caller may see. The security boundary is the fetch, not this
// evaluator — this file only decides shape and fidelity of the answer.

import { asNode, asArray, functionName, functionArgs, type AstNode } from './ast';

export type Row = Record<string, unknown>;
type Cell = unknown;

function columnName(node: unknown): string | null {
  const n = asNode(node);
  if (!n || n.type !== 'column_ref') return null;
  if (typeof n.column === 'string') return n.column;
  const col = asNode(n.column);
  if (col) {
    const expr = asNode(col.expr);
    if (expr && typeof expr.value === 'string') return expr.value;
    if (typeof col.value === 'string') return col.value;
  }
  return null;
}

function isStarColumn(node: unknown): boolean {
  const n = asNode(node);
  if (!n) return false;
  if (n.type === 'star') return true;
  if (n.type !== 'column_ref') return false;
  if (n.column === '*') return true;
  const col = asNode(n.column);
  return col?.expr !== undefined && asNode(col.expr)?.value === '*';
}

function asNumber(v: Cell): number | null {
  if (v == null) return null;
  if (typeof v === 'number') return v;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

function likeToRegex(pattern: string, ci: boolean): RegExp {
  const esc = pattern.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/%/g, '.*').replace(/_/g, '.');
  return new RegExp(`^${esc}$`, ci ? 'i' : '');
}

function evalExpr(node: unknown, row: Row, group?: Row[]): Cell {
  if (node == null) return null;
  const n = asNode(node);
  if (!n) return null;
  switch (n.type) {
    case 'number': return n.value;
    case 'single_quote_string':
    case 'string': return n.value;
    case 'bool': return n.value;
    case 'null': return null;
    case 'column_ref': {
      // Inside an aggregate context a bare column means "value per row";
      // outside aggregates in a GROUP BY it is the group key, already in row.
      return row[columnName(n) ?? ''];
    }
    case 'unary_expr': {
      const v = evalExpr(n.expr, row, group);
      const op = String(n.operator ?? '').toUpperCase();
      if (op === 'NOT') return !truthy(v);
      if (op === '-') return -(asNumber(v) ?? 0);
      return v;
    }
    case 'binary_expr': return evalBinary(n, row, group);
    case 'aggr_func': return evalAggregate(n, row, group);
    case 'function': return evalFunction(n, row, group);
    case 'expr_list': return asArray(n.value).map((x) => evalExpr(x, row, group));
    default:
      if (n.expr) return evalExpr(n.expr, row, group);
      return null;
  }
}

function truthy(v: Cell): boolean {
  return v !== null && v !== undefined && v !== false && v !== 0 && v !== '';
}

function evalBinary(node: AstNode, row: Row, group?: Row[]): Cell {
  const op = String(node.operator ?? '').toUpperCase();
  if (op === 'AND') return truthy(evalExpr(node.left, row, group)) && truthy(evalExpr(node.right, row, group));
  if (op === 'OR') return truthy(evalExpr(node.left, row, group)) || truthy(evalExpr(node.right, row, group));

  const left = evalExpr(node.left, row, group);
  const right = evalExpr(node.right, row, group);

  switch (op) {
    case '=': return compare(left, right) === 0;
    case '!=':
    case '<>': return compare(left, right) !== 0;
    case '<': return compare(left, right) < 0;
    case '<=': return compare(left, right) <= 0;
    case '>': return compare(left, right) > 0;
    case '>=': return compare(left, right) >= 0;
    case 'LIKE':
    case 'ILIKE':
      return left != null && likeToRegex(String(right ?? ''), op === 'ILIKE').test(String(left));
    case 'NOT LIKE':
    case 'NOT ILIKE':
      return left != null && !likeToRegex(String(right ?? ''), op === 'NOT ILIKE').test(String(left));
    case 'IS': return right == null ? left == null : left === right;
    case 'IS NOT': return right == null ? left != null : left !== right;
    case 'IN': return Array.isArray(right) ? right.some((r) => compare(left, r) === 0) : false;
    case 'NOT IN': return Array.isArray(right) ? !right.some((r) => compare(left, r) === 0) : true;
    case '+': return (asNumber(left) ?? 0) + (asNumber(right) ?? 0);
    case '-': return (asNumber(left) ?? 0) - (asNumber(right) ?? 0);
    case '*': return (asNumber(left) ?? 0) * (asNumber(right) ?? 0);
    case '/': {
      const d = asNumber(right) ?? 0;
      return d === 0 ? null : (asNumber(left) ?? 0) / d;
    }
    default: return null;
  }
}

function compare(a: Cell, b: Cell): number {
  const an = asNumber(a);
  const bn = asNumber(b);
  if (an != null && bn != null) return an - bn;
  if (a == null && b == null) return 0;
  if (a == null) return -1;
  if (b == null) return 1;
  const as = String(a);
  const bs = String(b);
  return as < bs ? -1 : as > bs ? 1 : 0;
}

function evalAggregate(node: AstNode, row: Row, group?: Row[]): Cell {
  const rows = group ?? [];
  const name = String(node.name).toLowerCase();
  const argExpr = functionArgs(node)[0];
  const isStar = argExpr == null || asNode(argExpr)?.type === 'star';
  const values = rows
    .map((r) => (isStar ? 1 : evalExpr(argExpr, r)))
    .filter((v) => v !== null && v !== undefined);

  switch (name) {
    case 'count': return isStar ? rows.length : values.length;
    case 'sum': return values.reduce<number>((a, v) => a + (asNumber(v) ?? 0), 0);
    case 'avg': return values.length ? values.reduce<number>((a, v) => a + (asNumber(v) ?? 0), 0) / values.length : null;
    case 'min': return values.length ? values.reduce((a, v) => (compare(v, a) < 0 ? v : a)) : null;
    case 'max': return values.length ? values.reduce((a, v) => (compare(v, a) > 0 ? v : a)) : null;
    default: return null;
  }
}

function applyScalar(name: string, args: Cell[]): Cell {
  switch (name) {
    case 'lower': return args[0] == null ? null : String(args[0]).toLowerCase();
    case 'upper': return args[0] == null ? null : String(args[0]).toUpperCase();
    case 'abs': return Math.abs(asNumber(args[0]) ?? 0);
    case 'round': {
      const places = asNumber(args[1]) ?? 0;
      const f = 10 ** places;
      return Math.round((asNumber(args[0]) ?? 0) * f) / f;
    }
    case 'coalesce': return args.find((a) => a !== null && a !== undefined) ?? null;
    case 'date_part':
    case 'extract': return null; // validated but uncommon; degrade to null rather than wrong answers
    default: return null;
  }
}

function evalFunction(node: AstNode, row: Row, group?: Row[]): Cell {
  const args = functionArgs(node).map((a) => evalExpr(a, row, group));
  return applyScalar(functionName(node), args);
}

/**
 * An expression is aggregate-bearing when it *contains* an aggregate.
 * A scalar `function` is aggregate only if at least one of its arguments is —
 * `round(sum(x), 2)` and `coalesce(sum(x), 0)` yes, `lower(x)` no.
 */
function exprIsAggregate(node: unknown): boolean {
  const n = asNode(node);
  if (!n) return false;
  if (n.type === 'aggr_func') return true;
  if (n.type === 'binary_expr' || n.type === 'unary_expr') {
    return exprIsAggregate(n.left) || exprIsAggregate(n.right) || exprIsAggregate(n.expr);
  }
  if (n.type === 'function') {
    return functionArgs(n).some((arg) => exprIsAggregate(arg));
  }
  return false;
}

function outputName(col: unknown, index: number): string {
  const cn = asNode(col);
  if (cn && typeof cn.as === 'string') return cn.as;
  const expr = asNode(cn?.expr) ?? cn;
  if (!expr) return `col${index}`;
  if (expr.type === 'column_ref') return columnName(expr) ?? `col${index}`;
  if (expr.type === 'aggr_func') return `${String(expr.name).toLowerCase()}_${columnName(functionArgs(expr)[0]) ?? 'all'}`;
  return `col${index}`;
}

export type EvalResult = {
  rows: Row[];
  columns: string[];
  truncated: boolean;
  sourceRowCount: number;
};

const HARD_ROW_CAP = 200;

/** Evaluate a validated SELECT AST over already-RLS-filtered rows. */
export function evaluateSelect(ast: AstNode, sourceRows: Row[]): EvalResult {
  const rows = sourceRows.map((r) => ({ ...r }));

  // WHERE
  const filtered = ast.where ? rows.filter((r) => truthy(evalExpr(ast.where, r))) : rows;

  const rawColumns = ast.columns;
  const columns: unknown[] = rawColumns === '*' ? [{ expr: { type: 'star' } }] : asArray(rawColumns);
  const isStar = rawColumns === '*' || columns.some((c) => {
    const cn = asNode(c);
    const expr = asNode(cn?.expr) ?? cn;
    return expr?.type === 'star' || isStarColumn(expr ?? c);
  });
  const hasAggregate = columns.some((c) => {
    const cn = asNode(c);
    return exprIsAggregate(cn?.expr ?? c);
  });
  const groupby = asNode(ast.groupby);
  const groupBy = groupby ? asArray(groupby.columns) : [];

  let outRows: Row[] = [];
  let outColumns: string[] = [];

  if (hasAggregate || groupBy.length) {
    // group rows by key values
    const groups = new Map<string, { key: Row; rows: Row[] }>();
    const keyOf = (r: Row) => JSON.stringify(groupBy.map((g) => evalExpr(g, r)));
    if (groupBy.length) {
      for (const r of filtered) {
        const k = keyOf(r);
        if (!groups.has(k)) groups.set(k, { key: {}, rows: [] });
        groups.get(k)!.rows.push(r);
      }
    } else {
      groups.set('__all__', { key: {}, rows: filtered });
    }

    outColumns = isStar ? Object.keys(rows[0] ?? {}) : columns.map((c, i) => outputName(c, i));

    for (const { rows: grows } of groups.values()) {
      const representative = grows[0] ?? {};
      const out: Row = {};
      columns.forEach((c, i) => {
        const cn = asNode(c);
        const expr = asNode(cn?.expr) ?? cn;
        if (expr?.type === 'star' || (cn && isStarColumn(cn))) {
          Object.assign(out, representative);
          return;
        }
        const name = outputName(c, i);
        if (!expr) {
          out[name] = evalExpr(c, representative);
        } else if (expr.type === 'aggr_func') {
          out[name] = evalAggregate(expr, representative, grows);
        } else if (exprIsAggregate(expr)) {
          // Any aggregate-bearing expression — a bare aggregate, arithmetic
          // over aggregates, or a scalar function wrapping one such as
          // round(sum(flag_amount), 2) — is evaluated argument-by-argument
          // over the group, then the scalar function applied.
          out[name] = evalExprAggAware(expr, representative, grows);
        } else {
          out[name] = evalExpr(expr, representative);
        }
      });
      outRows.push(out);
    }

    // HAVING
    if (ast.having) {
      outRows = outRows.filter((r) => truthy(evalHavingExpr(ast.having, r, filtered)));
    }
  } else if (isStar) {
    outColumns = Object.keys(rows[0] ?? {});
    outRows = filtered;
  } else {
    outColumns = columns.map((c, i) => outputName(c, i));
    outRows = filtered.map((r) => {
      const out: Row = {};
      columns.forEach((c, i) => {
        const cn = asNode(c);
        const expr = asNode(cn?.expr) ?? cn;
        out[outputName(c, i)] = evalExpr(expr ?? c, r);
      });
      return out;
    });
  }

  // ORDER BY — resolves against output aliases first, then source columns
  const orderby = asArray(ast.orderby);
  if (orderby.length) {
    const keys = orderby.map((o) => {
      const on = asNode(o);
      const raw = on?.expr;
      const rawNode = asNode(raw);
      const name = columnName(raw) ?? (rawNode?.type === 'column_ref' && typeof rawNode.column === 'string' ? rawNode.column : null);
      return { name, raw, dir: String(on?.type ?? 'ASC').toUpperCase() === 'DESC' ? -1 : 1 };
    });
    outRows.sort((a, b) => {
      for (const k of keys) {
        const av = k.name && k.name in a ? a[k.name] : evalExpr(k.raw, a);
        const bv = k.name && k.name in b ? b[k.name] : evalExpr(k.raw, b);
        const c = compare(av, bv);
        if (c !== 0) return c * k.dir;
      }
      return 0;
    });
  }

  // LIMIT
  let limit = HARD_ROW_CAP;
  const limitNode = asNode(ast.limit);
  const limitValues = asArray(limitNode?.value);
  if (limitValues.length) {
    const n = Number(asNode(limitValues[0])?.value);
    if (Number.isFinite(n) && n > 0) limit = Math.min(limit, Math.floor(n));
  }
  const truncated = outRows.length > limit;
  outRows = outRows.slice(0, limit);

  return { rows: outRows, columns: outColumns, truncated, sourceRowCount: rows.length };
}

// arithmetic over aggregates, e.g. sum(extended) - sum(flag_amount), where the
// outer nodes are scalars (binary_expr / function) applied to aggregate values
function evalExprAggAware(node: unknown, row: Row, group: Row[]): Cell {
  const n = asNode(node);
  if (!n) return null;
  if (n.type === 'aggr_func') return evalAggregate(n, row, group);
  if (n.type === 'binary_expr') {
    const op = String(n.operator ?? '').toUpperCase();
    const l = evalExprAggAware(n.left, row, group);
    const r = evalExprAggAware(n.right, row, group);
    if (['+', '-', '*', '/'].includes(op)) {
      const ln = asNumber(l) ?? 0;
      const rn = asNumber(r) ?? 0;
      return op === '+' ? ln + rn : op === '-' ? ln - rn : op === '*' ? ln * rn : rn === 0 ? null : ln / rn;
    }
    return evalBinary(n, row, group);
  }
  if (n.type === 'unary_expr') {
    const v = evalExprAggAware(n.expr, row, group);
    const op = String(n.operator ?? '').toUpperCase();
    if (op === '-') return -(asNumber(v) ?? 0);
    return v;
  }
  if (n.type === 'function') {
    const args = functionArgs(n).map((a) => evalExprAggAware(a, row, group));
    return applyScalar(functionName(n), args);
  }
  if (n.type === 'column_ref') return row[columnName(n) ?? ''];
  if (n.type === 'number') return n.value;
  return evalExpr(n, row, group);
}

function evalHavingExpr(node: unknown, outRow: Row, allRows: Row[]): Cell {
  const n = asNode(node);
  if (!n) return null;
  if (n.type === 'binary_expr') {
    const op = String(n.operator ?? '').toUpperCase();
    if (op === 'AND') return truthy(evalHavingExpr(n.left, outRow, allRows)) && truthy(evalHavingExpr(n.right, outRow, allRows));
    if (op === 'OR') return truthy(evalHavingExpr(n.left, outRow, allRows)) || truthy(evalHavingExpr(n.right, outRow, allRows));
    const l = evalHavingScalar(n.left, outRow);
    const r = evalHavingScalar(n.right, outRow);
    switch (op) {
      case '=': return compare(l, r) === 0;
      case '!=':
      case '<>': return compare(l, r) !== 0;
      case '<': return compare(l, r) < 0;
      case '<=': return compare(l, r) <= 0;
      case '>': return compare(l, r) > 0;
      case '>=': return compare(l, r) >= 0;
      default: return false;
    }
  }
  return truthy(evalHavingScalar(node, outRow));
}

function evalHavingScalar(node: unknown, outRow: Row): Cell {
  // In HAVING, references resolve against the output row (aliases/aggregates
  // are already materialized there).
  const n = asNode(node);
  if (!n) return null;
  if (n.type === 'column_ref') {
    const name = columnName(n);
    if (name && name in outRow) return outRow[name];
    const aggKey = Object.keys(outRow).find((k) => k.startsWith(name ?? ''));
    return aggKey ? outRow[aggKey] : null;
  }
  if (n.type === 'aggr_func') {
    const key = `${String(n.name).toLowerCase()}_${columnName(functionArgs(n)[0]) ?? 'all'}`;
    return outRow[key] ?? null;
  }
  if (n.type === 'number') return n.value;
  if (n.type === 'single_quote_string' || n.type === 'string') return n.value;
  return null;
}
