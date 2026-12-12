'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { backend, fmtMoney, fmtDate } from '@/lib/browser';
import { FlagBadge, StatusChip, Card, SectionLabel } from '@/components/ui';
import { Upload, MessageSquareWarning, FileText, ShieldAlert, ArrowRight } from 'lucide-react';

type Dashboard = {
  ready: boolean;
  restaurant?: { id: string; name: string };
  totals?: {
    invoices: number; lines: number; flags: number; flagged_amount: number;
    recovered_amount: number; open_amount: number; suppliers: number;
    catalog_items: number; attack_attempts: number; dataset_rows: number;
  };
  by_type?: Record<string, number>;
  top_flags?: TopFlag[];
  monthly_spend?: { month: string; spend: number }[];
};

type TopFlag = {
  id: string; flag_type: string; amount: number; severity: string; invoice_id: string;
  invoice_number: string | null; supplier_name: string | null; summary: string; status: string;
};

type InvoiceRow = {
  id: string; invoice_number: string; invoice_date: string; supplier_name: string;
  status: string; total: number; line_count: number; flag_count: number; flag_amount: number;
  is_demo_upload: boolean;
};

export default function DemoDashboard() {
  const [dash, setDash] = useState<Dashboard | null>(null);
  const [invoices, setInvoices] = useState<InvoiceRow[]>([]);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    (async () => {
      const [d, i] = await Promise.all([
        backend().rpc('demo_dashboard'),
        backend().rpc('demo_invoices'),
      ]);
      if (d.error) setError(d.error.message);
      else setDash(d.data as Dashboard);
      if (!i.error) setInvoices((i.data as InvoiceRow[]) ?? []);
    })();
  }, []);

  if (error) {
    return <div className="max-w-6xl mx-auto px-6 py-20 text-alarm font-mono text-sm">demo backend unreachable: {error}</div>;
  }
  if (!dash) {
    return (
      <div className="max-w-6xl mx-auto px-6 py-20">
        <div className="font-mono text-sm text-bone-faint pulse-warn">reading the ledger…</div>
      </div>
    );
  }

  const t = dash.totals!;

  return (
    <div className="max-w-6xl mx-auto px-6 py-8 w-full">
      <DemoNav active="dashboard" />

      {/* headline numbers */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4 mt-8">
        <Card className="p-5 rise-in">
          <SectionLabel>Recoverable found</SectionLabel>
          <div className="font-display text-4xl font-semibold text-ember">{fmtMoney(t.flagged_amount)}</div>
          <div className="text-bone-faint text-xs mt-1">{t.flags} flags across {t.invoices} invoices</div>
        </Card>
        <Card className="p-5 rise-in rise-in-1">
          <SectionLabel>Already recovered</SectionLabel>
          <div className="font-display text-4xl font-semibold text-sage">{fmtMoney(t.recovered_amount)}</div>
          <div className="text-bone-faint text-xs mt-1">credit memo CM-8814, October</div>
        </Card>
        <Card className="p-5 rise-in rise-in-2">
          <SectionLabel>Open pipeline</SectionLabel>
          <div className="font-display text-4xl font-semibold text-bone">{fmtMoney(t.open_amount)}</div>
          <div className="text-bone-faint text-xs mt-1">disputes in flight or queued</div>
        </Card>
        <Card className="p-5 rise-in rise-in-3">
          <SectionLabel>Attack attempts stopped</SectionLabel>
          <div className="font-display text-4xl font-semibold text-bone">{t.attack_attempts}</div>
          <div className="text-bone-faint text-xs mt-1">logged in Postgres, copilot-proof</div>
        </Card>
      </div>

      <div className="grid lg:grid-cols-[1.5fr_1fr] gap-6 mt-6">
        {/* the creep chart */}
        <Card className="p-5 min-w-0">
          <div className="flex items-baseline justify-between gap-2 flex-wrap mb-4">
            <SectionLabel>Chicken breast — what you actually paid vs the contract</SectionLabel>
            <span className="font-mono text-[10px] text-bone-faint">$/LB · CONTRACT $3.20</span>
          </div>
          <CreepChart />
          <p className="text-bone-dim text-xs mt-3 leading-relaxed">
            Heartland Broadline moved the price +5.6% in July, +2.1% in August — each too small to notice on one invoice —
            then jumped +38.6% in September. The contract never changed. This is the shape of price creep.
          </p>
        </Card>

        {/* biggest recoveries */}
        <Card className="p-5 min-w-0">
          <SectionLabel>Largest recoveries</SectionLabel>
          <div className="space-y-3">
            {(dash.top_flags ?? []).map((f) => (
              <Link key={f.id} href={`/demo/invoices/${f.invoice_id}`} className="block group">
                <div className="flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 mb-0.5">
                      <FlagBadge type={f.flag_type} />
                      <StatusChip status={f.status} />
                    </div>
                    <div className="text-sm text-bone-dim truncate group-hover:text-bone transition-colors">{f.summary}</div>
                    <div className="font-mono text-[10px] text-bone-faint mt-0.5">{f.invoice_number} · {f.supplier_name}</div>
                  </div>
                  <div className="font-mono text-ember font-semibold shrink-0">{fmtMoney(f.amount)}</div>
                </div>
              </Link>
            ))}
          </div>
        </Card>
      </div>

      {/* action row */}
      <div className="grid sm:grid-cols-3 gap-4 mt-6">
        <Link href="/demo/copilot" className="group">
          <Card className="p-5 h-full hover:border-ember/50 transition-colors">
            <ShieldAlert size={18} className="text-alarm mb-2" strokeWidth={1.75} />
            <div className="font-display text-lg font-semibold text-bone">Attack the copilot</div>
            <p className="text-bone-dim text-sm mt-1">Try to breach the tenant boundary with prompt injection and hostile SQL. Watch Postgres refuse.</p>
            <div className="font-mono text-[11px] text-ember mt-3 inline-flex items-center gap-1">open the sandbox <ArrowRight size={12} className="transition-transform group-hover:translate-x-0.5" /></div>
          </Card>
        </Link>
        <Link href="/demo/disputes" className="group">
          <Card className="p-5 h-full hover:border-ember/50 transition-colors">
            <MessageSquareWarning size={18} className="text-ember mb-2" strokeWidth={1.75} />
            <div className="font-display text-lg font-semibold text-bone">Disputes &amp; supplier portal</div>
            <p className="text-bone-dim text-sm mt-1">Evidence packets, hash-chained supplier responses, and the zero-login portal suppliers actually see.</p>
            <div className="font-mono text-[11px] text-ember mt-3 inline-flex items-center gap-1">open disputes <ArrowRight size={12} className="transition-transform group-hover:translate-x-0.5" /></div>
          </Card>
        </Link>
        <LiveAuditCard />
      </div>

      {/* invoice ledger */}
      <Card className="mt-6 overflow-hidden">
        <div className="px-5 pt-4 pb-3 flex items-baseline justify-between">
          <SectionLabel>Invoice ledger — every line reconciled</SectionLabel>
          <FileText size={14} className="text-bone-faint" />
        </div>
        <table className="w-full text-sm">
          <thead>
            <tr className="font-mono text-[10px] tracking-[0.16em] text-bone-faint uppercase border-y border-line">
              <th className="text-left font-normal px-5 py-2">Invoice</th>
              <th className="text-left font-normal px-3 py-2">Supplier</th>
              <th className="text-left font-normal px-3 py-2">Date</th>
              <th className="text-right font-normal px-3 py-2">Total</th>
              <th className="text-right font-normal px-3 py-2">Flags</th>
              <th className="text-right font-normal px-5 py-2">Recoverable</th>
            </tr>
          </thead>
          <tbody>
            {[...invoices].reverse().map((inv) => (
              <tr key={inv.id + String(inv.is_demo_upload)} className="border-b border-line/50 last:border-0 hover:bg-ink-3/40 transition-colors">
                <td className="px-5 py-2.5">
                  <Link href={`/demo/invoices/${inv.id}`} className="font-mono text-[13px] text-bone hover:text-ember transition-colors">
                    {inv.invoice_number}
                    {inv.is_demo_upload && <span className="ml-2 font-mono text-[9px] text-ember-hot border border-ember-hot/40 px-1 py-0.5 rounded-sm">LIVE AUDIT</span>}
                  </Link>
                </td>
                <td className="px-3 py-2.5 text-bone-dim">{inv.supplier_name ?? '—'}</td>
                <td className="px-3 py-2.5 text-bone-dim font-mono text-[12px]">{fmtDate(inv.invoice_date)}</td>
                <td className="px-3 py-2.5 text-right font-mono text-[13px] text-bone-dim">{fmtMoney(inv.total)}</td>
                <td className="px-3 py-2.5 text-right font-mono text-[13px]">
                  {inv.flag_count > 0 ? <span className="text-alarm">{inv.flag_count}</span> : <span className="text-bone-faint">0</span>}
                </td>
                <td className="px-5 py-2.5 text-right font-mono text-[13px] font-semibold">
                  {inv.flag_amount > 0 ? <span className="text-ember">{fmtMoney(inv.flag_amount)}</span> : <span className="text-sage/70">clean</span>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </Card>

      <div className="mt-6 font-mono text-[11px] text-bone-faint leading-relaxed border border-line rounded-md p-4 bg-ink-2/50">
        You are signed out. Everything on this page was read by your browser through the publishable key alone — the
        narrowest database credential that exists — via four fixed-shape RPC windows. Try querying the underlying
        tables directly in the copilot sandbox: the same Postgres that serves this page will refuse you.
      </div>
    </div>
  );
}

function CreepChart() {
  // the chicken series is the heart of the demo — hardcoded from the verified
  // seed so the chart renders before any network answer arrives
  const points = [
    { date: 'Jun 15', price: 3.2 }, { date: 'Jul 6', price: 3.2 },
    { date: 'Jul 27', price: 3.38 }, { date: 'Aug 17', price: 3.45 },
    { date: 'Sep 7', price: 4.78 }, { date: 'Sep 28', price: 4.78 },
    { date: 'Oct 12', price: 4.78 }, { date: 'Nov 16*', price: 5.98 },
  ];
  const max = 6.2;
  const contract = 3.2;
  const w = 560, h = 180, padX = 32, padY = 18;
  const x = (i: number) => padX + (i / (points.length - 1)) * (w - padX * 2);
  const y = (p: number) => h - padY - (p / max) * (h - padY * 2);

  return (
    <svg viewBox={`0 0 ${w} ${h}`} className="w-full">
      {/* contract band */}
      <line x1={padX} x2={w - padX} y1={y(contract)} y2={y(contract)} stroke="#82b07c" strokeWidth="1" strokeDasharray="4 4" opacity="0.7" />
      <text x={w - padX} y={y(contract) - 5} fill="#82b07c" fontSize="9" textAnchor="end" fontFamily="monospace">CONTRACT $3.20</text>
      {/* price path */}
      <path
        d={points.map((p, i) => `${i === 0 ? 'M' : 'L'} ${x(i)} ${y(p.price)}`).join(' ')}
        fill="none" stroke="#e8a33d" strokeWidth="2"
      />
      {/* danger fill above contract */}
      <path
        d={`${points.map((p, i) => `${i === 0 ? 'M' : 'L'} ${x(i)} ${y(p.price)}`).join(' ')} L ${x(points.length - 1)} ${y(contract)} L ${x(0)} ${y(contract)} Z`}
        fill="url(#creepfill)" opacity="0.35"
      />
      <defs>
        <linearGradient id="creepfill" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#e15a4a" />
          <stop offset="100%" stopColor="#e15a4a" stopOpacity="0" />
        </linearGradient>
      </defs>
      {points.map((p, i) => (
        <g key={i}>
          <circle cx={x(i)} cy={y(p.price)} r={p.price > 4 ? 3.5 : 2.5} fill={p.price > contract + 0.05 ? '#e15a4a' : '#82b07c'} />
          <text x={x(i)} y={y(p.price) - 8} fill={p.price > contract + 0.05 ? '#e15a4a' : '#8f8672'} fontSize="9" textAnchor="middle" fontFamily="monospace">
            ${p.price.toFixed(2)}
          </text>
          <text x={x(i)} y={h - 10} fill="#8f8672" fontSize="8" textAnchor="middle" fontFamily="monospace">
            {p.date}
          </text>
        </g>
      ))}
    </svg>
  );
}

function LiveAuditCard() {
  const [state, setState] = useState<'idle' | 'busy' | 'done' | 'error'>('idle');
  const [message, setMessage] = useState('');
  const [invoiceId, setInvoiceId] = useState<string | null>(null);

  async function run(file: File) {
    setState('busy');
    setMessage('uploading straight to S3…');
    try {
      const presign = await fetch('/api/invoices/presign', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ mime: file.type, size: file.size }),
      }).then((r) => r.json());
      if (presign.error) throw new Error(presign.error);

      const putRes = await fetch(presign.url, { method: 'PUT', body: file, headers: { 'content-type': file.type } });
      if (!putRes.ok) throw new Error(`S3 upload failed (${putRes.status})`);
      setMessage('Nova 2 Lite is reading the invoice…');
      const result = await fetch('/api/invoices', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ key: presign.key, mime: file.type }),
      }).then((r) => r.json());
      if (!result.ok) throw new Error(result.message ?? result.error ?? 'analysis failed');
      setInvoiceId(result.invoiceId);
      setState('done');
      setMessage(`found ${result.flags} flag${result.flags === 1 ? '' : 's'} — ${fmtMoney(result.recoverable)} recoverable`);
    } catch (err) {
      setState('error');
      setMessage(String((err as Error)?.message ?? err));
    }
  }

  return (
    <label className="group cursor-pointer">
      <Card className="p-5 h-full hover:border-ember/50 transition-colors">
        <Upload size={18} className="text-sage mb-2" strokeWidth={1.75} />
        <div className="font-display text-lg font-semibold text-bone">Run a live audit</div>
        <p className="text-bone-dim text-sm mt-1">
          Upload a sample or synthetic invoice — whatever you upload is extracted and shown publicly in this demo ledger. Do not upload real or confidential supplier invoices.
        </p>
        <div className="font-mono text-[10px] tracking-[0.12em] uppercase text-alarm mt-2">
          public demo · uploads are not private
        </div>

        {state === 'idle' && (
          <a
            href="/sample-invoices/sy12100.pdf"
            download
            onClick={(e) => e.stopPropagation()}
            className="font-mono text-[12px] text-ember mt-3 inline-flex items-center gap-1 hover:text-ember-hot"
          >
            download a sample invoice <ArrowRight size={12} />
          </a>
        )}

        <div className="font-mono text-[11px] mt-3 inline-flex items-center gap-1">
          {state === 'idle' && (
            <span className="text-bone-faint">
              or upload your own — <span className="underline decoration-line underline-offset-2">choose a file</span> (public)
            </span>
          )}
          {state === 'busy' && <span className="pulse-warn text-bone-dim">{message}</span>}
          {state === 'done' && (
            <Link href={`/demo/invoices/${invoiceId}`} className="text-sage" onClick={(e) => e.stopPropagation()}>
              {message} — open it <ArrowRight size={12} className="inline" />
            </Link>
          )}
          {state === 'error' && <span className="text-alarm">{message}</span>}
        </div>
      </Card>
      <input
        type="file"
        accept="application/pdf,image/png,image/jpeg"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) run(f);
          e.target.value = '';
        }}
      />
    </label>
  );
}

export function DemoNav({ active }: { active: string }) {
  const items = [
    ['dashboard', '/demo', 'Dashboard'],
    ['copilot', '/demo/copilot', 'Copilot attack sandbox'],
    ['disputes', '/demo/disputes', 'Disputes'],
  ] as const;
  return (
    <div className="flex items-center justify-between border-b border-line pb-4">
      <div className="flex items-baseline gap-4">
        <Link href="/" className="font-display text-xl font-semibold text-bone">BlastGuard</Link>
        <span className="font-mono text-[10px] text-ember tracking-[0.2em] border border-ember/40 px-1.5 py-0.5 rounded-sm">DEMO — HAZELWOOD KITCHEN &amp; BAR</span>
      </div>
      <nav className="flex items-center gap-1 font-mono text-[11px]">
        {items.map(([key, href, label]) => (
          <Link
            key={key}
            href={href}
            className={`px-3 py-1.5 rounded-sm transition-colors ${active === key ? 'bg-ink-3 text-ember' : 'text-bone-dim hover:text-bone'}`}
          >
            {label}
          </Link>
        ))}
      </nav>
    </div>
  );
}
