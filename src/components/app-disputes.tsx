'use client';

// Disputes view for /app. Reads disputes, their active share links, the linked
// flags and the hash-chained response thread straight through the signed-in
// user's own client (RLS-scoped). Posting a reply is a plain INSERT into
// dispute_responses as 'restaurant' — migration 12's BEFORE INSERT trigger
// computes the chained SHA-256 response_hash server-side, so the thread is
// tamper-evident without the browser ever touching a crypto library.

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { backend, fmtMoney, fmtDate } from '@/lib/browser';
import { Card, FlagBadge, SectionLabel, StatusChip } from '@/components/ui';
import { Hash, SendHorizonal, Link2, Copy, Loader2 } from 'lucide-react';

type Dispute = {
  id: string; title: string; status: string; claim_total: number;
  recovered_amount: number | null; supplier_id: string | null;
  supplier_message: string | null; created_at: string;
};
type Supplier = { id: string; name: string };
type ShareLink = { dispute_id: string; token: string; revoked_at: string | null; expires_at: string };
type Response = { dispute_id: string; actor: string; body: string; response_hash: string | null; created_at: string };
type DisputeFlag = { dispute_id: string | null; flag_type: string; amount: number; evidence: { summary?: string } | null };

function activeLink(link: ShareLink): boolean {
  return !link.revoked_at && new Date(link.expires_at).getTime() > Date.now();
}

export function AppDisputes({ restaurantId }: { restaurantId: string }) {
  const [disputes, setDisputes] = useState<Dispute[]>([]);
  const [suppliers, setSuppliers] = useState<Map<string, string>>(new Map());
  const [links, setLinks] = useState<ShareLink[]>([]);
  const [responses, setResponses] = useState<Response[]>([]);
  const [flags, setFlags] = useState<DisputeFlag[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [draft, setDraft] = useState<Record<string, string>>({});
  const [posting, setPosting] = useState<string | null>(null);

  const load = useCallback(async () => {
    const [dRes, supRes, lRes, rRes, fRes] = await Promise.all([
      backend().from('disputes').select('id, title, status, claim_total, recovered_amount, supplier_id, supplier_message, created_at').order('created_at', { ascending: false }),
      backend().from('suppliers').select('id, name'),
      backend().from('share_links').select('dispute_id, token, revoked_at, expires_at'),
      backend().from('dispute_responses').select('dispute_id, actor, body, response_hash, created_at').order('created_at'),
      backend().from('flags').select('dispute_id, flag_type, amount, evidence').not('dispute_id', 'is', null),
    ]);
    const sup = (supRes.data as Supplier[] | null) ?? [];
    setSuppliers(new Map(sup.map((s) => [s.id, s.name])));
    setDisputes((dRes.data as Dispute[] | null) ?? []);
    setLinks((lRes.data as ShareLink[] | null) ?? []);
    setResponses((rRes.data as Response[] | null) ?? []);
    setFlags((fRes.data as DisputeFlag[] | null) ?? []);
    setLoading(false);
  }, []);

  useEffect(() => {
    (async () => {
      await load();
    })();
  }, [load]);

  async function postReply(disputeId: string) {
    const body = (draft[disputeId] ?? '').trim();
    if (body.length < 2) return;
    setPosting(disputeId);
    setError(null);
    try {
      const { error: iErr } = await backend()
        .from('dispute_responses')
        .insert({ dispute_id: disputeId, restaurant_id: restaurantId, actor: 'restaurant', body });
      if (iErr) throw new Error(iErr.message);
      setDraft((d) => ({ ...d, [disputeId]: '' }));
      await load();
    } catch (err) {
      setError(String((err as Error)?.message ?? err));
    } finally {
      setPosting(null);
    }
  }

  if (loading) return <div className="font-mono text-sm text-bone-faint pulse-warn mt-6">reading disputes…</div>;

  return (
    <div className="mt-6 space-y-5">
      {error && <div className="border border-alarm/50 text-alarm font-mono text-[11px] rounded-sm px-3 py-2">{error}</div>}

      {disputes.length === 0 && (
        <Card className="p-8 text-center">
          <div className="font-display text-2xl font-semibold text-bone mb-2">No disputes yet</div>
          <p className="text-bone-dim text-sm max-w-md mx-auto leading-relaxed">
            Open a flagged invoice and press <span className="text-ember font-mono text-[12px]">dispute this flag</span> on any
            open flag — BlastGuard writes the dispute and mints a no-login supplier portal link you can send.
          </p>
        </Card>
      )}

      {disputes.map((d) => {
        const link = links.find((l) => l.dispute_id === d.id && activeLink(l)) ?? null;
        const thread = responses.filter((r) => r.dispute_id === d.id);
        const linked = flags.filter((f) => f.dispute_id === d.id);
        return (
          <Card key={d.id} className="p-5">
            <div className="flex items-start justify-between gap-4 flex-wrap">
              <div className="min-w-0">
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="font-display text-lg font-semibold text-bone">{d.title}</span>
                  <StatusChip status={d.status} />
                </div>
                <div className="font-mono text-[11px] text-bone-faint mt-1">
                  {d.supplier_id ? suppliers.get(d.supplier_id) ?? 'supplier' : 'no supplier'} · opened {fmtDate(d.created_at)}
                </div>
              </div>
              <div className="text-right">
                <div className="font-mono text-[9px] tracking-[0.2em] text-bone-faint">CLAIM TOTAL</div>
                <div className="font-display text-2xl font-semibold text-ember">{fmtMoney(d.claim_total)}</div>
              </div>
            </div>

            {linked.length > 0 && (
              <div className="mt-3 space-y-1.5">
                {linked.map((f, i) => (
                  <div key={i} className="flex items-center justify-between gap-3">
                    <div className="flex items-center gap-2 min-w-0">
                      <FlagBadge type={f.flag_type} />
                      <span className="text-xs text-bone-dim truncate">{f.evidence?.summary}</span>
                    </div>
                    <span className="font-mono text-[13px] text-ember shrink-0">{fmtMoney(f.amount)}</span>
                  </div>
                ))}
              </div>
            )}

            {link ? (
              <div className="mt-4 pt-3 border-t border-line flex items-center gap-3 flex-wrap">
                <span className="font-mono text-[10px] tracking-[0.16em] text-bone-faint uppercase">Supplier portal</span>
                <Link href={`/d/${link.token}`} className="inline-flex items-center gap-1 font-mono text-[11px] text-ember hover:text-ember-hot">
                  <Link2 size={12} /> open as supplier
                </Link>
                <CopyLinkButton path={`/d/${link.token}`} />
              </div>
            ) : (
              <div className="mt-4 pt-3 border-t border-line font-mono text-[11px] text-bone-faint">
                no active supplier link — it may have expired or been revoked
              </div>
            )}

            <div className="mt-4 pt-3 border-t border-line">
              <SectionLabel>Hash-chained thread</SectionLabel>
              {thread.length === 0 && <p className="text-sm text-bone-faint">No responses yet.</p>}
              <div className="space-y-3">
                {thread.map((r, i) => (
                  <div key={i} className="flex gap-3">
                    <Hash size={13} className={`shrink-0 mt-1 ${r.actor === 'supplier' ? 'text-ember-hot' : 'text-bone-faint'}`} />
                    <div className="min-w-0">
                      <div className="font-mono text-[10px] uppercase tracking-[0.16em] text-bone-faint">
                        {r.actor === 'supplier' ? 'supplier' : 'restaurant'} · {fmtDate(r.created_at)}
                        {r.response_hash ? <span className="text-sage/80 normal-case tracking-normal"> · #{r.response_hash.slice(0, 12)}</span> : null}
                      </div>
                      <p className="text-sm text-bone-dim mt-0.5 leading-relaxed">{r.body}</p>
                    </div>
                  </div>
                ))}
              </div>

              <div className="mt-4 flex gap-2 items-start">
                <textarea
                  value={draft[d.id] ?? ''}
                  onChange={(e) => setDraft((prev) => ({ ...prev, [d.id]: e.target.value }))}
                  rows={2}
                  placeholder="Reply to the supplier — the hash chain links this to the previous message."
                  className="flex-1 bg-ink border border-line rounded-sm px-3 py-2 text-sm text-bone placeholder:text-bone-faint focus:outline-none focus:border-ember/60 resize-y"
                />
                <button
                  type="button"
                  onClick={() => postReply(d.id)}
                  disabled={posting === d.id || (draft[d.id] ?? '').trim().length < 2}
                  className="inline-flex items-center gap-2 bg-ember text-ink font-medium px-4 py-2 rounded-sm hover:bg-ember-hot transition-colors disabled:opacity-40 text-sm shrink-0"
                >
                  {posting === d.id ? <Loader2 size={14} className="animate-spin" /> : <SendHorizonal size={14} />} reply
                </button>
              </div>
            </div>
          </Card>
        );
      })}
    </div>
  );
}

function CopyLinkButton({ path }: { path: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      onClick={async () => {
        const full = typeof window === 'undefined' ? path : `${window.location.origin}${path}`;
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
  );
}
