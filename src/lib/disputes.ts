'use client';

// Turns one open flag into a dispute plus a supplier share link, entirely
// through the signed-in user's own RLS-scoped client. The dispute row and the
// flag update go straight to Postgres as the user (no service-role endpoint
// reads user data); only minting the share token — which share_links never
// grants to anyone — goes through /api/disputes/share, which re-verifies
// ownership under that same user's JWT first.

import { backend } from '@/lib/browser';

export type DisputableFlag = {
  id: string;
  flag_type: string;
  amount: number;
  invoice_id: string;
  restaurant_id: string;
  status: string;
  evidence?: { summary?: string } | null;
};

export type ShareResult = { disputeId: string; token: string; path: string };

function label(flagType: string): string {
  return flagType.replace(/_/g, ' ');
}

export async function createAndShareDispute(args: {
  flag: DisputableFlag;
  supplierId?: string | null;
  title?: string;
  supplierMessage?: string;
}): Promise<ShareResult> {
  const { flag, supplierId = null } = args;
  const summary = flag.evidence?.summary ?? label(flag.flag_type);
  const title = (args.title ?? `${label(flag.flag_type)} — ${summary}`).slice(0, 180);
  const supplierMessage =
    args.supplierMessage ??
    `BlastGuard flagged ${label(flag.flag_type)} on this invoice: ${summary}. Claim total $${Number(flag.amount).toFixed(2)}. Please review and respond with a credit memo reference or a counter.`;

  const { data: dispute, error: disputeErr } = await backend()
    .from('disputes')
    .insert({
      restaurant_id: flag.restaurant_id,
      supplier_id: supplierId,
      title,
      status: 'draft',
      claim_total: flag.amount,
      supplier_message: supplierMessage,
    })
    .select('id')
    .single();
  if (disputeErr || !dispute) throw new Error(disputeErr?.message ?? 'could not create dispute');

  const { error: flagErr } = await backend()
    .from('flags')
    .update({ dispute_id: dispute.id, status: 'disputed' })
    .eq('id', flag.id);
  if (flagErr) throw new Error(flagErr.message);

  const res = await fetch('/api/disputes/share', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ disputeId: dispute.id }),
  }).then((r) => r.json());
  if (res.error) throw new Error(res.error);

  return { disputeId: dispute.id, token: res.token, path: res.path };
}
