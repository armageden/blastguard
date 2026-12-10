-- Migration 09: domain-aware normalization for fuzzy line matching.
--
-- pg_trgm similarity scores 'CHICKEN BRST BNLS SKLS 10#' vs 'chicken breast
-- boneless skinless' at 0.325 — under the match threshold — because food-service
-- abbreviations share few trigrams with their expansions. Those abbreviations
-- are not noise, they are the domain's written language. Normalize both sides
-- through the same abbreviation expansion before comparing: the match becomes
-- decisive (0.91) without lowering the threshold and inviting false positives.

create or replace function private.normalize_description(p text)
returns text
language sql
immutable
strict
set search_path = ''
as $$
  select trim(both ' ' from regexp_replace(
    regexp_replace(
      regexp_replace(
        regexp_replace(
          regexp_replace(
            regexp_replace(
              regexp_replace(
                regexp_replace(
                  regexp_replace(
                    regexp_replace(extensions.unaccent(lower(p)),
                      '\mbrst\M', ' breast', 'g'),
                    '\mbnls\M', ' boneless', 'g'),
                  '\mskls\M', ' skinless', 'g'),
                '\mchix\M|\mchk\M|\mchkn\M', ' chicken', 'g'),
              '\mbfln\M', ' beefloin', 'g'),
            '\mwhl\M', ' whole', 'g'),
          '\mfrz\M', ' frozen', 'g'),
        '\mgrnd\M', ' ground', 'g'),
      '\mevoo\M', ' extra virgin olive oil', 'g'),
    '\s+', ' ', 'g'))
$$;

revoke all on function private.normalize_description(text) from public, anon;
grant execute on function private.normalize_description(text) to authenticated;

-- match_lines, re-cut to normalize both sides through the same expansion.
-- security invoker, empty search path, everything qualified — as before.
create or replace function public.match_lines(p_restaurant uuid, p_invoice uuid)
returns table (
  line_id uuid,
  catalog_item_id uuid,
  canonical_name text,
  similarity numeric,
  catalog_max_price numeric,
  catalog_pack_size numeric,
  catalog_pack_unit text
)
language sql
stable
security invoker
set search_path = ''
as $$
  select
    l.id,
    best.id,
    best.canonical_name,
    best.similarity,
    best.max_price,
    best.pack_size,
    best.pack_unit
  from public.invoice_lines l
  left join lateral (
    select
      ci.id,
      ci.canonical_name,
      extensions.similarity(private.normalize_description(l.raw_description), private.normalize_description(ci.canonical_name)) as similarity,
      (
        select max(cp.unit_price)
        from public.catalog_prices cp
        where cp.catalog_item_id = ci.id
      ) as max_price,
      ci.pack_size,
      ci.pack_unit
    from public.catalog_items ci
    where ci.restaurant_id = p_restaurant
    order by similarity desc
    limit 1
  ) best on true
  where l.invoice_id = p_invoice
    and l.restaurant_id = p_restaurant
$$;

grant execute on function public.match_lines(uuid, uuid) to authenticated;

-- renormalize the catalog through the same function so both sides agree
update public.catalog_items
set normalized_name = private.normalize_description(canonical_name);
