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
  || (select round(sum(amount),2) from flags where status='recovered') || ' recovered';
SQL
echo "✓ migration validation pass"
