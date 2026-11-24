-- Spider Store preflight. Read-only catalog/data checks; never apply or repair rows here.
-- This is not the reusable fresh-project preflight in ../preflight.sql.

-- Confirm expected tables and reported columns/types/defaults.
select table_name, column_name, data_type, udt_name, is_nullable, column_default, is_identity
from information_schema.columns
where table_schema = 'public'
  and table_name in ('products', 'profiles', 'orders', 'spider store',
                     'product_variants', 'spider_store_settings',
                     'spider_store_shipping_areas', 'spider_store_coupons')
order by table_name, ordinal_position;

-- Product/order duplicate IDs must return no rows before unique keys/sequences are changed.
select id, count(*) as duplicate_count
from public.products group by id having count(*) > 1 order by id;
select id, count(*) as duplicate_count
from public.orders group by id having count(*) > 1 order by id;
select id as product_id_outside_javascript_safe_range
from public.products where id > 9007199254740991 order by id;

-- Existing single-column inventory (if present) is not the source of variant stock.
do $legacy_stock$
declare r record;
begin
  if exists(select 1 from information_schema.columns where table_schema='public'
      and table_name='products' and column_name='stock') then
    for r in execute 'select id,name,stock from public.products order by id' loop
      raise notice 'Legacy product stock: id=%, name=%, stock=%',r.id,r.name,r.stock;
    end loop;
  else
    raise notice 'No legacy product stock column exists; variants will start at zero.';
  end if;
end;
$legacy_stock$;

-- Detect names that would conflict with Phase 1 objects before any DDL is attempted.
select object_name, object_kind
from (values
  ('product_variants','table'), ('spider_store_settings','table'),
  ('spider_store_shipping_areas','table'), ('spider_store_coupons','table'),
  ('orders_user_idempotency_key_uidx','index'), ('orders_user_created_at_idx','index')
) expected(object_name,object_kind)
where to_regclass('public.' || quote_ident(object_name)) is not null;
select conname, pg_get_constraintdef(oid) as definition
from pg_constraint
where connamespace='public'::regnamespace
  and conname in ('orders_payment_method_valid','orders_payment_status_valid','orders_amounts_nonnegative');
select p.oid::regprocedure as conflicting_order_function
from pg_proc p join pg_namespace n on n.oid=p.pronamespace
where n.nspname='public' and p.proname='create_order';

-- Inspect keys, foreign keys, and checks without assuming their names.
select conrelid::regclass as table_name, conname, contype, convalidated,
       pg_get_constraintdef(oid) as definition
from pg_constraint
where connamespace = 'public'::regnamespace
  and conrelid in ('public.products'::regclass, 'public.orders'::regclass,
                   'public.profiles'::regclass, to_regclass('public."spider store"'),
                   to_regclass('public.product_variants'),
                   to_regclass('public.spider_store_settings'),
                   to_regclass('public.spider_store_shipping_areas'),
                   to_regclass('public.spider_store_coupons'))
order by conrelid::regclass::text, contype, conname;

-- Review all indexes, especially ID uniqueness and indexes used by owner reads.
select schemaname, tablename, indexname, indexdef
from pg_indexes
where schemaname = 'public'
  and tablename in ('products', 'orders', 'profiles', 'spider store', 'product_variants',
                    'spider_store_settings', 'spider_store_shipping_areas', 'spider_store_coupons')
order by tablename, indexname;

-- Review price, arrays, historical line shape, and status values.
select id, name, price, old_price, cardinality(colors) as color_count,
       cardinality(sizes) as size_count
from public.products
where price <= 0 or (old_price is not null and old_price <= 0)
   or cardinality(colors) = 0 or cardinality(sizes) = 0
order by id;

select status, count(*) as orders
from public.orders group by status order by status;

select id, jsonb_typeof(lines) as lines_type,
       case when jsonb_typeof(lines) = 'array' then jsonb_array_length(lines) end as line_count
from public.orders
where jsonb_typeof(lines) is distinct from 'array'
order by id;

-- Inventory is not present in the supplied schema metadata. Review actual counts
-- before application; the migration starts every existing product at zero.
select id, name, category, price from public.products order by id;

-- Existing function/trigger/policy/RLS inventory.
select n.nspname as schema_name, p.proname as function_name,
       pg_get_function_identity_arguments(p.oid) as arguments,
       p.prosecdef as security_definer, p.proconfig as function_settings,
       pg_get_userbyid(p.proowner) as function_owner, pg_get_functiondef(p.oid) as definition
from pg_proc p join pg_namespace n on n.oid = p.pronamespace
where n.nspname = 'public'
order by p.proname;

select event_object_schema, event_object_table, trigger_name,
       action_timing, event_manipulation, action_statement
from information_schema.triggers
where event_object_schema in ('public', 'auth', 'storage')
  and (event_object_schema<>'public' or event_object_table in ('products','orders','product_variants'))
order by event_object_schema, event_object_table, trigger_name;

select schemaname, tablename, policyname, permissive, roles, cmd, qual, with_check
from pg_policies
where schemaname in ('public', 'storage')
order by schemaname, tablename, policyname;

select n.nspname as schema_name, c.relname as table_name,
       c.relrowsecurity as rls_enabled, c.relforcerowsecurity as force_rls
from pg_class c join pg_namespace n on n.oid = c.relnamespace
where c.relkind in ('r', 'p') and n.nspname in ('public', 'storage')
order by n.nspname, c.relname;

-- Grants that the migration will change; check PUBLIC, anon, and authenticated.
select table_schema, table_name, grantee, privilege_type, is_grantable
from information_schema.table_privileges
where table_schema = 'public'
  and table_name in ('products', 'profiles', 'orders', 'product_variants',
                     'product_variant_availability', 'spider_store_settings',
                     'spider_store_shipping_areas', 'spider_store_coupons')
  and grantee in ('PUBLIC', 'anon', 'authenticated')
order by table_name, grantee, privilege_type;

select table_schema, table_name, column_name, grantee, privilege_type, is_grantable
from information_schema.column_privileges
where table_schema = 'public'
  and table_name in ('products', 'profiles', 'orders', 'product_variants',
                     'product_variant_availability', 'spider_store_settings',
                     'spider_store_shipping_areas', 'spider_store_coupons')
  and grantee in ('PUBLIC', 'anon', 'authenticated')
order by table_name, column_name, grantee, privilege_type;

select object_schema as sequence_schema, object_name as sequence_name,
       grantee, privilege_type, is_grantable
from information_schema.usage_privileges
where object_type = 'SEQUENCE' and object_schema = 'public'
  and grantee in ('PUBLIC', 'anon', 'authenticated')
order by sequence_name, grantee, privilege_type;

select routine_schema, routine_name, grantee, privilege_type, is_grantable
from information_schema.routine_privileges
where routine_schema in ('public', 'storage')
  and grantee in ('PUBLIC', 'anon', 'authenticated', 'supabase_auth_admin')
order by routine_schema, routine_name, grantee, privilege_type;

-- Storage policy state and existing image bucket configuration.
select id, name, public, file_size_limit, allowed_mime_types
from storage.buckets where id='product-images';
select schemaname, tablename, policyname, roles, cmd, qual, with_check
from pg_policies where schemaname='storage' and tablename='objects'
order by policyname;

-- Sequence names and current state for products/orders IDs. NOTICE output is read-only.
do $identity_state$
declare
  target record;
  v_sequence text;
  v_max_id bigint;
  v_last_value bigint;
  v_is_called boolean;
begin
  for target in select * from (values ('products'), ('orders')) as ids(table_name)
  loop
    v_sequence := pg_get_serial_sequence(format('public.%I', target.table_name), 'id');
    if v_sequence is null then
      raise notice 'No owned identity/serial sequence found for public.%.id', target.table_name;
      continue;
    end if;
    execute format('select max(id) from public.%I', target.table_name) into v_max_id;
    execute format('select last_value, is_called from %s', v_sequence::regclass)
      into v_last_value, v_is_called;
    raise notice 'public.%.id sequence %: max_id=%, last_value=%, is_called=%',
      target.table_name, v_sequence, v_max_id, v_last_value, v_is_called;
  end loop;
end;
$identity_state$;
