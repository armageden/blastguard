'use client';

// Contract catalog manager for /app. Everything here is the user's own client:
// suppliers, catalog_items and catalog_prices are read and written under the
// signed-in user's JWT and Postgres RLS — the same client the ledger uses. The
// one-click starter catalog makes the empty state productive in a single click.

import { useCallback, useEffect, useState } from 'react';
import { backend, fmtMoney } from '@/lib/browser';
import { Card, SectionLabel } from '@/components/ui';
import { Plus, Trash2, Sparkles, Loader2 } from 'lucide-react';

type Supplier = { id: string; name: string; normalized_name: string };
type CatalogItem = {
  id: string; supplier_id: string | null; sku: string | null;
  canonical_name: string; pack_size: number | null; pack_unit: string | null;
};
type CatalogPrice = { catalog_item_id: string; unit_price: number; effective_from: string };

type CatalogRow = { item: CatalogItem; supplierName: string | null; price: number | null };

const UNITS = ['lb', 'ea', 'roll', 'L', 'can', 'ct'] as const;

/** Same shape the ingest pipeline normalizes supplier names into. */
function normalize(s: string): string {
  return s
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\b(inc|llc|corp|co|ltd|company|foodservice|foods|distribution)\b/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function AppCatalog({ restaurantId }: { restaurantId: string }) {
  const [rows, setRows] = useState<CatalogRow[]>([]);
  const [suppliers, setSuppliers] = useState<Supplier[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [supplierName, setSupplierName] = useState('');
  const [canonicalName, setCanonicalName] = useState('');
  const [unitPrice, setUnitPrice] = useState('');
  const [packSize, setPackSize] = useState('');
  const [packUnit, setPackUnit] = useState<string>('lb');

  const load = useCallback(async () => {
    const [supRes, itemRes, priceRes] = await Promise.all([
      backend().from('suppliers').select('id, name, normalized_name').order('name'),
      backend().from('catalog_items').select('id, supplier_id, sku, canonical_name, pack_size, pack_unit').order('canonical_name'),
      backend().from('catalog_prices').select('catalog_item_id, unit_price, effective_from').order('effective_from', { ascending: false }),
    ]);
    const sups = (supRes.data as Supplier[] | null) ?? [];
    const items = (itemRes.data as CatalogItem[] | null) ?? [];
    const prices = (priceRes.data as CatalogPrice[] | null) ?? [];
    const latest = new Map<string, number>();
    for (const p of prices) if (!latest.has(p.catalog_item_id)) latest.set(p.catalog_item_id, p.unit_price);
    const nameById = new Map(sups.map((s) => [s.id, s.name]));
    setSuppliers(sups);
    setRows(
      items.map((item) => ({
        item,
        supplierName: item.supplier_id ? nameById.get(item.supplier_id) ?? null : null,
        price: latest.get(item.id) ?? null,
      })),
    );
  }, []);

  useEffect(() => {
    (async () => {
      await load();
    })();
  }, [load]);

  async function ensureSupplier(name: string): Promise<string> {
    const n = normalize(name);
    const existing = suppliers.find((s) => s.normalized_name === n || normalize(s.name) === n);
    if (existing) return existing.id;
    const { data, error: sErr } = await backend()
      .from('suppliers')
      .insert({ restaurant_id: restaurantId, name, normalized_name: n })
      .select('id')
      .single();
    if (sErr || !data) throw new Error(sErr?.message ?? 'could not add supplier');
    return (data as { id: string }).id;
  }

  async function insertItem(args: {
    supplierId: string; sku: string | null; canonicalName: string;
    price: number; packSize: number | null; packUnit: string | null;
    effectiveFrom?: string;
  }): Promise<void> {
    const { data: item, error: iErr } = await backend()
      .from('catalog_items')
      .insert({
        restaurant_id: restaurantId,
        supplier_id: args.supplierId,
        sku: args.sku,
        canonical_name: args.canonicalName,
        normalized_name: normalize(args.canonicalName),
        pack_size: args.packSize,
        pack_unit: args.packUnit,
      })
      .select('id')
      .single();
    if (iErr || !item) throw new Error(iErr?.message ?? 'could not add item');
    const priceRow: Record<string, unknown> = {
      catalog_item_id: (item as { id: string }).id,
      restaurant_id: restaurantId,
      unit_price: args.price,
      pack_size: args.packSize,
      pack_unit: args.packUnit,
      source: 'contract',
    };
    if (args.effectiveFrom) priceRow.effective_from = args.effectiveFrom;
    const { error: pErr } = await backend().from('catalog_prices').insert(priceRow);
    if (pErr) throw new Error(pErr.message);
  }

  async function addItem(e: React.FormEvent) {
    e.preventDefault();
    if (!supplierName.trim() || !canonicalName.trim() || !unitPrice.trim()) return;
    const parsedPrice = Number(unitPrice);
    if (!Number.isFinite(parsedPrice) || parsedPrice < 0) {
      setError('Unit price must be a valid non-negative number.');
      return;
    }
    const parsedPackSize = packSize.trim() ? Number(packSize) : null;
    if (parsedPackSize !== null && (!Number.isFinite(parsedPackSize) || parsedPackSize <= 0)) {
      setError('Pack size must be a finite positive number.');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const supplierId = await ensureSupplier(supplierName.trim());
      await insertItem({
        supplierId,
        sku: null,
        canonicalName: canonicalName.trim(),
        price: parsedPrice,
        packSize: parsedPackSize,
        packUnit: parsedPackSize !== null ? packUnit : null,
      });
      setCanonicalName('');
      setUnitPrice('');
      setPackSize('');
      await load();
    } catch (err) {
      setError(String((err as Error)?.message ?? err));
    } finally {
      setBusy(false);
    }
  }

  async function loadStarter() {
    setBusy(true);
    setError(null);
    try {
      const heartland = await ensureSupplier('Heartland Broadline');
      const green = await ensureSupplier('Meadowline Produce');
      // effective_from 2026-01-01 so starter contracts cover every 2026–2027
      // sample invoice (a restaurant onboarding today can still audit last month).
      await insertItem({ supplierId: heartland, sku: 'CHIX-BR-10', canonicalName: 'Chicken Breast Boneless Skinless', price: 3.2, packSize: 10, packUnit: 'lb', effectiveFrom: '2026-01-01' });
      await insertItem({ supplierId: heartland, sku: 'PTOW-RL-30', canonicalName: 'Paper Towel Rolls 30ct', price: 0.95, packSize: 30, packUnit: 'ct', effectiveFrom: '2026-01-01' });
      await insertItem({ supplierId: green, sku: 'ROME-HRT-24', canonicalName: 'Romaine Hearts 24ct', price: 1.1, packSize: 24, packUnit: 'ct', effectiveFrom: '2026-01-01' });
      await load();
    } catch (err) {
      setError(String((err as Error)?.message ?? err));
    } finally {
      setBusy(false);
    }
  }

  async function removeItem(id: string) {
    setBusy(true);
    setError(null);
    try {
      const { error: dErr } = await backend().from('catalog_items').delete().eq('id', id);
      if (dErr) throw new Error(dErr.message);
      await load();
    } catch (err) {
      setError(String((err as Error)?.message ?? err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="mt-6 space-y-6">
      <Card className="p-5">
        <div className="flex items-start justify-between gap-4 flex-wrap">
          <div>
            <SectionLabel>Contract catalog</SectionLabel>
            <p className="text-bone-dim text-sm max-w-xl leading-relaxed">
              Your agreed prices. Reconciliation flags a line only when a supplier bills above the contract price
              you record here — the sharper this list, the sharper every flag.
            </p>
          </div>
          {rows.length === 0 && (
            <button
              type="button"
              onClick={loadStarter}
              disabled={busy}
              className="inline-flex items-center gap-2 bg-ember text-ink font-medium px-4 py-2 rounded-sm hover:bg-ember-hot transition-colors disabled:opacity-40 text-sm"
            >
              {busy ? <Loader2 size={14} className="animate-spin" /> : <Sparkles size={14} />}
              Load starter contract catalog (Heartland Broadline + Meadowline)
            </button>
          )}
        </div>

        {error && <div className="mt-3 border border-alarm/50 text-alarm font-mono text-[11px] rounded-sm px-3 py-2">{error}</div>}

        {rows.length > 0 && (
          <div className="mt-4 overflow-hidden border border-line rounded-sm">
            <table className="w-full text-sm">
              <thead>
                <tr className="font-mono text-[10px] tracking-[0.16em] text-bone-faint uppercase border-b border-line">
                  <th className="text-left font-normal px-4 py-2">Item</th>
                  <th className="text-left font-normal px-3 py-2">SKU</th>
                  <th className="text-left font-normal px-3 py-2">Supplier</th>
                  <th className="text-left font-normal px-3 py-2">Pack</th>
                  <th className="text-right font-normal px-3 py-2">Contract</th>
                  <th className="px-3 py-2" />
                </tr>
              </thead>
              <tbody>
                {rows.map(({ item, supplierName: sName, price }) => (
                  <tr key={item.id} className="border-b border-line/50 last:border-0">
                    <td className="px-4 py-2.5 text-bone">{item.canonical_name}</td>
                    <td className="px-3 py-2.5 font-mono text-[12px] text-bone-dim">{item.sku ?? '—'}</td>
                    <td className="px-3 py-2.5 text-bone-dim">{sName ?? '—'}</td>
                    <td className="px-3 py-2.5 font-mono text-[12px] text-bone-dim">{item.pack_size != null ? `${item.pack_size} ${item.pack_unit ?? ''}`.trim() : '—'}</td>
                    <td className="px-3 py-2.5 text-right font-mono text-[13px] text-ember">{price != null ? fmtMoney(price) : '—'}</td>
                    <td className="px-3 py-2.5 text-right">
                      <button
                        type="button"
                        onClick={() => removeItem(item.id)}
                        disabled={busy}
                        className="text-bone-faint hover:text-alarm transition-colors disabled:opacity-40"
                        aria-label={`delete ${item.canonical_name}`}
                      >
                        <Trash2 size={13} />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      <Card className="p-5">
        <SectionLabel>Add a contracted item</SectionLabel>
        <form onSubmit={addItem} className="mt-2 grid sm:grid-cols-2 lg:grid-cols-6 gap-3">
          <label className="lg:col-span-2">
            <span className="font-mono text-[10px] text-bone-faint uppercase tracking-[0.14em]">Supplier</span>
            <input
              value={supplierName}
              onChange={(e) => setSupplierName(e.target.value)}
              placeholder="Heartland Broadline"
              className="mt-1 w-full bg-ink border border-line rounded-sm px-3 py-2 text-sm text-bone placeholder:text-bone-faint focus:outline-none focus:border-ember/60"
            />
          </label>
          <label className="lg:col-span-2">
            <span className="font-mono text-[10px] text-bone-faint uppercase tracking-[0.14em]">Item</span>
            <input
              value={canonicalName}
              onChange={(e) => setCanonicalName(e.target.value)}
              placeholder="Chicken Breast Boneless Skinless"
              className="mt-1 w-full bg-ink border border-line rounded-sm px-3 py-2 text-sm text-bone placeholder:text-bone-faint focus:outline-none focus:border-ember/60"
            />
          </label>
          <label>
            <span className="font-mono text-[10px] text-bone-faint uppercase tracking-[0.14em]">Unit price ($)</span>
            <input
              value={unitPrice}
              onChange={(e) => setUnitPrice(e.target.value)}
              inputMode="decimal"
              placeholder="3.20"
              className="mt-1 w-full bg-ink border border-line rounded-sm px-3 py-2 text-sm text-bone placeholder:text-bone-faint focus:outline-none focus:border-ember/60"
            />
          </label>
          <label>
            <span className="font-mono text-[10px] text-bone-faint uppercase tracking-[0.14em]">Pack (optional)</span>
            <div className="mt-1 flex gap-1">
              <input
                value={packSize}
                onChange={(e) => setPackSize(e.target.value)}
                inputMode="numeric"
                placeholder="10"
                className="w-full bg-ink border border-line rounded-sm px-2 py-2 text-sm text-bone placeholder:text-bone-faint focus:outline-none focus:border-ember/60"
              />
              <select
                value={packUnit}
                onChange={(e) => setPackUnit(e.target.value)}
                className="bg-ink border border-line rounded-sm px-1.5 py-2 text-sm text-bone-dim focus:outline-none focus:border-ember/60"
              >
                {UNITS.map((u) => <option key={u} value={u}>{u}</option>)}
              </select>
            </div>
          </label>
          <div className="lg:col-span-6 flex justify-end">
            <button
              type="submit"
              disabled={busy || !supplierName.trim() || !canonicalName.trim() || !unitPrice.trim()}
              className="inline-flex items-center gap-2 bg-ink-3 border border-line text-bone font-medium px-4 py-2 rounded-sm hover:border-ember/60 transition-colors disabled:opacity-40 text-sm"
            >
              {busy ? <Loader2 size={14} className="animate-spin" /> : <Plus size={14} />} add contracted item
            </button>
          </div>
        </form>
      </Card>
    </div>
  );
}
