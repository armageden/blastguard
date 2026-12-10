'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { backend, fmtMoney, fmtDate } from '@/lib/browser';
import { StatusChip, FlagBadge, Card, SectionLabel } from '@/components/ui';
import { ExternalLink, Link2, Hash } from 'lucide-react';
import { DemoNav } from '../page';

type Dispute = {
  id: string; title: string; status: string; claim_total: number; recovered_amount: number | null;
  supplier_name: string; created_at: string; share_token: string | null; response_count: number;
  responses: { actor: string; body: string; response_hash: string | null; created_at: string }[];
  flags: { id: string; flag_type: string; amount: number; summary: string }[];
};

export default function DemoDisputes() {
  const [disputes, setDisputes] = useState<Dispute[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    backend().rpc('demo_disputes').then(({ data }) => {
      setDisputes((data as Dispute[]) ?? []);
      setLoading(false);
    });
  }, []);

  return (
    <div className="max-w-6xl mx-auto px-6 py-8 w-full">
      <DemoNav active="disputes" />
      <div className="mt-6 mb-6">
        <h1 className="font-display text-3xl font-semibold text-bone">Disputes &amp; the zero-trust supplier portal</h1>
        <p className="text-bone-dim text-sm mt-1 max-w-2xl leading-relaxed">
          Each dispute bundles its flags into one evidence packet. Suppliers open a bare-token link — no account,
          no password — that can read exactly one dispute through a fixed-shape SQL window. Their responses are
          hash-chained: edit history and the chain breaks.
        </p>
      </div>

      {loading && <div className="font-mono text-sm text-bone-faint pulse-warn">loading disputes…</div>}

      <div className="space-y-5">
        {disputes.map((d) => (
          <Card key={d.id} className="overflow-hidden">
            <div className="p-5 flex flex-wrap items-start justify-between gap-4">
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2 flex-wrap mb-1.5">
                  <StatusChip status={d.status} />
                  <span className="font-mono text-[10px] text-bone-faint">{fmtDate(d.created_at)} · {d.supplier_name}</span>
                </div>
                <h2 className="font-display text-xl font-semibold text-bone">{d.title}</h2>
                <div className="flex flex-wrap gap-x-5 gap-y-1 mt-2 text-sm">
                  {d.flags.map((f) => (
                    <span key={f.id} className="inline-flex items-center gap-1.5 text-bone-dim">
                      <FlagBadge type={f.flag_type} />
                      <span className="font-mono text-[12px] text-ember">{fmtMoney(f.amount)}</span>
                    </span>
                  ))}
                </div>
              </div>
              <div className="text-right shrink-0">
                <div className="font-mono text-[9px] tracking-[0.2em] text-bone-faint">CLAIM</div>
                <div className="font-display text-3xl font-semibold text-ember">{fmtMoney(d.claim_total)}</div>
                {d.recovered_amount != null && (
                  <div className="font-mono text-[11px] text-sage mt-0.5">recovered in full</div>
                )}
              </div>
            </div>

            {/* hash-chained thread */}
            {d.responses.length > 0 && (
              <div className="border-t border-line px-5 py-4 bg-ink/40">
                <SectionLabel>Supplier thread — hash-chained</SectionLabel>
                <div className="space-y-3">
                  {d.responses.map((r, i) => (
                    <div key={i} className="flex gap-3">
                      <div className="shrink-0 mt-1">
                        <Hash size={13} className={r.actor === 'supplier' ? 'text-ember-hot' : 'text-bone-faint'} />
                      </div>
                      <div className="min-w-0">
                        <div className="flex items-baseline gap-2 flex-wrap">
                          <span className="font-mono text-[10px] uppercase tracking-[0.16em] text-bone-faint">{r.actor}</span>
                          {r.response_hash && <span className="font-mono text-[10px] text-sage/80">#{r.response_hash.slice(0, 12)}</span>}
                          <span className="font-mono text-[10px] text-bone-faint">{fmtDate(r.created_at)}</span>
                        </div>
                        <p className="text-sm text-bone-dim mt-0.5 leading-relaxed">{r.body}</p>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {d.share_token && (
              <div className="border-t border-line px-5 py-3 flex items-center justify-between gap-3 flex-wrap bg-ink-2/60">
                <span className="font-mono text-[11px] text-bone-faint inline-flex items-center gap-1.5">
                  <Link2 size={12} /> supplier portal — opens without any login, sees exactly this dispute
                </span>
                <Link
                  href={`/d/${d.share_token}`}
                  className="inline-flex items-center gap-1.5 font-mono text-[11px] text-ember hover:text-ember-hot transition-colors"
                >
                  open as the supplier <ExternalLink size={12} />
                </Link>
              </div>
            )}
          </Card>
        ))}
      </div>

      <div className="mt-6 font-mono text-[11px] text-bone-faint leading-relaxed border border-line rounded-md p-4 bg-ink-2/50">
        The supplier portal is the second half of the zero-trust story: the same database that walls tenants off
        from each other also walls the supplier into exactly one dispute. The share token is not a session — it is
        a capability scoped by SQL, revocable with one row update.
      </div>
    </div>
  );
}
