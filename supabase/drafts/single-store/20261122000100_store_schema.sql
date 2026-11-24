-- Draft Phase 2 migration. Review against live constraints and row data first.
-- Existing products receive stock = 0; no inventory is fabricated.

alter table public.products
  add column if not exists stock integer not null default 0,
  add column if not exists active boolean not null default true;
alter table public.orders
  add column if not exists stock_deducted boolean not null default false;

do $migration$
begin
  if not exists (select 1 from pg_constraint where conrelid = 'public.products'::regclass and conname = 'products_price_positive') then
    alter table public.products add constraint products_price_positive check (price > 0) not valid;
  end if;
  if not exists (select 1 from pg_constraint where conrelid = 'public.products'::regclass and conname = 'products_old_price_positive') then
    alter table public.products add constraint products_old_price_positive check (old_price is null or old_price > 0) not valid;
  end if;
  if not exists (select 1 from pg_constraint where conrelid = 'public.products'::regclass and conname = 'products_stock_nonnegative') then
    alter table public.products add constraint products_stock_nonnegative check (stock >= 0) not valid;
  end if;
  if not exists (select 1 from pg_constraint where conrelid = 'public.orders'::regclass and conname = 'orders_total_nonnegative') then
    alter table public.orders add constraint orders_total_nonnegative check (total >= 0) not valid;
  end if;
  if not exists (select 1 from pg_constraint where conrelid = 'public.orders'::regclass and conname = 'orders_status_valid') then
    alter table public.orders add constraint orders_status_valid
      check (status in ('Processing', 'Shipped', 'Delivered', 'Cancelled')) not valid;
  end if;
  if not exists (select 1 from pg_constraint where conrelid = 'public.profiles'::regclass and conname = 'profiles_role_valid') then
    alter table public.profiles add constraint profiles_role_valid
      check (role in ('customer', 'admin')) not valid;
  end if;
end
$migration$;

create index if not exists products_active_category_idx on public.products (category, id) where active;
create index if not exists orders_user_created_at_idx on public.orders (user_id, created_at desc);
create index if not exists orders_status_created_at_idx on public.orders (status, created_at desc);

create table if not exists public.settings (
  id smallint primary key default 1 check (id = 1),
  shipping_fee numeric not null check (shipping_fee >= 0),
  free_shipping_threshold numeric not null check (free_shipping_threshold >= 0),
  updated_at timestamptz not null default now()
);
insert into public.settings (id, shipping_fee, free_shipping_threshold)
values (1, 75, 2000) on conflict (id) do nothing;

create table if not exists public.coupons (
  code text primary key check (code = upper(code) and length(code) between 1 and 64),
  percent integer not null check (percent between 1 and 100),
  active boolean not null default true,
  expires_at timestamptz,
  created_at timestamptz not null default now()
);

-- Preserve the coupon currently hardcoded in the storefront.
insert into public.coupons (code, percent, active)
values ('IRON15', 15, true) on conflict (code) do nothing;

-- The exported is_admin() uses auth.uid() while its search_path is empty.
-- Qualify auth.uid() explicitly so policy evaluation is independent of path.
create or replace function public.is_admin()
returns boolean
language sql
stable
security definer
set search_path = ''
as $function$
  select exists (
    select 1 from public.profiles
    where id = auth.uid() and role = 'admin'
  );
$function$;
revoke all on function public.is_admin() from public, anon, authenticated;
grant execute on function public.is_admin() to anon, authenticated;

-- Keep the existing signup trigger function private to the auth backend.
revoke all on function public.handle_new_user() from public, anon, authenticated;
grant execute on function public.handle_new_user() to supabase_auth_admin;

-- Relationships are introduced NOT VALID so legacy orphans do not make this
-- additive migration fail. Review/fix any orphans, then VALIDATE separately.
do $migration$
begin
  if not exists (
    select 1 from pg_constraint c
    join pg_attribute a on a.attrelid = c.conrelid and a.attnum = any(c.conkey)
    where c.contype = 'f' and c.conrelid = 'public.profiles'::regclass
      and c.confrelid = 'auth.users'::regclass and a.attname = 'id'
  ) then
    alter table public.profiles add constraint profiles_id_auth_users_fkey
      foreign key (id) references auth.users(id) on delete cascade not valid;
  end if;
  if not exists (
    select 1 from pg_constraint c
    join pg_attribute a on a.attrelid = c.conrelid and a.attnum = any(c.conkey)
    where c.contype = 'f' and c.conrelid = 'public.orders'::regclass
      and c.confrelid = 'auth.users'::regclass and a.attname = 'user_id'
  ) then
    alter table public.orders add constraint orders_user_id_auth_users_fkey
      foreign key (user_id) references auth.users(id) on delete restrict not valid;
  end if;
end
$migration$;

alter table public.products enable row level security;
alter table public.profiles enable row level security;
alter table public.orders enable row level security;
alter table public.settings enable row level security;
alter table public.coupons enable row level security;

-- Current export reports products/orders IDs without defaults. Add identity if
-- no identity or other default exists; retain IDs and advance generated values.
do $migration$
declare
  v_sequence text;
  v_max_id bigint;
begin
  if not exists (select 1 from pg_attribute where attrelid = 'public.products'::regclass and attname = 'id' and attidentity <> '')
     and (select pg_get_expr(d.adbin, d.adrelid) is null from pg_attribute a left join pg_attrdef d on d.adrelid = a.attrelid and d.adnum = a.attnum where a.attrelid = 'public.products'::regclass and a.attname = 'id') then
    alter table public.products alter column id add generated by default as identity;
  end if;
  if not exists (select 1 from pg_attribute where attrelid = 'public.orders'::regclass and attname = 'id' and attidentity <> '')
     and (select pg_get_expr(d.adbin, d.adrelid) is null from pg_attribute a left join pg_attrdef d on d.adrelid = a.attrelid and d.adnum = a.attnum where a.attrelid = 'public.orders'::regclass and a.attname = 'id') then
    alter table public.orders alter column id add generated by default as identity;
  end if;
  v_sequence := pg_get_serial_sequence('public.products', 'id');
  if v_sequence is not null then
    select max(id) into v_max_id from public.products;
    perform setval(v_sequence, coalesce(v_max_id, 1), v_max_id is not null);
  end if;
  v_sequence := pg_get_serial_sequence('public.orders', 'id');
  if v_sequence is not null then
    select max(id) into v_max_id from public.orders;
    perform setval(v_sequence, coalesce(v_max_id, 1), v_max_id is not null);
  end if;
end
$migration$;

drop policy if exists "anyone reads products" on public.products;
create policy "anyone reads active products" on public.products
  for select to anon, authenticated using (active or public.is_admin());
drop policy if exists "admin writes products" on public.products;
create policy "admin writes products" on public.products
  for all to authenticated using (public.is_admin()) with check (public.is_admin());

drop policy if exists "read own profile" on public.profiles;
create policy "read own profile" on public.profiles
  for select to authenticated using (id = (select auth.uid()) or public.is_admin());

drop policy if exists "read own orders" on public.orders;
create policy "read own orders" on public.orders
  for select to authenticated using (user_id = (select auth.uid()) or public.is_admin());
drop policy if exists "customer creates order" on public.orders;
drop policy if exists "admin updates orders" on public.orders;
create policy "admin updates orders" on public.orders
  for update to authenticated using (public.is_admin()) with check (public.is_admin());

drop policy if exists "public reads store settings" on public.settings;
create policy "public reads store settings" on public.settings
  for select to anon, authenticated using (true);
drop policy if exists "admin writes store settings" on public.settings;
create policy "admin writes store settings" on public.settings
  for all to authenticated using (public.is_admin()) with check (public.is_admin());
drop policy if exists "admin manages coupons" on public.coupons;
create policy "admin manages coupons" on public.coupons
  for all to authenticated using (public.is_admin()) with check (public.is_admin());

-- Start from no client/PUBLIC privileges, then grant only what policies need.
revoke all on table public.products, public.profiles, public.orders,
  public.settings, public.coupons, public."spider store"
  from public, anon, authenticated;

grant select on table public.products to anon, authenticated;
grant insert, update, delete on table public.products to authenticated;
grant select on table public.profiles to authenticated;
grant select, update on table public.orders to authenticated;
grant select on table public.settings to anon, authenticated;
grant update on table public.settings to authenticated;
grant select, insert, update, delete on table public.coupons to authenticated;

-- Defense in depth: RLS is the row-level boundary; these revoke any leftover
-- table-wide TRUNCATE/REFERENCES/TRIGGER grants as part of REVOKE ALL above.
