import { resolveActor, userClient, serviceClient } from '@/lib/server/amplify';
import { audit } from '@/lib/server/audit';

/**
 * Create the supplier-facing share link for a dispute. The link is a bare
 * UUID token — no login, no account — and the ONLY thing it can ever open is
 * the supplier_portal SECURITY DEFINER window, scoped to this one dispute.
 * share_links itself has no INSERT grant for anyone, which is why this goes
 * through the service role after verifying the caller owns the dispute
 * through their own RLS-scoped client.
 */
export async function POST(request: Request) {
  const actor = await resolveActor(request);
  if (actor.kind !== 'user') {
    return Response.json({ error: 'sign in to share a dispute' }, { status: 401 });
  }
  const { disputeId } = await request.json().catch(() => ({}));
  if (!disputeId) return Response.json({ error: 'disputeId required' }, { status: 400 });

  // prove ownership through the user's own RLS first — if they can't see the
  // dispute as themselves, nothing here may proceed
  const userDb = userClient(actor.jwt);
  const { data: dispute, error } = await userDb
    .from('disputes')
    .select('id, restaurant_id, status')
    .eq('id', disputeId)
    .single();
  if (error || !dispute) {
    return Response.json({ error: 'dispute not found' }, { status: 404 });
  }

  const svc = serviceClient();
  const { data: existing } = await svc
    .from('share_links')
    .select('token')
    .eq('dispute_id', disputeId)
    .is('revoked_at', null)
    .gt('expires_at', new Date().toISOString())
    .order('created_at', { ascending: false })
    .limit(1);

  let token = existing?.[0]?.token;
  if (!token) {
    const { data: link, error: linkErr } = await svc
      .from('share_links')
      .insert({ dispute_id: disputeId, restaurant_id: dispute.restaurant_id, created_by: actor.userId })
      .select('token')
      .single();
    if (linkErr || !link) {
      return Response.json({ error: linkErr?.message ?? 'could not create share link' }, { status: 500 });
    }
    token = link.token;
  }

  if (dispute.status === 'draft') {
    await svc.from('disputes').update({ status: 'sent', updated_at: new Date().toISOString() }).eq('id', disputeId);
  }

  await audit(dispute.restaurant_id, 'user', 'dispute_shared', { token_created: !existing?.length }, { type: 'dispute', id: disputeId }, actor.userId);

  return Response.json({ token, path: `/d/${token}` });
}
