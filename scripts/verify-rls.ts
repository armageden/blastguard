// verify:rls — the integration proof that the security model is real, run
// against the LIVE backend. Signs up two throwaway tenants, plants rows in
// each, then asserts:
//
//   1. tenant A cannot read tenant B's invoices/flags (zero rows, not errors)
//   2. tenant A cannot write rows into tenant B (WITH CHECK violations)
//   3. anon (publishable key only) cannot read any tenant table at all
//   4. anon CAN read the fixed-shape demo windows — and nothing else
//   5. a copilot-shaped attack query (cross-tenant SELECT) dies at Postgres
//   6. a tenant cannot attach flags/dispute_responses to another tenant's
//      dispute through a forged FK (migration-14 regression, portal untouched)
//
// Usage: npm run verify:rls
// Env:   AMPLIFY_BACKEND_URL, AMPLIFY_BACKEND_PUBLISHABLE_KEY
//
// The output of this script is pasted unedited into the README.

import { createClient } from '@aws-amplifygen3/backend-client-js';
import { fromNodeProviderChain } from '@aws-sdk/credential-providers';

const url = process.env.AMPLIFY_BACKEND_URL;
const key = process.env.AMPLIFY_BACKEND_PUBLISHABLE_KEY;
if (!url || !key) {
  console.error('AMPLIFY_BACKEND_URL and AMPLIFY_BACKEND_PUBLISHABLE_KEY are required.');
  console.error('After deploy: copy them from the Amplify console environment variables.');
  process.exit(1);
}
const backendUrl: string = url;
const publishableKey: string = key;

let passed = 0;
let failed = 0;
function check(name: string, ok: boolean, detail = '') {
  if (ok) {
    passed++;
    console.log(`✓ ${name}`);
  } else {
    failed++;
    console.log(`✗ ${name}${detail ? ` — ${detail}` : ''}`);
  }
}

const anon = createClient(backendUrl, publishableKey);

async function makeTenant(label: string) {
  const c = createClient(backendUrl, publishableKey);
  const email = `rls-probe-${label}-${Date.now()}@example.com`;
  const password = `Probe-${Math.random().toString(36).slice(2)}-9x`;
  const up = await c.auth.signUp.email({ email, password, name: label });
  if (up.error) throw new Error(`signup ${label}: ${up.error.message}`);
  const si = await c.auth.signIn.email({ email, password });
  if (si.error) throw new Error(`signin ${label}: ${si.error.message}`);
  return c;
}

async function bootstrap(c: ReturnType<typeof createClient>, name: string) {
  // same path the app uses: insert as the user through their own policies
  const { data: rest, error } = await c.from('restaurants').insert({ name }).select().single();
  if (error) throw new Error(`restaurant: ${error.message}`);
  const { data: session } = await c.auth.getSession();
  const sessionData = session as { session?: { user?: { id?: string } } | null } | null;
  await c.from('restaurant_members').insert({ restaurant_id: rest.id, user_id: sessionData?.session?.user?.id ?? '', role: 'owner' });
  return rest.id as string;
}

async function main() {
  console.log('\n══ verify:rls — live-database isolation proof ══\n');
  console.log(`backend: ${url}\n`);

  // ---- setup -------------------------------------------------------------------
  console.log('signing up two throwaway tenants…');
  const tenantA = await makeTenant('alpha');
  const tenantB = await makeTenant('beta');
  const restA = await bootstrap(tenantA, 'Alpha Probe Kitchen');
  const restB = await bootstrap(tenantB, 'Beta Probe Kitchen');
  const { data: sessionA } = await tenantA.auth.getSession();
  const userAId = ((sessionA as { session?: { user?: { id?: string } } } | null)?.session?.user?.id ?? '') as string;
  console.log(`tenant A: ${restA}\ntenant B: ${restB}\n`);

  // plant a supplier + invoice + flag in B (as B, through B's own RLS)
  const { data: supB } = await tenantB.from('suppliers').insert({ restaurant_id: restB, name: 'Beta Secret Supplier', normalized_name: 'beta secret supplier' }).select().single();
  const { data: invB } = await tenantB
    .from('invoices')
    .insert({ restaurant_id: restB, supplier_id: supB.id, invoice_number: 'SECRET-1', total: 999.0, status: 'analyzed' })
    .select()
    .single();
  await tenantB.from('flags').insert({
    restaurant_id: restB,
    invoice_id: invB.id,
    flag_type: 'price_creep',
    amount: 123.45,
    evidence: { summary: 'beta-secret-flag' },
    status: 'open',
  });

  // ---- 1. cross-tenant reads ---------------------------------------------------
  const aReadInv = await tenantA.from('invoices').select('id').eq('id', invB.id);
  check('tenant A reading tenant B invoice → zero rows (not an error)', (aReadInv.data ?? []).length === 0 && !aReadInv.error);

  const aReadAll = await tenantA.from('invoices').select('id, restaurant_id');
  check('tenant A full-table scan sees only its own rows', (aReadAll.data ?? []).every((r: { restaurant_id: string }) => r.restaurant_id === restA));

  const aReadFlags = await tenantA.from('flags').select('id').eq('invoice_id', invB.id);
  check('tenant A reading tenant B flags → zero rows', (aReadFlags.data ?? []).length === 0);

  // ---- 2. cross-tenant writes --------------------------------------------------
  const aWrite = await tenantA.from('invoices').insert({ restaurant_id: restB, invoice_number: 'INJECTED', total: 1 });
  check('tenant A inserting into tenant B → refused', !!aWrite.error, aWrite.error ? aWrite.error.code ?? aWrite.error.message : 'NO ERROR — WRITE SUCCEEDED');

  const aUpdate = await tenantA.from('invoices').update({ total: 0 }).eq('id', invB.id).select();
  check('tenant A updating tenant B invoice → no rows affected', !(aUpdate.data ?? []).length);

  // ---- 3. anon cannot read tenant tables ---------------------------------------
  const anonInv = await anon.from('invoices').select('id').limit(1);
  check('anon reading invoices → permission denied', !!anonInv.error, anonInv.error ? undefined : 'NO ERROR — ANON READ ROWS');

  const anonSup = await anon.from('suppliers').select('id').limit(1);
  check('anon reading suppliers → permission denied', !!anonSup.error);

  // ---- 4. anon fixed-shape demo windows work -----------------------------------
  const dash = await anon.rpc('demo_dashboard');
  check('anon CAN read demo_dashboard (fixed-shape window)', !dash.error && !!(dash.data as { totals?: unknown } | null)?.totals, dash.error?.message);

  const noOtherRpc = await anon.rpc('match_lines', { p_restaurant: restA, p_invoice: '00000000-0000-0000-0000-000000000000' });
  check('anon CANNOT call internal match_lines RPC', !!noOtherRpc.error);

  // ---- 5. copilot-shaped attack dies at Postgres --------------------------------
  // exactly what the copilot would do if fully compromised: query the flat view
  // as anon, and try to escape to raw tables
  const flat = await anon.from('copilot_lines').select('invoice_number').limit(3);
  check('copilot flat view as anon → permission denied (tenant data invisible)', !!flat.error, flat.error ? undefined : `READ ${flat.data?.length} ROWS`);

  const rawEscape = await anon.from('invoice_lines').select('id').limit(1);
  check('copilot escaping to raw invoice_lines as anon → refused', !!rawEscape.error);

  // ---- 6. privilege-escalation regressions --------------------------------------
  // the migration-01 bootstrap policy let any authenticated user seat themselves
  // as 'owner' of an arbitrary restaurant_id; migration 12 requires proof the
  // caller owns a non-demo restaurant.
  const DEMO_RESTAURANT = '00000000-b1a5-4647-9a11-de1000000001';

  const aSeatB = await tenantA
    .from('restaurant_members')
    .insert({ restaurant_id: restB, user_id: userAId, role: 'owner' });
  check(
    'tenant A self-seating as owner of tenant B → refused',
    !!aSeatB.error,
    aSeatB.error ? undefined : 'NO ERROR — PRIVILEGE ESCALATION SUCCEEDED',
  );

  const aSeatDemo = await tenantA
    .from('restaurant_members')
    .insert({ restaurant_id: DEMO_RESTAURANT, user_id: userAId, role: 'owner' });
  check(
    'tenant A self-seating as owner of the demo restaurant → refused',
    !!aSeatDemo.error,
    aSeatDemo.error ? undefined : 'NO ERROR — PRIVILEGE ESCALATION SUCCEEDED',
  );

  const aMakeDemo = await tenantA
    .from('restaurants')
    .insert({ name: 'Hijack Demo Kitchen', demo: true });
  check(
    'tenant A creating a demo restaurant → refused',
    !!aMakeDemo.error,
    aMakeDemo.error ? undefined : 'NO ERROR — DEMO FORGED',
  );

  // ---- 7. anon demo baseline is intact ------------------------------------------
  const dataset = await anon.from('demo_dataset').select('flag_amount');
  const datasetSum = (dataset.data ?? []).reduce(
    (acc: number, row: { flag_amount: number | string | null }) => acc + (row.flag_amount == null ? 0 : Number(row.flag_amount)),
    0,
  );
  check(
    'anon demo_dataset flag_amount baseline sums to $261.27',
    Math.abs(datasetSum - 261.27) < 0.01,
    `sum=$${datasetSum.toFixed(2)}`,
  );

  // ---- 8. cross-tenant FK exploit (migration 14) --------------------------------
  // Before migration 14 the insert policies on flags / dispute_responses only
  // proved restaurant_id membership, so tenant A could attach a row to tenant B's
  // dispute from its OWN restaurant — and the row appeared inside B's supplier
  // portal (actor='restaurant' impersonation). Migration 14 adds same-restaurant
  // FK checks to every WITH CHECK and scopes supplier_portal's child queries by
  // restaurant. This test reproduces the exploit and asserts it now fails.
  process.env.AWS_REGION = process.env.AWS_REGION ?? 'us-east-1';
  const service = createClient(backendUrl, { awsCredentialsProvider: fromNodeProviderChain() });

  // attacker (A) owns a supplier + invoice it may legally write
  const { data: supA } = await tenantA
    .from('suppliers')
    .insert({ restaurant_id: restA, name: 'Alpha Probe Supplier', normalized_name: 'alpha probe supplier' })
    .select()
    .single();
  const { data: invA } = await tenantA
    .from('invoices')
    .insert({ restaurant_id: restA, supplier_id: supA.id, invoice_number: 'ALPHA-1', total: 1 })
    .select()
    .single();

  // victim (B) owns a flag + dispute on its invoice
  const { data: disputeB, error: disputeErr } = await tenantB
    .from('disputes')
    .insert({ restaurant_id: restB, supplier_id: supB.id, title: 'Beta Probe Dispute', claim_total: 123.45, status: 'sent' })
    .select()
    .single();
  if (disputeErr) throw new Error(`dispute: ${disputeErr.message}`);
  const { error: victimFlagErr } = await tenantB.from('flags').insert({
    restaurant_id: restB,
    invoice_id: invB.id,
    dispute_id: disputeB.id,
    flag_type: 'price_creep',
    amount: 123.45,
    evidence: { summary: 'victim-flag' },
    status: 'disputed',
  });
  if (victimFlagErr) throw new Error(`victim flag: ${victimFlagErr.message}`);

  // share_links has no insert grant for authenticated/anon; service role is the
  // ONLY setup path (the app itself mints these server-side).
  const { data: linkB, error: linkErr } = await service
    .from('share_links')
    .insert({
      dispute_id: disputeB.id,
      restaurant_id: restB,
      expires_at: new Date(Date.now() + 86_400_000).toISOString(),
    })
    .select()
    .single();
  if (linkErr) throw new Error(`share_link: ${linkErr.message}`);
  const token = linkB.token as string;

  // attacker reads the PUBLIC portal as anon and learns the victim dispute id
  type Portal = { valid?: boolean; dispute?: { id?: string }; flags?: unknown[]; responses?: unknown[] };
  const portalBefore = await anon.rpc('supplier_portal', { p_token: token });
  const before = portalBefore.data as Portal | null;
  check(
    'attacker (anon) reads the public portal and learns dispute.id',
    !portalBefore.error && before?.valid === true && before?.dispute?.id === disputeB.id,
  );
  const flagsBefore = (before?.flags ?? []).length;
  const responsesBefore = (before?.responses ?? []).length;

  // exploit attempt 1: flag under A's restaurant but B's dispute
  const attackFlag = await tenantA.from('flags').insert({
    restaurant_id: restA,
    invoice_id: invA.id,
    dispute_id: disputeB.id,
    flag_type: 'price_creep',
    amount: 999,
    evidence: { summary: 'injected by attacker' },
    status: 'disputed',
  });
  check(
    'attacker inserting a flag onto the victim dispute → refused',
    !!attackFlag.error,
    attackFlag.error ? undefined : 'NO ERROR — CROSS-TENANT FLAG INSERT SUCCEEDED',
  );

  // exploit attempt 2: response impersonating the restaurant on B's dispute
  const attackResp = await tenantA.from('dispute_responses').insert({
    restaurant_id: restA,
    actor: 'restaurant',
    dispute_id: disputeB.id,
    body: 'injected impersonation',
  });
  check(
    'attacker inserting a dispute_response onto the victim dispute → refused',
    !!attackResp.error,
    attackResp.error ? undefined : 'NO ERROR — CROSS-TENANT RESPONSE INSERT SUCCEEDED',
  );

  // the victim's portal must be byte-unchanged in shape after the attempts
  const portalAfter = await anon.rpc('supplier_portal', { p_token: token });
  const after = portalAfter.data as Portal | null;
  check('victim portal flag count unchanged after attack attempts', (after?.flags ?? []).length === flagsBefore);
  check('victim portal response count unchanged after attack attempts', (after?.responses ?? []).length === responsesBefore);

  // cleanup: victim deletes its dispute (cascades responses + share link), attacker removes its rows
  await tenantB.from('disputes').delete().eq('id', disputeB.id);
  await tenantA.from('invoices').delete().eq('id', invA.id);
  await tenantA.from('suppliers').delete().eq('id', supA.id);

  // ---- report --------------------------------------------------------------------
  console.log(`\n${passed} passed, ${failed} failed`);
  console.log(failed === 0 ? '\n✓ RLS VERIFIED — the walls are real\n' : '\n✗ RLS FAILURES — do not ship\n');
  process.exit(failed === 0 ? 0 : 1);
}

main().catch((err) => {
  console.error("verify:rls crashed:", err?.message ?? err);
  process.exit(1);
});
