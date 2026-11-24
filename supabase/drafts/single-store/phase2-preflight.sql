-- Read-only checks to run in Supabase SQL Editor before applying Phase 2.
-- Review each result set; nonzero counts require a data decision first.

-- Product values that would fail the proposed checks.
select id, name, price, old_price
from public.products
where price <= 0 or (old_price is not null and old_price <= 0)
order by id;

-- Existing order totals/statuses that need review.
select id, total, status
from public.orders
where total < 0
   or status not in ('Processing', 'Shipped', 'Delivered', 'Cancelled')
order by id;

select id, role
from public.profiles
where role not in ('customer', 'admin')
order by id;

-- Orphans to resolve before validating the additive foreign keys.
select p.id as profile_id
from public.profiles p
left join auth.users u on u.id = p.id
where u.id is null;

select o.id as order_id, o.user_id
from public.orders o
left join auth.users u on u.id = o.user_id
where u.id is null;

-- Legacy line JSON shape. The cancellation trigger supports either the flat
-- product_id format or the former {product:{id}} frontend format.
select id, jsonb_typeof(lines) as lines_type,
       case when jsonb_typeof(lines) = 'array' then jsonb_array_length(lines) end as line_count
from public.orders
where jsonb_typeof(lines) <> 'array'
order by id;

-- Inventory is intentionally not guessed: stock will default to zero for all
-- existing products. Export/update actual stock counts before enabling sales.
select id, name, active
from public.products
order by id;
