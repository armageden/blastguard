-- BlastGuard migration 13: audit fixes.
--
-- Three fixes, all inside Postgres:
--   B2. stop double-counting invoice-level spend in copilot_lines: the
--       invoice-level UNION ALL branch carried `i.total` in quantity /
--       unit_price / extended, so a copilot SUM(extended) added the whole
--       invoice total on top of its lines. Set those three to null on the
--       invoice-level row (unit stays 'invoice'), matching demo_dataset.
--       After this, demo_dataset sum(extended) = 1305.41 (the true
--       line-level spend) and sum(flag_amount) = 261.27 (unchanged).
--   B4. "Attack attempts stopped" counted every generated query, including the
--       honest ones that executed. Count only blocked/refused attempts
--       (verdict in ('rejected','error')).
--   B8. add a global daily Bedrock circuit breaker across ALL restaurants
--       inside consume_budget(), under an advisory transaction lock, so no
--       sign-up storm can run the Bedrock bill away even while every
--       individual tenant is under its own ceiling.

-- ---------------------------------------------------------------------------
-- B2. copilot_lines: no spend on the invoice-level (line-less) row.
-- ---------------------------------------------------------------------------

-- Same 15 columns, same order, same types as migration 12. The only change is
-- the second UNION ALL branch: quantity / unit_price / extended become null
-- instead of carrying the invoice total, so SUM(extended) over the view (or
-- over demo_dataset) is the true line-level spend, not line spend + total.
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
left join public.flags f on f.invoice_line_id = l.id
union all
select
  r.name as restaurant_name,
  s.name as supplier_name,
  i.invoice_number,
  i.invoice_date,
  0 as line_number,
  coalesce(f.evidence->>'summary', 'Invoice-level flag: ' || coalesce(i.invoice_number, '')) as raw_description,
  null::text as canonical_name,
  null::numeric as quantity,
  'invoice'::text as unit,
  null::numeric as unit_price,
  null::numeric as extended,
  null::numeric as pack_size,
  null::text as pack_unit,
  f.flag_type,
  f.amount as flag_amount
from public.flags f
join public.invoices i on i.id = f.invoice_id
join public.restaurants r on r.id = i.restaurant_id
left join public.suppliers s on s.id = i.supplier_id
where f.invoice_line_id is null;

grant select on public.copilot_lines to authenticated;

-- Null the same three columns on the existing invoice-level demo_dataset rows
-- (migration 12 seeded them with the invoice total). Idempotent: re-running
-- sets null where it is already null.
update public.demo_dataset
  set quantity = null,
      unit_price = null,
      extended = null
  where line_number = 0;

-- ---------------------------------------------------------------------------
-- B4. demo_dashboard(): count only blocked/refused attack attempts.
-- ---------------------------------------------------------------------------

-- Same signature (security definer, empty search_path) and the same JSON shape
-- as migration 12, including the i.is_demo_upload = false isolation. The only
-- change is 'attack_attempts': it now counts verdict in ('rejected','error') —
-- the queries the wall actually stopped — instead of every generated query
-- (which included the honest ones that executed).
create or replace function public.demo_dashboard()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_restaurant uuid;
  v_result jsonb;
begin
  select r.id into v_restaurant
  from public.restaurants r
  where r.demo = true
  order by r.created_at asc
  limit 1;

  if v_restaurant is null then
    return jsonb_build_object('ready', false);
  end if;

  select jsonb_build_object(
    'ready', true,
    'restaurant', (select jsonb_build_object('id', r.id, 'name', r.name, 'timezone', r.timezone, 'currency', r.currency)
                   from public.restaurants r where r.id = v_restaurant),
    'totals', (
      select jsonb_build_object(
        'invoices', (select count(*) from public.invoices i where i.restaurant_id = v_restaurant and i.is_demo_upload = false),
        'lines', (select count(*)
                  from public.invoice_lines l
                  join public.invoices i on i.id = l.invoice_id
                  where l.restaurant_id = v_restaurant and i.is_demo_upload = false),
        'flags', (select count(*)
                  from public.flags f
                  join public.invoices i on i.id = f.invoice_id
                  where f.restaurant_id = v_restaurant and i.is_demo_upload = false),
        'flagged_amount', coalesce((select sum(f.amount)
                  from public.flags f
                  join public.invoices i on i.id = f.invoice_id
                  where f.restaurant_id = v_restaurant and i.is_demo_upload = false), 0),
        'recovered_amount', coalesce((select sum(f.amount)
                  from public.flags f
                  join public.invoices i on i.id = f.invoice_id
                  where f.restaurant_id = v_restaurant and i.is_demo_upload = false and f.status = 'recovered'), 0),
        'open_amount', coalesce((select sum(f.amount)
                  from public.flags f
                  join public.invoices i on i.id = f.invoice_id
                  where f.restaurant_id = v_restaurant and i.is_demo_upload = false and f.status in ('open','disputed')), 0),
        'suppliers', (select count(*) from public.suppliers s where s.restaurant_id = v_restaurant),
        'catalog_items', (select count(*) from public.catalog_items ci where ci.restaurant_id = v_restaurant),
        'attack_attempts', (select count(*) from public.attack_attempts aa
                  where aa.restaurant_id = v_restaurant and aa.verdict in ('rejected', 'error')),
        'dataset_rows', (select count(*) from public.demo_dataset dd)
      )
    ),
    'by_type', coalesce((
      select jsonb_object_agg(x.flag_type, x.total)
      from (
        select f.flag_type, round(sum(f.amount), 2) as total
        from public.flags f
        join public.invoices i on i.id = f.invoice_id
        where f.restaurant_id = v_restaurant and i.is_demo_upload = false
        group by f.flag_type
      ) x
    ), '{}'::jsonb),
    'top_flags', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', y.id, 'flag_type', y.flag_type, 'amount', y.amount, 'severity', y.severity,
        'invoice_id', y.invoice_id, 'invoice_number', y.invoice_number, 'supplier_name', y.supplier_name,
        'summary', y.summary, 'status', y.status
      ) order by y.amount desc)
      from (
        select f.id, f.flag_type, f.amount, f.severity, f.invoice_id, f.status,
               i.invoice_number, s.name as supplier_name,
               coalesce(f.evidence->>'summary', f.flag_type) as summary
        from public.flags f
        join public.invoices i on i.id = f.invoice_id
        left join public.suppliers s on s.id = i.supplier_id
        where f.restaurant_id = v_restaurant and i.is_demo_upload = false
        order by f.amount desc
        limit 6
      ) y
    ), '[]'::jsonb),
    'monthly_spend', coalesce((
      select jsonb_agg(jsonb_build_object('month', z.month, 'spend', z.spend) order by z.month)
      from (
        select to_char(i.invoice_date, 'YYYY-MM') as month, round(sum(i.total), 2) as spend
        from public.invoices i
        where i.restaurant_id = v_restaurant and i.invoice_date is not null and i.is_demo_upload = false
        group by 1
      ) z
    ), '[]'::jsonb)
  ) into v_result;

  return v_result;
end;
$$;

-- ---------------------------------------------------------------------------
-- B8. consume_budget(): global daily Bedrock circuit breaker.
-- ---------------------------------------------------------------------------

-- Same 5-arg signature and service_role-only grant as migration 12. Before the
-- per-restaurant upsert, sum today's units for this meter across ALL
-- restaurants under an advisory transaction lock; if the global ceiling would
-- be exceeded, refuse with scope = 'global'. The advisory lock serializes
-- concurrent callers so a sign-up storm cannot race past the global ceiling.
--
-- Global daily caps: extract_calls 250, copilot_calls 800, default 500.
create or replace function public.consume_budget(
  p_restaurant uuid, p_meter text, p_units int, p_ceiling int, p_cents_per_unit numeric
)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_used int;
  v_global_used int;
  v_global_ceiling int;
begin
  if p_units <= 0 or p_units > p_ceiling then
    return jsonb_build_object('ok', false, 'used', 0, 'ceiling', p_ceiling);
  end if;

  -- Hard global daily caps, all restaurants combined.
  v_global_ceiling := case p_meter
    when 'extract_calls' then 250
    when 'copilot_calls' then 800
    else 500
  end;

  -- Serialize concurrent callers for this meter/day so two requests cannot
  -- both read "under ceiling" and then both increment past it.
  perform pg_advisory_xact_lock(hashtext('cost_usage:' || p_meter || ':' || current_date::text));

  select coalesce(sum(cu.units), 0) into v_global_used
  from public.cost_usage cu
  where cu.usage_date = current_date
    and cu.meter = p_meter;

  if v_global_used + p_units > v_global_ceiling then
    return jsonb_build_object('ok', false, 'used', v_global_used, 'ceiling', v_global_ceiling, 'scope', 'global');
  end if;

  -- Per-restaurant ceiling (unchanged from migration 12).
  insert into public.cost_usage (restaurant_id, usage_date, meter, units, cost_cents, updated_at)
  values (p_restaurant, current_date, p_meter, p_units, round(p_units * p_cents_per_unit, 2), now())
  on conflict (restaurant_id, usage_date, meter)
  do update set
    units = public.cost_usage.units + p_units,
    cost_cents = round((public.cost_usage.units + p_units) * p_cents_per_unit, 2),
    updated_at = now()
  where public.cost_usage.units + p_units <= p_ceiling
  returning units into v_used;

  if v_used is not null then
    return jsonb_build_object('ok', true, 'used', v_used, 'ceiling', p_ceiling);
  end if;

  select cu.units into v_used
  from public.cost_usage cu
  where cu.restaurant_id = p_restaurant
    and cu.usage_date = current_date
    and cu.meter = p_meter;

  return jsonb_build_object('ok', false, 'used', coalesce(v_used, 0), 'ceiling', p_ceiling);
end;
$$;

revoke all on function public.consume_budget(uuid, text, int, int, numeric) from public, anon, authenticated;
grant execute on function public.consume_budget(uuid, text, int, int, numeric) to service_role;
