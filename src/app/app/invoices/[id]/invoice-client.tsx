'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { backend } from '@/lib/browser';
import { InvoiceView, type InvoiceViewData, type InvoiceViewFlag, type InvoiceViewEvidence } from '@/components/invoice-view';
import { AppNav } from '@/components/app-nav';
import { createAndShareDispute } from '@/lib/disputes';

type RawInvoice = {
  id: string;
  restaurant_id: string;
  invoice_number: string | null;
  invoice_date: string | null;
  supplier_id: string | null;
  status: string;
  subtotal: number | null;
  tax: number | null;
  total: number | null;
  computed_subtotal: number | null;
  extraction_confidence: number | null;
  is_demo_upload: boolean;
};

type RawLine = {
  id: string;
  line_number: number;
  raw_description: string;
  catalog_item_id: string | null;
  match_score: number | null;
  quantity: number | null;
  unit: string | null;
  unit_price: number | null;
  extended: number | null;
  pack_size: number | null;
  pack_unit: string | null;
};

type RawFlag = {
  id: string;
  flag_type: string;
  severity: string;
  amount: number;
  status: string;
  invoice_line_id: string | null;
  evidence: InvoiceViewEvidence | null;
};

// The signed-in invoice detail. Every read below runs as the user (JWT + RLS);
// there is no restaurant filter anywhere because Postgres already decides which
// rows exist. The one write shape — turning a flag into a dispute — also runs
// as the user, with the share token minted by the existing /api/disputes/share
// route after it re-checks ownership.
export function InvoiceDetail() {
  const params = useParams<{ id: string }>();
  const router = useRouter();
  const [data, setData] = useState<InvoiceViewData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [sharePaths, setSharePaths] = useState<Record<string, string>>({});
  const [disputingFlagId, setDisputingFlagId] = useState<string | null>(null);
  const [supplierId, setSupplierId] = useState<string | null>(null);
  const [restaurantId, setRestaurantId] = useState<string>('');

  useEffect(() => {
    (async () => {
      const { data: session } = await backend().auth.getSession();
      if (!session.session?.user) {
        router.replace('/sign-in');
        return;
      }

      const { data: inv, error: invErr } = await backend()
        .from('invoices')
        .select('id, restaurant_id, invoice_number, invoice_date, supplier_id, status, subtotal, tax, total, computed_subtotal, extraction_confidence, is_demo_upload')
        .eq('id', params.id)
        .single();
      if (invErr || !inv) {
        setError('Invoice not found — or it belongs to a restaurant you are not a member of.');
        return;
      }
      const invoice = inv as RawInvoice;
      setRestaurantId(invoice.restaurant_id);
      setSupplierId(invoice.supplier_id);

      const [linesRes, flagsRes] = await Promise.all([
        backend()
          .from('invoice_lines')
          .select('id, line_number, raw_description, catalog_item_id, match_score, quantity, unit, unit_price, extended, pack_size, pack_unit')
          .eq('invoice_id', params.id)
          .order('line_number'),
        backend()
          .from('flags')
          .select('id, flag_type, severity, amount, status, invoice_line_id, evidence')
          .eq('invoice_id', params.id),
      ]);
      const rawLines = (linesRes.data as RawLine[] | null) ?? [];
      const flags = (flagsRes.data as RawFlag[] | null) ?? [];

      // supplier name + catalog canonical names, both scoped by RLS
      let supplierName: string | null = null;
      if (invoice.supplier_id) {
        const { data: sup } = await backend().from('suppliers').select('name').eq('id', invoice.supplier_id).single();
        supplierName = (sup as { name: string } | null)?.name ?? null;
      }

      const itemIds = [...new Set(rawLines.map((l) => l.catalog_item_id).filter((v): v is string => Boolean(v)))];
      const canonical = new Map<string, string>();
      if (itemIds.length) {
        const { data: items } = await backend().from('catalog_items').select('id, canonical_name').in('id', itemIds);
        for (const it of (items as { id: string; canonical_name: string }[] | null) ?? []) {
          canonical.set(it.id, it.canonical_name);
        }
      }

      setData({
        invoice: {
          id: invoice.id,
          invoice_number: invoice.invoice_number,
          invoice_date: invoice.invoice_date,
          supplier_name: supplierName,
          status: invoice.status,
          subtotal: invoice.subtotal,
          tax: invoice.tax,
          total: invoice.total,
          computed_subtotal: invoice.computed_subtotal,
          extraction_confidence: invoice.extraction_confidence,
          is_demo_upload: invoice.is_demo_upload,
        },
        lines: rawLines.map((l) => ({
          id: l.id,
          line_number: l.line_number,
          raw_description: l.raw_description,
          canonical_name: l.catalog_item_id ? canonical.get(l.catalog_item_id) ?? null : null,
          match_score: l.match_score,
          quantity: l.quantity,
          unit: l.unit,
          unit_price: l.unit_price,
          extended: l.extended,
          pack_size: l.pack_size,
          pack_unit: l.pack_unit,
        })),
        flags,
      });
    })();
  }, [params.id, router]);

  const onDisputeFlag = useCallback(
    async (flag: InvoiceViewFlag) => {
      if (!restaurantId) return;
      setDisputingFlagId(flag.id);
      setNotice(null);
      try {
        const res = await createAndShareDispute({
          flag: {
            id: flag.id,
            flag_type: flag.flag_type,
            amount: flag.amount,
            status: flag.status,
            evidence: flag.evidence,
            invoice_id: params.id,
            restaurant_id: restaurantId,
          },
          supplierId,
        });
        setSharePaths((prev) => ({ ...prev, [flag.id]: res.path }));
        setData((prev) =>
          prev ? { ...prev, flags: prev.flags.map((f) => (f.id === flag.id ? { ...f, status: 'disputed' } : f)) } : prev,
        );
      } catch (err) {
        setNotice(String((err as Error)?.message ?? err));
      } finally {
        setDisputingFlagId(null);
      }
    },
    [restaurantId, supplierId, params.id],
  );

  if (error) {
    return (
      <div className="max-w-6xl mx-auto px-6 py-20 w-full">
        <div className="text-alarm font-mono text-sm mb-4">{error}</div>
        <Link href="/app" className="font-mono text-[11px] text-ember">← back to ledger</Link>
      </div>
    );
  }
  if (!data) {
    return (
      <div className="max-w-6xl mx-auto px-6 py-20 w-full">
        <div className="font-mono text-sm text-bone-faint pulse-warn">reading invoice…</div>
      </div>
    );
  }

  return (
    <InvoiceView
      data={data}
      backHref="/app"
      nav={
        <>
          <AppNav active="ledger" />
          {notice && (
            <div className="mt-4 border border-alarm/50 text-alarm font-mono text-[11px] rounded-sm px-3 py-2">
              dispute failed — {notice}
            </div>
          )}
        </>
      }
      onDisputeFlag={onDisputeFlag}
      disputingFlagId={disputingFlagId}
      sharePathsByFlag={sharePaths}
    />
  );
}
