import { validateCopilotSql } from '../../src/lib/copilot/sqlGuard.ts';
import { evaluateSelect } from '../../src/lib/copilot/evaluate.ts';

const rows = [
  { supplier_name: 'Sysco Heartland', invoice_number: 'SY-1', invoice_date: '2026-09-07', line_number: 1, raw_description: 'CHICKEN', canonical_name: 'Chicken', quantity: 30, unit: 'lb', unit_price: 4.78, extended: 143.4, flag_type: 'price_vs_catalog', flag_amount: 47.4, restaurant_name: 'Hazelwood' },
  { supplier_name: 'Sysco Heartland', invoice_number: 'SY-2', invoice_date: '2026-10-12', line_number: 1, raw_description: 'CHICKEN', canonical_name: 'Chicken', quantity: 10, unit: 'lb', unit_price: 4.78, extended: 47.8, flag_type: null, flag_amount: null, restaurant_name: 'Hazelwood' },
  { supplier_name: 'GreenFields Produce', invoice_number: 'GF-1', invoice_date: '2026-07-13', line_number: 1, raw_description: 'ROMAINE', canonical_name: 'Romaine', quantity: 40, unit: 'ea', unit_price: 1.29, extended: 51.6, flag_type: 'price_vs_catalog', flag_amount: 7.6, restaurant_name: 'Hazelwood' },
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
  check('group-by sum: sysco total 191.2', Math.abs((r.rows[0]?.total ?? 0) - 191.2) < 0.01);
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
  check('regression: round(sum(flag_amount)) Sysco = 47.4', Math.abs((bySupplier['Sysco Heartland'] ?? 0) - 47.4) < 0.001);
  check('regression: round(sum(flag_amount)) GreenFields = 7.6', Math.abs((bySupplier['GreenFields Produce'] ?? 0) - 7.6) < 0.001);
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
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
