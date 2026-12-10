-- BlastGuard migration 04: flags, disputes, share links, supplier responses.

create table public.flags (
  id uuid primary key default gen_random_uuid(),
  restaurant_id uuid not null references public.restaurants(id) on delete cascade,
  invoice_id uuid not null references public.invoices(id) on delete cascade,
  invoice_line_id uuid references public.invoice_lines(id) on delete cascade,
  flag_type text not null check (flag_type in (
    'price_creep', 'price_vs_catalog', 'shrinkflation', 'duplicate_invoice', 'math_error'
  )),
  severity text not null default 'medium' check (severity in ('low','medium','high')),
  amount numeric not null default 0 check (amount >= 0),
  status text not null default 'open' check (status in ('open','disputed','recovered','dismissed')),
  evidence jsonb not null default '{}'::jsonb,
  dispute_id uuid,
  created_at timestamptz not null default now()
);

create index flags_restaurant_idx on public.flags (restaurant_id);
create index flags_invoice_idx on public.flags (invoice_id);
create index flags_line_idx on public.flags (invoice_line_id);

alter table public.flags enable row level security;

create policy flags_member_select on public.flags
  for select to authenticated
  using (restaurant_id in (select private.my_restaurant_ids()));
create policy flags_member_insert on public.flags
  for insert to authenticated
  with check (restaurant_id in (select private.my_restaurant_ids()));
create policy flags_member_update on public.flags
  for update to authenticated
  using (restaurant_id in (select private.my_restaurant_ids()))
  with check (restaurant_id in (select private.my_restaurant_ids()));
create policy flags_member_delete on public.flags
  for delete to authenticated
  using (restaurant_id in (select private.my_restaurant_ids()));

grant select, insert, update, delete on public.flags to authenticated;

create table public.disputes (
  id uuid primary key default gen_random_uuid(),
  restaurant_id uuid not null references public.restaurants(id) on delete cascade,
  supplier_id uuid references public.suppliers(id) on delete set null,
  title text not null,
  status text not null default 'draft'
    check (status in ('draft','sent','acknowledged','countered','resolved','written_off')),
  claim_total numeric not null default 0,
  recovered_amount numeric,
  supplier_message text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.flags
  add constraint flags_dispute_fk foreign key (dispute_id) references public.disputes(id) on delete set null;

create index disputes_restaurant_idx on public.disputes (restaurant_id);

alter table public.disputes enable row level security;

create policy disputes_member_select on public.disputes
  for select to authenticated
  using (restaurant_id in (select private.my_restaurant_ids()));
create policy disputes_member_insert on public.disputes
  for insert to authenticated
  with check (restaurant_id in (select private.my_restaurant_ids()));
create policy disputes_member_update on public.disputes
  for update to authenticated
  using (restaurant_id in (select private.my_restaurant_ids()))
  with check (restaurant_id in (select private.my_restaurant_ids()));
create policy disputes_member_delete on public.disputes
  for delete to authenticated
  using (restaurant_id in (select private.my_restaurant_ids()));

grant select, insert, update, delete on public.disputes to authenticated;

-- share_links: NO grants to authenticated or anon. The service role manages them,
-- and suppliers reach them only through the supplier_portal / supplier_respond
-- SECURITY DEFINER functions. This is the zero-trust boundary of the portal.
create table public.share_links (
  id uuid primary key default gen_random_uuid(),
  token uuid not null default gen_random_uuid() unique,
  dispute_id uuid not null references public.disputes(id) on delete cascade,
  restaurant_id uuid not null references public.restaurants(id) on delete cascade,
  expires_at timestamptz not null default (now() + interval '14 days'),
  revoked_at timestamptz,
  created_by text references auth."user"(id) on delete set null,
  view_count int not null default 0,
  last_viewed_at timestamptz,
  created_at timestamptz not null default now()
);

create index share_links_token_idx on public.share_links (token);

alter table public.share_links enable row level security;

create policy share_links_member_select on public.share_links
  for select to authenticated
  using (restaurant_id in (select private.my_restaurant_ids()));

grant select on public.share_links to authenticated;

create table public.dispute_responses (
  id uuid primary key default gen_random_uuid(),
  dispute_id uuid not null references public.disputes(id) on delete cascade,
  restaurant_id uuid not null references public.restaurants(id) on delete cascade,
  actor text not null check (actor in ('restaurant','supplier')),
  body text not null,
  response_hash text,
  created_at timestamptz not null default now()
);

create index dispute_responses_dispute_idx on public.dispute_responses (dispute_id);

alter table public.dispute_responses enable row level security;

create policy dispute_responses_member_select on public.dispute_responses
  for select to authenticated
  using (restaurant_id in (select private.my_restaurant_ids()));
create policy dispute_responses_member_insert on public.dispute_responses
  for insert to authenticated
  with check (restaurant_id in (select private.my_restaurant_ids()) and actor = 'restaurant');

grant select, insert on public.dispute_responses to authenticated;
