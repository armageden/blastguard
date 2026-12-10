-- BlastGuard migration 01: extensions, private helpers, tenancy core.
-- RLS is enabled on every public table here and in every later migration.

create extension if not exists pgcrypto;
create extension if not exists pg_trgm;
create extension if not exists unaccent;

create schema if not exists private;

-- ---------------------------------------------------------------------------
-- private helpers: SECURITY DEFINER, isolated in the private schema, empty
-- search_path, every name qualified. Only ever called from RLS policies.
-- ---------------------------------------------------------------------------

create or replace function private.my_restaurant_ids()
returns setof uuid
language sql
stable
security definer
set search_path = ''
as $$
  select rm.restaurant_id
  from public.restaurant_members rm
  where rm.user_id = (select auth.uid())
$$;

create or replace function private.is_restaurant_admin(p_restaurant uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.restaurant_members rm
    where rm.restaurant_id = p_restaurant
      and rm.user_id = (select auth.uid())
      and rm.role in ('owner', 'admin')
  )
$$;

revoke all on function private.my_restaurant_ids() from public, anon, authenticated;
revoke all on function private.is_restaurant_admin(uuid) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- restaurants
-- ---------------------------------------------------------------------------

create table public.restaurants (
  id uuid primary key default gen_random_uuid(),
  -- Nullable: the seeded demo restaurant has no owner. Real restaurants always
  -- have one (the sign-up bootstrap inserts it). The FK still protects real rows.
  owner_id text default auth.uid() references auth."user"(id) on delete cascade,
  name text not null,
  timezone text not null default 'America/Chicago',
  currency text not null default 'USD',
  demo boolean not null default false,
  created_at timestamptz not null default now()
);

alter table public.restaurants enable row level security;

create policy restaurants_member_select on public.restaurants
  for select to authenticated
  using (id in (select private.my_restaurant_ids()) or owner_id = (select auth.uid()));

create policy restaurants_insert on public.restaurants
  for insert to authenticated
  with check (owner_id = (select auth.uid()));

create policy restaurants_admin_update on public.restaurants
  for update to authenticated
  using (private.is_restaurant_admin(id) or owner_id = (select auth.uid()))
  with check (private.is_restaurant_admin(id) or owner_id = (select auth.uid()));

grant select, insert, update on public.restaurants to authenticated;

-- ---------------------------------------------------------------------------
-- restaurant_members
-- ---------------------------------------------------------------------------

create table public.restaurant_members (
  id uuid primary key default gen_random_uuid(),
  restaurant_id uuid not null references public.restaurants(id) on delete cascade,
  user_id text not null references auth."user"(id) on delete cascade,
  role text not null default 'staff' check (role in ('owner', 'admin', 'staff')),
  created_at timestamptz not null default now(),
  unique (restaurant_id, user_id)
);

create index restaurant_members_restaurant_idx on public.restaurant_members (restaurant_id);
create index restaurant_members_user_idx on public.restaurant_members (user_id);

alter table public.restaurant_members enable row level security;

create policy restaurant_members_select on public.restaurant_members
  for select to authenticated
  using (
    user_id = (select auth.uid())
    or restaurant_id in (select private.my_restaurant_ids())
  );

-- bootstrap: a user may seat themselves as owner of a restaurant they own;
-- admins may add anyone else.
create policy restaurant_members_insert_bootstrap on public.restaurant_members
  for insert to authenticated
  with check (
    (role = 'owner' and user_id = (select auth.uid()))
    or private.is_restaurant_admin(restaurant_id)
  );

create policy restaurant_members_admin_update on public.restaurant_members
  for update to authenticated
  using (private.is_restaurant_admin(restaurant_id))
  with check (private.is_restaurant_admin(restaurant_id));

create policy restaurant_members_admin_delete on public.restaurant_members
  for delete to authenticated
  using (private.is_restaurant_admin(restaurant_id));

grant select, insert, update, delete on public.restaurant_members to authenticated;
