// BlastGuard eval harness — the quantitative proof behind every claim in the
// README, the article, and the video. Replays the planted demo corpus through
// the SAME detection core the server runs (src/lib/ingest/detect.ts — no copy,
// no mock) and scores it against ground truth.
//
//   npm run eval
//
// Exit code is non-zero if precision, recall or dollar accuracy regress.

import { detectFlags, isDuplicateTotalMatch, type CatalogContext, type DetectLine } from '../src/lib/ingest/detect';
import { invoices, catalog, expectations, TAX_RATE } from '../eval/demo-dataset.mjs';

const r2 = (n: number) => Math.round(n * 100) / 100;

type Expectation = { type: string; line: number | null; amount: number | null };
type LineOpts = { packSize?: number; packUnit?: string };

// ---- rebuild the world the reconciler would see -----------------------------
// Process invoices in chronological order; for each line, trailing stats come
// from prior invoice lines on the same catalog item — exactly what reconcile.ts
// computes in SQL against the live database.

const catalogByKey = new Map(catalog.map((c) => [c.key, c]));
const sorted = [...invoices].sort((a, b) => a.date.localeCompare(b.date));

// priorObservations[catalogKey] = array of unit prices seen on earlier invoices
const priorObservations = new Map<string, number[]>();
const seenInvoiceKeys = new Map<string, { supplier: string; number: string; date: string; total: number }>();

function invoiceTotals(inv: (typeof invoices)[number]) {
  const subtotal = r2(
    inv.lines.reduce((acc, [, , qty, , price, printedExt]) => {
      const ext = printedExt != null ? Number(printedExt) : r2(Number(qty) * Number(price));
      return acc + ext;
    }, 0),
  );
  const tax = inv.untaxed ? 0 : r2(subtotal * TAX_RATE);
  return { subtotal, tax, total: r2(subtotal + tax) };
}

type Outcome = {
  invoice: string;
  expected: { type: string; line: number | null; amount: number | null }[];
  detected: { type: string; line: number | null; amount: number }[];
};

const outcomes: Outcome[] = [];

for (const inv of sorted) {
  const lines: DetectLine[] = inv.lines.map(([, desc, qty, unit, price, printedExt], i) => ({
    line_number: i,
    raw_description: desc as string,
    quantity: qty as number,
    unit: unit as string,
    unit_price: price as number,
    extended: printedExt != null ? (printedExt as number) : r2((qty as number) * (price as number)),
    ...((): { pack_size?: number; pack_unit?: string } => {
      const opts = (inv.lines[i] as unknown[])[6] as LineOpts | undefined;
      return opts ? { pack_size: opts.packSize, pack_unit: opts.packUnit } : {};
    })(),
  }));

  const catalogByLine = new Map<number, CatalogContext>();
  inv.lines.forEach(([catKey], i) => {
    if (!catKey) return;
    const cat = catalogByKey.get(catKey as string)!;
    const prior = priorObservations.get(catKey as string) ?? [];
    const avg = prior.length ? prior.reduce((a, b) => a + b, 0) / prior.length : null;
    const stddev =
      prior.length >= 2 ? Math.sqrt(prior.reduce((a, b) => a + (b - avg!) ** 2, 0) / (prior.length - 1)) : null;
    catalogByLine.set(i, {
      catalog_item_id: catKey as string,
      canonical_name: cat.name,
      agreed_unit_price: cat.agreed,
      pack_size: cat.packSize,
      pack_unit: cat.packUnit,
      trailing_avg: avg != null ? r2(avg) : null,
      trailing_stddev: stddev != null ? r2(stddev) : null,
      trailing_count: prior.length,
    });
  });

  const { total } = invoiceTotals(inv);
  // NOTE: a genuine duplicate check is supplier+number in history AND the same
  // total to the cent — exactly what reconcileInvoice applies. Same number with
  // a different total is not a duplicate (it would book a false recovery).
  const dupKey = `${inv.supplier}:${inv.number}`;
  const prior = seenInvoiceKeys.get(dupKey);
  const realDup = prior && isDuplicateTotalMatch(total, prior.total) ? prior : null;

  const detected = detectFlags({
    lines,
    catalogByLine,
    duplicateOf: realDup ? { invoice_number: realDup.number, invoice_date: realDup.date, total: realDup.total } : null,
    invoiceTotal: total,
  }).map((f) => ({
    type: f.flag_type,
    line: f.line_number,
    amount: f.amount,
  }));

  outcomes.push({
    invoice: inv.key,
    expected: ((expectations as Record<string, Expectation[]>)[inv.key] ?? []).map((e) => ({
      type: e.type,
      line: e.line,
      // A duplicate_invoice expectation carries amount: null in the dataset;
      // resolve it from the invoice's own computed total so the dollar check
      // is exact ($82.98) rather than skipped.
      amount: e.amount ?? (e.type === 'duplicate_invoice' ? total : null),
    })),
    detected,
  });

  // advance the world
  inv.lines.forEach(([catKey, , , unit, price]) => {
    if (catKey && unit !== 'case') {
      const arr = priorObservations.get(catKey as string) ?? [];
      arr.push(price as number);
      priorObservations.set(catKey as string, arr);
    }
  });
  if (!seenInvoiceKeys.has(dupKey)) seenInvoiceKeys.set(dupKey, { supplier: inv.supplier, number: inv.number, date: inv.date, total });
}

// ---- scoring ----------------------------------------------------------------
// A detection matches an expectation when type + line index agree. Amount
// accuracy is scored separately and exactly: detected dollar total per invoice
// must equal expected dollar total per invoice.

let tp = 0;
let fp = 0;
let fn = 0;
const dollarErrors: string[] = [];
const linesOut: string[] = [];

for (const o of outcomes) {
  const exp = o.expected;
  const det = o.detected;
  const matched = new Set<number>();
  let invFp = 0;
  for (const d of det) {
    const hit = exp.findIndex((e, i) => !matched.has(i) && e.type === d.type && e.line === d.line);
    if (hit >= 0) {
      matched.add(hit);
      tp++;
    } else {
      fp++;
      invFp++;
    }
  }
  const invFn = exp.length - matched.size;
  fn += invFn;

  const expAmount = r2(exp.reduce((a, e) => a + (e.amount ?? 0), 0));
  const detAmount = r2(det.reduce((a, d) => a + d.amount, 0));
  const expHasNullAmount = exp.some((e) => e.amount == null);
  const amountOk = expHasNullAmount ? true : Math.abs(expAmount - detAmount) < 0.005;

  const status = invFp === 0 && invFn === 0 && amountOk ? 'PASS' : 'FAIL';
  linesOut.push(
    `${status === 'PASS' ? '✓' : '✗'} ${o.invoice.padEnd(9)} expected ${exp.length} flag(s) $${expAmount.toFixed(2)} · detected ${det.length} flag(s) $${detAmount.toFixed(2)}${amountOk ? '' : '  ← DOLLAR MISMATCH'}`,
  );
  if (!amountOk) dollarErrors.push(o.invoice);
  for (const d of det) {
    linesOut.push(`    ${d.type} line ${d.line} $${d.amount.toFixed(2)}`);
  }
}

// tricky negatives: invoices that must produce ZERO flags
const negatives: { name: string; run: () => number }[] = [
  {
    name: 'clean invoice at contract prices',
    run: () =>
      detectFlags({
        lines: [
          { line_number: 0, raw_description: 'CHICKEN BRST', quantity: 20, unit: 'lb', unit_price: 3.2, extended: 64 },
        ],
        catalogByLine: new Map([
          [0, { catalog_item_id: 'x', canonical_name: 'Chicken', agreed_unit_price: 3.2, pack_size: 10, pack_unit: 'lb', trailing_avg: 3.2, trailing_stddev: 0, trailing_count: 4 }],
        ]),
        invoiceTotal: 64,
      }).length,
  },
  {
    name: 'small price wiggle under threshold (3.9%)',
    run: () =>
      detectFlags({
        lines: [
          { line_number: 0, raw_description: 'MYSTERY ITEM', quantity: 10, unit: 'lb', unit_price: 10.39, extended: 103.9 },
        ],
        catalogByLine: new Map([
          [0, { catalog_item_id: 'y', canonical_name: 'Mystery', agreed_unit_price: null, pack_size: null, pack_unit: null, trailing_avg: 10.0, trailing_stddev: 0.2, trailing_count: 5 }],
        ]),
        invoiceTotal: 103.9,
      }).length,
  },
  {
    name: 'price DROP is never flagged',
    run: () =>
      detectFlags({
        lines: [
          { line_number: 0, raw_description: 'CHICKEN BRST', quantity: 20, unit: 'lb', unit_price: 2.9, extended: 58 },
        ],
        catalogByLine: new Map([
          [0, { catalog_item_id: 'x', canonical_name: 'Chicken', agreed_unit_price: 3.2, pack_size: 10, pack_unit: 'lb', trailing_avg: 3.2, trailing_stddev: 0, trailing_count: 4 }],
        ]),
        invoiceTotal: 58,
      }).length,
  },
];

let negativesPass = 0;
const negLines: string[] = [];
for (const n of negatives) {
  const count = n.run();
  if (count === 0) {
    negativesPass++;
    negLines.push(`✓ ${n.name} — 0 flags, as required`);
  } else {
    negLines.push(`✗ ${n.name} — ${count} FALSE POSITIVE(S)`);
  }
}

// ---- detector positives (must fire) -----------------------------------------
// Explicit proof for the 5th detector: with no contract price to lean on, a
// price that jumps 12% and sits six standard deviations above the trailing
// average must produce exactly one price_creep flag, for (11.20 − 10.00) × 10.
const creep = detectFlags({
  lines: [
    { line_number: 0, raw_description: 'MYSTERY ITEM', quantity: 10, unit: 'lb', unit_price: 11.2, extended: 112 },
  ],
  catalogByLine: new Map([
    [0, { catalog_item_id: 'y', canonical_name: 'Mystery', agreed_unit_price: null, pack_size: null, pack_unit: null, trailing_avg: 10.0, trailing_stddev: 0.2, trailing_count: 5 }],
  ]),
  invoiceTotal: 112,
});
const positives = [
  {
    name: 'price_creep: 12% jump, z=6, no contract price',
    ok: creep.length === 1 && creep[0].flag_type === 'price_creep' && creep[0].amount === 12.0,
  },
];

// B7: a CASE line whose pack size held but whose case price rose must still
// fire price_vs_catalog, comparing the effective per-unit price to the
// contract. 10 lb chicken case at $42.00/case = $4.20/lb vs $3.20/lb contract,
// on 2 cases (20 lb) → (4.20 − 3.20) × 20 = $20.00 exactly. No shrinkflation
// (pack stays 10 lb), so this is a pure case-unit price hike.
const caseHike = detectFlags({
  lines: [
    { line_number: 0, raw_description: 'CHICKEN BRST BNLS 10# CASE', quantity: 2, unit: 'case', unit_price: 42.0, extended: 84, pack_size: 10, pack_unit: 'lb' },
  ],
  catalogByLine: new Map([
    [0, { catalog_item_id: 'x', canonical_name: 'Chicken', agreed_unit_price: 3.2, pack_size: 10, pack_unit: 'lb', trailing_avg: 3.2, trailing_stddev: 0, trailing_count: 4 }],
  ]),
  invoiceTotal: 84,
});
positives.push({
  name: 'case-unit price hike: $42/case (10 lb) vs $3.20/lb contract',
  ok: caseHike.length === 1 && caseHike[0].flag_type === 'price_vs_catalog' && caseHike[0].amount === 20.0,
});

// R3-3: the case unit must match case-insensitively — suppliers print CASE, CS,
// Cases. An 8 lb shrunken chicken case at $47.80/case × 3 against a 10 lb
// catalog pack must emit the shrinkflation flag ($28.68), NOT a bogus
// price_vs_catalog ($133.80) from treating the $47.80 case price as a per-pound
// price against the $3.20/lb contract.
const shrunkenCase = (unit: string) =>
  detectFlags({
    lines: [
      { line_number: 0, raw_description: 'CHICKEN BRST BNLS CASE', quantity: 3, unit, unit_price: 47.8, extended: 143.4, pack_size: 8, pack_unit: 'lb' },
    ],
    catalogByLine: new Map([
      [0, { catalog_item_id: 'x', canonical_name: 'Chicken', agreed_unit_price: 3.2, pack_size: 10, pack_unit: 'lb', trailing_avg: 3.2, trailing_stddev: 0, trailing_count: 4 }],
    ]),
    invoiceTotal: 143.4,
  });
for (const unit of ['CASE', 'CS']) {
  const flags = shrunkenCase(unit);
  positives.push({
    name: `case unit '${unit}': 8 lb shrink vs 10 lb pack → shrinkflation $28.68 (not price_vs_catalog $133.80)`,
    ok:
      flags.length === 1 &&
      flags[0].flag_type === 'shrinkflation' &&
      flags[0].amount === 28.68 &&
      !flags.some((f) => f.flag_type === 'price_vs_catalog'),
  });
}

// BUG 1 regression: a math error is directional. An UNDERCHARGE (printed <
// computed) is not recoverable money — amount must be 0 and evidence must say
// "undercharged". An overcharge stays recoverable and says "overcharged".
const undercharged = detectFlags({
  lines: [{ line_number: 0, raw_description: 'UNDERCHARGE PROBE', quantity: 10, unit: 'ea', unit_price: 2.0, extended: 15.0 }],
  catalogByLine: new Map(),
  invoiceTotal: 15,
});
positives.push({
  name: 'math_error: undercharge (printed $15 < 10×$2=$20) → amount $0, "undercharged", not recoverable',
  ok:
    undercharged.length === 1 &&
    undercharged[0].flag_type === 'math_error' &&
    undercharged[0].amount === 0 &&
    /undercharged/i.test(String(undercharged[0].evidence.summary)),
});
const overcharged = detectFlags({
  lines: [{ line_number: 0, raw_description: 'OVERCHARGE PROBE', quantity: 10, unit: 'ea', unit_price: 2.0, extended: 25.0 }],
  catalogByLine: new Map(),
  invoiceTotal: 25,
});
positives.push({
  name: 'math_error: overcharge (printed $25 > 10×$2=$20) → recoverable $5.00, "overcharged"',
  ok:
    overcharged.length === 1 &&
    overcharged[0].flag_type === 'math_error' &&
    overcharged[0].amount === 5 &&
    /overcharged/i.test(String(overcharged[0].evidence.summary)),
});

// BUG 2 regression: same supplier + invoice number with a DIFFERENT total is not
// a duplicate. reconcileInvoice (mirrored here) only sets duplicateOf when the
// totals agree within $0.02, so the detector stays silent.
const dupPrior = { invoice_number: 'SY-90001', invoice_date: '2026-01-01', total: 100.0 };
const totalMismatch = !isDuplicateTotalMatch(140.0, dupPrior.total);
const mismatchFlags = detectFlags({
  lines: [{ line_number: 0, raw_description: 'MISMATCH PROBE', quantity: 1, unit: 'ea', unit_price: 140, extended: 140 }],
  catalogByLine: new Map(),
  duplicateOf: totalMismatch ? null : dupPrior,
  invoiceTotal: 140,
});
positives.push({
  name: 'duplicate: same invoice number, DIFFERENT total ($140 vs $100) → no duplicate flag',
  ok: totalMismatch && mismatchFlags.length === 0,
});
positives.push({
  name: 'duplicate: total match is cent-tolerant (within $0.02 only)',
  ok: isDuplicateTotalMatch(100.0, 100.02) === true && isDuplicateTotalMatch(100.0, 100.03) === false,
});

// BUG 3 regression: unit normalization. A per-EA line against a per-LB contract
// is provably incomparable → skipped, never a false verdict.
const incompatibleUnit = detectFlags({
  lines: [{ line_number: 0, raw_description: 'EA VS LB', quantity: 5, unit: 'ea', unit_price: 10, extended: 50 }],
  catalogByLine: new Map([
    [0, { catalog_item_id: 'x', canonical_name: 'X', agreed_unit_price: 3.2, pack_size: 10, pack_unit: 'lb', trailing_avg: null, trailing_stddev: null, trailing_count: 0 }],
  ]),
  invoiceTotal: 50,
});
positives.push({
  name: 'unit mismatch: per-EA line vs per-LB contract → skipped (no price_vs_catalog)',
  ok: incompatibleUnit.length === 0,
});
// Same dimension, different unit: 16 oz @ $0.30 (= $4.80) against $3.20/lb
// (= $0.20/oz) is a $1.60 overcharge — converted, not compared raw.
const convertibleUnit = detectFlags({
  lines: [{ line_number: 0, raw_description: 'OZ VS LB', quantity: 16, unit: 'oz', unit_price: 0.3, extended: 4.8 }],
  catalogByLine: new Map([
    [0, { catalog_item_id: 'x', canonical_name: 'X', agreed_unit_price: 3.2, pack_size: 10, pack_unit: 'lb', trailing_avg: null, trailing_stddev: null, trailing_count: 0 }],
  ]),
  invoiceTotal: 4.8,
});
positives.push({
  name: 'unit conversion: 16 oz @ $0.30 vs $3.20/lb → price_vs_catalog $1.60',
  ok: convertibleUnit.length === 1 && convertibleUnit[0].flag_type === 'price_vs_catalog' && convertibleUnit[0].amount === 1.6,
});

let positivesPass = 0;
const posLines: string[] = [];
for (const p of positives) {
  if (p.ok) {
    positivesPass++;
    posLines.push(`✓ ${p.name} — fired as expected`);
  } else {
    posLines.push(`✗ ${p.name} — did not fire as expected`);
  }
}

// ---- report ------------------------------------------------------------------
const precision = tp + fp > 0 ? tp / (tp + fp) : 1;
const recall = tp + fn > 0 ? tp / (tp + fn) : 1;
const totalExpected = outcomes.reduce((a, o) => a + o.expected.length, 0);
const dollarsExact = dollarErrors.length === 0;

console.log('\n══ BlastGuard eval — detection core, exact arithmetic ══\n');
console.log(linesOut.join('\n'));
console.log('\n── tricky negatives (must stay silent) ──\n');
console.log(negLines.join('\n'));
console.log('\n── detector positives (must fire) ──\n');
console.log(posLines.join('\n'));
console.log('\n── scorecard ──\n');
console.log(`flags in corpus : ${totalExpected} planted across ${outcomes.length} invoices`);
console.log(`precision       : ${(precision * 100).toFixed(1)}%  (${tp} true / ${fp} false positives)`);
console.log(`recall          : ${(recall * 100).toFixed(1)}%  (${fn} missed)`);
console.log(`dollar accuracy : ${dollarsExact ? 'EXACT — every flag to the cent' : `OFF on ${dollarErrors.join(', ')}`}`);
console.log(`tricky negatives: ${negativesPass}/${negatives.length} silent`);
console.log(`detector positives: ${positivesPass}/${positives.length} fired`);

const pass = precision === 1 && recall === 1 && dollarsExact && negativesPass === negatives.length && positivesPass === positives.length;
console.log(`\n${pass ? '✓ EVAL PASS — detection is exact on the planted corpus' : '✗ EVAL FAIL'}\n`);
process.exit(pass ? 0 : 1);
