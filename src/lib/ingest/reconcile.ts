import 'server-only';
import { serviceClient } from '../server/amplify';
import { detectFlags, type CatalogContext, type DetectLine } from './detect';
import { audit } from '../server/audit';

const r2 = (n: number) => Math.round(n * 100) / 100;

/**
 * Deterministic reconciliation for one invoice. Loads everything service-side
 * (reconciliation is a system process, not a user answer), runs the pure
 * detection core, and rewrites the invoice's flags idempotently.
 *
 * Matching uses the pg_trgm-backed match_lines RPC — the fuzzy matching lives
 * in Postgres, the arithmetic verdicts live in tested TypeScript.
 */
export async function reconcileInvoice(invoiceId: string): Promise<{ flags: number; amount: number }> {
  const svc = serviceClient();

  const { data: invoice, error: invErr } = await svc
    .from('invoices')
    .select('id, restaurant_id, supplier_id, invoice_number, invoice_date, total')
    .eq('id', invoiceId)
    .single();
  if (invErr || !invoice) throw new Error(`invoice not found: ${invErr?.message ?? 'missing'}`);

  const restaurantId = invoice.restaurant_id as string;

  const { data: lines } = await svc
    .from('invoice_lines')
    .select('id, line_number, raw_description, quantity, unit, unit_price, extended, pack_size, pack_unit')
    .eq('invoice_id', invoiceId)
    .order('line_number');

  // ---- fuzzy match lines to catalog via pg_trgm ---------------------------
  const { data: matches, error: matchErr } = await svc.rpc('match_lines', {
    p_restaurant: restaurantId,
    p_invoice: invoiceId,
  });
  if (matchErr) throw new Error(`match_lines failed: ${matchErr.message}`);

  const MATCH_THRESHOLD = 0.38;
  const catalogByLine = new Map<number, CatalogContext>();

  if (matches?.length) {
    const itemIds = matches
      .filter((m: any) => m.similarity >= MATCH_THRESHOLD && m.catalog_item_id)
      .map((m: any) => m.catalog_item_id);
    const { data: priceRows } = itemIds.length
      ? await svc.from('catalog_prices').select('catalog_item_id, unit_price').in('catalog_item_id', itemIds)
      : { data: [] as any[] };
    const maxPriceByItem = new Map<string, number>();
    for (const p of priceRows ?? []) {
      const cur = maxPriceByItem.get(p.catalog_item_id) ?? 0;
      if (p.unit_price > cur) maxPriceByItem.set(p.catalog_item_id, p.unit_price);
    }

    // trailing stats per matched item: every earlier invoice line for it
    const { data: priorLines } = itemIds.length
      ? await svc
          .from('invoice_lines')
          .select('catalog_item_id, unit_price, invoice_id')
          .eq('restaurant_id', restaurantId)
          .in('catalog_item_id', itemIds)
          .neq('invoice_id', invoiceId)
      : { data: [] as any[] };

    const priorDates = new Map<string, string>();
    if (priorLines?.length) {
      const invIds = [...new Set(priorLines.map((l: any) => l.invoice_id))];
      const { data: invs } = await svc.from('invoices').select('id, invoice_date').in('id', invIds);
      for (const i of invs ?? []) priorDates.set(i.id, i.invoice_date);
    }

    for (const line of lines ?? []) {
      const m = matches.find((mm: any) => mm.line_id === line.id);
      if (!m || !m.catalog_item_id || m.similarity < MATCH_THRESHOLD) continue;

      // persist the match itself
      await svc
        .from('invoice_lines')
        .update({ catalog_item_id: m.catalog_item_id, match_score: r2(m.similarity) })
        .eq('id', line.id);

      const trailing = (priorLines ?? []).filter((p: any) => {
        if (p.catalog_item_id !== m.catalog_item_id || p.unit_price == null) return false;
        const d = priorDates.get(p.invoice_id);
        return !d || !invoice.invoice_date || d < invoice.invoice_date;
      });
      const prices = trailing.map((p: any) => Number(p.unit_price));
      const avg = prices.length ? prices.reduce((a, b) => a + b, 0) / prices.length : null;
      const variance = prices.length > 1 ? prices.reduce((a, b) => a + (b - avg!) ** 2, 0) / (prices.length - 1) : 0;

      catalogByLine.set(line.line_number, {
        catalog_item_id: m.catalog_item_id,
        canonical_name: m.canonical_name,
        agreed_unit_price: maxPriceByItem.get(m.catalog_item_id) ?? null,
        pack_size: m.catalog_pack_size != null ? Number(m.catalog_pack_size) : null,
        pack_unit: m.catalog_pack_unit ?? null,
        trailing_avg: avg != null ? r2(avg) : null,
        trailing_stddev: r2(Math.sqrt(variance)),
        trailing_count: prices.length,
      });
    }
  }

  // ---- duplicate detection -------------------------------------------------
  let duplicateOf: { invoice_number: string; invoice_date: string; total: number } | null = null;
  if (invoice.invoice_number && invoice.supplier_id) {
    const { data: dupes } = await svc
      .from('invoices')
      .select('invoice_number, invoice_date, total')
      .eq('restaurant_id', restaurantId)
      .eq('supplier_id', invoice.supplier_id)
      .eq('invoice_number', invoice.invoice_number)
      .neq('id', invoiceId)
      .order('invoice_date', { ascending: true })
      .limit(1);
    if (dupes?.length) duplicateOf = dupes[0] as any;
  }

  // ---- detect --------------------------------------------------------------
  const detected = detectFlags({
    lines: (lines ?? []) as DetectLine[],
    catalogByLine,
    duplicateOf,
    invoiceTotal: invoice.total != null ? Number(invoice.total) : null,
  });

  // idempotent rewrite of this invoice's flags
  await svc.from('flags').delete().eq('invoice_id', invoiceId);

  let totalAmount = 0;
  if (detected.length) {
    const lineIdByNumber = new Map((lines ?? []).map((l: any) => [l.line_number, l.id]));
    const rows = detected.map((f) => ({
      restaurant_id: restaurantId,
      invoice_id: invoiceId,
      invoice_line_id: f.line_number != null ? lineIdByNumber.get(f.line_number) ?? null : null,
      flag_type: f.flag_type,
      severity: f.severity,
      amount: f.amount,
      evidence: f.evidence,
    }));
    const { error: flagErr } = await svc.from('flags').insert(rows);
    if (flagErr) throw new Error(`flag insert failed: ${flagErr.message}`);
    totalAmount = r2(detected.reduce((a, f) => a + f.amount, 0));
  }

  // computed subtotal from correct arithmetic
  const computedSubtotal = r2(
    (lines ?? []).reduce((a, l: any) => a + (l.quantity != null && l.unit_price != null ? l.quantity * l.unit_price : 0), 0),
  );
  await svc
    .from('invoices')
    .update({ status: 'analyzed', computed_subtotal: computedSubtotal, updated_at: new Date().toISOString() })
    .eq('id', invoiceId);

  await audit(restaurantId, 'service', 'reconcile_completed', {
    flags_created: detected.length,
    recoverable: totalAmount,
  }, { type: 'invoice', id: invoiceId });

  return { flags: detected.length, amount: totalAmount };
}
