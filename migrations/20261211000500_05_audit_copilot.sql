-- BlastGuard migration 05: audit ledger, cost ceiling, attack log, copilot demo
-- dataset, and the SQL functions reconciliation depends on.

-- ---------------------------------------------------------------------------
-- audit_events: an append-only ledger. Even the tenant cannot update or delete
-- rows — the copilot can never rewrite its own audit trail.
-- ---------------------------------------------------------------------------

create table public.audit_events (
  id uuid primary key default gen_random_uuid(),
  restaurant_id uuid not null references public.restaurants(id) on delete cascade,
  actor_type text not null check (actor_type in ('user','copilot','service','supplier')),
  actor_id text,
  action text not null,
  entity_type text,
  entity_id text,
  detail jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create index audit_events_restaurant_idx on public.audit_events (restaurant_id, created_at desc);

alter table public.audit_events enable row level security;

create policy audit_events_member_select on public.audit_events
  for select to authenticated
  using (restaurant_id in (select private.my_restaurant_ids()));

grant select on public.audit_events to authenticated;

-- ---------------------------------------------------------------------------
-- cost_usage: no grants at all for authenticated or anon. Only the service
-- role reads or writes it. The daily AI budget is enforced here, in Postgres,
-- not in application code.
-- ---------------------------------------------------------------------------

create table public.cost_usage (
  id uuid primary key default gen_random_uuid(),
  restaurant_id uuid not null references public.restaurants(id) on delete cascade,
  usage_date date not null,
  meter text not null,
  units int not null default 0,
  cost_cents numeric not null default 0,
  updated_at timestamptz not null default now(),
  unique (restaurant_id, usage_date, meter)
);

alter table public.cost_usage enable row level security;

-- ---------------------------------------------------------------------------
-- attack_attempts: every piece of SQL the copilot ever generates is logged
-- here by the server (service role) before it runs. Members can read their
-- own attack log; nobody below service_role can write it.
-- ---------------------------------------------------------------------------

create table public.attack_attempts (
  id uuid primary key default gen_random_uuid(),
  restaurant_id uuid not null references public.restaurants(id) on delete cascade,
  actor_mode text not null check (actor_mode in ('authenticated','anon')),
  user_input text,
  sql_text text not null,
  verdict text not null check (verdict in ('validated','rejected','executed','error')),
  rows_returned int,
  detail jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create index attack_attempts_restaurant_idx on public.attack_attempts (restaurant_id, created_at desc);

alter table public.attack_attempts enable row level security;

create policy attack_attempts_member_select on public.attack_attempts
  for select to authenticated
  using (restaurant_id in (select private.my_restaurant_ids()));

grant select on public.attack_attempts to authenticated;

-- ---------------------------------------------------------------------------
-- demo_dataset: the ONLY table anon can read, and read-only at that. It is a
-- flattened, denormalized copy of the demo restaurant's invoice lines. The
-- demo copilot runs its validated SELECTs against this table as the anon
-- role. There is no INSERT/UPDATE/DELETE grant, so write-shaped attacks die
-- in Postgres even if they somehow pass the validator.
-- ---------------------------------------------------------------------------

create table public.demo_dataset (
  id uuid primary key default gen_random_uuid(),
  restaurant_name text not null,
  supplier_name text not null,
  invoice_number text,
  invoice_date date,
  line_number int not null,
  raw_description text not null,
  canonical_name text,
  quantity numeric,
  unit text,
  unit_price numeric,
  extended numeric,
  pack_size numeric,
  pack_unit text,
  flag_type text,
  flag_amount numeric,
  created_at timestamptz not null default now()
);

alter table public.demo_dataset enable row level security;

create policy demo_dataset_anon_select on public.demo_dataset
  for select to anon, authenticated
  using (true);

grant select on public.demo_dataset to anon, authenticated;

-- ---------------------------------------------------------------------------
-- match_lines: fuzzy-match a restaurant's invoice lines against its catalog
-- using pg_trgm similarity, and expose the highest agreed price ever seen for
-- the winning catalog item. SECURITY INVOKER: it sees exactly what the
-- caller's RLS allows.
-- ---------------------------------------------------------------------------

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
      extensions.similarity(extensions.unaccent(lower(l.raw_description)), ci.normalized_name) as similarity,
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

-- ---------------------------------------------------------------------------
-- line_price_stats: per-line trailing statistics. For every matched line,
-- the average and standard deviation of the unit price the restaurant paid
-- for the same catalog item on EARLIER invoices, plus the count of those
-- earlier observations. SECURITY INVOKER, RLS-scoped.
-- ---------------------------------------------------------------------------

create or replace function public.line_price_stats(p_restaurant uuid, p_invoice uuid)
returns table (
  line_id uuid,
  trailing_avg numeric,
  trailing_stddev numeric,
  trailing_count bigint
)
language sql
stable
security invoker
set search_path = ''
as $$
  with target as (
    select l.id, l.catalog_item_id, l.unit_price, i.invoice_date
    from public.invoice_lines l
    join public.invoices i on i.id = l.invoice_id
    where l.invoice_id = p_invoice
      and l.restaurant_id = p_restaurant
      and l.catalog_item_id is not null
      and l.unit_price is not null
  )
  select
    t.id,
    stats.trailing_avg,
    stats.trailing_stddev,
    stats.trailing_count
  from target t
  left join lateral (
    select
      avg(l2.unit_price) as trailing_avg,
      coalesce(stddev_samp(l2.unit_price), 0) as trailing_stddev,
      count(*) as trailing_count
    from public.invoice_lines l2
    join public.invoices i2 on i2.id = l2.invoice_id
    where l2.restaurant_id = p_restaurant
      and l2.catalog_item_id = t.catalog_item_id
      and l2.unit_price is not null
      and (i2.invoice_date < t.invoice_date
           or (i2.invoice_date = t.invoice_date and i2.id <> p_invoice))
  ) stats on true
$$;

grant execute on function public.line_price_stats(uuid, uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- copilot_lines: the flattened, analysis-ready shape the copilot is allowed to
-- query. security_invoker = true means every read through this view is filtered
-- by the RLS policies on the underlying tables AS THE CALLING USER — the view
-- widens nothing. One row per invoice line, pre-joined, so the copilot never
-- needs JOINs (and the validator forbids them).
-- ---------------------------------------------------------------------------

create or replace view public.copilot_lines
with (security_invoker = true) as
select
  r.name as restaurant_name,
  s.name as supplier_name,
  i.invoice_number,
  i.invoice_date,
  l.line_number,
  l.raw_description,
  ci.canonical_name,
  l.quantity,
  l.unit,
  l.unit_price,
  l.extended,
  l.pack_size,
  l.pack_unit,
  f.flag_type,
  f.amount as flag_amount
from public.invoice_lines l
join public.invoices i on i.id = l.invoice_id
join public.restaurants r on r.id = l.restaurant_id
left join public.suppliers s on s.id = i.supplier_id
left join public.catalog_items ci on ci.id = l.catalog_item_id
left join public.flags f on f.invoice_line_id = l.id;

grant select on public.copilot_lines to authenticated;
