'use client';


import { useEffect, useState } from 'react';
import { useParams } from 'next/navigation';
import Link from 'next/link';
import { backend, fmtMoney, fmtDate } from '@/lib/browser';
import { FlagBadge, StatusChip, Card, SectionLabel } from '@/components/ui';
import { ShieldCheck, SendHorizonal, Hash } from 'lucide-react';

type PortalResponse = { actor: string; body: string; created_at: string; response_hash?: string | null };

type Portal = {
  valid: boolean;
  reason?: string;
  expires_at?: string;
  supplier?: { name: string };
  restaurant?: { name: string };
  dispute?: { id: string; title: string; status: string; claim_total: number; supplier_message: string; created_at: string };
  flags?: { id: string; flag_type: string; amount: number; summary: string; evidence: unknown }[];
  responses?: PortalResponse[];
};

async function fetchPortal(token: string): Promise<Portal> {
  const { data, error } = await backend().rpc('supplier_portal', { p_token: token });
  if (error) throw new Error(error.message);
  return data as Portal;
}

export function SupplierPortal() {
  const params = useParams<{ token: string }>();
  const [portal, setPortal] = useState<Portal | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [draft, setDraft] = useState('');
  const [sendState, setSendState] = useState<'idle' | 'busy' | 'sent' | 'error'>('idle');

  async function reload() {
    try {
      const p = await fetchPortal(params.token);
      setPortal(p);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const p = await fetchPortal(params.token);
        if (!cancelled) {
          setPortal(p);
          setError(null);
        }
      } catch (err) {
        if (!cancelled) setError(err instanceof Error ? err.message : String(err));
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [params.token]);

  async function respond() {
    if (!draft.trim() || sendState === 'busy') return;
    setSendState('busy');
    try {
      const res = await fetch(`/api/portal/${params.token}/respond`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ body: draft }),
      }).then((r) => r.json());
      if (res.error) throw new Error(res.error);
      setDraft('');
      setSendState('sent');
      await reload();
    } catch {
      setSendState('error');
    }
  }

  if (error) return <Shell><div className="text-alarm font-mono text-sm">{error}</div></Shell>;
  if (!portal) return <Shell><div className="font-mono text-sm text-bone-faint pulse-warn">verifying token…</div></Shell>;

  if (!portal.valid) {
    return (
      <Shell>
        <Card className="p-8 text-center">
          <div className="font-display text-2xl font-semibold text-bone mb-2">This link is no longer valid</div>
          <p className="text-bone-dim text-sm">
            {portal.reason === 'expired' && 'It expired. Ask the restaurant to share a fresh one.'}
            {portal.reason === 'revoked' && 'It was revoked by the restaurant.'}
            {portal.reason === 'not_found' && 'No dispute exists for this token. Check the link you were sent.'}
          </p>
        </Card>
      </Shell>
    );
  }

  const d = portal.dispute!;

  return (
    <Shell>
      <div className="flex items-start justify-between flex-wrap gap-3 mb-6">
        <div>
          <div className="font-mono text-[10px] tracking-[0.2em] text-ember mb-2">SECURE SUPPLIER PORTAL — NO LOGIN REQUIRED</div>
          <h1 className="font-display text-3xl font-semibold text-bone">{d.title}</h1>
          <div className="font-mono text-[11px] text-bone-faint mt-1">
            {portal.restaurant?.name} → {portal.supplier?.name} · opened {fmtDate(d.created_at)} · link expires {fmtDate(portal.expires_at)}
          </div>
        </div>
        <div className="text-right">
          <div className="font-mono text-[9px] tracking-[0.2em] text-bone-faint">DISPUTED AMOUNT</div>
          <div className="font-display text-4xl font-semibold text-ember">{fmtMoney(d.claim_total)}</div>
          <StatusChip status={d.status} />
        </div>
      </div>

      {d.supplier_message && (
        <Card className="p-5 mb-5 border-ember/30">
          <SectionLabel>Message from {portal.restaurant?.name}</SectionLabel>
          <p className="text-bone leading-relaxed text-[15px]">{d.supplier_message}</p>
        </Card>
      )}

      <Card className="mb-5 overflow-hidden">
        <div className="px-5 pt-4 pb-3"><SectionLabel>The evidence — every line independently verifiable</SectionLabel></div>
        <div className="divide-y divide-line/60">
          {(portal.flags ?? []).map((f) => (
            <div key={f.id} className="px-5 py-3.5 flex items-start justify-between gap-4">
              <div className="min-w-0">
                <FlagBadge type={f.flag_type} />
                <p className="text-sm text-bone-dim mt-1.5 leading-relaxed">{f.summary}</p>
              </div>
              <span className="font-mono text-ember font-semibold shrink-0">{fmtMoney(f.amount)}</span>
            </div>
          ))}
        </div>
      </Card>

      {/* thread */}
      <Card className="mb-5 p-5">
        <SectionLabel>Dispute thread</SectionLabel>
        {(portal.responses ?? []).length === 0 && (
          <p className="text-sm text-bone-faint">No responses yet. Your reply below is written into a hash-chained ledger — tamper-evident on both sides.</p>
        )}
        <div className="space-y-3">
          {(portal.responses ?? []).map((r, i) => (
            <div key={i} className="flex gap-3">
              <Hash size={13} className={`shrink-0 mt-1 ${r.actor === 'supplier' ? 'text-ember-hot' : 'text-bone-faint'}`} />
              <div>
                <div className="font-mono text-[10px] uppercase tracking-[0.16em] text-bone-faint">
                  {r.actor === 'supplier' ? `${portal.supplier?.name} (you)` : portal.restaurant?.name} · {fmtDate(r.created_at)}
                  {r.response_hash ? <span className="text-sage/80 normal-case tracking-normal"> · #{r.response_hash.slice(0, 12)}</span> : null}
                </div>
                <p className="text-sm text-bone-dim mt-0.5 leading-relaxed">{r.body}</p>
              </div>
            </div>
          ))}
        </div>

        <div className="mt-4 pt-4 border-t border-line">
          <textarea
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            rows={3}
            placeholder="Respond to this dispute — confirm, counter, or issue a credit memo reference…"
            className="w-full bg-ink border border-line rounded-sm px-3 py-2.5 text-sm text-bone placeholder:text-bone-faint focus:outline-none focus:border-ember/60 resize-y"
          />
          <div className="flex items-center justify-between mt-2">
            <span className="font-mono text-[10px] text-bone-faint">
              your response is hashed over the previous one — the thread cannot be rewritten by either side
            </span>
            <button
              onClick={respond}
              disabled={!draft.trim() || sendState === 'busy'}
              className="inline-flex items-center gap-2 bg-ember text-ink font-medium px-4 py-2 rounded-sm hover:bg-ember-hot transition-colors disabled:opacity-40 text-sm"
            >
              <SendHorizonal size={14} /> {sendState === 'busy' ? 'writing…' : 'respond'}
            </button>
          </div>
        </div>
      </Card>

      <div className="font-mono text-[11px] text-bone-faint leading-relaxed border border-line rounded-md p-4 bg-ink-2/50 flex gap-3">
        <ShieldCheck size={16} className="text-sage shrink-0 mt-0.5" />
        <span>
          You are reading this through a single fixed-shape SQL window that can only ever return this one dispute.
          There is no login to phish and no session to hijack — the token in the URL is a capability, and revoking
          it is one database row. Powered by BlastGuard on AWS Amplify Postgres row-level security.
        </span>
      </div>
    </Shell>
  );
}

function Shell({ children }: { children: React.ReactNode }) {
  return (
    <main className="flex-1">
      <header className="border-b border-line">
        <div className="max-w-4xl mx-auto px-6 h-14 flex items-center justify-between">
          <Link href="/" className="font-display text-xl font-semibold text-bone">BlastGuard</Link>
          <span className="font-mono text-[10px] text-bone-faint tracking-[0.2em]">SUPPLIER PORTAL</span>
        </div>
      </header>
      <div className="max-w-4xl mx-auto px-6 py-8">{children}</div>
    </main>
  );
}
