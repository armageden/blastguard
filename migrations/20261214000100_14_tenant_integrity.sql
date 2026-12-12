-- BlastGuard migration 14: tenant-integrity hardening.
--
-- Closes a confirmed cross-tenant exploit. The RLS insert/update policies on
-- public.flags, public.dispute_responses and the other child tables only proved
-- that the ROW's restaurant_id belonged to the caller — they never proved the
-- referenced foreign keys (invoice_id, dispute_id, invoice_line_id, supplier_id,
-- catalog_item_id) belonged to the SAME restaurant. A malicious tenant could
-- therefore point a row at another tenant's object and have it surface inside
-- the victim's supplier portal (response rendered as actor='restaurant' =
-- impersonation, hash-chained) or leak victim data through joins (copilot_lines
-- and the reconciler join on the FK, not on restaurant_id).
--
-- Two layers, both idempotent and style-consistent with migrations 12/13:
--   1. WITH CHECK policies now prove every referenced object shares the row's
--      restaurant_id via EXISTS subqueries. Nullable FKs (flags.invoice_line_id,
--      flags.dispute_id, invoices.supplier_id, disputes.supplier_id) allow NULL.
--   2. public.supplier_portal() is recreated with the identical signature, JSON
--      shape and grants, but its child queries are scoped to d.restaurant_id, so
--      even a legacy/malformed row cannot cross the tenant boundary in the portal.
--
-- No table, column, seed or grant is changed. Every policy is dropped-if-exists
-- before create; the function is create-or-replace.

-- ---------------------------------------------------------------------------
-- 1. flags: invoice_id, invoice_line_id (null ok), dispute_id (null ok) must
--    belong to the row's restaurant. Insert and update both enforced.
-- ---------------------------------------------------------------------------

drop policy if exists flags_member_insert on public.flags;
create policy flags_member_insert on public.flags
  for insert to authenticated
  with check (
    restaurant_id in (select private.my_restaurant_ids())
    and exists (
      select 1 from public.invoices i
      where i.id = flags.invoice_id
        and i.restaurant_id = flags.restaurant_id
    )
    and (
      flags.invoice_line_id is null
      or exists (
        select 1 from public.invoice_lines l
        where l.id = flags.invoice_line_id
          and l.restaurant_id = flags.restaurant_id
      )
    )
    and (
      flags.dispute_id is null
      or exists (
        select 1 from public.disputes d
        where d.id = flags.dispute_id
          and d.restaurant_id = flags.restaurant_id
      )
    )
  );

drop policy if exists flags_member_update on public.flags;
create policy flags_member_update on public.flags
  for update to authenticated
  using (restaurant_id in (select private.my_restaurant_ids()))
  with check (
    restaurant_id in (select private.my_restaurant_ids())
    and exists (
      select 1 from public.invoices i
      where i.id = flags.invoice_id
        and i.restaurant_id = flags.restaurant_id
    )
    and (
      flags.invoice_line_id is null
      or exists (
        select 1 from public.invoice_lines l
        where l.id = flags.invoice_line_id
          and l.restaurant_id = flags.restaurant_id
      )
    )
    and (
      flags.dispute_id is null
      or exists (
        select 1 from public.disputes d
        where d.id = flags.dispute_id
          and d.restaurant_id = flags.restaurant_id
      )
    )
  );

-- ---------------------------------------------------------------------------
-- 2. dispute_responses: dispute_id must belong to the row's restaurant. The
--    actor = 'restaurant' rule from migration 04 is preserved.
-- ---------------------------------------------------------------------------

drop policy if exists dispute_responses_member_insert on public.dispute_responses;
create policy dispute_responses_member_insert on public.dispute_responses
  for insert to authenticated
  with check (
    restaurant_id in (select private.my_restaurant_ids())
    and actor = 'restaurant'
    and exists (
      select 1 from public.disputes d
      where d.id = dispute_responses.dispute_id
        and d.restaurant_id = dispute_responses.restaurant_id
    )
  );

-- ---------------------------------------------------------------------------
-- 3. invoice_lines: invoice_id must belong to the row's restaurant. A line
--    pointing at another tenant's invoice exposes that invoice's number and
--    supplier through the copilot's join.
-- ---------------------------------------------------------------------------

drop policy if exists invoice_lines_member_insert on public.invoice_lines;
create policy invoice_lines_member_insert on public.invoice_lines
  for insert to authenticated
  with check (
    restaurant_id in (select private.my_restaurant_ids())
    and exists (
      select 1 from public.invoices i
      where i.id = invoice_lines.invoice_id
        and i.restaurant_id = invoice_lines.restaurant_id
    )
  );

drop policy if exists invoice_lines_member_update on public.invoice_lines;
create policy invoice_lines_member_update on public.invoice_lines
  for update to authenticated
  using (restaurant_id in (select private.my_restaurant_ids()))
  with check (
    restaurant_id in (select private.my_restaurant_ids())
    and exists (
      select 1 from public.invoices i
      where i.id = invoice_lines.invoice_id
        and i.restaurant_id = invoice_lines.restaurant_id
    )
  );

-- ---------------------------------------------------------------------------
-- 4. invoices: supplier_id (null ok) must belong to the row's restaurant.
-- ---------------------------------------------------------------------------

drop policy if exists invoices_member_insert on public.invoices;
create policy invoices_member_insert on public.invoices
  for insert to authenticated
  with check (
    restaurant_id in (select private.my_restaurant_ids())
    and (
      supplier_id is null
      or exists (
        select 1 from public.suppliers s
        where s.id = invoices.supplier_id
          and s.restaurant_id = invoices.restaurant_id
      )
    )
  );

drop policy if exists invoices_member_update on public.invoices;
create policy invoices_member_update on public.invoices
  for update to authenticated
  using (restaurant_id in (select private.my_restaurant_ids()))
  with check (
    restaurant_id in (select private.my_restaurant_ids())
    and (
      supplier_id is null
      or exists (
        select 1 from public.suppliers s
        where s.id = invoices.supplier_id
          and s.restaurant_id = invoices.restaurant_id
      )
    )
  );

-- ---------------------------------------------------------------------------
-- 5. disputes: supplier_id (null ok) must belong to the row's restaurant.
-- ---------------------------------------------------------------------------

drop policy if exists disputes_member_insert on public.disputes;
create policy disputes_member_insert on public.disputes
  for insert to authenticated
  with check (
    restaurant_id in (select private.my_restaurant_ids())
    and (
      supplier_id is null
      or exists (
        select 1 from public.suppliers s
        where s.id = disputes.supplier_id
          and s.restaurant_id = disputes.restaurant_id
      )
    )
  );

drop policy if exists disputes_member_update on public.disputes;
create policy disputes_member_update on public.disputes
  for update to authenticated
  using (restaurant_id in (select private.my_restaurant_ids()))
  with check (
    restaurant_id in (select private.my_restaurant_ids())
    and (
      supplier_id is null
      or exists (
        select 1 from public.suppliers s
        where s.id = disputes.supplier_id
          and s.restaurant_id = disputes.restaurant_id
      )
    )
  );

-- ---------------------------------------------------------------------------
-- 6. catalog_prices: catalog_item_id must belong to the row's restaurant. The
--    reconciler reads catalog_prices with the service role filtered only by
--    catalog_item_id, so an injected cross-tenant row would poison a victim's
--    contract prices.
-- ---------------------------------------------------------------------------

drop policy if exists catalog_prices_member_insert on public.catalog_prices;
create policy catalog_prices_member_insert on public.catalog_prices
  for insert to authenticated
  with check (
    restaurant_id in (select private.my_restaurant_ids())
    and exists (
      select 1 from public.catalog_items ci
      where ci.id = catalog_prices.catalog_item_id
        and ci.restaurant_id = catalog_prices.restaurant_id
    )
  );

drop policy if exists catalog_prices_member_update on public.catalog_prices;
create policy catalog_prices_member_update on public.catalog_prices
  for update to authenticated
  using (restaurant_id in (select private.my_restaurant_ids()))
  with check (
    restaurant_id in (select private.my_restaurant_ids())
    and exists (
      select 1 from public.catalog_items ci
      where ci.id = catalog_prices.catalog_item_id
        and ci.restaurant_id = catalog_prices.restaurant_id
    )
  );

-- ---------------------------------------------------------------------------
-- 7. supplier_portal(): same signature, same JSON shape, same grants — but the
--    child queries are now scoped to the dispute's restaurant, and the supplier
--    is matched by restaurant too. Defense in depth: the portal can no longer
--    render a cross-tenant row even if one somehow exists.
-- ---------------------------------------------------------------------------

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
    'supplier', (select jsonb_build_object('name', s.name)
                 from public.suppliers s
                 where s.id = d.supplier_id
                   and s.restaurant_id = d.restaurant_id),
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
      from public.flags f
      where f.dispute_id = d.id
        and f.restaurant_id = d.restaurant_id
    ), '[]'::jsonb),
    'responses', coalesce((
      select jsonb_agg(jsonb_build_object('actor', dr.actor, 'body', dr.body, 'response_hash', dr.response_hash, 'created_at', dr.created_at) order by dr.created_at)
      from public.dispute_responses dr
      where dr.dispute_id = d.id
        and dr.restaurant_id = d.restaurant_id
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
