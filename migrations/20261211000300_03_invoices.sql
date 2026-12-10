-- BlastGuard migration 03: invoices, processing jobs, invoice lines.

create table public.invoices (
  id uuid primary key default gen_random_uuid(),
  restaurant_id uuid not null references public.restaurants(id) on delete cascade,
  supplier_id uuid references public.suppliers(id) on delete set null,
  invoice_number text,
  invoice_date date,
  file_key text,
  file_mime text,
  page_count int not null default 1,
  status text not null default 'uploaded'
    check (status in ('uploaded','extracting','extracted','analyzing','analyzed','error')),
  subtotal numeric,
  tax numeric,
  total numeric,
  computed_subtotal numeric,
  extraction jsonb,
  extraction_confidence numeric,
  error_message text,
  uploaded_by text references auth."user"(id) on delete set null,
  is_demo_upload boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index invoices_restaurant_idx on public.invoices (restaurant_id);
create index invoices_supplier_number_idx on public.invoices (restaurant_id, supplier_id, invoice_number);
create index invoices_date_idx on public.invoices (restaurant_id, invoice_date);

alter table public.invoices enable row level security;

create policy invoices_member_select on public.invoices
  for select to authenticated
  using (restaurant_id in (select private.my_restaurant_ids()));
create policy invoices_member_insert on public.invoices
  for insert to authenticated
  with check (restaurant_id in (select private.my_restaurant_ids()));
create policy invoices_member_update on public.invoices
  for update to authenticated
  using (restaurant_id in (select private.my_restaurant_ids()))
  with check (restaurant_id in (select private.my_restaurant_ids()));
create policy invoices_member_delete on public.invoices
  for delete to authenticated
  using (restaurant_id in (select private.my_restaurant_ids()));

grant select, insert, update, delete on public.invoices to authenticated;

create table public.processing_jobs (
  id uuid primary key default gen_random_uuid(),
  invoice_id uuid not null references public.invoices(id) on delete cascade,
  restaurant_id uuid not null references public.restaurants(id) on delete cascade,
  kind text not null default 'extract_analyze' check (kind in ('extract_analyze')),
  status text not null default 'queued' check (status in ('queued','running','done','error')),
  attempts int not null default 0,
  error_message text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index processing_jobs_invoice_idx on public.processing_jobs (invoice_id);

alter table public.processing_jobs enable row level security;

create policy processing_jobs_member_select on public.processing_jobs
  for select to authenticated
  using (restaurant_id in (select private.my_restaurant_ids()));
create policy processing_jobs_member_insert on public.processing_jobs
  for insert to authenticated
  with check (restaurant_id in (select private.my_restaurant_ids()));

grant select, insert on public.processing_jobs to authenticated;

create table public.invoice_lines (
  id uuid primary key default gen_random_uuid(),
  invoice_id uuid not null references public.invoices(id) on delete cascade,
  restaurant_id uuid not null references public.restaurants(id) on delete cascade,
  line_number int not null,
  raw_description text not null,
  catalog_item_id uuid references public.catalog_items(id) on delete set null,
  match_score numeric,
  quantity numeric,
  unit text,
  unit_price numeric,
  extended numeric,
  pack_size numeric,
  pack_unit text,
  bbox jsonb,
  embedding vector(256),
  created_at timestamptz not null default now()
);

create index invoice_lines_invoice_idx on public.invoice_lines (invoice_id);
create index invoice_lines_catalog_idx on public.invoice_lines (restaurant_id, catalog_item_id);
create index invoice_lines_raw_trgm on public.invoice_lines using gin (raw_description gin_trgm_ops);

alter table public.invoice_lines enable row level security;

create policy invoice_lines_member_select on public.invoice_lines
  for select to authenticated
  using (restaurant_id in (select private.my_restaurant_ids()));
create policy invoice_lines_member_insert on public.invoice_lines
  for insert to authenticated
  with check (restaurant_id in (select private.my_restaurant_ids()));
create policy invoice_lines_member_update on public.invoice_lines
  for update to authenticated
  using (restaurant_id in (select private.my_restaurant_ids()))
  with check (restaurant_id in (select private.my_restaurant_ids()));
create policy invoice_lines_member_delete on public.invoice_lines
  for delete to authenticated
  using (restaurant_id in (select private.my_restaurant_ids()));

grant select, insert, update, delete on public.invoice_lines to authenticated;
