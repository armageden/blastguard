// In-memory evaluation of a VALIDATED copilot SQL AST over rows that were
// already fetched through the RLS-scoped Data API. Nothing in this file
// touches a database; it is pure computation over rows Postgres already
// decided the caller may see. The security boundary is the fetch, not this
// evaluator — this file only decides shape and fidelity of the answer.

import { asNode, asArray, functionName, functionArgs, type AstNode } from './ast';
import { COPILOT_COLUMNS } from './schema';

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
    case 'extract': {
      // EXTRACT(field FROM date) parses as its own node type.
      const args = asNode(n.args);
      const field = typeof args?.field === 'string' ? args.field : null;
      return field ? datePart(field, evalExpr(args?.source, row, group)) : null;
    }
    case 'expr_list': return asArray(n.value).map((x) => evalExpr(x, row, group));
    default:
      if (n.expr) return evalExpr(n.expr, row, group);
      return null;
  }
}

function truthy(v: Cell): boolean {
  return v !== null && v !== undefined && v !== false && v !== 0 && v !== '';
}

// Relational operators under SQL three-valued logic (see evalBinary).
const RELATIONAL_OPS = new Set(['=', '!=', '<>', '<', '<=', '>', '>=']);

function evalBinary(node: AstNode, row: Row, group?: Row[]): Cell {
  const op = String(node.operator ?? '').toUpperCase();
  if (op === 'AND') return truthy(evalExpr(node.left, row, group)) && truthy(evalExpr(node.right, row, group));
  if (op === 'OR') return truthy(evalExpr(node.left, row, group)) || truthy(evalExpr(node.right, row, group));

  const left = evalExpr(node.left, row, group);
  const right = evalExpr(node.right, row, group);

  // SQL three-valued logic: any comparison against NULL is NULL, i.e. not
  // true — so a row with flag_amount = null never satisfies `flag_amount < 10`.
  if (RELATIONAL_OPS.has(op) && (left == null || right == null)) return false;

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
    case 'IN': {
      // SQL three-valued logic: `x IN (...)` is never true when x is NULL — a
      // NULL-left row must not be counted. The list itself needs no poisoning:
      // compare(nonNull, null) never returns 0, so a NULL in the list matches
      // nothing, and a NULL left is short-circuited here.
      if (left == null) return false;
      return Array.isArray(right) ? right.some((r) => compare(left, r) === 0) : false;
    }
    case 'NOT IN': {
      // SQL three-valued logic: `x NOT IN (...)` is never true when x is NULL,
      // and is never true when the list contains a NULL (x NOT IN (a, NULL) is
      // NULL for any non-matching x) — fail closed in both cases.
      if (left == null) return false;
      if (!Array.isArray(right)) return true;
      if (right.some((r) => r == null)) return false;
      return !right.some((r) => compare(left, r) === 0);
    }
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
  const argsNode = asNode(node.args);
  const isDistinct = String(argsNode?.distinct ?? '').toUpperCase() === 'DISTINCT';
  let values = rows
    .map((r) => (isStar ? 1 : evalExpr(argExpr, r)))
    .filter((v) => v !== null && v !== undefined);
  if (isDistinct) {
    // COUNT(DISTINCT col) — and, for fidelity, SUM/AVG(DISTINCT col) — operate
    // on the deduplicated value set, not the row count.
    const seen = new Set<string>();
    values = values.filter((v) => {
      const k = JSON.stringify(v);
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    });
  }

  switch (name) {
    case 'count': return isStar ? rows.length : values.length;
    case 'sum': return values.reduce<number>((a, v) => a + (asNumber(v) ?? 0), 0);
    case 'avg': return values.length ? values.reduce<number>((a, v) => a + (asNumber(v) ?? 0), 0) / values.length : null;
    case 'min': return values.length ? values.reduce((a, v) => (compare(v, a) < 0 ? v : a)) : null;
    case 'max': return values.length ? values.reduce((a, v) => (compare(v, a) > 0 ? v : a)) : null;
    default: return null;
  }
}

/**
 * DATE_PART(field, date) / EXTRACT(field FROM date). Parses an ISO date
 * string (or Date) and returns the numeric field. Postgres `dow` is
 * 0=Sunday, matching JS Date.getUTCDay().
 */
function datePart(field: string, value: Cell): number | null {
  if (value == null) return null;
  let d: Date | null = null;
  if (value instanceof Date) d = value;
  else {
    const iso = String(value).match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (iso) d = new Date(Date.UTC(Number(iso[1]), Number(iso[2]) - 1, Number(iso[3])));
    else {
      const t = Date.parse(String(value));
      if (Number.isFinite(t)) d = new Date(t);
    }
  }
  if (!d || Number.isNaN(d.getTime())) return null;
  switch (field.toLowerCase()) {
    case 'year': return d.getUTCFullYear();
    case 'month': return d.getUTCMonth() + 1;
    case 'day': return d.getUTCDate();
    case 'quarter': return Math.floor(d.getUTCMonth() / 3) + 1;
    case 'dow':
    case 'dayofweek': return d.getUTCDay();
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
    case 'date_part': return datePart(args[0] == null ? '' : String(args[0]), args[1]);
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

  // GROUP BY may reference a SELECT alias (`select supplier_name as s ... group
  // by s`). Map each output alias to its underlying expression up front, so a
  // group key can be evaluated from the real expression rather than row[alias].
  const aliasExprByName = new Map<string, unknown>();
  for (const c of columns) {
    const cn = asNode(c);
    if (cn && typeof cn.as === 'string') aliasExprByName.set(cn.as.toLowerCase(), asNode(cn.expr) ?? cn);
  }
  const resolveGroupItem = (g: unknown, r: Row): Cell => {
    const gn = asNode(g);
    if (gn?.type === 'column_ref') {
      const name = columnName(gn);
      if (name && !(name.toLowerCase() in COPILOT_COLUMNS) && aliasExprByName.has(name.toLowerCase())) {
        return evalExpr(aliasExprByName.get(name.toLowerCase()), r);
      }
    }
    return evalExpr(g, r);
  };

  // Every projected row keeps its source row (for ORDER BY on unselected
  // columns) and, when grouped, its group rows (for HAVING over aggregates
  // that are not in the SELECT list).
  let paired: { out: Row; source: Row; grows: Row[] }[] = [];
  let outColumns: string[] = [];

  if (hasAggregate || groupBy.length) {
    // group rows by key values
    const groups = new Map<string, Row[]>();
    const keyOf = (r: Row) => JSON.stringify(groupBy.map((g) => resolveGroupItem(g, r)));
    if (groupBy.length) {
      for (const r of filtered) {
        const k = keyOf(r);
        const arr = groups.get(k);
        if (arr) arr.push(r);
        else groups.set(k, [r]);
      }
    } else {
      groups.set('__all__', filtered);
    }

    outColumns = isStar ? Object.keys(rows[0] ?? {}) : columns.map((c, i) => outputName(c, i));

    for (const grows of groups.values()) {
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
      paired.push({ out, source: representative, grows });
    }

    // HAVING — evaluated with access to BOTH the projected output row (so
    // `having recoverable > 10` resolves the alias) and the underlying group
    // rows (so `having sum(flag_amount) > 10` computes the aggregate even when
    // that aggregate was never selected).
    if (ast.having) {
      paired = paired.filter((p) => truthy(evalHavingExpr(ast.having, p.out, p.grows)));
    }
  } else if (isStar) {
    outColumns = Object.keys(rows[0] ?? {});
    paired = filtered.map((r) => ({ out: r, source: r, grows: [r] }));
  } else {
    outColumns = columns.map((c, i) => outputName(c, i));
    paired = filtered.map((r) => {
      const out: Row = {};
      columns.forEach((c, i) => {
        const cn = asNode(c);
        const expr = asNode(cn?.expr) ?? cn;
        out[outputName(c, i)] = evalExpr(expr ?? c, r);
      });
      return { out, source: r, grows: [r] };
    });
  }

  // ORDER BY — resolves against output aliases first, then the source row (so
  // `order by invoice_date` works even when invoice_date is not selected).
  const orderby = asArray(ast.orderby);
  if (orderby.length) {
    const keys = orderby.map((o) => {
      const on = asNode(o);
      const raw = on?.expr;
      const rawNode = asNode(raw);
      const name = columnName(raw) ?? (rawNode?.type === 'column_ref' && typeof rawNode.column === 'string' ? rawNode.column : null);
      return { name, raw, dir: String(on?.type ?? 'ASC').toUpperCase() === 'DESC' ? -1 : 1 };
    });
    paired.sort((A, B) => {
      for (const k of keys) {
        const av = orderKey(k, A.out, A.source, A.grows);
        const bv = orderKey(k, B.out, B.source, B.grows);
        const c = compare(av, bv);
        if (c !== 0) return c * k.dir;
      }
      return 0;
    });
  }

  let outRows: Row[] = paired.map((p) => p.out);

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

/** ORDER BY key value: output column/alias first, else the source row. */
function orderKey(k: { name: string | null; raw: unknown }, out: Row, source: Row, grows: Row[]): Cell {
  if (k.name != null && k.name in out) return out[k.name];
  const rawNode = asNode(k.raw);
  if (rawNode && exprIsAggregate(rawNode)) return evalExprAggAware(rawNode, source, grows);
  return evalExpr(k.raw, source);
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
  if (n.type === 'extract') {
    const args = asNode(n.args);
    const field = typeof args?.field === 'string' ? args.field : null;
    return field ? datePart(field, evalExprAggAware(args?.source, row, group)) : null;
  }
  return evalExpr(n, row, group);
}

function evalHavingExpr(node: unknown, outRow: Row, grows: Row[]): Cell {
  const n = asNode(node);
  if (!n) return null;
  if (n.type === 'binary_expr') {
    const op = String(n.operator ?? '').toUpperCase();
    if (op === 'AND') return truthy(evalHavingExpr(n.left, outRow, grows)) && truthy(evalHavingExpr(n.right, outRow, grows));
    if (op === 'OR') return truthy(evalHavingExpr(n.left, outRow, grows)) || truthy(evalHavingExpr(n.right, outRow, grows));
    const l = evalHavingScalar(n.left, outRow, grows);
    const r = evalHavingScalar(n.right, outRow, grows);
    // SQL three-valued logic: a comparison against NULL is not true.
    if (RELATIONAL_OPS.has(op) && (l == null || r == null)) return false;
    switch (op) {
      case '=': return compare(l, r) === 0;
      case '!=':
      case '<>': return compare(l, r) !== 0;
      case '<': return compare(l, r) < 0;
      case '<=': return compare(l, r) <= 0;
      case '>': return compare(l, r) > 0;
      case '>=': return compare(l, r) >= 0;
      case 'LIKE':
      case 'ILIKE':
        return l != null && likeToRegex(String(r ?? ''), op === 'ILIKE').test(String(l));
      case 'NOT LIKE':
      case 'NOT ILIKE':
        return l != null && !likeToRegex(String(r ?? ''), op === 'NOT ILIKE').test(String(l));
      default: return truthy(evalExpr(n, outRow, grows));
    }
  }
  return truthy(evalHavingScalar(node, outRow, grows));
}

function evalHavingScalar(node: unknown, outRow: Row, grows: Row[]): Cell {
  const n = asNode(node);
  if (!n) return null;
  const rep = grows[0] ?? outRow;
  // A column reference resolves against the projected output row when it names
  // an alias; otherwise it is a group key, evaluated against the source row.
  if (n.type === 'column_ref') {
    const name = columnName(n);
    if (name && name in outRow) return outRow[name];
    return evalExpr(n, rep, grows);
  }
  // Raw aggregates (selected or not) are computed over the group rows.
  if (n.type === 'aggr_func') return evalAggregate(n, rep, grows);
  if (exprIsAggregate(n)) return evalExprAggAware(n, rep, grows);
  return evalExpr(n, rep, grows);
}
