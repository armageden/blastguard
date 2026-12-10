# RLS verification

Two layers of proof: offline migration/behavior validation against a local PostgreSQL 18 instance (run before every deploy), and the live-backend proof (`npm run verify:rls`, refreshed after each deploy).

## Offline validation results (2026-12-11, PostgreSQL 18.7)

All 7 migrations apply cleanly in order, including the generated demo seed.

The oracle, straight from the seeded database:

```
 invoices | lines | flags | total_flagged | recovered | open_pipeline
----------+-------+-------+---------------+-----------+---------------
       12 |    19 |    11 |        261.27 |    120.45 |        140.82
```

Behavior probes (`set role` + `auth.uid()` shim):

| probe | result |
|---|---|
| anon reads `invoices` directly | `permission denied for table invoices` ✓ |
| anon reads `demo_dataset` (the copilot substrate) | 19 rows — the only table anon can read ✓ |
| anon reads `copilot_lines` (tenant view) | `permission denied` ✓ |
| anon inserts into `attack_attempts` | `permission denied` — the audit ledger is copilot-proof ✓ |
| authenticated stranger reads `invoices` | 0 rows, no error — RLS filters silently ✓ |
| tenant alpha reads `invoices` | sees only `ALPHA-1`, never `BETA-SECRET` ✓ |
| tenant alpha inserts into beta's restaurant | `new row violates row-level security policy` ✓ |
| anon `union` escape across demo_dataset + invoices | `permission denied for table invoices` — the validator passthrough dies at Postgres, as demoed ✓ |
| anon `supplier_portal('<valid-token>')` | `valid: true`, exactly one dispute ✓ |

Bugs this validation caught before they ever reached a deploy:

1. SQL-language helper functions referenced `restaurant_members` before the table existed — SQL functions validate relations at creation time (migration 01 reordered: tables → helpers → policies).
2. `authenticated` could not execute the SECURITY DEFINER helpers its own policies call — policies evaluate with the caller's function privileges (grants added).
3. `demo_dataset` had a grant but no policy for `authenticated` — grant widened, policy covers both roles.
4. Extension functions (`similarity`, `unaccent`) qualified as `public.` don't exist — extensions live in the `extensions` schema in cloud; qualification fixed, and `with schema extensions cascade` adopted everywhere.
5. Dead `vector(256)` embedding columns removed — pg_trgm matching is the shipping mechanism.

## Reproducing offline

```bash
# requires a local postgres install (initdb/pg_ctl/psql on PATH)
bash scripts/validate-migrations.sh   # spins a throwaway cluster in /tmp, applies all migrations, runs the probes
```

## Live proof

`npm run verify:rls` — see README. Output is pasted here after each production deploy.
