'use client';


import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { backend, fmtMoney, fmtDate } from '@/lib/browser';
import { FlagBadge, Card, SectionLabel } from '@/components/ui';
import { ArrowLeft, AlertTriangle, CheckCircle2 } from 'lucide-react';
import { DemoNav } from '../../page';

type Line = {
  id: string; line_number: number; raw_description: string; canonical_name: string | null;
  match_score: number | null; quantity: number | null; unit: string | null;
  unit_price: number | null; extended: number | null; pack_size: number | null; pack_unit: string | null;
};

type Flag = {
  id: string; flag_type: string; severity: string; amount: number; status: string;
  invoice_line_id: string | null; evidence: any;
};

type InvoiceData = {
  invoice: {
    id: string; invoice_number: string; invoice_date: string; supplier_name: string;
    status: string; subtotal: number; tax: number; total: number; computed_subtotal: number;
    extraction_confidence: number | null; is_demo_upload: boolean;
  };
  lines: Line[];
  flags: Flag[];
};

export function InvoiceDetail() {
  const params = useParams<{ id: string }>();
  const [data, setData] = useState<InvoiceData | null>(null);
  const [selectedFlag, setSelectedFlag] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    (async () => {
      const { data: d, error: e } = await backend().rpc('demo_invoice', { p_invoice: params.id });
      if (e) setError(e.message);
      else if (!d) setError('invoice not found');
      else {
        setData(d as InvoiceData);
        const first = (d as InvoiceData).flags?.[0];
        if (first) setSelectedFlag(first.id);
      }
    })();
  }, [params.id]);

  const flagByLine = useMemo(() => {
    const m = new Map<string, Flag>();
    for (const f of data?.flags ?? []) if (f.invoice_line_id) m.set(f.invoice_line_id, f);
    return m;
  }, [data]);

  const selected = useMemo(() => data?.flags.find((f) => f.id === selectedFlag) ?? null, [data, selectedFlag]);

  if (error) return <div className="max-w-6xl mx-auto px-6 py-20 text-alarm font-mono text-sm">{error}</div>;
  if (!data) {
    return (
      <div className="max-w-6xl mx-auto px-6 py-20">
        <div className="font-mono text-sm text-bone-faint pulse-warn">reading invoice…</div>
      </div>
    );
  }

  const inv = data.invoice;
  const invoiceLevelFlags = data.flags.filter((f) => !f.invoice_line_id);

  return (
    <div className="max-w-7xl mx-auto px-6 py-8 w-full">
      <DemoNav active="dashboard" />
      <div className="mt-6 flex items-center justify-between flex-wrap gap-3">
        <div>
          <Link href="/demo" className="font-mono text-[11px] text-bone-faint hover:text-bone inline-flex items-center gap-1 mb-2">
            <ArrowLeft size={12} /> back to ledger
          </Link>
          <h1 className="font-display text-3xl font-semibold text-bone">
            {inv.invoice_number}
            <span className="text-bone-faint font-normal text-xl"> · {inv.supplier_name ?? 'unmatched supplier'}</span>
          </h1>
          <div className="font-mono text-[11px] text-bone-faint mt-1">
            {fmtDate(inv.invoice_date)} · extraction confidence {inv.extraction_confidence ? `${Math.round(inv.extraction_confidence * 100)}%` : 'n/a'}
            {inv.is_demo_upload && <span className="text-ember-hot"> · LIVE AUDIT — uploaded just now</span>}
          </div>
        </div>
        <div className="text-right">
          <div className="font-mono text-[10px] tracking-[0.2em] text-bone-faint">RECOVERABLE ON THIS INVOICE</div>
          <div className="font-display text-4xl font-semibold text-ember">
            {fmtMoney(data.flags.reduce((a, f) => a + Number(f.amount), 0))}
          </div>
        </div>
      </div>

      <div className="grid lg:grid-cols-[1.35fr_1fr] gap-6 mt-6 items-start">
        {/* the facsimile */}
        <div className="invoice-paper rounded-sm p-8 font-mono text-[13px] relative">
          <div className="text-center border-b-2 border-[#241c12]/70 pb-3 mb-4">
            <div className="text-lg font-bold tracking-wide uppercase">{inv.supplier_name ?? 'Supplier invoice'}</div>
            <div className="text-[11px] opacity-70 mt-0.5">INVOICE {inv.invoice_number} · {fmtDate(inv.invoice_date)}</div>
          </div>

          <div className="grid grid-cols-[1fr_52px_64px_76px_80px] gap-x-2 text-[10px] tracking-[0.12em] uppercase opacity-60 border-b border-[#241c12]/30 pb-1 mb-1">
            <span>Description</span><span className="text-right">Qty</span><span className="text-right">Unit</span><span className="text-right">Price</span><span className="text-right">Extended</span>
          </div>

          {data.lines.map((line) => {
            const flag = flagByLine.get(line.id);
            return (
              <button
                key={line.id}
                onClick={() => flag && setSelectedFlag(flag.id)}
                className={`w-full grid grid-cols-[1fr_52px_64px_76px_80px] gap-x-2 py-1.5 px-1 -mx-1 text-left transition-colors ${
                  flag ? 'invoice-row-flagged cursor-pointer' : 'invoice-row-matched'
                } ${selectedFlag && flag?.id === selectedFlag ? 'ring-1 ring-alarm/70' : ''}`}
              >
                <span className="truncate">
                  {line.raw_description}
                  {flag && <AlertTriangle size={11} className="inline ml-1.5 -mt-0.5 text-[#a8473c]" />}
                </span>
                <span className="text-right tabular-nums">{line.quantity ?? '—'}</span>
                <span className="text-right">{line.unit ?? '—'}</span>
                <span className="text-right tabular-nums">{line.unit_price != null ? `$${Number(line.unit_price).toFixed(2)}` : '—'}</span>
                <span className="text-right tabular-nums font-semibold">{line.extended != null ? `$${Number(line.extended).toFixed(2)}` : '—'}</span>
              </button>
            );
          })}

          <div className="mt-4 pt-3 border-t border-[#241c12]/30 space-y-1 text-right">
            <div className="flex justify-between"><span className="opacity-60">Subtotal</span><span className="tabular-nums">{inv.subtotal != null ? `$${Number(inv.subtotal).toFixed(2)}` : '—'}</span></div>
            <div className="flex justify-between"><span className="opacity-60">Tax</span><span className="tabular-nums">{inv.tax != null ? `$${Number(inv.tax).toFixed(2)}` : '—'}</span></div>
            <div className="flex justify-between font-bold text-base border-t border-[#241c12]/50 pt-1"><span>Total</span><span className="tabular-nums">{inv.total != null ? `$${Number(inv.total).toFixed(2)}` : '—'}</span></div>
            {inv.computed_subtotal != null && inv.subtotal != null && Math.abs(inv.computed_subtotal - inv.subtotal) >= 0.02 && (
              <div className="flex justify-between text-[#a8473c] text-[11px] pt-1">
                <span>correct subtotal</span><span className="tabular-nums">${Number(inv.computed_subtotal).toFixed(2)}</span>
              </div>
            )}
          </div>

          <div className="absolute top-3 right-4 rotate-6 border-2 border-[#a8473c]/50 text-[#a8473c]/60 font-bold text-xs px-2 py-0.5 rounded-sm uppercase tracking-widest select-none">
            {data.flags.length ? `${data.flags.length} flag${data.flags.length === 1 ? '' : 's'}` : ''}
          </div>
        </div>

        {/* evidence panel */}
        <div className="space-y-4">
          {invoiceLevelFlags.map((f) => (
            <Card key={f.id} className="p-5 border-alarm/50">
              <div className="flex items-center justify-between mb-2">
                <FlagBadge type={f.flag_type} />
                <span className="font-mono text-ember font-semibold text-lg">{fmtMoney(f.amount)}</span>
              </div>
              <p className="text-sm text-bone leading-relaxed">{f.evidence?.summary}</p>
              <EvidenceTable evidence={f.evidence} />
            </Card>
          ))}

          {selected && selected.invoice_line_id && (
            <Card className="p-5 border-alarm/50">
              <div className="flex items-center justify-between mb-2">
                <FlagBadge type={selected.flag_type} />
                <span className="font-mono text-ember font-semibold text-lg">{fmtMoney(selected.amount)}</span>
              </div>
              <p className="text-sm text-bone leading-relaxed">{selected.evidence?.summary}</p>
              <EvidenceTable evidence={selected.evidence} />
              <div className="mt-3 pt-3 border-t border-line font-mono text-[10px] text-bone-faint leading-relaxed">
                This flag is arithmetic, not opinion. Every number above comes from the printed invoice and the
                restaurant&apos;s own price history — recompute it by hand and you get the same answer.
              </div>
            </Card>
          )}

          {!data.flags.length && (
            <Card className="p-5 border-sage/40">
              <div className="flex items-center gap-2 text-sage mb-1">
                <CheckCircle2 size={16} /> <span className="font-display text-lg font-semibold">Clean invoice</span>
              </div>
              <p className="text-sm text-bone-dim">No arithmetic errors, no contract violations, no statistical creep. This is what a pass looks like — false positives burn supplier trust, so the thresholds are strict.</p>
            </Card>
          )}

          {data.flags.length > 1 && (
            <Card className="p-4">
              <SectionLabel>All flags on this invoice</SectionLabel>
              <div className="space-y-1.5">
                {data.flags.map((f) => (
                  <button
                    key={f.id}
                    onClick={() => setSelectedFlag(f.id)}
                    className={`w-full flex items-center justify-between gap-2 px-2 py-1.5 rounded-sm text-left transition-colors ${f.id === selectedFlag ? 'bg-ink-3' : 'hover:bg-ink-3/50'}`}
                  >
                    <span className="flex items-center gap-2 min-w-0">
                      <FlagBadge type={f.flag_type} />
                      <span className="text-xs text-bone-dim truncate">{f.evidence?.summary}</span>
                    </span>
                    <span className="font-mono text-[13px] text-ember shrink-0">{fmtMoney(f.amount)}</span>
                  </button>
                ))}
              </div>
            </Card>
          )}
        </div>
      </div>
    </div>
  );
}

function EvidenceTable({ evidence }: { evidence: any }) {
  if (!evidence) return null;
  const rows: [string, string][] = [];
  const push = (label: string, value: any, money = false) => {
    if (value == null) return;
    rows.push([label, money ? fmtMoney(Number(value)) : String(value)]);
  };
  push('Billed unit price', evidence.billed_unit_price, true);
  push('Contracted price', evidence.agreed_unit_price, true);
  push('Trailing average', evidence.trailing_avg, true);
  push('Prior observations', evidence.trailing_count);
  push('Printed extension', evidence.printed, true);
  push('Correct extension', evidence.computed, true);
  push('Case price', evidence.case_price, true);
  push('Pack before', evidence.pack_before);
  push('Pack after', evidence.pack_after);
  push('Effective unit price', evidence.effective_unit_price, true);
  push('Duplicate of', evidence.duplicate_of);
  push('Original date', evidence.original_date);
  push('Quantity', evidence.qty ?? evidence.qty_cases);
  if (!rows.length) return null;
  return (
    <div className="mt-3 border border-line rounded-sm overflow-hidden">
      {rows.map(([k, v]) => (
        <div key={k} className="flex justify-between px-3 py-1 text-[12px] border-b border-line/50 last:border-0">
          <span className="text-bone-faint font-mono text-[10px] uppercase tracking-[0.12em]">{k}</span>
          <span className="font-mono text-bone">{v}</span>
        </div>
      ))}
    </div>
  );
}
