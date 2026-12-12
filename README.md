# BlastGuard

**Independent restaurants typically lose roughly 1–1.5% of invoice dollars — not the 3–5% vendor marketing claims — to supplier price-creep, shrinkflation, duplicate invoices, and arithmetic errors printed right on the bill.** BlastGuard reads their invoices with a multimodal AI, reconciles every line against contract prices and statistical history with arithmetic a court could verify, and turns the findings into evidence-backed supplier disputes — inside a security model where **the database itself sandboxes the AI copilot**.

Built for the **AWS Amplify your Ideas Competition** (`#commercial-potential`) with the AWS Agent Toolkit `aws-amplify` skill.

- **Live demo:** [https://blastguard.amplify.app](https://blastguard.amplify.app) — no sign-up needed, the demo mode is the product
- **Attack sandbox:** [https://blastguard.amplify.app/demo/copilot](https://blastguard.amplify.app/demo/copilot) — try to break the copilot out of its cell
- **Demo video:** (link in the Builder Center article)

---

## The problem

A 90-seat independent restaurant runs food cost around 30% of revenue — perhaps $300k/year of supplier spend — reconciled by whoever has time, meaning nobody. Suppliers know this. The failure modes are boring and constant:

- **Price-creep:** the chicken that was $3.20/lb in June is $4.78/lb by September, one nickel at a time. Nothing to notice on any single invoice.
- **Shrinkflation:** the case price holds flat while the case quietly shrinks from 10 lb to 8 lb. The invoice total looks identical.
- **Duplicate invoices:** the same invoice arrives twice, both copies get paid.
- **Arithmetic errors:** the printed extension disagrees with quantity × price, always in the supplier's favor, because errors that lose money get caught by the supplier's own billing system.

Each leak is small. Stacked across a year they are the margin. In BlastGuard's demo dataset — twelve realistic invoices — the recoverable leakage is **$261.27** on $1,415.13 of spend (~18.5%) (invoice totals including tax; the line-item subtotal the copilot queries is $1,305.41).

## What BlastGuard does

1. **Snap or upload an invoice** — PDF or phone photo, uploaded straight to S3 through a presigned URL (the app server never touches the bytes).
2. **Nova 2 Lite reads it** — Amazon Bedrock's multimodal model extracts every structured line (description, quantity, unit, printed price, printed extension, pack size, and normalized line coordinates stored on `invoice_lines.bbox`), and is explicitly instructed *never to repair the invoice's arithmetic*, because the arithmetic is the evidence.
3. **Deterministic reconciliation** — tested TypeScript, not LLM judgment: contract-price checks, statistical creep detection (trailing average + standard deviation across prior invoice history), pack-size shrinkflation, exact-duplicate detection, extension arithmetic. Every flag is priced to the cent.
4. **Evidence-backed disputes** — flags bundle into disputes with exact dollar claims, a printed-evidence trail, and a **zero-trust supplier portal**: a bare-token link that opens without any login and can read exactly one dispute through a fixed-shape SQL window. Supplier responses are hash-chained — neither side can rewrite the thread.
5. **The copilot** — a natural-language interface over the reconciliation data. Its generated SQL is parser-validated to a single read-only SELECT over one flat table, logged to `attack_attempts` by `service_role` **before** execution (then updated in place with the outcome), fetched via PostgREST with the caller's own credentials — a signed-in user's JWT, or the anon publishable key in demo mode — under Postgres RLS, and evaluated in memory over only the RLS-returned rows. It is the technical heart of the project, and it is deliberately hostile-testable in public.

## Commercial Potential & Unit Economics

- **The buyer:** 500,000+ independent US restaurants spending **$250k–$400k/yr** on food suppliers — too small for $350–$600/mo enterprise restaurant ERPs, and exposed to a leak that invoice audits typically size at **~1–1.5% of invoice dollars** (3–5% is the upper-end vendor claim) from unchecked price creep, shrinkflation, duplicates, and line-extension math errors.
- **AI COGS:** a typical restaurant uploads ~40 supplier invoices/month; at ~**$0.002–$0.005** per Nova 2 Lite multimodal call (**5.3 s** observed live, end-to-end on production), marginal AI cost is **~$0.08–$0.20 per restaurant per month**.
- **Pricing & margin:** at **$79–$99/month per location**, BlastGuard clears **>98% gross margin** and pays for itself on the first caught overcharge.
- **Built-in distribution & the full loop:** every zero-login supplier portal link puts BlastGuard in front of distributors and accounting teams with no onboarding friction, and the authenticated `/app` workspace already ships the complete commercial loop — contract catalog, live PDF/image upload, inspectable `match_score` on every line, one-click dispute & share link, a hash-chained thread, and the RLS-sandboxed copilot.

## Screenshots (live production)

**Demo dashboard** — `$261.27` recoverable across 11 flags, with the chicken price-creep chart:

![BlastGuard demo dashboard showing $261.27 recoverable across 11 flags](docs/screenshots/dashboard.png)

**Invoice evidence** — `SY-11402`, a printed line matched at **91%**, and the `$53.80` recoverable rail:

![Invoice SY-11402 with matched lines and a $53.80 evidence rail](docs/screenshots/invoice-evidence.png)

**Copilot attack sandbox** — the public validator → Postgres RLS → audit-ledger defense, firing live:

![The copilot attack sandbox at /demo/copilot](docs/screenshots/copilot-sandbox.png)

**Live 16-line scan (authenticated `/app`)** — a noisy, slightly rotated 16-line supplier photo through the real upload path: 16/16 lines extracted in 9.9 s, the one planted math error flagged for exactly **$3.00** (printed subtotal $647.55 vs recomputed $644.55), 0 false positives across the other 15 clean lines:

![Live 16-line scanned invoice in the authenticated /app workspace: 16 extracted lines, one exact $3.00 math flag, visible per-line match scores](docs/screenshots/app-workspace.png)

## The copilot the database sandboxes

Most AI copilots sit in front of a database with a service credential and a system prompt that says "please don't look at other tenants." **The prompt is not a wall.** BlastGuard inverts the architecture:

| Layer | What it is | What it proves |
|---|---|---|
| **Validator** | Parser-level gate: single read-only SELECT, one flat pre-joined table, no writes/UNION/schema-qualified names, fail-closed on anything unparseable | Convenience — catches bad SQL before it costs a round-trip |
| **Postgres RLS** | The copilot never holds service credentials. Its queries execute through the Amplify Data API as the caller — a user's own JWT, or the anonymous publishable key in demo mode. Tenant tables are permission-denied or zero-rows whatever the prompt says | **Security** — the blast radius of a fully compromised copilot is the rows the caller can already see |
| **Audit ledger** | Every generated query is written to `attack_attempts` by the service role *before* execution — a `validated` row first, updated in place with the `executed`/`error` outcome after. The copilot has no INSERT on it | Accountability — the copilot cannot erase evidence of its own attacks |

The [attack sandbox](/demo/copilot) ships with preset attacks: cross-tenant reads, `DROP TABLE`, schema probing of the auth tables, direct table access, UNION injection. Watch them die — first at the validator, and for the ones crafted to pass validation, at Postgres itself. The attack counter on the page is the real `attack_attempts` table, filtered to **blocked/refused attempts** (verdicts `rejected`/`error`) so it reflects what the wall actually stopped.

One honest limit, stated plainly: the copilot fetches the caller's RLS-visible rows with a single `SELECT *` capped at **PostgREST's 1,000-row limit**, then applies `WHERE`/`GROUP BY`/`ORDER BY` in memory. It does not claim unbounded scale — at demo and single-location volumes that ceiling is far above the data, and it is a documented constraint rather than a silent one.

The authenticated [/app](/app) workspace is the full commercial product loop, not a mock: manage your supplier/contract catalog (or load a starter catalog), upload a real PDF/image invoice and inspect every extracted line with its `match_score`, turn any flag into a dispute with a zero-login hash-chained supplier portal link, and query your own data through the RLS-sandboxed copilot — all through your own JWT under Postgres RLS.

The cost ceiling is a row in Postgres too: AI spend per tenant per day lives in a table with no grants for any user role, so a compromised session cannot reset its own meter.

## Verified numbers

The detection core is arithmetic, so it is tested like arithmetic — `npm run eval` replays the planted corpus through the same functions the server runs:

```
══ BlastGuard eval — detection core, exact arithmetic ══
flags in corpus : 11 planted across 12 invoices
precision       : 100.0%  (11 true / 0 false positives)
recall          : 100.0%  (0 missed)
dollar accuracy : EXACT — every flag to the cent
tricky negatives: 3/3 silent
detector positives: 10/10 fired
✓ EVAL PASS — detection is exact on the planted corpus
```

The tricky negatives matter as much as the positives: a clean invoice at contract prices, a sub-threshold 3.9% wiggle, and a price *drop* must all stay silent, because false positives burn supplier trust. The eval also fires ten detector positives on its own synthetic lines: the `price_creep` detector (a 12% jump, z=6, $12.00 exactly), a **case-unit price hike** — a 10 lb chicken case billed at $42.00/case ($4.20/lb effective) against a $3.20/lb contract must flag `price_vs_catalog` for exactly $20.00 on 2 cases, even though the pack size never changed — and case-insensitive `CASE`/`CS` shrinkflation on an 8 lb pack (each must flag exactly $28.68, never a bogus per-pound `price_vs_catalog`); plus directional math-error cases (an undercharge must be $0, an overcharge recoverable), duplicate-invoice total-match cases, and unit-mismatch/conversion cases. It also checks the duplicate-invoice flag's dollars to the cent — the demo corpus's duplicate is $82.98, and the detector must report exactly that.

The copilot SQL sandbox is separately verified — `npm test` runs 69 cases: honest analytical queries execute correctly against an in-memory evaluator (including `COUNT(DISTINCT …)`, `DATE_PART`/`EXTRACT`, `HAVING` over aliased and raw aggregates, `GROUP BY` on a SELECT alias, and `ORDER BY` on an unselected column); every attack shape (multi-statement, UNION, schema-qualified, write verbs, function abuse) is refused.

And the walls themselves — `npm run verify:rls` against the live backend runs 20 checks: it signs up two throwaway tenants, plants rows, and asserts cross-tenant reads return zero rows, cross-tenant writes are refused, anon reads are permission-denied, copilot-shaped attack queries die at Postgres, a self-seating privilege-escalation into another tenant's `restaurant_members` is refused, and forging a demo restaurant is refused. It also replays the cross-tenant foreign-key exploit found in adversarial review — a malicious tenant attaching flags and impersonated `dispute_responses` to a *victim* restaurant's supplier portal — and asserts every insert is now refused and the victim's portal is unchanged. *(Output refreshed after each deploy; see `docs/rls-verification.md`.)*

## Architecture

```
phone / scanner
      │  presigned PUT (bytes never touch the app server)
      ▼
┌───────────┐     extract      ┌──────────────────┐
│  S3 bucket │ ──────────────▶ │  Nova 2 Lite      │  multimodal, structured lines,
│ (evidence) │                 │  (Amazon Bedrock) │  bbox stored on invoice_lines,
│            │                 │                   │  arithmetic left broken on purpose
└───────────┘                  └──────────────────┘
                                        │ structured lines
                                        ▼
┌─────────────────────────────────────────────────────┐
│  Next.js 16 on AWS Amplify (Gen 3, Basic/free tier) │
│  ┌─────────────┐  ┌───────────────┐  ┌───────────┐  │
│  │ reconciler  │  │ copilot       │  │ disputes  │  │
│  │ (pure TS,   │  │ validator +   │  │ + portal  │  │
│  │  eval-tested│  │ audit ledger  │  │ hash-chain│  │
│  └─────────────┘  └───────────────┘  └───────────┘  │
└──────────────────────────┬──────────────────────────┘
                           │ every query as the caller — never service_role
                           ▼
┌────────────────────────────────────────────────────────────┐
│  Amplify managed Postgres (PostgREST Data API)             │
│  row-level security on every tenant table                  │
│  pg_trgm fuzzy line matching · trailing average + standard │
│  deviation across prior invoice history                    │
│  fixed-shape SECURITY DEFINER windows for anon/supplier    │
│  cost_usage + attack_attempts — service-write, user-none   │
└────────────────────────────────────────────────────────────┘
```

Why this shape: everything the AI produces is treated as untrusted input to deterministic systems. The extraction model's output is validated against the printed document: Nova 2 Lite extracts printed extensions verbatim without repairing arithmetic, and deterministic TypeScript recomputes qty × unit_price and flags any discrepancy ≥ $0.02. The copilot's output is validated, logged, and executed with least privilege. Nothing important depends on the model behaving.

## Running cost

Built on the Amplify free tier (Basic plan): hosting, managed Postgres, and auth all fit inside the free allowances at demo scale. Marginal cost per invoice is one Nova 2 Lite multimodal call — about **$0.002–0.005** at current Bedrock pricing — plus negligible Postgres and S3. The per-tenant daily cost ceiling is enforced atomically in Postgres via the `consume_budget` RPC (`service_role` only): 50 extractions + 150 copilot answers per restaurant per day — up to ~$2.00/day ceiling — so a traffic spike degrades gracefully to "come back tomorrow" instead of a bill. Total observed AWS cost during development: under $1.

## Repository layout

```
migrations/            Postgres schema — RLS, RPCs, grants, immutable once applied
src/lib/ingest/        extraction + deterministic detection core (the eval tests this)
src/lib/copilot/       SQL sandbox: validator, in-memory evaluator, executor
src/app/               Next.js 16 — landing, demo, attack sandbox, portal, auth'd app
scripts/eval.ts        quantitative detection benchmark (npm run eval)
scripts/tests/         69-case copilot sandbox suite (npm test)
scripts/verify-rls.ts  live-database isolation proof (npm run verify:rls)
scripts/gen-demo-seed.mjs    deterministic demo dataset → migration generator
eval/demo-dataset.mjs        canonical dataset: single source of truth
docs/                  architecture, security model, verification outputs
```

## Development

```bash
npm install
npm run dev        # local Next.js — the demo shell renders without a backend
npm test           # copilot sandbox: 69 cases
npm run eval       # detection benchmark: must print EVAL PASS
npm run gen:seed   # regenerate the demo seed migration (never hand-edit it)
```

Deploying your own copy requires an AWS account and the AWS Agent Toolkit `aws-amplify` skill — see `scripts/deploy-cloud.sh`.

## License

MIT — see `LICENSE`.
