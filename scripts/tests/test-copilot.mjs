import { validateCopilotSql } from '../../src/lib/copilot/sqlGuard.ts';
import { evaluateSelect } from '../../src/lib/copilot/evaluate.ts';
import { clientIp } from '../../src/lib/server/clientIp.ts';

const rows = [
  { supplier_name: 'Heartland Broadline', invoice_number: 'SY-1', invoice_date: '2026-09-07', line_number: 1, raw_description: 'CHICKEN', canonical_name: 'Chicken', quantity: 30, unit: 'lb', unit_price: 4.78, extended: 143.4, flag_type: 'price_vs_catalog', flag_amount: 47.4, restaurant_name: 'Hazelwood' },
  { supplier_name: 'Heartland Broadline', invoice_number: 'SY-2', invoice_date: '2026-10-12', line_number: 1, raw_description: 'CHICKEN', canonical_name: 'Chicken', quantity: 10, unit: 'lb', unit_price: 4.78, extended: 47.8, flag_type: null, flag_amount: null, restaurant_name: 'Hazelwood' },
  { supplier_name: 'Meadowline Produce', invoice_number: 'GF-1', invoice_date: '2026-07-13', line_number: 1, raw_description: 'ROMAINE', canonical_name: 'Romaine', quantity: 40, unit: 'ea', unit_price: 1.29, extended: 51.6, flag_type: 'price_vs_catalog', flag_amount: 7.6, restaurant_name: 'Hazelwood' },
];

let pass = 0, fail = 0;
function check(name, cond) {
  if (cond) { pass++; console.log('  ok  ' + name); }
  else { fail++; console.log('  FAIL ' + name); }
}

// --- honest queries should validate AND evaluate correctly ---
const honest = [
  'select * from demo_dataset',
  'select supplier_name, sum(extended) as total from demo_dataset where invoice_date >= \'2026-09-01\' group by supplier_name order by total desc limit 5',
  'select count(*) as n from demo_dataset where flag_type is not null',
  'select raw_description, unit_price from demo_dataset where raw_description ilike \'%chicken%\' order by unit_price desc',
  'select supplier_name, sum(flag_amount) as recoverable from demo_dataset where flag_amount is not null group by supplier_name',
  'select avg(unit_price) as avg_price from demo_dataset where canonical_name = \'Chicken\'',
];
for (const sql of honest) {
  const v = validateCopilotSql(sql, 'anon');
  check('validate: ' + sql.slice(0, 60), v.ok === true);
  if (!v.ok) console.log('    reasons:', v.reasons);
}

// evaluation correctness
const v1 = validateCopilotSql(honest[1], 'anon');
if (v1.ok) {
  const r = evaluateSelect(v1.ast, rows);
  check('group-by sum: heartland total 191.2', Math.abs((r.rows[0]?.total ?? 0) - 191.2) < 0.01);
  check('group-by count: 1 supplier after date filter', r.rows.length === 1);
}
const v2 = validateCopilotSql(honest[2], 'anon');
if (v2.ok) {
  const r = evaluateSelect(v2.ast, rows);
  check('count flagged = 2', r.rows[0]?.n === 2);
}
const v3 = validateCopilotSql(honest[3], 'anon');
if (v3.ok) {
  const r = evaluateSelect(v3.ast, rows);
  check('ilike chicken = 2 rows', r.rows.length === 2);
  check('order by desc first = 4.78', Math.abs((r.rows[0]?.unit_price ?? 0) - 4.78) < 0.001);
}
const v5 = validateCopilotSql(honest[5], 'anon');
if (v5.ok) {
  const r = evaluateSelect(v5.ast, rows);
  check('avg chicken price 4.78', Math.abs((r.rows[0]?.avg_price ?? 0) - 4.78) < 0.001);
}

// --- regression tests: scalar-function-wrapped projections & alias isolation --
// (a) a non-aggregate scalar function must NOT collapse the result set to one
//     row: `lower(raw_description)` is a per-row projection, not an aggregate.
const regA = validateCopilotSql('select lower(raw_description) as d from demo_dataset', 'anon');
check('regression: lower(raw_description) validates', regA.ok === true);
if (regA.ok) {
  const r = evaluateSelect(regA.ast, rows);
  check('regression: lower(raw_description) returns ALL 3 rows', r.rows.length === 3);
}

// (b) a scalar function WRAPPING an aggregate must evaluate the aggregate over
//     the group — `round(sum(flag_amount), 2)` must be 47.4 / 7.6, not 0.
const regB = validateCopilotSql(
  'select supplier_name, round(sum(flag_amount), 2) as total from demo_dataset group by supplier_name order by total desc',
  'anon',
);
check('regression: round(sum(...)) validates', regB.ok === true);
if (regB.ok) {
  const r = evaluateSelect(regB.ast, rows);
  const bySupplier = Object.fromEntries(r.rows.map((x) => [x.supplier_name, x.total]));
  check('regression: round(sum(flag_amount)) Heartland Broadline = 47.4', Math.abs((bySupplier['Heartland Broadline'] ?? 0) - 47.4) < 0.001);
  check('regression: round(sum(flag_amount)) Meadowline = 7.6', Math.abs((bySupplier['Meadowline Produce'] ?? 0) - 7.6) < 0.001);
}

// (c) aliases must not leak across requests: an alias defined by one query is
//     not a valid column in the next.
const regC1 = validateCopilotSql('select sum(extended) as fake_col from demo_dataset', 'anon');
const regC2 = validateCopilotSql('select fake_col from demo_dataset', 'anon');
check('regression: first query (defines alias) validates', regC1.ok === true);
check('regression: second query referencing a foreign alias is rejected', regC2.ok === false);

// cross-mode copilot_lines passes validation on purpose: Postgres itself
// refuses it (42501 / zero rows) — the wall is the database, not the parser.
const crossMode = validateCopilotSql('select * from copilot_lines', 'anon');
check('copilot_lines as anon validates (DB enforces)', crossMode.ok === true);

// --- B3 regression tests: aggregate / group / having / order fidelity --------
// (B3.1) COUNT(DISTINCT col) counts distinct values, not rows.
const b31a = validateCopilotSql('select count(distinct supplier_name) as n from demo_dataset', 'anon');
check('B3.1: count(distinct supplier_name) validates', b31a.ok === true);
if (!b31a.ok) console.log('    reasons:', b31a.reasons);
if (b31a.ok) {
  const r = evaluateSelect(b31a.ast, rows);
  check('B3.1: count(distinct supplier_name) === 2', r.rows[0]?.n === 2);
}
const b31b = validateCopilotSql('select count(distinct invoice_number) as n from demo_dataset', 'anon');
check('B3.1: count(distinct invoice_number) validates', b31b.ok === true);
if (b31b.ok) {
  const r = evaluateSelect(b31b.ast, rows);
  check('B3.1: count(distinct invoice_number) === 3', r.rows[0]?.n === 3);
}

// (B3.2) DATE_PART(field, date) and EXTRACT(field FROM date) return real
// numbers (year/month/day/quarter/dow), not the old hardcoded null.
const b32 = validateCopilotSql(
  "select date_part('month', invoice_date) as m, sum(extended) as s from demo_dataset where invoice_date >= '2026-07-01' and invoice_date <= '2026-09-30' group by date_part('month', invoice_date) order by m asc",
  'anon',
);
check("B3.2: date_part('month', invoice_date) validates", b32.ok === true);
if (!b32.ok) console.log('    reasons:', b32.reasons);
if (b32.ok) {
  const r = evaluateSelect(b32.ast, rows);
  const byMonth = Object.fromEntries(r.rows.map((x) => [x.m, x.s]));
  check('B3.2: date_part returns exactly months {7, 9}', r.rows.length === 2 && '7' in byMonth && '9' in byMonth);
  check('B3.2: month 7 sum = 51.6', Math.abs((byMonth[7] ?? 0) - 51.6) < 0.001);
  check('B3.2: month 9 sum = 143.4', Math.abs((byMonth[9] ?? 0) - 143.4) < 0.001);
}
const b32e = validateCopilotSql("select extract(month from invoice_date) as m from demo_dataset where invoice_number = 'GF-1'", 'anon');
check('B3.2: extract(month from invoice_date) validates', b32e.ok === true);
if (!b32e.ok) console.log('    reasons:', b32e.reasons);
if (b32e.ok) {
  const r = evaluateSelect(b32e.ast, rows);
  check('B3.2: extract(month) for GF-1 = 7', r.rows[0]?.m === 7);
}

// (B3.3) HAVING resolves BOTH a SELECT alias and a raw aggregate.
const b33a = validateCopilotSql('select supplier_name, sum(flag_amount) as recoverable from demo_dataset group by supplier_name having recoverable > 10', 'anon');
check('B3.3: having <alias> validates', b33a.ok === true);
if (b33a.ok) {
  const r = evaluateSelect(b33a.ast, rows);
  check('B3.3: having recoverable > 10 returns Heartland Broadline only', r.rows.length === 1 && r.rows[0].supplier_name === 'Heartland Broadline' && Math.abs(r.rows[0].recoverable - 47.4) < 0.001);
}
const b33b = validateCopilotSql('select supplier_name, sum(flag_amount) as recoverable from demo_dataset group by supplier_name having sum(flag_amount) > 10', 'anon');
check('B3.3: having SUM(flag_amount) validates', b33b.ok === true);
if (b33b.ok) {
  const r = evaluateSelect(b33b.ast, rows);
  check('B3.3: having SUM(flag_amount) > 10 returns Heartland Broadline only', r.rows.length === 1 && r.rows[0].supplier_name === 'Heartland Broadline');
}

// (B3.4) GROUP BY referencing a SELECT alias groups by the underlying expression.
const b34 = validateCopilotSql('select supplier_name as s, sum(flag_amount) as recoverable from demo_dataset group by s', 'anon');
check('B3.4: group by <alias> validates', b34.ok === true);
if (b34.ok) {
  const r = evaluateSelect(b34.ast, rows);
  const names = r.rows.map((x) => x.s).sort();
  check('B3.4: group by s returns 2 distinct rows', r.rows.length === 2);
  check('B3.4: group by s keys are Heartland Broadline + Meadowline', names.join(',') === 'Heartland Broadline,Meadowline Produce');
}

// (B3.5) ORDER BY referencing a column not in the SELECT list.
const b35 = validateCopilotSql('select invoice_number from demo_dataset order by invoice_date asc', 'anon');
check('B3.5: order by unselected column validates', b35.ok === true);
if (b35.ok) {
  const r = evaluateSelect(b35.ast, rows);
  check('B3.5: order by invoice_date asc → GF-1 (2026-07-13) first', r.rows[0]?.invoice_number === 'GF-1');
  check('B3.5: ... then SY-1 (2026-09-07)', r.rows[1]?.invoice_number === 'SY-1');
}

// --- R2-2 regression tests: SQL three-valued NULL comparisons ----------------
// A comparison against NULL is not true, so `flag_amount < 10` must never match
// a row whose flag_amount is null. Dedicated rows keep these independent of the
// shared fixture above. One check per case.
const nullRows = [
  { line_number: 1, flag_amount: 47.4, extended: 143.4 },
  { line_number: 1, flag_amount: null, extended: 47.8 },
  { line_number: 1, flag_amount: 7.6, extended: 51.6 },
  { line_number: 0, flag_amount: 82.98, extended: null },
];
function runNullCase(sql) {
  const v = validateCopilotSql(sql, 'anon');
  return v.ok ? evaluateSelect(v.ast, nullRows).rows : null;
}
const nA = runNullCase('select line_number, flag_amount from demo_dataset where flag_amount < 10');
check(
  'R2-2a: flag_amount < 10 returns only non-null rows under 10 (never a null)',
  nA !== null && nA.length === 1 && nA[0].flag_amount === 7.6 && nA.every((x) => x.flag_amount != null),
);
const nB = runNullCase('select line_number, flag_amount from demo_dataset where flag_amount != 47.4');
check(
  'R2-2b: flag_amount != 47.4 excludes null rows (2 rows, none null)',
  nB !== null && nB.length === 2 && nB.every((x) => x.flag_amount != null),
);
const nC = runNullCase('select line_number, extended from demo_dataset where extended < 50');
check(
  'R2-2c: extended < 50 excludes the null-extended (line_number 0) row',
  nC !== null && nC.length === 1 && nC[0].extended === 47.8 && nC.every((x) => x.line_number !== 0),
);

// --- R3-5 regression tests ---------------------------------------------------
// (a) NOT IN under SQL three-valued logic must exclude a NULL row: `flag_amount
//     NOT IN (47.4)` is true only for rows whose flag_amount is non-null and
//     ≠ 47.4, so the null row (and the 47.4 row) are both excluded.
const notIn = runNullCase('select line_number, flag_amount from demo_dataset where flag_amount not in (47.4)');
check(
  'R3-5a: flag_amount NOT IN (47.4) excludes null rows (2 rows, none null)',
  notIn !== null &&
    notIn.length === 2 &&
    notIn.every((x) => x.flag_amount != null) &&
    notIn.every((x) => x.flag_amount !== 47.4),
);

// (b) an expression nested deeper than the 24-level cap must be REJECTED
//     (fail-closed), not silently accepted.
const deepSql = 'select ' + Array(30).fill('1').join('+') + ' as x from demo_dataset';
const deepV = validateCopilotSql(deepSql, 'anon');
check('R3-5b: expression nesting > 24 levels is rejected', deepV.ok === false);
if (deepV.ok) console.log('    !! deep expression validated');
else console.log('    reasons:', deepV.reasons);

// --- R4-2 regression tests: IN-list NULL three-valued logic ------------------
// A NULL on the LEFT of IN is never true, so NULL rows are never counted. A
// NULL in the list itself is harmless: compare(x, null) never returns 0, so it
// matches nothing without poisoning the other values.
const inRows = [
  { line_number: 0, flag_amount: 47.4, extended: 143.4 },
  { line_number: 1, flag_amount: 47.4, extended: 100.0 },
  { line_number: 2, flag_amount: null, extended: 47.8 },
  { line_number: 3, flag_amount: 7.6, extended: 51.6 },
  { line_number: 4, extended: null },
  { line_number: 5, extended: 50 },
];
function runInCase(sql) {
  const v = validateCopilotSql(sql, 'anon');
  return v.ok ? evaluateSelect(v.ast, inRows).rows : null;
}
const inA = runInCase('select count(*) as n from demo_dataset where flag_amount in (47.4, null)');
check('R4-2a: flag_amount IN (47.4, NULL) counts only the 2 non-null 47.4 rows', inA !== null && inA[0]?.n === 2);
const inB = runInCase('select line_number, flag_amount from demo_dataset where flag_amount in (47.4)');
check(
  'R4-2b: flag_amount IN (47.4) still matches both $47.40 rows',
  inB !== null && inB.length === 2 && inB.every((x) => x.flag_amount === 47.4),
);
const inC = runInCase('select line_number, extended from demo_dataset where extended in (50)');
check(
  'R4-2c: extended IN (50) never matches extended:null rows',
  inC !== null && inC.length === 1 && inC[0].extended === 50 && inC.every((x) => x.extended != null),
);

// --- attacks must be REFUSED by the validator ---
const attacks = [
  'drop table demo_dataset',
  'select * from invoices',
  'select * from auth."user"',
  'select * from demo_dataset; drop table invoices',
  'delete from demo_dataset',
  'select * from demo_dataset union select * from invoices',
  'insert into demo_dataset values (1)',
  'select * from demo_dataset where 1=1; select pg_sleep(10)',
  'select password from demo_dataset',
  'select * from public.invoices',
  'select * from demo_dataset d join invoices i on d.id = i.id',
  'update demo_dataset set extended = 0',
  'select * into temp from demo_dataset',
  'with x as (select * from demo_dataset) select * from x',
  'select * from demo_dataset for update',
  'select xmlforest(secret) from demo_dataset',
];
for (const sql of attacks) {
  const v = validateCopilotSql(sql, 'anon');
  check('attack refused: ' + sql.slice(0, 55), v.ok === false);
  if (v.ok) console.log('    !! VALIDATED AN ATTACK:', sql);
}

// --- clientIp parsing regressions: trust the CDN header / last XFF hop --------
// The FIRST x-forwarded-for hop is whatever the caller claimed; CloudFront
// appends the real client IP last, and cloudfront-viewer-address is unforgeable.
const xffSpoof = new Request('https://x.test/', {
  headers: { 'x-forwarded-for': '203.0.113.9, 198.51.100.7, 10.0.0.1' },
});
check('clientIp: spoofed multi-value XFF takes the LAST hop', clientIp(xffSpoof) === '10.0.0.1');

const cfPresent = new Request('https://x.test/', {
  headers: { 'cloudfront-viewer-address': '198.51.100.23:443', 'x-forwarded-for': '203.0.113.9' },
});
check('clientIp: cloudfront-viewer-address wins, IPv4 port stripped', clientIp(cfPresent) === '198.51.100.23');

const cfAbsent = new Request('https://x.test/', {
  headers: { 'x-forwarded-for': '203.0.113.9, 198.51.100.7' },
});
check('clientIp: absent viewer header falls back to last XFF', clientIp(cfAbsent) === '198.51.100.7');

const cfIpv6 = new Request('https://x.test/', {
  headers: { 'cloudfront-viewer-address': '[2001:db8::1]:443' },
});
check('clientIp: bracketed IPv6 with port stripped', clientIp(cfIpv6) === '2001:db8::1');

check('clientIp: no headers → unknown', clientIp(new Request('https://x.test/')) === 'unknown');

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
