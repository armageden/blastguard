-- Migration 10: the service role reconciles invoices through match_lines
-- (security invoker), so it too needs execute on the pure normalization
-- helper — otherwise the RPC errors and reconciliation silently matches
-- nothing. Pure immutable string function; no data access either way.

grant execute on function private.normalize_description(text) to service_role;
