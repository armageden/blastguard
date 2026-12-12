'use client';

// The shared invoice detail surface, used by BOTH the public demo
// (/demo/invoices/[id]) and the authenticated ledger (/app/invoices/[id]).
// It is presentation + local selection state only: the caller owns the data
// fetch (the demo through the fixed-shape demo_invoice RPC, /app through the
// signed-in user's own RLS-scoped queries). The dispute controls are opt-in:
// pass onDisputeFlag and the restaurant can turn a flag into a supplier share
// link straight from the evidence panel.

import { useMemo, useState } from 'react';
import Link from 'next/link';
import { fmtMoney, fmtDate } from '@/lib/browser';
import { FlagBadge, Card, SectionLabel } from '@/components/ui';
import { ArrowLeft, AlertTriangle, CheckCircle2, Link2, Copy, Loader2 } from 'lucide-react';

export type InvoiceViewLine = {
  id: string;
  line_number: number;
  raw_description: string;
  canonical_name: string | null;
  match_score: number | null;
  quantity: number | null;
  unit: string | null;
  unit_price: number | null;
  extended: number | null;
  pack_size: number | null;
  pack_unit: string | null;
};

export type InvoiceViewEvidence = { summary?: string; [key: string]: unknown };

export type InvoiceViewFlag = {
  id: string;
  flag_type: string;
  severity: string;
  amount: number;
  status: string;
  invoice_line_id: string | null;
  evidence: InvoiceViewEvidence | null;
};

export type InvoiceViewData = {
  invoice: {
    id: string;
    invoice_number: string | null;
    invoice_date: string | null;
    supplier_name: string | null;
    status: string;
    subtotal: number | null;
    tax: number | null;
    total: number | null;
    computed_subtotal: number | null;
    extraction_confidence: number | null;
    is_demo_upload: boolean;
  };
  lines: InvoiceViewLine[];
  flags: InvoiceViewFlag[];
};

export type InvoiceViewProps = {
  data: InvoiceViewData;
  backHref: string;
  nav: React.ReactNode;
  onDisputeFlag?: (flag: InvoiceViewFlag) => Promise<void>;
  disputingFlagId?: string | null;
  sharePathsByFlag?: Record<string, string>;
};

export function InvoiceView({ data, backHref, nav, onDisputeFlag, disputingFlagId, sharePathsByFlag }: InvoiceViewProps) {
  const [selectedFlag, setSelectedFlag] = useState<string | null>(() => data.flags[0]?.id ?? null);

  const flagByLine = useMemo(() => {
    const m = new Map<string, InvoiceViewFlag>();
    for (const f of data.flags) if (f.invoice_line_id) m.set(f.invoice_line_id, f);
    return m;
  }, [data.flags]);

  const selected = useMemo(() => data.flags.find((f) => f.id === selectedFlag) ?? null, [data.flags, selectedFlag]);

  const inv = data.invoice;
  const invoiceLevelFlags = data.flags.filter((f) => !f.invoice_line_id);
  const recoverable = data.flags.reduce((a, f) => a + Number(f.amount), 0);

  const disputeControls = (flag: InvoiceViewFlag) => (
    <FlagDisputeControls
      flag={flag}
      onDisputeFlag={onDisputeFlag}
      disputingFlagId={disputingFlagId}
      sharePath={sharePathsByFlag?.[flag.id]}
    />
  );

  return (
    <div className="max-w-7xl mx-auto px-6 py-8 w-full">
      {nav}
      <div className="mt-6 flex items-center justify-between flex-wrap gap-3">
        <div>
          <Link href={backHref} className="font-mono text-[11px] text-bone-faint hover:text-bone inline-flex items-center gap-1 mb-2">
            <ArrowLeft size={12} /> back to ledger
          </Link>
          <h1 className="font-display text-3xl font-semibold text-bone">
            {inv.invoice_number ?? 'Untitled invoice'}
            <span className="text-bone-faint font-normal text-xl"> · {inv.supplier_name ?? 'unmatched supplier'}</span>
          </h1>
          <div className="font-mono text-[11px] text-bone-faint mt-1">
            {fmtDate(inv.invoice_date)} · extraction confidence {inv.extraction_confidence ? `${Math.round(inv.extraction_confidence * 100)}%` : 'n/a'}
            {inv.is_demo_upload && <span className="text-ember-hot"> · LIVE AUDIT — uploaded just now</span>}
          </div>
        </div>
        <div className="text-right">
          <div className="font-mono text-[10px] tracking-[0.2em] text-bone-faint">RECOVERABLE ON THIS INVOICE</div>
          <div className="font-display text-4xl font-semibold text-ember">{fmtMoney(recoverable)}</div>
        </div>
      </div>

      <div className="grid lg:grid-cols-[1.35fr_1fr] gap-6 mt-6 items-start">
        {/* the facsimile */}
        <div className="invoice-paper rounded-sm p-8 font-mono text-[13px] relative">
          <div className="text-center border-b-2 border-[#241c12]/70 pb-3 mb-4">
            <div className="text-lg font-bold tracking-wide uppercase">{inv.supplier_name ?? 'Supplier invoice'}</div>
            <div className="text-[11px] opacity-70 mt-0.5">INVOICE {inv.invoice_number ?? '—'} · {fmtDate(inv.invoice_date)}</div>
          </div>

          <div className="grid grid-cols-[1fr_44px_46px_64px_72px] gap-x-2 text-[10px] tracking-[0.12em] uppercase opacity-60 border-b border-[#241c12]/30 pb-1 mb-1">
            <span>Description</span><span className="text-right">Qty</span><span className="text-right">Unit</span><span className="text-right">Price</span><span className="text-right">Extended</span>
          </div>

          {data.lines.map((line) => {
            const flag = flagByLine.get(line.id);
            return (
              <button
                key={line.id}
                onClick={() => flag && setSelectedFlag(flag.id)}
                className={`w-full grid grid-cols-[1fr_44px_46px_64px_72px] gap-x-2 py-1.5 px-1 -mx-1 text-left transition-colors ${
                  flag ? 'invoice-row-flagged cursor-pointer' : 'invoice-row-matched'
                } ${selectedFlag && flag?.id === selectedFlag ? 'ring-1 ring-alarm/70' : ''}`}
              >
                <span className="min-w-0 break-words leading-snug">
                  {line.raw_description}
                  {flag && <AlertTriangle size={11} className="inline ml-1.5 -mt-0.5 text-[#a8473c]" />}
                  {line.canonical_name && (
                    <span className="block font-mono text-[9px] opacity-60">
                      matched: {line.canonical_name}
                      {line.match_score != null ? ` (${Math.round(line.match_score * 100)}%)` : ''}
                    </span>
                  )}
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
              {disputeControls(f)}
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
              {disputeControls(selected)}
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

function FlagDisputeControls({
  flag,
  onDisputeFlag,
  disputingFlagId,
  sharePath,
}: {
  flag: InvoiceViewFlag;
  onDisputeFlag?: (flag: InvoiceViewFlag) => Promise<void>;
  disputingFlagId?: string | null;
  sharePath?: string;
}) {
  const [copied, setCopied] = useState(false);

  if (!onDisputeFlag) return null;

  if (sharePath) {
    const full = typeof window === 'undefined' ? sharePath : `${window.location.origin}${sharePath}`;
    return (
      <div className="mt-3 pt-3 border-t border-line flex items-center gap-3 flex-wrap">
        <Link href={sharePath} className="inline-flex items-center gap-1 font-mono text-[11px] text-ember hover:text-ember-hot">
          <Link2 size={12} /> {sharePath}
        </Link>
        <button
          type="button"
          onClick={async () => {
            try {
              await navigator.clipboard.writeText(full);
              setCopied(true);
              setTimeout(() => setCopied(false), 1500);
            } catch {
              setCopied(false);
            }
          }}
          className="inline-flex items-center gap-1 font-mono text-[10px] text-bone-faint hover:text-bone transition-colors"
        >
          <Copy size={11} /> {copied ? 'copied' : 'copy link'}
        </button>
      </div>
    );
  }

  if (flag.status !== 'open') return null;

  const busy = disputingFlagId === flag.id;
  return (
    <button
      type="button"
      onClick={() => onDisputeFlag(flag)}
      disabled={busy}
      className="mt-3 pt-3 border-t border-line w-full text-left font-mono text-[11px] text-ember hover:text-ember-hot transition-colors inline-flex items-center gap-1.5 disabled:opacity-50"
    >
      {busy ? <Loader2 size={12} className="animate-spin" /> : <Link2 size={12} />}
      {busy ? 'creating dispute + share link…' : 'dispute this flag → supplier share link'}
    </button>
  );
}

function EvidenceTable({ evidence }: { evidence: InvoiceViewEvidence | null }) {
  if (!evidence) return null;
  const rows: [string, string][] = [];
  const push = (label: string, value: unknown, money = false) => {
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
