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
  │    (anon + supplier portal)     │    demo_invoice, supplier_portal…            │
  │                                 │    revoked from every non-service role      │
  └── /api/* (Next server routes) ──┤▶ service role for: extraction orchestration,│
        resolveActor → user | anon  │    reconciliation, audit writes, dispute    │
                                    │    assembly. NEVER for user-scoped reads or │
                                    │    copilot SQL.                             │
                                    └─────────────────────────────────────────────┘
```

## The copilot path, exactly

1. Browser streams a chat message to `/api/copilot`.
2. `resolveActor` classifies the caller: user JWT or anon. `demo` mode = anon.
3. Nova 2 Lite is given one tool, `run_readonly_sql`, and a system prompt that describes the flat copilot view (`copilot_lines`).
4. Whatever SQL the model generates is passed to the validator (`src/lib/copilot/sqlGuard.ts`): single statement, SELECT only, the flat table only, no UNION/write/schema-qualified names/functions-off-allowlist. Fail-closed on parse errors.
5. **Before execution**, the exact SQL + outcome-so-far is written to `attack_attempts` by the service role. The copilot role has no INSERT on that table.
6. Valid SQL executes **through the caller-scoped Data API client** — a user-scoped client for signed-in users, the anon publishable key otherwise. The flat view itself is permissioned so only demo rows are visible to anon; tenant rows require the tenant's own JWT claim.
7. Results stream back with the execution outcome (`executed` / `rejected_by_validator` / `refused_by_database`) so the UI can show which wall stopped each attack.

## Why the flat copilot view exists

LLMs write bad joins. The view pre-joins invoice + lines + supplier + flags into one wide relation so honest analytical questions are single-table queries the validator can prove safe. Columns are renamed to plain language (`supplier`, `invoice_number`, `unit_price`, `flag_amount`). The view carries `security_invoker=on` — it executes with the *caller's* permissions, so it cannot become a privilege-escalation path.

## Data flow: invoice ingest

```
browser ──PUT presigned──▶ S3 (bytes never touch app compute; 6 MB cap is irrelevant)
browser ──key──▶ /api/invoices ──▶ Nova 2 Lite (extract lines, bbox; told NEVER to fix arithmetic)
                                 ──▶ internal consistency check → targeted re-read if inconsistent
                                 ──▶ Postgres insert (as user via RLS)
                                 ──▶ reconcileInvoice() — pure TS detectors + pg_trgm match_lines RPC
                                 ──▶ flags written; auto-dispute assembly threshold check
```
