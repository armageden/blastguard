'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { backend, fmtMoney, fmtDate } from '@/lib/browser';
import { FlagBadge, Card, SectionLabel } from '@/components/ui';
import { Upload, ArrowRight, LogOut } from 'lucide-react';

type Invoice = {
  id: string; invoice_number: string | null; invoice_date: string | null; status: string;
  total: number | null; supplier_id: string | null;
};

type Flag = {
  id: string; flag_type: string; amount: number; status: string; invoice_id: string; evidence: any;
};

export default function AppDashboard() {
  const router = useRouter();
  const [user, setUser] = useState<any>(null);
  const [checking, setChecking] = useState(true);
  const [restaurantName, setRestaurantName] = useState('');
  const [invoices, setInvoices] = useState<Invoice[]>([]);
  const [flags, setFlags] = useState<Flag[]>([]);
  const [suppliers, setSuppliers] = useState<Map<string, string>>(new Map());

  useEffect(() => {
    (async () => {
      const { data } = await backend().auth.getSession();
      if (!data.session?.user) {
        router.replace('/sign-in');
        return;
      }
      setUser(data.session.user);

      // every query below executes as this user — RLS does the scoping,
      // there is no restaurant filter in any of it
      const [inv, fl, mem, sup] = await Promise.all([
        backend().from('invoices').select('id, invoice_number, invoice_date, status, total, supplier_id').order('created_at', { ascending: false }).limit(50),
        backend().from('flags').select('id, flag_type, amount, status, invoice_id, evidence').order('created_at', { ascending: false }).limit(50),
        backend().from('restaurant_members').select('restaurant_id').limit(1),
        backend().from('suppliers').select('id, name'),
      ]);
      setInvoices((inv.data as Invoice[]) ?? []);
      setFlags((fl.data as Flag[]) ?? []);
      setSuppliers(new Map(((sup.data as any[]) ?? []).map((s) => [s.id, s.name])));
      if (mem.data?.[0]?.restaurant_id) {
        const { data: r } = await backend().from('restaurants').select('name').eq('id', mem.data[0].restaurant_id).single();
        if (r) setRestaurantName(r.name);
      }
      setChecking(false);
    })();
  }, [router]);

  if (checking) {
    return (
      <div className="max-w-6xl mx-auto px-6 py-20 w-full">
        <div className="font-mono text-sm text-bone-faint pulse-warn">opening your ledger…</div>
      </div>
    );
  }

  const recoverable = flags.filter((f) => f.status === 'open' || f.status === 'disputed').reduce((a, f) => a + Number(f.amount), 0);
  const recovered = flags.filter((f) => f.status === 'recovered').reduce((a, f) => a + Number(f.amount), 0);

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

      <div className="grid grid-cols-2 lg:grid-cols-3 gap-4 mt-8">
        <Card className="p-5">
          <SectionLabel>Recoverable</SectionLabel>
          <div className="font-display text-4xl font-semibold text-ember">{fmtMoney(recoverable)}</div>
          <div className="text-bone-faint text-xs mt-1">{flags.length} flag{flags.length === 1 ? '' : 's'} open</div>
        </Card>
        <Card className="p-5">
          <SectionLabel>Recovered</SectionLabel>
          <div className="font-display text-4xl font-semibold text-sage">{fmtMoney(recovered)}</div>
          <div className="text-bone-faint text-xs mt-1">credit memos confirmed</div>
        </Card>
        <UploadCard />
      </div>

      {invoices.length === 0 && (
        <Card className="mt-6 p-8 text-center">
          <div className="font-display text-2xl font-semibold text-bone mb-2">Upload your first invoice</div>
          <p className="text-bone-dim text-sm max-w-md mx-auto leading-relaxed">
            A supplier invoice PDF or scan. Nova 2 Lite extracts every line, the reconciler checks it against your
            price history and contracts, and anything wrong becomes a flag with exact dollar evidence.
          </p>
          <p className="font-mono text-[11px] text-bone-faint mt-4">
            tip: before the first upload, add your catalog prices — reconciliation is only as sharp as your contract data.
          </p>
        </Card>
      )}

      {flags.length > 0 && (
        <Card className="mt-6 p-5">
          <SectionLabel>Open flags</SectionLabel>
          <div className="space-y-2">
            {flags.map((f) => (
              <div key={f.id} className="flex items-center justify-between gap-3">
                <div className="flex items-center gap-2 min-w-0">
                  <FlagBadge type={f.flag_type} />
                  <span className="text-sm text-bone-dim truncate">{f.evidence?.summary}</span>
                </div>
                <span className="font-mono text-ember text-sm shrink-0">{fmtMoney(f.amount)}</span>
              </div>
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
                  <td className="px-5 py-2.5 font-mono text-[13px] text-bone">{inv.invoice_number ?? '—'}</td>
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
    </div>
  );
}

function UploadCard() {
  const [state, setState] = useState<'idle' | 'busy' | 'done' | 'error'>('idle');
  const [message, setMessage] = useState('');
  const router = useRouter();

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
      await fetch(presign.url, { method: 'PUT', body: file, headers: { 'content-type': file.type } });
      setMessage('Nova 2 Lite is reading the invoice…');
      const result = await fetch('/api/invoices', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ key: presign.key, mime: file.type }),
      }).then((r) => r.json());
      if (!result.ok) throw new Error(result.message ?? result.error ?? 'analysis failed');
      setState('done');
      setMessage(`${result.flags} flag${result.flags === 1 ? '' : 's'} — ${fmtMoney(result.recoverable)} recoverable`);
      setTimeout(() => router.refresh(), 1200);
    } catch (err: any) {
      setState('error');
      setMessage(String(err?.message ?? err));
    }
  }

  return (
    <label className="cursor-pointer group">
      <Card className="p-5 h-full hover:border-ember/50 transition-colors">
        <Upload size={18} className="text-sage mb-2" strokeWidth={1.75} />
        <div className="font-display text-lg font-semibold text-bone">Audit an invoice</div>
        <div className="font-mono text-[11px] mt-2 inline-flex items-center gap-1">
          {state === 'idle' && <span className="text-ember">choose PDF / PNG / JPEG <ArrowRight size={12} /></span>}
          {state === 'busy' && <span className="pulse-warn text-bone-dim">{message}</span>}
          {state === 'done' && <span className="text-sage">{message}</span>}
          {state === 'error' && <span className="text-alarm">{message}</span>}
        </div>
      </Card>
      <input type="file" accept="application/pdf,image/png,image/jpeg" className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) run(f);
          e.target.value = '';
        }} />
    </label>
  );
}
