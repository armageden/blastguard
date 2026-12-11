import { anonClient } from '@/lib/server/amplify';

/**
 * The supplier's response endpoint. The hash chain is the point: the database
 * itself hashes every response over the previous one (a BEFORE INSERT trigger
 * in migration 12), so the thread is a tamper-evident ledger neither side can
 * rewrite — not the supplier, not the restaurant, and (because dispute_responses
 * grants no UPDATE or DELETE to anyone) not even a compromised session. This
 * route simply forwards the body and returns the hash Postgres computed.
 */
export async function POST(request: Request, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const { body } = await request.json().catch(() => ({}));
  if (!body || typeof body !== 'string' || body.trim().length < 2) {
    return Response.json({ error: 'response body required' }, { status: 400 });
  }

  const { data, error } = await anonClient().rpc('supplier_respond', {
    p_token: token,
    p_body: body.trim(),
  });

  if (error) return Response.json({ error: error.message }, { status: 500 });
  if (!data?.ok) return Response.json({ error: data?.reason ?? 'refused' }, { status: 403 });

  return Response.json({ ok: true, hash: data.hash });
}
