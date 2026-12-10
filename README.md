# BlastGuard

**Independent restaurants lose 3–5% of food cost to supplier price-creep, shrinkflation, duplicate invoices, and arithmetic errors printed right on the bill.** BlastGuard reads their invoices with a multimodal AI, reconciles every line against contract prices and statistical history with arithmetic a court could verify, and turns the findings into evidence-backed supplier disputes — inside a security model where **the database itself sandboxes the AI copilot**.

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

Each leak is small. Stacked across a year they are the margin. In BlastGuard's demo dataset — twelve realistic invoices — the recoverable leakage is **$261.27** on roughly $2,600 of spend. 10%.

## What BlastGuard does

1. **Snap or upload an invoice** — PDF or phone photo, uploaded straight to S3 through a presigned URL (the app server never touches the bytes).
2. **Nova 2 Lite reads it** — Amazon Bedrock's multimodal model extracts every line with its bounding box, and is explicitly instructed *never to repair the invoice's arithmetic*, because the arithmetic is the evidence.
3. **Deterministic reconciliation** — tested TypeScript, not LLM judgment: contract-price checks, statistical creep detection (trailing average + stddev in SQL window functions), pack-size shrinkflation, exact-duplicate detection, extension arithmetic. Every flag is priced to the cent.
4. **Evidence-backed disputes** — flags bundle into disputes with exact dollar claims, a printed-evidence trail, and a **zero-trust supplier portal**: a bare-token link that opens without any login and can read exactly one dispute through a fixed-shape SQL window. Supplier responses are hash-chained — neither side can rewrite the thread.
5. **The copilot** — a natural-language interface over the reconciliation data whose SQL executes with *the caller's own credentials*. It is the technical heart of the project, and it is deliberately hostile-testable in public.

## The copilot the database sandboxes

Most AI copilots sit in front of a database with a service credential and a system prompt that says "please don't look at other tenants." **The prompt is not a wall.** BlastGuard inverts the architecture:

| Layer | What it is | What it proves |
|---|---|---|
| **Validator** | Parser-level gate: single read-only SELECT, one flat pre-joined table, no writes/UNION/schema-qualified names, fail-closed on anything unparseable | Convenience — catches bad SQL before it costs a round-trip |
| **Postgres RLS** | The copilot never holds service credentials. Its queries execute through the Amplify Data API as the caller — a user's own JWT, or the anonymous publishable key in demo mode. Tenant tables are permission-denied or zero-rows whatever the prompt says | **Security** — the blast radius of a fully compromised copilot is the rows the caller can already see |
| **Audit ledger** | Every generated query is written to `attack_attempts` by the service role *before* execution. The copilot has no INSERT on it | Accountability — the copilot cannot erase evidence of its own attacks |

The [attack sandbox](/demo/copilot) ships with preset attacks: cross-tenant reads, `DROP TABLE`, schema probing of the auth tables, direct table access, UNION injection. Watch them die — first at the validator, and for the ones crafted to pass validation, at Postgres itself. The attack counter on the page is the real `attack_attempts` table.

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
✓ EVAL PASS — detection is exact on the planted corpus
```

The tricky negatives matter as much as the positives: a clean invoice at contract prices, a sub-threshold 3.9% wiggle, and a price *drop* must all stay silent, because false positives burn supplier trust.

The copilot SQL sandbox is separately verified — `npm test` runs 29 cases: honest analytical queries execute correctly against an in-memory evaluator; every attack shape (multi-statement, UNION, schema-qualified, write verbs, function abuse) is refused.

And the walls themselves — `npm run verify:rls` against the live backend signs up two throwaway tenants, plants rows, and asserts cross-tenant reads return zero rows, cross-tenant writes are refused, anon reads are permission-denied, and copilot-shaped attack queries die at Postgres. *(Output refreshed after each deploy; see `docs/rls-verification.md`.)*

## Architecture

```
phone / scanner
      │  presigned PUT (bytes never touch the app server)
      ▼
┌───────────┐     extract      ┌──────────────────┐
│  S3 bucket │ ──────────────▶ │  Nova 2 Lite      │  multimodal, bounding boxes,
│ (evidence) │                 │  (Amazon Bedrock) │  arithmetic left broken on purpose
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
┌──────────────────────────────────────────────────────────┐
│  Amplify managed Postgres (PostgREST Data API)            │
│  row-level security on every tenant table                 │
│  pg_trgm fuzzy line matching · window-function price stats│
│  fixed-shape SECURITY DEFINER windows for anon/supplier   │
│  cost_usage + attack_attempts — service-write, user-none  │
└──────────────────────────────────────────────────────────┘
```

Why this shape: everything the AI produces is treated as untrusted input to deterministic systems. The extraction model's output is validated against the printed document (extensions must be internally consistent or they're re-read). The copilot's output is validated, logged, and executed with least privilege. Nothing important depends on the model behaving.

## Running cost

Built on the Amplify free tier (Basic plan): hosting, managed Postgres, and auth all fit inside the free allowances at demo scale. Marginal cost per invoice is one Nova 2 Lite multimodal call — about **$0.002–0.005** at current Bedrock pricing — plus negligible Postgres and S3. The per-tenant daily cost ceiling (default $0.50/day, configurable) means a traffic spike degrades gracefully to "come back tomorrow" instead of a bill. Total observed AWS cost during development: under $1.

## Repository layout

```
migrations/            Postgres schema — RLS, RPCs, grants, immutable once applied
src/lib/ingest/        extraction + deterministic detection core (the eval tests this)
src/lib/copilot/       SQL sandbox: validator, in-memory evaluator, executor
src/app/               Next.js 16 — landing, demo, attack sandbox, portal, auth'd app
scripts/eval.ts        quantitative detection benchmark (npm run eval)
scripts/tests/         29-case copilot sandbox suite (npm test)
scripts/verify-rls.ts  live-database isolation proof (npm run verify:rls)
scripts/gen-demo-seed.mjs    deterministic demo dataset → migration generator
eval/demo-dataset.mjs        canonical dataset: single source of truth
docs/                  architecture, security model, verification outputs
```

## Development

```bash
npm install
npm run dev        # local Next.js — the demo shell renders without a backend
npm test           # copilot sandbox: 29 cases
npm run eval       # detection benchmark: must print EVAL PASS
npm run gen:seed   # regenerate the demo seed migration (never hand-edit it)
```

Deploying your own copy requires an AWS account and the AWS Agent Toolkit `aws-amplify` skill — see `docs/deploying.md`.

## License

MIT — see `LICENSE`.
