-- BlastGuard migration 02: suppliers, catalog items, agreed prices.

create table public.suppliers (
  id uuid primary key default gen_random_uuid(),
  restaurant_id uuid not null references public.restaurants(id) on delete cascade,
  name text not null,
  normalized_name text not null,
  contact_email text,
  created_at timestamptz not null default now()
);

create index suppliers_restaurant_idx on public.suppliers (restaurant_id);
create index suppliers_normalized_trgm on public.suppliers using gin (normalized_name gin_trgm_ops);

alter table public.suppliers enable row level security;

create policy suppliers_member_select on public.suppliers
  for select to authenticated
  using (restaurant_id in (select private.my_restaurant_ids()));
create policy suppliers_member_insert on public.suppliers
  for insert to authenticated
  with check (restaurant_id in (select private.my_restaurant_ids()));
create policy suppliers_member_update on public.suppliers
  for update to authenticated
  using (restaurant_id in (select private.my_restaurant_ids()))
  with check (restaurant_id in (select private.my_restaurant_ids()));
create policy suppliers_member_delete on public.suppliers
  for delete to authenticated
  using (restaurant_id in (select private.my_restaurant_ids()));

grant select, insert, update, delete on public.suppliers to authenticated;

create table public.catalog_items (
  id uuid primary key default gen_random_uuid(),
  restaurant_id uuid not null references public.restaurants(id) on delete cascade,
  supplier_id uuid references public.suppliers(id) on delete set null,
  sku text,
  canonical_name text not null,
  normalized_name text not null,
  pack_size numeric,
  pack_unit text,
  embedding vector(256),
  created_at timestamptz not null default now()
);

create index catalog_items_restaurant_idx on public.catalog_items (restaurant_id);
create index catalog_items_normalized_trgm on public.catalog_items using gin (normalized_name gin_trgm_ops);

alter table public.catalog_items enable row level security;

create policy catalog_items_member_select on public.catalog_items
  for select to authenticated
  using (restaurant_id in (select private.my_restaurant_ids()));
create policy catalog_items_member_insert on public.catalog_items
  for insert to authenticated
  with check (restaurant_id in (select private.my_restaurant_ids()));
create policy catalog_items_member_update on public.catalog_items
  for update to authenticated
  using (restaurant_id in (select private.my_restaurant_ids()))
  with check (restaurant_id in (select private.my_restaurant_ids()));
create policy catalog_items_member_delete on public.catalog_items
  for delete to authenticated
  using (restaurant_id in (select private.my_restaurant_ids()));

grant select, insert, update, delete on public.catalog_items to authenticated;

create table public.catalog_prices (
  id uuid primary key default gen_random_uuid(),
  catalog_item_id uuid not null references public.catalog_items(id) on delete cascade,
  restaurant_id uuid not null references public.restaurants(id) on delete cascade,
  unit_price numeric not null check (unit_price >= 0),
  pack_size numeric,
  pack_unit text,
  effective_from date not null default current_date,
  effective_to date,
  source text not null default 'invoice',
  created_at timestamptz not null default now()
);

create index catalog_prices_item_idx on public.catalog_prices (catalog_item_id);
create index catalog_prices_restaurant_idx on public.catalog_prices (restaurant_id);

alter table public.catalog_prices enable row level security;

create policy catalog_prices_member_select on public.catalog_prices
  for select to authenticated
  using (restaurant_id in (select private.my_restaurant_ids()));
create policy catalog_prices_member_insert on public.catalog_prices
  for insert to authenticated
  with check (restaurant_id in (select private.my_restaurant_ids()));
create policy catalog_prices_member_update on public.catalog_prices
  for update to authenticated
  using (restaurant_id in (select private.my_restaurant_ids()))
  with check (restaurant_id in (select private.my_restaurant_ids()));
create policy catalog_prices_member_delete on public.catalog_prices
  for delete to authenticated
  using (restaurant_id in (select private.my_restaurant_ids()));

grant select, insert, update, delete on public.catalog_prices to authenticated;
