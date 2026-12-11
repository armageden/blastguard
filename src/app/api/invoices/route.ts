import { resolveActor, userClient, serviceClient } from '@/lib/server/amplify';
import { firstRestaurantFor, demoRestaurantId } from '@/lib/server/tenancy';
import { processInvoice } from '@/lib/ingest/pipeline';
import { audit } from '@/lib/server/audit';
import { clientIp, rateLimit } from '@/lib/server/rateLimit';

const ANON_UPLOADS_PER_IP = 5; // / 10 minutes
const ANON_WINDOW_MS = 10 * 60 * 1000;

/**
 * Register an invoice whose bytes are already in S3 (presigned upload) and run
 * the full extract → reconcile pipeline inside this request. Amplify has no
 * background execution, so the pipeline is synchronous by design; the client
 * shows staged progress while it waits.
 *
 * Anon callers are the live-audit demo: their invoice lands in the demo
 * restaurant as an `is_demo_upload` row, visible next to the seeded history —
 * but only ever through the same RLS walls as everything else.
 */
export async function POST(request: Request) {
  const actor = await resolveActor(request);
  const { key, mime } = await request.json().catch(() => ({}));
  if (!key || typeof key !== 'string' || !key.startsWith('invoices/')) {
    return Response.json({ error: 'invalid storage key' }, { status: 400 });
  }

  let restaurantId: string;
  let uploadedBy: string | null = null;
  let isDemoUpload = false;
  let client;

  if (actor.kind === 'user') {
    const r = await firstRestaurantFor(actor.jwt);
    if (!r) return Response.json({ error: 'no restaurant — finish setup first' }, { status: 403 });
    restaurantId = r;
    uploadedBy = actor.userId;
    client = userClient(actor.jwt);
  } else {
    const rl = rateLimit(`upload:${clientIp(request)}`, ANON_UPLOADS_PER_IP, ANON_WINDOW_MS);
    if (!rl.ok) {
      return Response.json(
        { error: 'too many uploads — try again later' },
        { status: 429, headers: { 'retry-after': String(Math.ceil(rl.retryAfterMs / 1000)) } },
      );
    }
    restaurantId = await demoRestaurantId();
    isDemoUpload = true;
    client = serviceClient(); // anon can't insert into tenant tables — the service writes the demo row
  }

  // the key must belong to this restaurant's prefix — otherwise one tenant
  // could register another tenant's object key
  if (!key.startsWith(`invoices/${restaurantId}/`)) {
    return Response.json({ error: 'storage key does not belong to this restaurant' }, { status: 403 });
  }

  // one S3 object registers exactly once: replaying the same key would re-run
  // extraction (and spend Bedrock budget) against the same bytes every time.
  const { data: existing } = await client
    .from('invoices')
    .select('id')
    .eq('restaurant_id', restaurantId)
    .eq('file_key', key)
    .limit(1);
  if (existing && existing.length) {
    return Response.json({ error: 'this upload has already been registered' }, { status: 409 });
  }

  const { data: invoice, error } = await client
    .from('invoices')
    .insert({
      restaurant_id: restaurantId,
      file_key: key,
      file_mime: mime ?? 'application/pdf',
      status: 'uploaded',
      uploaded_by: uploadedBy,
      is_demo_upload: isDemoUpload,
    })
    .select()
    .single();

  if (error || !invoice) {
    return Response.json({ error: error?.message ?? 'could not register invoice' }, { status: 500 });
  }

  await audit(restaurantId, actor.kind === 'user' ? 'user' : 'service', 'invoice_uploaded', {
    key, demo: isDemoUpload,
  }, { type: 'invoice', id: invoice.id }, uploadedBy ?? undefined);

  const result = await processInvoice(invoice.id);
  return Response.json(result, { status: result.ok ? 200 : 422 });
}
