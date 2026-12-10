import { createHash } from 'node:crypto';
import { anonClient, serviceClient } from '@/lib/server/amplify';

/**
 * The supplier's response endpoint. The hash chain is the point: every
 * response is hashed over the previous response's hash, so the thread is a
 * tamper-evident ledger neither side can rewrite — not the supplier, not the
 * restaurant, and (because dispute_responses grants no UPDATE or DELETE to
 * anyone) not even a compromised session.
 */
export async function POST(request: Request, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const { body } = await request.json().catch(() => ({}));
  if (!body || typeof body !== 'string' || body.trim().length < 2) {
    return Response.json({ error: 'response body required' }, { status: 400 });
  }

  // compute the chain hash over the dispute's existing responses
  const svc = serviceClient();
  const portal = await svc.rpc('supplier_portal', { p_token: token });
  if (!portal.data?.valid) {
    return Response.json({ error: 'invalid or expired link' }, { status: 404 });
  }

  const { data: lastResponse } = await svc
    .from('dispute_responses')
    .select('response_hash')
    .eq('dispute_id', portal.data.dispute.id)
    .order('created_at', { ascending: false })
    .limit(1);
  const prevHash = lastResponse?.[0]?.response_hash ?? '';
  const hash = createHash('sha256')
    .update(`${portal.data.dispute.id}:${prevHash}:${body.trim()}`)
    .digest('hex')
    .slice(0, 32);

  const { data, error } = await anonClient().rpc('supplier_respond', {
    p_token: token,
    p_body: body.trim(),
    p_hash: hash,
  });

  if (error) return Response.json({ error: error.message }, { status: 500 });
  if (!data?.ok) return Response.json({ error: data?.reason ?? 'refused' }, { status: 403 });

  return Response.json({ ok: true, hash });
}
