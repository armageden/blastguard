-- BlastGuard migration 06: the narrow SECURITY DEFINER windows.
--
-- The rule everywhere else in this schema is "RLS decides". These functions are
-- the deliberate, documented exceptions: each is a fixed-shape, read-mostly
-- window onto exactly one demo restaurant or exactly one shared dispute. They
-- live in `public` so anon/authenticated can execute them, but they are written
-- with fully-qualified names, an empty search_path, and no dynamic input that
-- can influence what rows are touched.

-- ---------------------------------------------------------------------------
-- Demo exposure (read-only, demo restaurant only)
-- ---------------------------------------------------------------------------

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
        'lines', (select count(*) from public.invoice_lines l where l.restaurant_id = v_restaurant),
        'flags', (select count(*) from public.flags f where f.restaurant_id = v_restaurant),
        'flagged_amount', coalesce((select sum(f.amount) from public.flags f where f.restaurant_id = v_restaurant), 0),
        'recovered_amount', coalesce((select sum(f.amount) from public.flags f where f.restaurant_id = v_restaurant and f.status = 'recovered'), 0),
        'open_amount', coalesce((select sum(f.amount) from public.flags f where f.restaurant_id = v_restaurant and f.status in ('open','disputed')), 0),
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
        where f.restaurant_id = v_restaurant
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
        where f.restaurant_id = v_restaurant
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
      'id', i.id,
      'invoice_number', i.invoice_number,
      'invoice_date', i.invoice_date,
      'supplier_name', s.name,
      'supplier_id', i.supplier_id,
      'status', i.status,
      'subtotal', i.subtotal,
      'tax', i.tax,
      'total', i.total,
      'line_count', (select count(*) from public.invoice_lines l where l.invoice_id = i.id),
      'flag_count', (select count(*) from public.flags f where f.invoice_id = i.id),
      'flag_amount', coalesce((select sum(f.amount) from public.flags f where f.invoice_id = i.id), 0),
      'is_demo_upload', i.is_demo_upload
    ) order by i.invoice_date asc)
    from public.invoices i
    left join public.suppliers s on s.id = i.supplier_id
    where i.restaurant_id = v_restaurant
  ), '[]'::jsonb);
end;
$$;

create or replace function public.demo_invoice(p_invoice uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_restaurant uuid;
  v_invoice jsonb;
  v_lines jsonb;
  v_flags jsonb;
begin
  select r.id into v_restaurant from public.restaurants r where r.demo = true order by r.created_at asc limit 1;
  if v_restaurant is null then
    return null;
  end if;

  if not exists (select 1 from public.invoices i where i.id = p_invoice and i.restaurant_id = v_restaurant) then
    return null;
  end if;

  select jsonb_build_object(
    'id', i.id, 'invoice_number', i.invoice_number, 'invoice_date', i.invoice_date,
    'supplier_name', s.name, 'supplier_id', i.supplier_id, 'status', i.status,
    'subtotal', i.subtotal, 'tax', i.tax, 'total', i.total, 'computed_subtotal', i.computed_subtotal,
    'file_key', i.file_key, 'file_mime', i.file_mime, 'page_count', i.page_count,
    'extraction_confidence', i.extraction_confidence, 'is_demo_upload', i.is_demo_upload
  ) into v_invoice
  from public.invoices i
  left join public.suppliers s on s.id = i.supplier_id
  where i.id = p_invoice;

  select coalesce(jsonb_agg(jsonb_build_object(
    'id', l.id, 'line_number', l.line_number, 'raw_description', l.raw_description,
    'catalog_item_id', l.catalog_item_id, 'canonical_name', ci.canonical_name,
    'match_score', l.match_score, 'quantity', l.quantity, 'unit', l.unit,
    'unit_price', l.unit_price, 'extended', l.extended,
    'pack_size', l.pack_size, 'pack_unit', l.pack_unit, 'bbox', l.bbox
  ) order by l.line_number), '[]'::jsonb) into v_lines
  from public.invoice_lines l
  left join public.catalog_items ci on ci.id = l.catalog_item_id
  where l.invoice_id = p_invoice;

  select coalesce(jsonb_agg(jsonb_build_object(
    'id', f.id, 'flag_type', f.flag_type, 'severity', f.severity, 'amount', f.amount,
    'status', f.status, 'invoice_line_id', f.invoice_line_id, 'evidence', f.evidence
  )), '[]'::jsonb) into v_flags
  from public.flags f
  where f.invoice_id = p_invoice;

  return jsonb_build_object('invoice', v_invoice, 'lines', v_lines, 'flags', v_flags);
end;
$$;

create or replace function public.demo_disputes()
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
      'id', d.id, 'title', d.title, 'status', d.status, 'claim_total', d.claim_total,
      'recovered_amount', d.recovered_amount, 'supplier_name', s.name,
      'created_at', d.created_at,
      'share_token', (select sl.token::text from public.share_links sl where sl.dispute_id = d.id and sl.revoked_at is null order by sl.created_at desc limit 1),
      'response_count', (select count(*) from public.dispute_responses dr where dr.dispute_id = d.id),
      'responses', coalesce((
        select jsonb_agg(jsonb_build_object('actor', dr.actor, 'body', dr.body, 'response_hash', dr.response_hash, 'created_at', dr.created_at) order by dr.created_at)
        from public.dispute_responses dr where dr.dispute_id = d.id
      ), '[]'::jsonb),
      'flags', coalesce((
        select jsonb_agg(jsonb_build_object('id', f.id, 'flag_type', f.flag_type, 'amount', f.amount, 'summary', f.evidence->>'summary'))
        from public.flags f where f.dispute_id = d.id
      ), '[]'::jsonb)
    ) order by d.created_at desc)
    from public.disputes d
    left join public.suppliers s on s.id = d.supplier_id
    where d.restaurant_id = v_restaurant
  ), '[]'::jsonb);
end;
$$;

grant execute on function public.demo_dashboard() to anon, authenticated;
grant execute on function public.demo_invoices() to anon, authenticated;
grant execute on function public.demo_invoice(uuid) to anon, authenticated;
grant execute on function public.demo_disputes() to anon, authenticated;

-- ---------------------------------------------------------------------------
-- Supplier portal (read one shared dispute; respond through supplier_respond)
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
      select jsonb_agg(jsonb_build_object('actor', dr.actor, 'body', dr.body, 'created_at', dr.created_at) order by dr.created_at)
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

create or replace function public.supplier_respond(p_token uuid, p_body text, p_hash text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_link public.share_links%rowtype;
begin
  select * into v_link from public.share_links sl where sl.token = p_token;

  if not found or v_link.revoked_at is not null or v_link.expires_at < now() then
    return jsonb_build_object('ok', false, 'reason', 'invalid_or_expired');
  end if;

  if p_body is null or length(trim(p_body)) < 2 or length(p_body) > 4000 then
    return jsonb_build_object('ok', false, 'reason', 'invalid_body');
  end if;

  insert into public.dispute_responses (dispute_id, restaurant_id, actor, body, response_hash)
  values (v_link.dispute_id, v_link.restaurant_id, 'supplier', left(trim(p_body), 4000), p_hash);

  update public.disputes
  set status = 'countered', updated_at = now()
  where id = v_link.dispute_id and status in ('sent', 'acknowledged');

  insert into public.audit_events (restaurant_id, actor_type, action, entity_type, entity_id, detail)
  values (v_link.restaurant_id, 'supplier', 'portal_response', 'dispute', v_link.dispute_id::text,
          jsonb_build_object('hash', p_hash));

  return jsonb_build_object('ok', true);
end;
$$;

grant execute on function public.supplier_portal(uuid) to anon, authenticated;
grant execute on function public.supplier_respond(uuid, text, text) to anon, authenticated;
