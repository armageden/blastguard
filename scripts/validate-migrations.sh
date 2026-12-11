#!/bin/bash
# Offline migration validation: throwaway local Postgres, apply everything,
# run the RLS probes. Mirrors docs/rls-verification.md — update both together.
set -e
PGROOT=/tmp/bgpg-validate
SOCK=$PGROOT.sock
pg_ctl -D $PGROOT stop -m fast >/dev/null 2>&1 || true
rm -rf $PGROOT; mkdir -p $SOCK
initdb -D $PGROOT -U postgres --auth=trust -E UTF8 >/dev/null 2>&1
pg_ctl -D $PGROOT -o "-k $SOCK -p 5456 -c listen_addresses=''" -l $PGROOT.log start >/dev/null 2>&1
sleep 1
cleanup() { pg_ctl -D $PGROOT stop -m fast >/dev/null 2>&1 || true; }
trap cleanup EXIT

psql -h $SOCK -p 5456 -U postgres -d postgres -q >/dev/null 2>&1 <<'SQL'
create schema auth;
create table auth."user" (id text primary key, email text, name text);
create function auth.uid() returns text language sql stable as $$ select nullif(current_setting('app.user_id', true), '') $$;
create role anon nologin;
create role authenticated nologin;
create role service_role nologin;
create schema extensions;
grant usage on schema public to anon, authenticated;
alter database postgres set search_path to public, extensions;
SQL

for f in migrations/*.sql; do
  psql -h $SOCK -p 5456 -U postgres -d postgres -q -v ON_ERROR_STOP=1 -f "$f" >/dev/null 2>&1 \
    && echo "✓ $(basename $f)" || { echo "✗ $(basename $f) FAILED"; psql -h $SOCK -p 5456 -U postgres -d postgres -v ON_ERROR_STOP=1 -f "$f" 2>&1 | grep ERROR | head -2; exit 1; }
done

psql -h $SOCK -p 5456 -U postgres -d postgres -tA <<'SQL'
select 'oracle: ' || (select count(*) from invoices) || ' invoices, '
  || (select count(*) from invoice_lines) || ' lines, '
  || (select count(*) from flags) || ' flags, $'
  || (select round(sum(amount),2) from flags) || ' flagged, $'
  || (select round(sum(amount),2) from flags where status='recovered') || ' recovered, $'
  || (select round(sum(flag_amount),2) from demo_dataset) || ' dataset flagged, $'
  || (select round(sum(extended),2) from demo_dataset) || ' dataset extended';
SQL

DATASET_SUM=$(psql -h $SOCK -p 5456 -U postgres -d postgres -tA -c "select round(sum(flag_amount),2) from demo_dataset;")
if [ "$DATASET_SUM" != "261.27" ]; then
  echo "✗ demo_dataset baseline sum is \$${DATASET_SUM}, expected \$261.27"
  exit 1
fi
echo "✓ demo_dataset baseline flag sum = \$261.27"

DATASET_EXT=$(psql -h $SOCK -p 5456 -U postgres -d postgres -tA -c "select round(sum(extended),2) from demo_dataset;")
if [ "$DATASET_EXT" != "1305.41" ]; then
  echo "✗ demo_dataset extended sum is \$${DATASET_EXT}, expected \$1305.41"
  exit 1
fi
echo "✓ demo_dataset extended sum = \$1305.41"

# Offline RLS negative checks: prove the migration-12 privilege-escalation fixes
# at the policy level, with no backend. Seed two tenants + the demo restaurant as
# superuser, then switch to the authenticated role and assert each attack is
# refused (a raised error is the pass condition).
psql -h $SOCK -p 5456 -U postgres -d postgres -q -v ON_ERROR_STOP=1 <<'SQL'
begin;
insert into auth."user" (id, email, name) values
  ('probe-user-a', 'probe-a@example.com', 'Probe A'),
  ('probe-user-b', 'probe-b@example.com', 'Probe B');
insert into public.restaurants (id, owner_id, name, demo) values
  ('00000000-0000-4000-8000-00000000a001', 'probe-user-a', 'Probe A Kitchen', false),
  ('00000000-0000-4000-8000-00000000b001', 'probe-user-b', 'Probe B Kitchen', false);
insert into public.restaurant_members (restaurant_id, user_id, role) values
  ('00000000-0000-4000-8000-00000000a001', 'probe-user-a', 'owner'),
  ('00000000-0000-4000-8000-00000000b001', 'probe-user-b', 'owner');

set local role authenticated;
set local app.user_id = 'probe-user-a';

-- (a) tenant A self-seats as owner of tenant B -> must be refused
do $$
declare v_ok boolean := false;
begin
  begin
    insert into public.restaurant_members (restaurant_id, user_id, role)
    values ('00000000-0000-4000-8000-00000000b001', 'probe-user-a', 'owner');
  exception when others then v_ok := true;
  end;
  if not v_ok then
    raise exception 'RLS NEGATIVE (a) FAILED: cross-tenant owner seat was allowed';
  end if;
  raise notice 'rls-negative (a): cross-tenant owner seat refused';
end $$;

-- (b) tenant A self-seats as owner of the demo restaurant -> must be refused
do $$
declare v_ok boolean := false;
begin
  begin
    insert into public.restaurant_members (restaurant_id, user_id, role)
    values ('00000000-b1a5-4647-9a11-de1000000001', 'probe-user-a', 'owner');
  exception when others then v_ok := true;
  end;
  if not v_ok then
    raise exception 'RLS NEGATIVE (b) FAILED: demo-restaurant owner seat was allowed';
  end if;
  raise notice 'rls-negative (b): demo-restaurant owner seat refused';
end $$;

-- (c) tenant A creates a demo restaurant -> must be refused
do $$
declare v_ok boolean := false;
begin
  begin
    insert into public.restaurants (name, demo) values ('Hijack Demo Kitchen', true);
  exception when others then v_ok := true;
  end;
  if not v_ok then
    raise exception 'RLS NEGATIVE (c) FAILED: demo restaurant insert was allowed';
  end if;
  raise notice 'rls-negative (c): demo restaurant insert refused';
end $$;

rollback;
SQL

echo "✓ migration validation pass"
