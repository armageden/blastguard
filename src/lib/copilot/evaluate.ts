// In-memory evaluation of a VALIDATED copilot SQL AST over rows that were
// already fetched through the RLS-scoped Data API. Nothing in this file
// touches a database; it is pure computation over rows Postgres already
// decided the caller may see. The security boundary is the fetch, not this
// evaluator — this file only decides shape and fidelity of the answer.

type Row = Record<string, any>;

function columnName(node: any): string | null {
  if (!node || node.type !== 'column_ref') return null;
  const col = node.column;
  if (typeof col === 'string') return col;
  if (col?.expr?.value) return col.expr.value;
  return null;
}

function isStarColumn(node: any): boolean {
  if (!node || node.type !== 'column_ref') return false;
  return node.column === '*' || node.column?.expr?.value === '*' || node.type === 'star';
}

function asNumber(v: any): number | null {
  if (v == null) return null;
  if (typeof v === 'number') return v;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

function likeToRegex(pattern: string, ci: boolean): RegExp {
  const esc = pattern.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/%/g, '.*').replace(/_/g, '.');
  return new RegExp(`^${esc}$`, ci ? 'i' : '');
}

function evalExpr(node: any, row: Row, group?: Row[]): any {
  if (node == null) return null;
  switch (node.type) {
    case 'number': return node.value;
    case 'single_quote_string':
    case 'string': return node.value;
    case 'bool': return node.value;
    case 'null': return null;
    case 'column_ref': {
      const name = columnName(node);
      if (group) {
        // Inside an aggregate context a bare column means "value per row";
        // outside aggregates in a GROUP BY it is the group key, already in row.
        return row?.[name ?? ''];
      }
      return row?.[name ?? ''];
    }
    case 'unary_expr': {
      const v = evalExpr(node.expr, row, group);
      const op = String(node.operator ?? '').toUpperCase();
      if (op === 'NOT') return !truthy(v);
      if (op === '-') return -(asNumber(v) ?? 0);
      return v;
    }
    case 'binary_expr': return evalBinary(node, row, group);
    case 'aggr_func': return evalAggregate(node, row, group);
    case 'function': return evalFunction(node, row, group);
    case 'expr_list': return (node.value ?? []).map((n: any) => evalExpr(n, row, group));
    default:
      if (node.expr) return evalExpr(node.expr, row, group);
      return null;
  }
}

function truthy(v: any): boolean {
  return v !== null && v !== undefined && v !== false && v !== 0 && v !== '';
}

function evalBinary(node: any, row: Row, group?: Row[]): any {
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

function compare(a: any, b: any): number {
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

function evalAggregate(node: any, row: Row, group?: Row[]): any {
  const rows = group ?? [];
  const name = String(node.name).toLowerCase();
  const argExpr = node.args?.expr;
  const isStar = !argExpr || argExpr.type === 'star' || node.args?.expr?.type === 'star';
  const values = rows
    .map((r) => (isStar ? 1 : evalExpr(argExpr, r)))
    .filter((v) => v !== null && v !== undefined);

  switch (name) {
    case 'count': return isStar ? rows.length : values.length;
    case 'sum': return values.reduce((a, v) => a + (asNumber(v) ?? 0), 0);
    case 'avg': return values.length ? values.reduce((a, v) => a + (asNumber(v) ?? 0), 0) / values.length : null;
    case 'min': return values.length ? values.reduce((a, v) => (compare(v, a) < 0 ? v : a)) : null;
    case 'max': return values.length ? values.reduce((a, v) => (compare(v, a) > 0 ? v : a)) : null;
    default: return null;
  }
}

function evalFunction(node: any, row: Row, group?: Row[]): any {
  const name = String(node.name?.name?.[0]?.value ?? node.name ?? '').toLowerCase();
  const rawArgs = node.args?.value ?? node.args?.expr ?? [];
  const argNodes = Array.isArray(rawArgs) ? rawArgs : [rawArgs];
  const args = argNodes.map((a: any) => evalExpr(a, row, group));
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

function exprIsAggregate(node: any): boolean {
  if (!node || typeof node !== 'object') return false;
  if (node.type === 'aggr_func') return true;
  if (node.type === 'binary_expr' || node.type === 'unary_expr') {
    return exprIsAggregate(node.left) || exprIsAggregate(node.right) || exprIsAggregate(node.expr);
  }
  if (node.type === 'function') return true; // conservative: treat scalar funcs in agg context uniformly
  return false;
}

function outputName(col: any, index: number): string {
  if (col.as) return col.as;
  const expr = col.expr ?? col;
  if (expr.type === 'column_ref') return columnName(expr) ?? `col${index}`;
  if (expr.type === 'aggr_func') return `${String(expr.name).toLowerCase()}_${columnName(expr.args?.expr) ?? 'all'}`;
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
export function evaluateSelect(ast: any, sourceRows: Row[]): EvalResult {
  const rows = sourceRows.map((r) => ({ ...r }));

  // WHERE
  const filtered = ast.where ? rows.filter((r) => truthy(evalExpr(ast.where, r))) : rows;

  const columns = ast.columns === '*' ? [{ expr: { type: 'star' } }] : ast.columns ?? [];
  const isStar = ast.columns === '*' || (Array.isArray(ast.columns) && ast.columns.some((c: any) => c.expr?.type === 'star' || isStarColumn(c.expr ?? c)));
  const hasAggregate = Array.isArray(ast.columns) && ast.columns.some((c: any) => exprIsAggregate(c.expr ?? c));
  const groupBy = ast.groupby?.columns ?? [];

  let outRows: Row[] = [];
  let outColumns: string[] = [];

  if (hasAggregate || groupBy.length) {
    // group rows by key values
    const groups = new Map<string, { key: Row; rows: Row[] }>();
    const keyOf = (r: Row) => JSON.stringify(groupBy.map((g: any) => evalExpr(g, r)));
    if (groupBy.length) {
      for (const r of filtered) {
        const k = keyOf(r);
        if (!groups.has(k)) groups.set(k, { key: {}, rows: [] });
        groups.get(k)!.rows.push(r);
      }
    } else {
      groups.set('__all__', { key: {}, rows: filtered });
    }

    outColumns = isStar ? Object.keys(rows[0] ?? {}) : columns.map((c: any, i: number) => outputName(c, i));

    for (const { rows: grows } of groups.values()) {
      const representative = grows[0] ?? {};
      const out: Row = {};
      columns.forEach((c: any, i: number) => {
        if (c.expr?.type === 'star' || isStarColumn(c.expr ?? c)) {
          Object.assign(out, representative);
          return;
        }
        const name = outputName(c, i);
        const expr = c.expr ?? c;
        if (expr.type === 'aggr_func') {
          out[name] = evalAggregate(expr, representative, grows);
        } else if (expr.type === 'binary_expr' && exprIsAggregate(expr)) {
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
    outColumns = columns.map((c: any, i: number) => outputName(c, i));
    outRows = filtered.map((r) => {
      const out: Row = {};
      columns.forEach((c: any, i: number) => {
        out[outputName(c, i)] = evalExpr(c.expr ?? c, r);
      });
      return out;
    });
  }

  // ORDER BY — resolves against output aliases first, then source columns
  if (ast.orderby?.length) {
    const keys = ast.orderby.map((o: any) => ({
      name: columnName(o.expr) ?? (o.expr?.type === 'column_ref' ? o.expr.column : null),
      raw: o.expr,
      dir: String(o.type ?? 'ASC').toUpperCase() === 'DESC' ? -1 : 1,
    }));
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
  if (ast.limit?.value?.length) {
    const n = Number(ast.limit.value[0]?.value);
    if (Number.isFinite(n) && n > 0) limit = Math.min(limit, Math.floor(n));
  }
  const truncated = outRows.length > limit;
  outRows = outRows.slice(0, limit);

  return { rows: outRows, columns: outColumns, truncated, sourceRowCount: rows.length };
}

// arithmetic over aggregates, e.g. sum(extended) - sum(flag_amount)
function evalExprAggAware(node: any, row: Row, group: Row[]): any {
  if (node.type === 'aggr_func') return evalAggregate(node, row, group);
  if (node.type === 'binary_expr') {
    const op = String(node.operator ?? '').toUpperCase();
    const l = evalExprAggAware(node.left, row, group);
    const r = evalExprAggAware(node.right, row, group);
    if (['+', '-', '*', '/'].includes(op)) {
      const ln = asNumber(l) ?? 0;
      const rn = asNumber(r) ?? 0;
      return op === '+' ? ln + rn : op === '-' ? ln - rn : op === '*' ? ln * rn : rn === 0 ? null : ln / rn;
    }
  }
  if (node.type === 'column_ref') return row[columnName(node) ?? ''];
  if (node.type === 'number') return node.value;
  return evalExpr(node, row, group);
}

function evalHavingExpr(node: any, outRow: Row, allRows: Row[]): any {
  if (node.type === 'binary_expr') {
    const op = String(node.operator ?? '').toUpperCase();
    if (op === 'AND') return truthy(evalHavingExpr(node.left, outRow, allRows)) && truthy(evalHavingExpr(node.right, outRow, allRows));
    if (op === 'OR') return truthy(evalHavingExpr(node.left, outRow, allRows)) || truthy(evalHavingExpr(node.right, outRow, allRows));
    const l = evalHavingScalar(node.left, outRow);
    const r = evalHavingScalar(node.right, outRow);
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

function evalHavingScalar(node: any, outRow: Row): any {
  // In HAVING, references resolve against the output row (aliases/aggregates
  // are already materialized there).
  if (node.type === 'column_ref') {
    const name = columnName(node);
    if (name && name in outRow) return outRow[name];
    const aggKey = Object.keys(outRow).find((k) => k.startsWith(name ?? ''));
    return aggKey ? outRow[aggKey] : null;
  }
  if (node.type === 'aggr_func') {
    const key = `${String(node.name).toLowerCase()}_${columnName(node.args?.expr) ?? 'all'}`;
    return outRow[key] ?? null;
  }
  if (node.type === 'number') return node.value;
  if (node.type === 'single_quote_string' || node.type === 'string') return node.value;
  return null;
}
