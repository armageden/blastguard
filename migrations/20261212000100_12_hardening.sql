-- BlastGuard migration 12: hardening pass.
--
-- Seven fixes, all inside Postgres, all idempotent where they touch data:
--   1. close a P0 privilege-escalation hole in the restaurant_members bootstrap
--      policy (any authenticated user could self-seat as owner of ANY restaurant,
--      including the demo restaurant) and forbid authenticated demo restaurant
--      creation/hijack.
--   2. extend the supplier portal share links past the judging window.
--   3. clean the polluted demo restaurant state left by live judging uploads.
--   4. isolate the seeded baseline metrics in demo_dashboard() so live uploads
--      cannot corrupt the $261.27 / 11 flags / $140.82 headline.
--   5. move SHA-256 hash chaining of supplier responses into the database.
--   6. add invoice-level (line-less) flags to copilot_lines and demo_dataset,
--      closing the $82.98 duplicate-invoice measurement gap.
--   7. add an atomic, service-role-only daily budget RPC.

-- ---------------------------------------------------------------------------
-- 1. RLS privilege escalation: restaurant_members self-seating + demo hijack.
-- ---------------------------------------------------------------------------

-- Before: `(role = 'owner' and user_id = (select auth.uid())) or admin` let any
-- authenticated user insert themselves as owner of an arbitrary restaurant_id —
-- including a restaurant they do not own and the demo restaurant. The owner
-- branch must additionally prove the caller owns a *non-demo* restaurant.
drop policy if exists restaurant_members_insert_bootstrap on public.restaurant_members;
create policy restaurant_members_insert_bootstrap on public.restaurant_members
  for insert to authenticated
  with check (
    (
      role = 'owner'
      and user_id = (select auth.uid())
      and exists (
        select 1 from public.restaurants r
        where r.id = restaurant_id
          and r.owner_id = (select auth.uid())
          and r.demo = false
      )
    )
    or private.is_restaurant_admin(restaurant_id)
  );

-- Same hole in restaurants: anyone could create a row with demo = true (forging
-- the demo restaurant) or, via update, flip/hijack a demo restaurant. Require
-- demo = false in every WITH CHECK.
drop policy if exists restaurants_insert on public.restaurants;
create policy restaurants_insert on public.restaurants
  for insert to authenticated
  with check (owner_id = (select auth.uid()) and demo = false);

drop policy if exists restaurants_admin_update on public.restaurants;
create policy restaurants_admin_update on public.restaurants
  for update to authenticated
  using (private.is_restaurant_admin(id) or owner_id = (select auth.uid()))
  with check ((private.is_restaurant_admin(id) or owner_id = (select auth.uid())) and demo = false);

-- ---------------------------------------------------------------------------
-- 2. Supplier portal link expiry for the judging window.
-- ---------------------------------------------------------------------------

update public.share_links
set expires_at = '2027-03-31T23:59:59Z'::timestamptz
where restaurant_id = '00000000-b1a5-4647-9a11-de1000000001';

-- ---------------------------------------------------------------------------
-- 3. Clean polluted demo state (idempotent).
-- ---------------------------------------------------------------------------

-- Live judging uploads land as is_demo_upload = true invoices; drop them and
-- their dependent lines/flags (FK cascade). The seeded baseline is is_demo_upload
-- = false and is left untouched.
delete from public.invoices
where restaurant_id = '00000000-b1a5-4647-9a11-de1000000001'
  and is_demo_upload = true;

-- Dispute 062 (the duplicate-invoice portal demo) must start from its seeded
-- state: no supplier chatter after the seed, status back to 'sent'.
delete from public.dispute_responses
where dispute_id = '00000000-0000-4000-8000-000000000062'
  and created_at > '2026-12-01T00:00:00Z'::timestamptz;

update public.disputes
set status = 'sent'
where id = '00000000-0000-4000-8000-000000000062';

-- ---------------------------------------------------------------------------
-- 4. Isolate demo baseline metrics in demo_dashboard().
-- ---------------------------------------------------------------------------

-- Same signature (security definer, empty search_path) and the same JSON shape.
-- The difference: every metric that measures invoice activity (lines, flags,
-- flagged/recovered/open amounts, by_type, top_flags, monthly_spend) now joins
-- public.invoices and filters i.is_demo_upload = false, so a judge's live-audit
-- upload can never move the seeded $261.27 / 11 flags / $140.82 headline.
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
        'attack_attempts', (select count(*) from public.attack_attempts aa where aa.restaurant_id = v_restaurant),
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

-- demo_invoices() still shows live-audit uploads: the seeded rows plus the ten
-- latest is_demo_upload = true rows, ordered by date.
create or replace function public.demo_invoices()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_restaurant uuid;
begin
  select r.id into v_restaurant from public.restaurants r where r.demo = true order by r.created_at asc limit 1;
  if v_restaurant is null then
    return '[]'::jsonb;
  end if;

  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'id', q.id,
      'invoice_number', q.invoice_number,
      'invoice_date', q.invoice_date,
      'supplier_name', s.name,
      'supplier_id', q.supplier_id,
      'status', q.status,
      'subtotal', q.subtotal,
      'tax', q.tax,
      'total', q.total,
      'line_count', (select count(*) from public.invoice_lines l where l.invoice_id = q.id),
      'flag_count', (select count(*) from public.flags f where f.invoice_id = q.id),
      'flag_amount', coalesce((select sum(f.amount) from public.flags f where f.invoice_id = q.id), 0),
      'is_demo_upload', q.is_demo_upload
    ) order by q.invoice_date asc)
    from (
      select i.id, i.invoice_number, i.invoice_date, i.created_at, i.supplier_id, i.status,
             i.subtotal, i.tax, i.total, i.is_demo_upload
      from public.invoices i
      where i.restaurant_id = v_restaurant and i.is_demo_upload = false
      union all
      (select i.id, i.invoice_number, i.invoice_date, i.created_at, i.supplier_id, i.status,
              i.subtotal, i.tax, i.total, i.is_demo_upload
       from public.invoices i
       where i.restaurant_id = v_restaurant and i.is_demo_upload = true
       order by i.created_at desc
       limit 10)
    ) q
    left join public.suppliers s on s.id = q.supplier_id
  ), '[]'::jsonb);
end;
$$;

-- ---------------------------------------------------------------------------
-- 5. SHA-256 hash chaining inside Postgres.
-- ---------------------------------------------------------------------------

-- The chain is authoritative server-side: NEW.response_hash is always derived
-- from the previous response on the same dispute, never trusted from the client.
create or replace function private.hash_chain_dispute_response()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_prev text;
begin
  select dr.response_hash into v_prev
  from public.dispute_responses dr
  where dr.dispute_id = NEW.dispute_id
  order by dr.created_at desc, dr.id desc
  limit 1;

  NEW.response_hash := left(
    encode(extensions.digest(NEW.dispute_id::text || ':' || coalesce(v_prev, '') || ':' || NEW.body, 'sha256'), 'hex'),
    32
  );
  return NEW;
end;
$$;

revoke all on function private.hash_chain_dispute_response() from public, anon, authenticated;

drop trigger if exists trg_dispute_responses_hash_chain on public.dispute_responses;
create trigger trg_dispute_responses_hash_chain
  before insert on public.dispute_responses
  for each row
  execute function private.hash_chain_dispute_response();

-- supplier_respond now ignores the client-supplied hash entirely (p_hash is kept
-- only for signature compatibility) and lets the trigger compute the hash. For
-- the demo restaurant it also caps non-seeded responses per dispute at 15 so a
-- judging visitor cannot flood the demo thread.
create or replace function public.supplier_respond(p_token uuid, p_body text, p_hash text default null)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_link public.share_links%rowtype;
  v_hash text;
  v_seeded_cutoff timestamptz := '2026-12-01T00:00:00Z'::timestamptz;
  v_count int;
begin
  select * into v_link from public.share_links sl where sl.token = p_token;

  if not found or v_link.revoked_at is not null or v_link.expires_at < now() then
    return jsonb_build_object('ok', false, 'reason', 'invalid_or_expired');
  end if;

  if p_body is null or length(trim(p_body)) < 2 or length(p_body) > 4000 then
    return jsonb_build_object('ok', false, 'reason', 'invalid_body');
  end if;

  if v_link.restaurant_id = '00000000-b1a5-4647-9a11-de1000000001' then
    select count(*) into v_count
    from public.dispute_responses dr
    where dr.dispute_id = v_link.dispute_id
      and dr.created_at > v_seeded_cutoff;

    if v_count >= 15 then
      return jsonb_build_object('ok', false, 'reason', 'demo_thread_full');
    end if;
  end if;

  insert into public.dispute_responses (dispute_id, restaurant_id, actor, body)
  values (v_link.dispute_id, v_link.restaurant_id, 'supplier', left(trim(p_body), 4000))
  returning response_hash into v_hash;

  update public.disputes
  set status = 'countered', updated_at = now()
  where id = v_link.dispute_id and status in ('sent', 'acknowledged');

  insert into public.audit_events (restaurant_id, actor_type, action, entity_type, entity_id, detail)
  values (v_link.restaurant_id, 'supplier', 'portal_response', 'dispute', v_link.dispute_id::text,
          jsonb_build_object('hash', v_hash));

  return jsonb_build_object('ok', true, 'hash', v_hash);
end;
$$;

-- supplier_portal exposes the authoritative hash of each response.
create or replace function public.supplier_portal(p_token uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_link public.share_links%rowtype;
  v_result jsonb;
begin
  select * into v_link from public.share_links sl where sl.token = p_token;

  if not found then
    return jsonb_build_object('valid', false, 'reason', 'not_found');
  end if;
  if v_link.revoked_at is not null then
    return jsonb_build_object('valid', false, 'reason', 'revoked');
  end if;
  if v_link.expires_at < now() then
    return jsonb_build_object('valid', false, 'reason', 'expired');
  end if;

  update public.share_links
  set view_count = view_count + 1, last_viewed_at = now()
  where id = v_link.id;

  select jsonb_build_object(
    'valid', true,
    'expires_at', v_link.expires_at,
    'supplier', (select jsonb_build_object('name', s.name) from public.suppliers s where s.id = d.supplier_id),
    'restaurant', (select jsonb_build_object('name', r.name) from public.restaurants r where r.id = d.restaurant_id),
    'dispute', jsonb_build_object(
      'id', d.id, 'title', d.title, 'status', d.status,
      'claim_total', d.claim_total, 'supplier_message', d.supplier_message, 'created_at', d.created_at
    ),
    'flags', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', f.id, 'flag_type', f.flag_type, 'amount', f.amount,
        'summary', f.evidence->>'summary', 'evidence', f.evidence->'portal'
      ))
      from public.flags f where f.dispute_id = d.id
    ), '[]'::jsonb),
    'responses', coalesce((
      select jsonb_agg(jsonb_build_object('actor', dr.actor, 'body', dr.body, 'response_hash', dr.response_hash, 'created_at', dr.created_at) order by dr.created_at)
      from public.dispute_responses dr where dr.dispute_id = d.id
    ), '[]'::jsonb)
  ) into v_result
  from public.disputes d
  where d.id = v_link.dispute_id;

  insert into public.audit_events (restaurant_id, actor_type, action, entity_type, entity_id, detail)
  values (v_link.restaurant_id, 'supplier', 'portal_view', 'dispute', v_link.dispute_id::text,
          jsonb_build_object('view_count', v_link.view_count + 1));

  return v_result;
end;
$$;

grant execute on function public.supplier_portal(uuid) to anon, authenticated;
grant execute on function public.supplier_respond(uuid, text, text) to anon, authenticated;

-- ---------------------------------------------------------------------------
-- 6. Invoice-level (line-less) flags in copilot_lines and demo_dataset.
-- ---------------------------------------------------------------------------

-- Same 15 columns, same order, same types; UNION ALL with the invoice-level
-- flags (f.invoice_line_id is null) that the old line-only view silently dropped
-- — the $82.98 duplicate-invoice flag was invisible to the copilot.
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
  1::numeric as quantity,
  'invoice'::text as unit,
  i.total as unit_price,
  i.total as extended,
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

-- Backfill the matching invoice-level row into demo_dataset so the anon baseline
-- includes the $82.98 duplicate flag (261.27 = 178.29 line-level + 82.98). Guarded
-- by NOT EXISTS so re-running the migration changes nothing.
insert into public.demo_dataset (
  restaurant_name, supplier_name, invoice_number, invoice_date, line_number,
  raw_description, canonical_name, quantity, unit, unit_price, extended,
  pack_size, pack_unit, flag_type, flag_amount
)
select
  r.name,
  s.name,
  i.invoice_number,
  i.invoice_date,
  0,
  coalesce(f.evidence->>'summary', 'Invoice-level flag: ' || coalesce(i.invoice_number, '')),
  null::text,
  1::numeric,
  'invoice'::text,
  i.total,
  i.total,
  null::numeric,
  null::text,
  f.flag_type,
  f.amount
from public.flags f
join public.invoices i on i.id = f.invoice_id
join public.restaurants r on r.id = i.restaurant_id
left join public.suppliers s on s.id = i.supplier_id
where i.restaurant_id = '00000000-b1a5-4647-9a11-de1000000001'
  and i.is_demo_upload = false
  and f.restaurant_id = '00000000-b1a5-4647-9a11-de1000000001'
  and f.invoice_line_id is null
  and not exists (
    select 1 from public.demo_dataset dd
    where dd.invoice_number = i.invoice_number
      and dd.line_number = 0
      and dd.flag_type = f.flag_type
  );

-- ---------------------------------------------------------------------------
-- 7. Atomic daily budget RPC (service role only).
-- ---------------------------------------------------------------------------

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
begin
  if p_units <= 0 or p_units > p_ceiling then
    return jsonb_build_object('ok', false, 'used', 0, 'ceiling', p_ceiling);
  end if;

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
