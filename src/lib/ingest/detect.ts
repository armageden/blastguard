// The deterministic detection core. Pure functions, no I/O — the same logic
// the eval harness proves correct, the seed generator mirrors, and the server
// runs after every extraction. Nothing here is an LLM judgment: every flag is
// arithmetic a court could verify.

export type DetectLine = {
  id?: string;
  line_number: number;
  raw_description: string;
  quantity: number | null;
  unit: string | null;
  unit_price: number | null;
  extended: number | null;
  pack_size?: number | null;
  pack_unit?: string | null;
};

export type CatalogContext = {
  catalog_item_id: string;
  canonical_name: string;
  agreed_unit_price: number | null; // max contracted price, null when unpriced
  pack_size: number | null;
  pack_unit: string | null;
  trailing_avg: number | null;
  trailing_stddev: number | null;
  trailing_count: number;
};

export type DetectedFlag = {
  flag_type: 'price_creep' | 'price_vs_catalog' | 'shrinkflation' | 'duplicate_invoice' | 'math_error';
  line_number: number | null;
  amount: number;
  severity: 'low' | 'medium' | 'high';
  evidence: Record<string, unknown> & { summary: string };
};

const r2 = (n: number) => Math.round(n * 100) / 100;
const money = (n: number) => `$${r2(n).toFixed(2)}`;

function severityFor(amount: number): 'low' | 'medium' | 'high' {
  return amount >= 40 ? 'high' : amount >= 10 ? 'medium' : 'low';
}

// Suppliers print the case unit a dozen ways — CASE, Case, CS, cs, CASES. All
// of them mean a per-case line, so the case-unit arithmetic below must match
// case-insensitively rather than on the literal 'case'.
const isCaseUnit = (u: string | null | undefined) => /^(case|cs|cases)$/i.test(u?.trim() ?? '');

// ---- unit normalization ---------------------------------------------------
// A line and a contract can quote the same good in different units. Comparing a
// per-oz price directly against a per-lb contract is wrong: $0.30/oz *looks*
// cheaper than a $3.20/lb contract while actually being $4.80/lb. We normalize
// within a dimension (mass -> grams, volume -> millilitres, count -> 1:1) and
// convert the contract price into the line's unit before comparing. Units in
// different dimensions (e.g. a per-ea line against a per-lb contract) are
// provably incomparable and are skipped rather than guessed. When either side's
// unit is unknown we fall back to a direct comparison (assume the same unit),
// which preserves the pre-existing behaviour for catalogs with no pack unit.
type UnitKind = 'mass' | 'volume' | 'count';
type UnitInfo = { kind: UnitKind; perBase: number }; // base units contained in 1 of this unit

const BASE_UNITS: Record<string, UnitInfo> = {
  // mass, base = gram
  mg: { kind: 'mass', perBase: 0.001 },
  g: { kind: 'mass', perBase: 1 },
  kg: { kind: 'mass', perBase: 1000 },
  oz: { kind: 'mass', perBase: 28.349523125 },
  lb: { kind: 'mass', perBase: 453.59237 },
  lbs: { kind: 'mass', perBase: 453.59237 },
  // volume, base = millilitre
  ml: { kind: 'volume', perBase: 1 },
  l: { kind: 'volume', perBase: 1000 },
  // discrete items — treated as 1:1 for pricing
  ea: { kind: 'count', perBase: 1 },
  each: { kind: 'count', perBase: 1 },
  ct: { kind: 'count', perBase: 1 },
  count: { kind: 'count', perBase: 1 },
  roll: { kind: 'count', perBase: 1 },
  can: { kind: 'count', perBase: 1 },
  unit: { kind: 'count', perBase: 1 },
  pc: { kind: 'count', perBase: 1 },
  pcs: { kind: 'count', perBase: 1 },
};

const unitInfo = (u: string | null | undefined): UnitInfo | null =>
  BASE_UNITS[(u ?? '').trim().toLowerCase()] ?? null;

/** True only when both units are known and live in different dimensions. */
function unitsProvablyIncompatible(a: string | null | undefined, b: string | null | undefined): boolean {
  const ua = unitInfo(a);
  const ub = unitInfo(b);
  return !!ua && !!ub && ua.kind !== ub.kind;
}

/**
 * Factor to convert a price quoted per `contractUnit` into a price per
 * `lineUnit` (multiply the contract price by this). Returns `incompatible` when
 * both units are known and dimensionally different; returns factor 1 when a unit
 * is unknown (direct comparison, as before).
 */
function contractToLineFactor(
  lineUnit: string | null | undefined,
  contractUnit: string | null | undefined,
): { factor: number } | { incompatible: true } {
  const lu = unitInfo(lineUnit);
  const cu = unitInfo(contractUnit);
  if (lu && cu) {
    if (lu.kind !== cu.kind) return { incompatible: true };
    return { factor: lu.perBase / cu.perBase };
  }
  return { factor: 1 };
}

/**
 * A duplicate-invoice verdict requires the prior invoice's total to match the
 * current one within a cent of rounding. Same supplier + invoice number but a
 * DIFFERENT total is not a duplicate — calling it one would put a false dollar
 * figure into the recoverable total (and the evidence would be a lie).
 */
export function isDuplicateTotalMatch(currentTotal: number | null, candidateTotal: number | null): boolean {
  if (currentTotal == null || candidateTotal == null) return false;
  return Math.abs(currentTotal - candidateTotal) <= 0.02;
}

/**
 * Detect every arithmetic anomaly in one invoice. Rules, in priority order:
 *
 *  duplicate_invoice — same supplier + invoice number seen before. The whole
 *    invoice is suspect; per-line flags are suppressed because it should never
 *    be paid at all.
 *  shrinkflation — case pack shrank versus the catalog pack at a flat case
 *    price. One per line, displaces price flags on that line.
 *  math_error — printed extension disagrees with quantity × unit price.
 *  price_vs_catalog — billed unit price above the contracted price. On a CASE
 *    line the case price is divided by the pack size and compared per base
 *    unit, so a case-price hike is caught even when the pack size held.
 *  price_creep — no contract price to lean on, but statistically significant
 *    against the trailing average (≥4% and ≥2σ, or ≥4% from a price that had
 *    never moved).
 */
export function detectFlags(args: {
  lines: DetectLine[];
  catalogByLine: Map<number, CatalogContext>; // keyed by line_number
  duplicateOf?: { invoice_number: string; invoice_date: string; total: number } | null;
  invoiceTotal: number | null;
}): DetectedFlag[] {
  const { lines, catalogByLine, duplicateOf, invoiceTotal } = args;
  const flags: DetectedFlag[] = [];

  if (duplicateOf) {
    flags.push({
      flag_type: 'duplicate_invoice',
      line_number: null,
      amount: r2(invoiceTotal ?? duplicateOf.total),
      severity: 'high',
      evidence: {
        summary: `Duplicate of invoice ${duplicateOf.invoice_number} dated ${duplicateOf.invoice_date}: same supplier, same invoice number, same ${money(duplicateOf.total)} total.`,
        duplicate_of: duplicateOf.invoice_number,
        original_date: duplicateOf.invoice_date,
        total: invoiceTotal,
      },
    });
    return flags;
  }

  for (const line of lines) {
    const ctx = catalogByLine.get(line.line_number);

    // ---- shrinkflation ---------------------------------------------------
    if (
      ctx &&
      isCaseUnit(line.unit) &&
      line.pack_size && ctx.pack_size &&
      line.pack_size < ctx.pack_size &&
      line.unit_price != null && line.quantity != null
    ) {
      const perUnitNow = line.unit_price / line.pack_size;
      const priorPerUnit = line.unit_price / ctx.pack_size;
      const amount = r2(line.quantity * (ctx.pack_size - line.pack_size) * priorPerUnit);
      flags.push({
        flag_type: 'shrinkflation',
        line_number: line.line_number,
        amount,
        severity: severityFor(amount),
        evidence: {
          summary: `Case shrank ${ctx.pack_size}${ctx.pack_unit ?? ''} → ${line.pack_size}${line.pack_unit ?? line.pack_unit ?? ''} at the same ${money(line.unit_price)} case price — effective ${money(perUnitNow)}/${line.pack_unit ?? 'unit'} (+${Math.round((perUnitNow / priorPerUnit - 1) * 100)}%).`,
          pack_before: ctx.pack_size,
          pack_after: line.pack_size,
          case_price: line.unit_price,
          effective_unit_price: r2(perUnitNow),
          prior_unit_price: r2(priorPerUnit),
          qty_cases: line.quantity,
        },
      });
      continue;
    }

    // ---- math error --------------------------------------------------------
    // Directional: only a printed extension ABOVE qty × price is recoverable
    // money. A printed extension BELOW it means the restaurant was undercharged
    // — a real transcription error, but not cash to recover — so it is flagged
    // with amount 0 (never summed into "recoverable") and its evidence says so.
    if (line.quantity != null && line.unit_price != null && line.extended != null) {
      const computed = r2(line.quantity * line.unit_price);
      const diff = r2(line.extended - computed);
      if (Math.abs(diff) >= 0.02) {
        const overcharged = diff > 0;
        flags.push({
          flag_type: 'math_error',
          line_number: line.line_number,
          amount: overcharged ? r2(diff) : 0,
          severity: severityFor(overcharged ? r2(diff) : 0),
          evidence: {
            summary: `Line prints ${money(line.extended)} but ${line.quantity} × ${money(line.unit_price)} = ${money(computed)} — ${overcharged ? 'overcharged' : 'undercharged'} by ${money(Math.abs(diff))}${overcharged ? '.' : ' (not recoverable).'}`,
            printed: line.extended,
            computed,
            qty: line.quantity,
            unit_price: line.unit_price,
            direction: overcharged ? 'overcharged' : 'undercharged',
            recoverable: overcharged,
          },
        });
      }
    }

    // ---- case-unit price hike -------------------------------------------
    // A case line's unit_price is per CASE, while the contract price is per
    // base unit (per lb, per ea). Comparing them directly is meaningless, so
    // divide the case price by the pack size and compare the effective
    // per-unit price against the contract. Shrinkflation (above) already
    // handled the case where the pack size itself fell; this catches the case
    // where the pack held but the case price rose.
    if (ctx && isCaseUnit(line.unit) && line.unit_price != null && line.quantity != null) {
      const pack = line.pack_size ?? ctx.pack_size;
      if (pack != null && pack > 0 && ctx.agreed_unit_price != null) {
        const effectiveUnitPrice = line.unit_price / pack;
        const effectiveQty = line.quantity * pack;
        if (effectiveUnitPrice > ctx.agreed_unit_price + 0.0001) {
          const amount = r2((effectiveUnitPrice - ctx.agreed_unit_price) * effectiveQty);
          flags.push({
            flag_type: 'price_vs_catalog',
            line_number: line.line_number,
            amount,
            severity: severityFor(amount),
            evidence: {
              summary: `Case billed at ${money(line.unit_price)} (${line.pack_size ?? pack}${line.pack_unit ?? ctx.pack_unit ?? ''} per case) is ${money(effectiveUnitPrice)}/${ctx.pack_unit ?? 'unit'} effective against a contracted ${money(ctx.agreed_unit_price)}/${ctx.pack_unit ?? 'unit'} — +${r2((effectiveUnitPrice / ctx.agreed_unit_price - 1) * 100)}% across ${r2(effectiveQty)} ${ctx.pack_unit ?? 'units'}.`,
              case_price: line.unit_price,
              pack_size: line.pack_size ?? pack,
              pack_unit: line.pack_unit ?? ctx.pack_unit,
              effective_unit_price: r2(effectiveUnitPrice),
              agreed_unit_price: ctx.agreed_unit_price,
              qty_cases: line.quantity,
              effective_qty: r2(effectiveQty),
            },
          });
          continue;
        }
      }
    }

    if (!ctx || line.unit_price == null || line.quantity == null || isCaseUnit(line.unit)) continue;

    // ---- price vs contract -------------------------------------------------
    // Convert the contract price into the line's unit before comparing, so an
    // oz-vs-lb (or ml-vs-L) contract is judged on equal footing. If the units
    // are provably incomparable, skip the price verdict rather than emit one.
    const unitConv = contractToLineFactor(line.unit, ctx.pack_unit);
    if (ctx.agreed_unit_price != null && !('incompatible' in unitConv)) {
      const factor = unitConv.factor;
      const agreedPerLine = r2(ctx.agreed_unit_price * factor);
      if (line.unit_price > agreedPerLine + 0.0001) {
        const amount = r2((line.unit_price - agreedPerLine) * line.quantity);
        const converted = Math.abs(factor - 1) > 1e-9;
        flags.push({
          flag_type: 'price_vs_catalog',
          line_number: line.line_number,
          amount,
          severity: severityFor(amount),
          evidence: {
            summary: `Billed ${money(line.unit_price)}/${line.unit} against a contracted ${money(agreedPerLine)}/${line.unit}${converted ? ` (${money(ctx.agreed_unit_price)}/${ctx.pack_unit ?? 'unit'}, converted)` : ''} — +${agreedPerLine > 0 ? r2((line.unit_price / agreedPerLine - 1) * 100) : 100}%.`,
            billed_unit_price: line.unit_price,
            agreed_unit_price: ctx.agreed_unit_price,
            agreed_unit_price_in_line_unit: agreedPerLine,
            qty: line.quantity,
            unit: line.unit,
            contract_unit: ctx.pack_unit,
          },
        });
        continue;
      }
    }

    // ---- statistical creep ---------------------------------------------------
    // trailing_avg is denominated in the line's own historical unit, so compare
    // directly — but only skip if the line and catalog units are provably
    // incomparable (a per-ea line against a per-lb catalog can't be averaged).
    if (
      ctx.agreed_unit_price == null &&
      !unitsProvablyIncompatible(line.unit, ctx.pack_unit) &&
      ctx.trailing_avg != null &&
      ctx.trailing_count >= 2 &&
      line.unit_price > ctx.trailing_avg * 1.04
    ) {
      const sigma = ctx.trailing_stddev ?? 0;
      const z = sigma > 0.0001 ? (line.unit_price - ctx.trailing_avg) / sigma : Infinity;
      if (z >= 2 || sigma <= 0.0001) {
        const amount = r2((line.unit_price - ctx.trailing_avg) * line.quantity);
        flags.push({
          flag_type: 'price_creep',
          line_number: line.line_number,
          amount,
          severity: severityFor(amount),
          evidence: {
            summary: `${money(line.unit_price)}/${line.unit} is +${r2((line.unit_price / ctx.trailing_avg - 1) * 100)}% over the trailing average of ${money(ctx.trailing_avg)} across ${ctx.trailing_count} prior invoices${sigma > 0.0001 ? ` (z = ${r2(z)})` : ' — the price had never moved before'}.`,
            billed_unit_price: line.unit_price,
            trailing_avg: r2(ctx.trailing_avg),
            trailing_stddev: r2(sigma),
            trailing_count: ctx.trailing_count,
            qty: line.quantity,
          },
        });
      }
    }
  }

  return flags;
}
