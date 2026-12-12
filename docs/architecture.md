# Architecture

## Trust boundaries

```
                                    ┌─────────────────────────────────────────────┐
browser (publishable key / user JWT)│  AWS Amplify Gen 3                           │
  │                                 │                                             │
  ├── Data API (PostgREST) ─────────┤▶ Postgres: RLS decides which rows EXIST      │
  │    every row-level grant is     │    per caller. No application filter can     │
  │    scoped by restaurant_id      │    widen or narrow it.                       │
  │    in my_restaurant_ids()       │                                             │
  ├── fixed-shape windows ──────────┤▶ SECURITY DEFINER RPCs: demo_dashboard,      │
  │    (anon + supplier portal)     │    demo_invoice, supplier_portal… granted to  │
  │                                 │    anon/authenticated in fixed shapes only;  │
  │                                 │    private.* helpers revoked from every role │
  └── /api/* (Next server routes) ──┤▶ service role for: extraction orchestration,│
        resolveActor → user | anon  │    reconciliation, audit writes, minting     │
                                    │    share tokens. NEVER for user-scoped reads │
                                    │    or copilot SQL.                           │
                                    └─────────────────────────────────────────────┘
```

## The copilot path, exactly

1. Browser streams a chat message to `/api/copilot`.
2. `resolveActor` classifies the caller: user JWT or anon. `demo` mode = anon.
3. Nova 2 Lite is given one tool, `run_readonly_sql`, and a system prompt that describes the flat copilot view (`copilot_lines`).
4. Whatever SQL the model generates is passed to the validator (`src/lib/copilot/sqlGuard.ts`): single statement, SELECT only, the flat table only, no UNION/write/schema-qualified names/functions-off-allowlist. Fail-closed on parse errors.
5. **Before execution**, the exact SQL is written to `attack_attempts` by the service role as a `validated` row, and its id is kept. Once the query returns, that same row is updated in place with the terminal verdict (`executed` or `error`) and the row count — so the ledger entry exists before any network call, even if execution dies. The copilot role has no INSERT on that table.
6. Valid SQL is fetched **through the caller-scoped Data API client** — a user-scoped client for signed-in users, the anon publishable key otherwise — a single read-only `SELECT *` over the flat view, capped at **PostgREST's 1,000-row limit** (a documented constraint, not an unbounded-scale claim). The flat view is permissioned so only demo rows are visible to anon; tenant rows require the tenant's own JWT claim. Postgres RLS decides which rows actually exist.
7. The returned rows are evaluated in memory (`src/lib/copilot/evaluate.ts`) — the WHERE/GROUP BY/etc. are applied over only the RLS-visible rows, so copilot totals match dashboard totals to the cent. Because the fetch is capped at PostgREST's **1,000-row limit**, this in-memory evaluation is bounded — a documented constraint, not an unbounded-scale claim; at demo and single-location volumes the ceiling sits far above the data.

## Why the flat copilot view exists

LLMs write bad joins. The view pre-joins invoice + lines + supplier + flags into one wide relation so honest analytical questions are single-table queries the validator can prove safe. Columns are renamed to plain language (`supplier`, `invoice_number`, `unit_price`, `flag_amount`). The view carries `security_invoker=on` — it executes with the *caller's* permissions, so it cannot become a privilege-escalation path. It is a `UNION ALL` of two shapes: **line-level flags** (joined through `invoice_lines`) and **invoice-level flags** (`f.invoice_line_id is null`, e.g. the `$82.98` duplicate that has no single line). Without that union the invoice-level flags would be invisible to the copilot, and copilot totals would not match the dashboard.

## Dispute response hash chain

`dispute_responses.response_hash` is not trusted from the client. A `BEFORE INSERT` trigger, `private.hash_chain_dispute_response()` (`SECURITY DEFINER`, empty `search_path`, revoked from `public`/`anon`/`authenticated`), looks up the prior response on the dispute and computes the authoritative SHA-256 chain hash over `dispute_id : prev_hash : body`. The `supplier_respond` RPC ignores any caller-supplied hash and lets the trigger stamp it, so neither side can rewrite the thread.

One honesty note: the two genesis supplier replies in the demo seed predate the migration-12 trigger and carry illustrative (not trigger-computed) hashes; every real portal or restaurant response written since the trigger exists is SHA-256-chained by the database itself, with the hash truncated to 128 bits.

## The cost ceiling: `consume_budget`

AI spend per restaurant per day is metered through the `consume_budget` RPC — a single atomic Postgres function that reads the current usage, checks the ceiling, and upserts the increment in one statement, so two concurrent callers can never both pass on the same final unit. It is `revoke`d from `public`/`anon`/`authenticated` and granted **only to `service_role`**, so a compromised session has no path to reset or bypass its own meter. On top of the per-restaurant ceiling it enforces a **global daily circuit breaker** across all restaurants (extract 250, copilot 800, default 500), taken under an advisory transaction lock so concurrent sign-ups cannot race past it — a Bedrock-spend backstop that holds even when every individual tenant is still under its own ceiling.

## Data flow: invoice ingest

```
browser ──PUT presigned──▶ S3 (bytes never touch app compute; 6 MB cap is irrelevant)
browser ──key──▶ /api/invoices ──▶ Nova 2 Lite (extract structured lines + normalized bbox on invoice_lines.bbox; told NEVER to fix arithmetic)
                                 ──▶ deterministic verification: recompute qty × unit_price, flag Δ ≥ $0.02
                                 ──▶ Postgres insert (as user via RLS)
                                 ──▶ reconcileInvoice() — pure TS detectors + pg_trgm match_lines RPC
                                 ──▶ flags written (open); the user turns any flag into a dispute
```
