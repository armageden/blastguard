import 'server-only';
import { serviceClient } from '../server/amplify';
import { detectFlags, isDuplicateTotalMatch, type CatalogContext, type DetectLine } from './detect';
import { audit } from '../server/audit';

const r2 = (n: number) => Math.round(n * 100) / 100;

type InvoiceRow = {
  id: string;
  restaurant_id: string;
  supplier_id: string | null;
  invoice_number: string | null;
  invoice_date: string | null;
  total: number | null;
  is_demo_upload: boolean;
};

type LineRow = {
  id: string;
  line_number: number;
  raw_description: string;
  quantity: number | null;
  unit: string | null;
  unit_price: number | null;
  extended: number | null;
  pack_size: number | null;
  pack_unit: string | null;
};

type MatchRow = {
  line_id: string;
  catalog_item_id: string | null;
  canonical_name: string | null;
  similarity: number;
  catalog_pack_size: number | null;
  catalog_pack_unit: string | null;
};

type PriceRow = { catalog_item_id: string; unit_price: number; effective_from: string | null; effective_to: string | null };
type PriorLineRow = { catalog_item_id: string; unit_price: number | null; invoice_id: string };
type DateRow = { id: string; invoice_date: string | null };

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

  const { data: invoiceData, error: invErr } = await svc
    .from('invoices')
    .select('id, restaurant_id, supplier_id, invoice_number, invoice_date, total, is_demo_upload')
    .eq('id', invoiceId)
    .single();
  const invoice = invoiceData as InvoiceRow | null;
  if (invErr || !invoice) throw new Error(`invoice not found: ${invErr?.message ?? 'missing'}`);

  const restaurantId = invoice.restaurant_id;

  const { data: lineData } = await svc
    .from('invoice_lines')
    .select('id, line_number, raw_description, quantity, unit, unit_price, extended, pack_size, pack_unit')
    .eq('invoice_id', invoiceId)
    .order('line_number');
  const lines = (lineData ?? []) as LineRow[];

  // ---- fuzzy match lines to catalog via pg_trgm ---------------------------
  const { data: matchData, error: matchErr } = await svc.rpc('match_lines', {
    p_restaurant: restaurantId,
    p_invoice: invoiceId,
  });
  if (matchErr) throw new Error(`match_lines failed: ${matchErr.message}`);
  const matches = (matchData ?? []) as MatchRow[];

  const MATCH_THRESHOLD = 0.38;
  const catalogByLine = new Map<number, CatalogContext>();

  if (matches.length) {
    const itemIds = matches
      .filter((m) => m.similarity >= MATCH_THRESHOLD && m.catalog_item_id)
      .map((m) => m.catalog_item_id);

    const priceRows: PriceRow[] = itemIds.length
      ? ((await svc.from('catalog_prices').select('catalog_item_id, unit_price, effective_from, effective_to').in('catalog_item_id', itemIds)).data ?? []) as PriceRow[]
      : [];
    // The contract price is the row in force on the invoice date, preferring
    // the latest effective_from among active rows (matching the /app catalog
    // UI). If nothing is active yet, fall back only to open-ended rows
    // (effective_to is null), earliest first, so a restaurant that onboards
    // contracts today can still audit last month's invoices. If every row has
    // explicitly lapsed (effective_to < invoice date), leave the item unpriced
    // so price_creep runs instead of enforcing a dead contract.
    const invoiceDate = invoice.invoice_date;
    const isActive = (p: PriceRow) =>
      !invoiceDate ||
      ((p.effective_from == null || p.effective_from <= invoiceDate) &&
        (p.effective_to == null || p.effective_to >= invoiceDate));
    const allByItem = new Map<string, PriceRow[]>();
    const pushRow = (m: Map<string, PriceRow[]>, p: PriceRow) => {
      const arr = m.get(p.catalog_item_id);
      if (arr) arr.push(p);
      else m.set(p.catalog_item_id, [p]);
    };
    for (const p of priceRows) pushRow(allByItem, p);
    const agreedPriceByItem = new Map<string, number>();
    for (const [itemId, allRows] of allByItem) {
      const active = allRows.filter(isActive);
      const openEnded = allRows.filter((p) => p.effective_to == null);
      const chosen = active.length
        ? active.reduce((a, b) => ((b.effective_from ?? '') > (a.effective_from ?? '') ? b : a))
        : openEnded.length
          ? openEnded.reduce((a, b) => ((b.effective_from ?? '') < (a.effective_from ?? '') ? b : a))
          : null;
      if (chosen) agreedPriceByItem.set(itemId, chosen.unit_price);
    }

    // trailing stats per matched item: every earlier invoice line for it
    const priorLines: PriorLineRow[] = itemIds.length
      ? ((await svc
          .from('invoice_lines')
          .select('catalog_item_id, unit_price, invoice_id')
          .eq('restaurant_id', restaurantId)
          .in('catalog_item_id', itemIds)
          .neq('invoice_id', invoiceId)).data ?? []) as PriorLineRow[]
      : [];

    const priorDates = new Map<string, string | null>();
    if (priorLines.length) {
      const invIds = [...new Set(priorLines.map((l) => l.invoice_id))];
      const { data: invs } = await svc.from('invoices').select('id, invoice_date').in('id', invIds);
      for (const i of (invs ?? []) as DateRow[]) priorDates.set(i.id, i.invoice_date);
    }

    for (const line of lines) {
      const m = matches.find((mm) => mm.line_id === line.id);
      if (!m || !m.catalog_item_id || m.similarity < MATCH_THRESHOLD) continue;

      // persist the match itself
      await svc
        .from('invoice_lines')
        .update({ catalog_item_id: m.catalog_item_id, match_score: r2(m.similarity) })
        .eq('id', line.id);

      const trailing = priorLines.filter((p) => {
        if (p.catalog_item_id !== m.catalog_item_id || p.unit_price == null) return false;
        const d = priorDates.get(p.invoice_id);
        return !d || !invoice.invoice_date || d < invoice.invoice_date;
      });
      const prices = trailing.map((p) => Number(p.unit_price));
      const avg = prices.length ? prices.reduce((a, b) => a + b, 0) / prices.length : null;
      const variance = prices.length > 1 ? prices.reduce((a, b) => a + (b - avg!) ** 2, 0) / (prices.length - 1) : 0;

      catalogByLine.set(line.line_number, {
        catalog_item_id: m.catalog_item_id,
        canonical_name: m.canonical_name ?? '',
        agreed_unit_price: agreedPriceByItem.get(m.catalog_item_id) ?? null,
        pack_size: m.catalog_pack_size != null ? Number(m.catalog_pack_size) : null,
        pack_unit: m.catalog_pack_unit ?? null,
        trailing_avg: avg != null ? r2(avg) : null,
        trailing_stddev: r2(Math.sqrt(variance)),
        trailing_count: prices.length,
      });
    }
  }

  // ---- duplicate detection -------------------------------------------------
  // A duplicate is the SAME supplier + invoice number AND the same total (to the
  // cent). Same number with a different total is suspicious — but calling it a
  // duplicate would book a dollar amount the restaurant does not actually owe
  // twice, and the "same $X total" evidence would be false. Mismatched totals
  // therefore produce no duplicate flag.
  let duplicateOf: { invoice_number: string; invoice_date: string; total: number } | null = null;
  if (invoice.invoice_number && invoice.supplier_id) {
    let dupQuery = svc
      .from('invoices')
      .select('invoice_number, invoice_date, total')
      .eq('restaurant_id', restaurantId)
      .eq('supplier_id', invoice.supplier_id)
      .eq('invoice_number', invoice.invoice_number)
      .neq('id', invoiceId);
    // A live-audit (demo) upload must be checked against the SEEDED baseline,
    // not against another judge's demo upload — otherwise the first visitor's
    // upload hides a genuine duplicate from the next.
    if (invoice.is_demo_upload === true) {
      dupQuery = dupQuery.eq('is_demo_upload', false);
    }
    const { data: dupes } = await dupQuery.order('invoice_date', { ascending: true });
    const currentTotal = invoice.total != null ? Number(invoice.total) : null;
    const dupe = ((dupes ?? []) as { invoice_number: string; invoice_date: string; total: number | null }[]).find((d) =>
      isDuplicateTotalMatch(currentTotal, d.total),
    );
    if (dupe) duplicateOf = { invoice_number: dupe.invoice_number, invoice_date: dupe.invoice_date, total: Number(dupe.total) };
  }

  // ---- detect --------------------------------------------------------------
  const detected = detectFlags({
    lines: lines as unknown as DetectLine[],
    catalogByLine,
    duplicateOf,
    invoiceTotal: invoice.total != null ? Number(invoice.total) : null,
  });

  // idempotent rewrite of this invoice's flags
  await svc.from('flags').delete().eq('invoice_id', invoiceId);

  let totalAmount = 0;
  if (detected.length) {
    const lineIdByNumber = new Map<number, string>(lines.map((l) => [l.line_number, l.id]));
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
    lines.reduce((a, l) => a + (l.quantity != null && l.unit_price != null ? l.quantity * l.unit_price : 0), 0),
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
