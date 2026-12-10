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

/**
 * Detect every arithmetic anomaly in one invoice. Rules, in priority order:
 *
 *  duplicate_invoice — same supplier + invoice number seen before. The whole
 *    invoice is suspect; per-line flags are suppressed because it should never
 *    be paid at all.
 *  shrinkflation — case pack shrank versus the catalog pack at a flat case
 *    price. One per line, displaces price flags on that line.
 *  math_error — printed extension disagrees with quantity × unit price.
 *  price_vs_catalog — billed unit price above the contracted price.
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
      line.unit === 'case' &&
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
    if (line.quantity != null && line.unit_price != null && line.extended != null) {
      const computed = r2(line.quantity * line.unit_price);
      if (Math.abs(line.extended - computed) >= 0.02) {
        flags.push({
          flag_type: 'math_error',
          line_number: line.line_number,
          amount: r2(Math.abs(line.extended - computed)),
          severity: severityFor(Math.abs(line.extended - computed)),
          evidence: {
            summary: `Line prints ${money(line.extended)} but ${line.quantity} × ${money(line.unit_price)} = ${money(computed)}.`,
            printed: line.extended,
            computed,
            qty: line.quantity,
            unit_price: line.unit_price,
          },
        });
      }
    }

    if (!ctx || line.unit_price == null || line.quantity == null || line.unit === 'case') continue;

    // ---- price vs contract -------------------------------------------------
    if (ctx.agreed_unit_price != null && line.unit_price > ctx.agreed_unit_price + 0.0001) {
      const amount = r2((line.unit_price - ctx.agreed_unit_price) * line.quantity);
      flags.push({
        flag_type: 'price_vs_catalog',
        line_number: line.line_number,
        amount,
        severity: severityFor(amount),
        evidence: {
          summary: `Billed ${money(line.unit_price)}/${line.unit} against a contracted ${money(ctx.agreed_unit_price)}/${line.unit} — +${r2((line.unit_price / ctx.agreed_unit_price - 1) * 100)}%.`,
          billed_unit_price: line.unit_price,
          agreed_unit_price: ctx.agreed_unit_price,
          qty: line.quantity,
          unit: line.unit,
        },
      });
      continue;
    }

    // ---- statistical creep ---------------------------------------------------
    if (
      ctx.agreed_unit_price == null &&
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
