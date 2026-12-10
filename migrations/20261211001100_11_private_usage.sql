-- Migration 11: service_role needs USAGE on the private schema itself, not
-- only execute on the function inside it — Postgres checks schema usage
-- before function execute. (authenticated already has it for the RLS
-- helpers; service_role bypasses RLS so nothing surfaced until match_lines
-- ran under its name.)

grant usage on schema private to service_role;
