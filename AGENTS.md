<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

<!-- BEGIN:nextjs-agent-upgrade -->

## Next.js upgrade reminders

Upgrade reminders emitted by this project's installed Next.js CLI during `next dev` or `next build` are part of the `experimental.agentUpgrade` workflow. Follow these reminders' instructions while respecting user instructions declining upgrades.

<!-- END:nextjs-agent-upgrade -->

<!-- BEGIN:blastguard-project-rules -->

## BlastGuard project rules

**Verification before any commit:** `npm test` (copilot sandbox, 41+ cases must pass), `npm run eval` (must print `EVAL PASS`), `npx tsc --noEmit`, `npx next build`. After schema or doc changes: `python3 scripts/docs-check.py --strict`.

**The security model is the product. Never violate these:**
- Copilot SQL NEVER executes through `serviceClient()` — always the caller-scoped client (user JWT or anon key). `service_role` is for extraction orchestration, reconciliation, audit writes, and dispute assembly only.
- Every new tenant table needs: `enable row level security`, grants scoped per role, and policies keyed by `restaurant_id in (select private.my_restaurant_ids())`. UPDATE policies need both USING and WITH CHECK.
- SECURITY DEFINER functions live in the `private` schema with `set search_path = ''` and are revoked from `anon`/`authenticated` except the explicit fixed-shape windows (demo_*, supplier_portal).
- The validator in `src/lib/copilot/sqlGuard.ts` deliberately lets some cross-mode table references through so they die at Postgres — that visible database-level refusal is a core demo. Do not "fix" it without preserving a refusal path.

**Data discipline:**
- `eval/demo-dataset.mjs` is the single source of truth for the demo world. `npm run gen:seed` regenerates the seed migration — never hand-edit generated migrations.
- Once a migration is applied to any backend it is immutable by name/checksum. Edit freely only before first apply; after, write a new migration.
- The oracle: 12 invoices, 19 lines, 11 flags, $261.27 flagged, $120.45 recovered, $140.82 open. If the eval disagrees, the code is wrong, not the oracle.

**Architecture facts that bite:**
- Amplify compute caps request bodies at 6 MB — invoice bytes go browser→S3 direct via presigned PUT, never through API routes.
- `backend.auth` config blocks replace defaults wholesale: any block you write must keep `"emailAndPassword": {"enabled": true}`.
- The browser client uses `auth: { sessionStore: 'cookie' }` so server routes can read the same session — do not remove it.
- `serviceClient()` bypasses RLS entirely. Treat it as a loaded weapon.

**Bedrock/Nova notes:**
- The model is instructed NEVER to repair invoice arithmetic — the arithmetic is the evidence. Do not change that prompt language.
- `NOVA_MODEL` defaults to `us.amazon.nova-2-lite-v1:0`; the integration pins via `BEDROCK_MODEL_ID` at deploy.
