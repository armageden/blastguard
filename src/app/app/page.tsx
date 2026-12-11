'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { backend, fmtMoney, fmtDate } from '@/lib/browser';
import { FlagBadge, Card, SectionLabel } from '@/components/ui';
import { AppCatalog } from '@/components/app-catalog';
import { AppDisputes } from '@/components/app-disputes';
import { createAndShareDispute } from '@/lib/disputes';
import { Upload, ArrowRight, LogOut, Link2, Copy, Loader2, Sparkles } from 'lucide-react';

type Tab = 'ledger' | 'catalog' | 'disputes';

type Invoice = {
  id: string; invoice_number: string | null; invoice_date: string | null; status: string;
  total: number | null; supplier_id: string | null;
};

type Flag = {
  id: string; flag_type: string; amount: number; status: string; invoice_id: string;
  restaurant_id: string; evidence: Evidence;
};

type Evidence = { summary?: string; [key: string]: unknown };
type SessionUser = { id?: string; email?: string; name?: string };

const SAMPLE_INVOICES = [
  { href: '/sample-invoices/sy12100.pdf', label: 'sy12100.pdf' },
  { href: '/sample-invoices/gf2401.pdf', label: 'gf2401.pdf' },
];

export default function AppDashboard() {
  const router = useRouter();
  const [user, setUser] = useState<SessionUser | null>(null);
  const [checking, setChecking] = useState(true);
  const [restaurantId, setRestaurantId] = useState('');
  const [restaurantName, setRestaurantName] = useState('');
  const [invoices, setInvoices] = useState<Invoice[]>([]);
  const [flags, setFlags] = useState<Flag[]>([]);
  const [suppliers, setSuppliers] = useState<Map<string, string>>(new Map());
  const [tab, setTab] = useState<Tab>('ledger');
  const [sharePaths, setSharePaths] = useState<Record<string, string>>({});
  const [disputingFlagId, setDisputingFlagId] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const load = useCallback(async () => {
    const [inv, fl, mem, sup] = await Promise.all([
      backend().from('invoices').select('id, invoice_number, invoice_date, status, total, supplier_id').order('created_at', { ascending: false }).limit(50),
      backend().from('flags').select('id, flag_type, amount, status, invoice_id, restaurant_id, evidence').order('created_at', { ascending: false }).limit(50),
      backend().from('restaurant_members').select('restaurant_id').limit(1),
      backend().from('suppliers').select('id, name'),
    ]);
    setInvoices((inv.data as Invoice[] | null) ?? []);
    setFlags((fl.data as Flag[] | null) ?? []);
    setSuppliers(new Map(((sup.data as { id: string; name: string }[] | null) ?? []).map((s) => [s.id, s.name])));
    const id = (mem.data as { restaurant_id: string }[] | null)?.[0]?.restaurant_id;
    if (id) {
      setRestaurantId(id);
      const { data: r } = await backend().from('restaurants').select('name').eq('id', id).single();
      if (r) setRestaurantName((r as { name: string }).name);
    }
  }, []);

  useEffect(() => {
    (async () => {
      const { data } = await backend().auth.getSession();
      if (!data.session?.user) {
        router.replace('/sign-in');
        return;
      }
      setUser(data.session.user);
      await load();
      setChecking(false);
    })();
  }, [router, load]);

  async function disputeFlag(flag: Flag) {
    setDisputingFlagId(flag.id);
    setNotice(null);
    try {
      const supplierId = invoices.find((i) => i.id === flag.invoice_id)?.supplier_id ?? null;
      const res = await createAndShareDispute({
        flag: {
          id: flag.id, flag_type: flag.flag_type, amount: flag.amount, status: flag.status,
          evidence: flag.evidence, invoice_id: flag.invoice_id, restaurant_id: flag.restaurant_id,
        },
        supplierId,
      });
      setSharePaths((prev) => ({ ...prev, [flag.id]: res.path }));
      setFlags((prev) => prev.map((f) => (f.id === flag.id ? { ...f, status: 'disputed' } : f)));
    } catch (err) {
      setNotice(String((err as Error)?.message ?? err));
    } finally {
      setDisputingFlagId(null);
    }
  }

  if (checking) {
    return (
      <div className="max-w-6xl mx-auto px-6 py-20 w-full">
        <div className="font-mono text-sm text-bone-faint pulse-warn">opening your ledger…</div>
      </div>
    );
  }

  const recoverable = flags.filter((f) => f.status === 'open' || f.status === 'disputed').reduce((a, f) => a + Number(f.amount), 0);
  const recovered = flags.filter((f) => f.status === 'recovered').reduce((a, f) => a + Number(f.amount), 0);
  const openFlags = flags.filter((f) => f.status === 'open');
  const visibleOpenFlags = flags.filter((f) => f.status === 'open' || Boolean(sharePaths[f.id]));

  const tabs: { key: Tab; label: string }[] = [
    { key: 'ledger', label: 'Ledger' },
    { key: 'catalog', label: 'Contract catalog' },
    { key: 'disputes', label: 'Disputes' },
  ];

  return (
    <div className="max-w-6xl mx-auto px-6 py-8 w-full">
      <div className="flex items-center justify-between border-b border-line pb-4 flex-wrap gap-3">
        <div className="flex items-baseline gap-4">
          <Link href="/" className="font-display text-xl font-semibold text-bone">BlastGuard</Link>
          <span className="font-mono text-[10px] text-sage tracking-[0.2em] border border-sage/40 px-1.5 py-0.5 rounded-sm uppercase">{restaurantName || 'your restaurant'}</span>
        </div>
        <div className="flex items-center gap-3">
          <Link href="/app/copilot" className="font-mono text-[11px] text-bone-dim hover:text-ember transition-colors">copilot</Link>
          <span className="font-mono text-[11px] text-bone-faint">{user?.email}</span>
          <button
            onClick={async () => {
              await backend().auth.signOut();
              router.push('/');
              router.refresh();
            }}
            className="inline-flex items-center gap-1 font-mono text-[11px] text-bone-faint hover:text-alarm transition-colors"
          >
            <LogOut size={12} /> sign out
          </button>
        </div>
      </div>

      <nav className="flex items-center gap-1 font-mono text-[11px] mt-5">
        {tabs.map((t) => (
          <button
            key={t.key}
            onClick={() => setTab(t.key)}
            className={`px-3 py-1.5 rounded-sm transition-colors ${tab === t.key ? 'bg-ink-3 text-ember' : 'text-bone-dim hover:text-bone'}`}
          >
            {t.label}
          </button>
        ))}
      </nav>

      {notice && (
        <div className="mt-4 border border-alarm/50 text-alarm font-mono text-[11px] rounded-sm px-3 py-2">dispute failed — {notice}</div>
      )}

      {tab === 'ledger' && (
        <>
          <div className="grid grid-cols-2 lg:grid-cols-3 gap-4 mt-6">
            <Card className="p-5">
              <SectionLabel>Recoverable</SectionLabel>
              <div className="font-display text-4xl font-semibold text-ember">{fmtMoney(recoverable)}</div>
              <div className="text-bone-faint text-xs mt-1">{openFlags.length} open flag{openFlags.length === 1 ? '' : 's'}</div>
            </Card>
            <Card className="p-5">
              <SectionLabel>Recovered</SectionLabel>
              <div className="font-display text-4xl font-semibold text-sage">{fmtMoney(recovered)}</div>
              <div className="text-bone-faint text-xs mt-1">credit memos confirmed</div>
            </Card>
            <UploadCard onUploaded={async () => { await load(); }} />
          </div>

          {invoices.length === 0 && (
            <Card className="mt-6 p-8 text-center">
              <div className="font-display text-2xl font-semibold text-bone mb-2">Upload your first invoice</div>
              <p className="text-bone-dim text-sm max-w-md mx-auto leading-relaxed">
                A supplier invoice PDF or scan. Nova 2 Lite extracts every line, the reconciler checks it against your
                price history and contracts, and anything wrong becomes a flag with exact dollar evidence.
              </p>
              <div className="mt-4 flex items-center justify-center gap-3 flex-wrap">
                <button
                  type="button"
                  onClick={() => setTab('catalog')}
                  className="inline-flex items-center gap-1.5 border border-line text-bone-dim hover:text-bone hover:border-bone-dim font-mono text-[11px] px-3 py-1.5 rounded-sm transition-colors"
                >
                  <Sparkles size={12} /> add contract prices first
                </button>
                {SAMPLE_INVOICES.map((s) => (
                  <a key={s.href} href={s.href} download className="font-mono text-[11px] text-ember hover:text-ember-hot">
                    download {s.label}
                  </a>
                ))}
              </div>
              <p className="font-mono text-[11px] text-bone-faint mt-4">
                reconciliation is only as sharp as your contract data — add a few prices, then upload a sample.
              </p>
            </Card>
          )}

          {visibleOpenFlags.length > 0 && (
            <Card className="mt-6 p-5">
              <SectionLabel>Open flags</SectionLabel>
              <div className="space-y-2">
                {visibleOpenFlags.map((f) => (
                  <LedgerFlagRow
                    key={f.id}
                    flag={f}
                    sharePath={sharePaths[f.id]}
                    busy={disputingFlagId === f.id}
                    onDispute={() => disputeFlag(f)}
                  />
                ))}
              </div>
            </Card>
          )}

          {invoices.length > 0 && (
            <Card className="mt-6 overflow-hidden">
              <div className="px-5 pt-4 pb-3"><SectionLabel>Invoices</SectionLabel></div>
              <table className="w-full text-sm">
                <thead>
                  <tr className="font-mono text-[10px] tracking-[0.16em] text-bone-faint uppercase border-y border-line">
                    <th className="text-left font-normal px-5 py-2">Invoice</th>
                    <th className="text-left font-normal px-3 py-2">Supplier</th>
                    <th className="text-left font-normal px-3 py-2">Date</th>
                    <th className="text-left font-normal px-3 py-2">Status</th>
                    <th className="text-right font-normal px-5 py-2">Total</th>
                  </tr>
                </thead>
                <tbody>
                  {invoices.map((inv) => (
                    <tr key={inv.id} className="border-b border-line/50 last:border-0">
                      <td className="px-5 py-2.5 font-mono text-[13px]">
                        <Link href={`/app/invoices/${inv.id}`} className="text-ember hover:text-ember-hot transition-colors">
                          {inv.invoice_number ?? 'Untitled invoice'}
                        </Link>
                      </td>
                      <td className="px-3 py-2.5 text-bone-dim">{inv.supplier_id ? suppliers.get(inv.supplier_id) ?? '—' : '—'}</td>
                      <td className="px-3 py-2.5 text-bone-dim font-mono text-[12px]">{fmtDate(inv.invoice_date)}</td>
                      <td className="px-3 py-2.5 font-mono text-[11px] text-bone-faint uppercase">{inv.status}</td>
                      <td className="px-5 py-2.5 text-right font-mono text-[13px] text-bone-dim">{fmtMoney(inv.total)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </Card>
          )}

          <div className="mt-6 font-mono text-[11px] text-bone-faint leading-relaxed border border-line rounded-md p-4 bg-ink-2/50">
            Everything on this page was read by your browser as <span className="text-bone-dim">you</span> — no restaurant filter anywhere in
            the queries, because Postgres row-level security already decided which rows exist for you. The copilot is
            bound by the same walls: <Link href="/app/copilot" className="text-ember">open it and try to break them</Link>.
          </div>
        </>
      )}

      {tab === 'catalog' && <AppCatalog restaurantId={restaurantId} />}
      {tab === 'disputes' && <AppDisputes restaurantId={restaurantId} />}
    </div>
  );
}

function LedgerFlagRow({
  flag,
  sharePath,
  busy,
  onDispute,
}: {
  flag: Flag;
  sharePath?: string;
  busy: boolean;
  onDispute: () => void;
}) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="flex items-center justify-between gap-3">
      <div className="flex items-center gap-2 min-w-0">
        <FlagBadge type={flag.flag_type} />
        <span className="text-sm text-bone-dim truncate">{flag.evidence?.summary}</span>
      </div>
      <div className="flex items-center gap-3 shrink-0">
        <span className="font-mono text-ember text-sm">{fmtMoney(flag.amount)}</span>
        {sharePath ? (
          <>
            <Link href={sharePath} className="inline-flex items-center gap-1 font-mono text-[10px] text-ember hover:text-ember-hot">
              <Link2 size={11} /> /d link
            </Link>
            <button
              type="button"
              onClick={async () => {
                const full = typeof window === 'undefined' ? sharePath : `${window.location.origin}${sharePath}`;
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
              <Copy size={10} /> {copied ? 'copied' : 'copy'}
            </button>
          </>
        ) : (
          <button
            type="button"
            onClick={onDispute}
            disabled={busy}
            className="inline-flex items-center gap-1 font-mono text-[10px] text-bone-faint hover:text-ember transition-colors disabled:opacity-40"
          >
            {busy ? <Loader2 size={11} className="animate-spin" /> : <Link2 size={11} />} dispute
          </button>
        )}
      </div>
    </div>
  );
}

function UploadCard({ onUploaded }: { onUploaded: (invoiceId: string) => void | Promise<void> }) {
  const [state, setState] = useState<'idle' | 'busy' | 'done' | 'error'>('idle');
  const [message, setMessage] = useState('');
  const [uploadedId, setUploadedId] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  async function run(file: File) {
    setState('busy');
    setMessage('uploading straight to S3…');
    setUploadedId(null);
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
      setState('done');
      setMessage(`${result.flags} flag${result.flags === 1 ? '' : 's'} — ${fmtMoney(result.recoverable)} recoverable`);
      if (result.invoiceId) setUploadedId(result.invoiceId);
      await onUploaded(result.invoiceId);
    } catch (err) {
      setState('error');
      setMessage(String((err as Error)?.message ?? err));
    }
  }

  return (
    <Card className="p-5 h-full flex flex-col">
      <Upload size={18} className="text-sage mb-2" strokeWidth={1.75} />
      <div className="font-display text-lg font-semibold text-bone">Audit an invoice</div>
      <div className="font-mono text-[11px] mt-2 flex-1">
        {state === 'idle' && <span className="text-ember">choose PDF / PNG / JPEG</span>}
        {state === 'busy' && <span className="pulse-warn text-bone-dim">{message}</span>}
        {state === 'done' && <span className="text-sage">{message}</span>}
        {state === 'error' && <span className="text-alarm">{message}</span>}
      </div>

      {uploadedId && (
        <Link href={`/app/invoices/${uploadedId}`} className="mt-2 inline-flex items-center gap-1 font-mono text-[11px] text-ember hover:text-ember-hot">
          open invoice <ArrowRight size={12} />
        </Link>
      )}

      <button
        type="button"
        onClick={() => inputRef.current?.click()}
        disabled={state === 'busy'}
        className="mt-3 inline-flex items-center justify-center gap-1.5 border border-line text-bone-dim hover:text-bone hover:border-bone-dim font-mono text-[11px] px-3 py-1.5 rounded-sm transition-colors disabled:opacity-40"
      >
        <Upload size={12} /> {state === 'busy' ? 'working…' : 'choose a file'}
      </button>
      <input
        ref={inputRef}
        type="file"
        accept="application/pdf,image/png,image/jpeg"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) run(f);
          e.target.value = '';
        }}
      />

      <div className="mt-3 pt-3 border-t border-line font-mono text-[10px] text-bone-faint leading-relaxed">
        no invoice handy? try a sample:{' '}
        {SAMPLE_INVOICES.map((s, i) => (
          <span key={s.href}>
            {i > 0 && ' · '}
            <a href={s.href} download className="text-ember hover:text-ember-hot">{s.label}</a>
          </span>
        ))}
      </div>
    </Card>
  );
}
