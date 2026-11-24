-- Read-only verification for a freshly migrated Supabase project.
-- Run only after applying the baseline to a disposable/local or approved client project.
-- This script reports findings; it never changes rows, grants, policies, or schema.

-- Required baseline tables.
select expected.table_name,
       (to_regclass(format('public.%I', expected.table_name)) is not null) as exists
from (values
  ('profiles'), ('categories'), ('products'), ('coupons'), ('settings'),
  ('orders'), ('order_items'), ('product_reviews')
) as expected(table_name)
order by expected.table_name;

-- Duplicate identities (normally impossible once the expected primary keys exist).
select id, count(*) as duplicate_count
from public.products
group by id
having count(*) > 1
order by id;

select id, count(*) as duplicate_count
from public.orders
group by id
having count(*) > 1
order by id;

-- Verify every baseline primary/unique key. Missing rows here mean the key is absent.
with expected_keys(table_name, key_columns, constraint_type) as (
  values
    ('profiles', array['id']::text[], 'p'),
    ('categories', array['id']::text[], 'p'),
    ('categories', array['slug']::text[], 'u'),
    ('products', array['id']::text[], 'p'),
    ('coupons', array['id']::text[], 'p'),
    ('coupons', array['code']::text[], 'u'),
    ('settings', array['id']::text[], 'p'),
    ('orders', array['id']::text[], 'p'),
    ('order_items', array['id']::text[], 'p'),
    ('product_reviews', array['id']::text[], 'p'),
    ('product_reviews', array['product_id', 'user_id']::text[], 'u')
)
select expected.table_name, expected.key_columns, expected.constraint_type,
       exists (
         select 1
         from pg_constraint con
         where con.conrelid = to_regclass(format('public.%I', expected.table_name))
           and con.contype = expected.constraint_type
           and (
             select array_agg(a.attname::text order by k.ordinality)
             from unnest(con.conkey) with ordinality as k(attnum, ordinality)
             join pg_attribute a
               on a.attrelid = con.conrelid and a.attnum = k.attnum
           ) = expected.key_columns
       ) as key_present
from expected_keys expected
order by expected.table_name, expected.constraint_type, expected.key_columns;

-- Report whether id has a single-column primary key and/or unique constraint.
with targets as (
  select c.oid as table_oid, c.relname as table_name, a.attnum
  from pg_class c
  join pg_namespace n on n.oid = c.relnamespace
  join pg_attribute a on a.attrelid = c.oid and a.attname = 'id' and not a.attisdropped
  where n.nspname = 'public' and c.relname in ('products', 'orders')
)
select t.table_name,
       exists (
         select 1 from pg_constraint con
         where con.conrelid = t.table_oid and con.contype = 'p'
           and array_length(con.conkey, 1) = 1 and con.conkey[1] = t.attnum
       ) as has_single_column_primary_key,
       exists (
         select 1 from pg_constraint con
         where con.conrelid = t.table_oid and con.contype in ('p', 'u')
           and array_length(con.conkey, 1) = 1 and con.conkey[1] = t.attnum
       ) as has_single_column_unique_key
from targets t
order by t.table_name;

-- Invalid product prices, stock, and rating aggregates.
select id, name, price, old_price, stock, rating, reviews
from public.products
where price <= 0
   or (old_price is not null and old_price <= price)
   or stock < 0
   or rating < 0 or rating > 5
   or reviews < 0
order by id;

-- Invalid order totals/statuses.
select id, subtotal, discount_total, shipping_total, total, status
from public.orders
where subtotal < 0
   or discount_total < 0 or discount_total > subtotal
   or shipping_total < 0
   or total <> subtotal - discount_total + shipping_total
   or status not in ('processing', 'shipped', 'delivered', 'cancelled')
order by id;

-- Invalid normalized order lines, including quantities and price snapshots.
select id, order_id, product_id, unit_price, quantity, line_total, size, color
from public.order_items
where quantity < 1 or quantity > 20
   or unit_price <= 0
   or line_total <> unit_price * quantity
   or length(trim(size)) = 0
   or length(trim(color)) = 0
order by order_id, id;

-- Explicit checks for the expected auth relationships.
select p.id as orphan_profile_user_id
from public.profiles p
left join auth.users u on u.id = p.id
where u.id is null;

select o.id as orphan_order_user_id, o.user_id
from public.orders o
left join auth.users u on u.id = o.user_id
where u.id is null;

-- Count violations for every public-schema foreign key currently installed.
do $fk_check$
declare
  fk record;
  v_join text;
  v_nonnull text;
  v_count bigint;
begin
  for fk in
    select conname, conrelid, confrelid, conkey, confkey
    from pg_constraint
    where contype = 'f'
      and connamespace = 'public'::regnamespace
    order by conrelid, conname
  loop
    select string_agg(format('child.%I = parent.%I', child_col.attname, parent_col.attname), ' AND ' order by key_pair.ordinality),
           string_agg(format('child.%I IS NOT NULL', child_col.attname), ' AND ' order by key_pair.ordinality)
    into v_join, v_nonnull
    from unnest(fk.conkey) with ordinality as key_pair(attnum, ordinality)
    join pg_attribute child_col
      on child_col.attrelid = fk.conrelid and child_col.attnum = key_pair.attnum
    join pg_attribute parent_col
      on parent_col.attrelid = fk.confrelid
     and parent_col.attnum = fk.confkey[key_pair.ordinality];

    execute format(
      'select count(*) from %s child where %s and not exists (select 1 from %s parent where %s)',
      fk.conrelid::regclass, v_nonnull, fk.confrelid::regclass, v_join
    ) into v_count;
    raise notice 'Foreign key % on %: % violating row(s)',
      fk.conname, fk.conrelid::regclass, v_count;
  end loop;
end;
$fk_check$;

-- Identity sequence state for every generated bigint id.
-- NOTICE output reports the sequence name, maximum table id, last value,
-- is_called, and whether the next generated value is behind or colliding.
do $identity_check$
declare
  target record;
  v_relation regclass;
  v_sequence_name text;
  v_max_id bigint;
  v_last_value bigint;
  v_is_called boolean;
  v_next_value numeric;
begin
  for target in
    select * from (values
      ('categories'), ('products'), ('coupons'), ('orders'),
      ('order_items'), ('product_reviews')
    ) as ids(table_name)
  loop
    v_relation := to_regclass(format('public.%I', target.table_name));
    if v_relation is null then
      raise notice 'Identity check skipped: public.% is missing', target.table_name;
      continue;
    end if;

    v_sequence_name := pg_get_serial_sequence(format('public.%I', target.table_name), 'id');
    if v_sequence_name is null then
      raise notice 'Identity sequence missing: %.id', v_relation;
      continue;
    end if;

    execute format('select max(id) from %s', v_relation) into v_max_id;
    execute format('select last_value, is_called from %s', v_sequence_name::regclass)
      into v_last_value, v_is_called;
    v_next_value := case when v_is_called then v_last_value + 1 else v_last_value end;

    raise notice 'Identity %.id: max_id=%, last_value=%, is_called=%, next_value=%, behind_or_collision=%',
      v_relation, v_max_id, v_last_value, v_is_called, v_next_value,
      (v_max_id is not null and v_next_value <= v_max_id);
  end loop;
end;
$identity_check$;

-- Role, policy and RLS inventory (includes PUBLIC, anon, authenticated and service_role grants).
select table_schema, table_name, grantee, privilege_type, is_grantable
from information_schema.table_privileges
where table_schema in ('public', 'storage')
  and grantee in ('PUBLIC', 'anon', 'authenticated', 'service_role')
order by table_schema, table_name, grantee, privilege_type;

select table_schema, table_name, column_name, grantee, privilege_type, is_grantable
from information_schema.column_privileges
where table_schema = 'public'
  and grantee in ('PUBLIC', 'anon', 'authenticated', 'service_role')
order by table_name, column_name, grantee, privilege_type;

select object_schema as sequence_schema, object_name as sequence_name,
       grantee, privilege_type, is_grantable
from information_schema.usage_privileges
where object_type = 'SEQUENCE'
  and object_schema = 'public'
  and grantee in ('PUBLIC', 'anon', 'authenticated', 'service_role')
order by object_schema, object_name, grantee, privilege_type;

select routine_schema, routine_name, grantee, privilege_type, is_grantable
from information_schema.routine_privileges
where routine_schema in ('public', 'storage')
  and grantee in ('PUBLIC', 'anon', 'authenticated', 'service_role')
order by routine_schema, routine_name, grantee, privilege_type;

select schemaname, tablename, policyname, permissive, roles, cmd, qual, with_check
from pg_policies
where schemaname in ('public', 'storage')
order by schemaname, tablename, policyname;

select n.nspname as schema_name, c.relname as table_name,
       c.relrowsecurity as rls_enabled, c.relforcerowsecurity as force_rls
from pg_class c
join pg_namespace n on n.oid = c.relnamespace
where c.relkind in ('r', 'p') and n.nspname in ('public', 'storage')
order by n.nspname, c.relname;

-- Future default privileges can reintroduce grants on newly created objects.
select d.defaclrole::regrole as grantor,
       coalesce(n.nspname, '(global)') as schema_name,
       d.defaclobjtype,
       case when acl.grantee = 0 then 'PUBLIC' else acl.grantee::regrole::text end as grantee,
       acl.privilege_type,
       acl.is_grantable
from pg_default_acl d
left join pg_namespace n on n.oid = d.defaclnamespace
cross join lateral aclexplode(d.defaclacl) as acl
where acl.grantee = 0
   or acl.grantee in ('anon'::regrole, 'authenticated'::regrole, 'service_role'::regrole)
order by grantor, schema_name, d.defaclobjtype, grantee, acl.privilege_type;

-- Public product-image bucket requirements.
select id, name, public, file_size_limit, allowed_mime_types
from storage.buckets
where id = 'product-images';

-- Bootstrap readiness: exactly one row is configured; admin creation is a separate manual step.
select id, store_name, currency_code, shipping_fee, free_shipping_threshold,
       jsonb_array_length(payment_methods) as configured_payment_methods
from public.settings;
select count(*) as current_admin_count
from public.profiles
where role = 'admin';
