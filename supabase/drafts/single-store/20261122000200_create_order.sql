-- Draft Phase 2 migration: database-authoritative checkout.
-- Keep orders.lines as a JSONB purchase snapshot. This avoids a destructive
-- conversion of historical JSON whose exact shape was not included in export.

create or replace function public.enforce_order_status_transition()
returns trigger
language plpgsql
set search_path = ''
as $function$
declare
  v_line jsonb;
  v_product_id bigint;
  v_quantity integer;
begin
  if new.user_id is distinct from old.user_id
     or new.total is distinct from old.total
     or new.shipping is distinct from old.shipping
     or new.lines is distinct from old.lines
     or new.created_at is distinct from old.created_at
     or new.id is distinct from old.id then
    raise exception 'Only an order status change is allowed';
  end if;

  if new.status is distinct from old.status and not (
    (old.status = 'Processing' and new.status in ('Shipped', 'Cancelled'))
    or (old.status = 'Shipped' and new.status in ('Delivered', 'Cancelled'))
  ) then
    raise exception 'Invalid order status transition';
  end if;

  -- Restore stock exactly once, on a transition into Cancelled. Accept both
  -- the new snapshot format and the prior frontend's nested product object.
  if new.status = 'Cancelled' and old.status <> 'Cancelled' then
    if jsonb_typeof(old.lines) is distinct from 'array' then
      raise exception 'Cannot restore stock: order lines are not an array';
    end if;
    for v_line in select value from jsonb_array_elements(old.lines)
    loop
      v_product_id := coalesce(v_line->>'product_id', v_line#>>'{product,id}')::bigint;
      v_quantity := (v_line->>'quantity')::integer;
      if v_product_id is null or v_quantity is null or v_quantity < 1 then
        raise exception 'Cannot restore stock: malformed order line';
      end if;
      update public.products set stock = stock + v_quantity where id = v_product_id;
    end loop;
  end if;

  return new;
end;
$function$;

revoke all on function public.enforce_order_status_transition() from public, anon, authenticated;
grant execute on function public.enforce_order_status_transition() to authenticated;
drop trigger if exists enforce_order_status_transition on public.orders;
create trigger enforce_order_status_transition
before update on public.orders
for each row execute function public.enforce_order_status_transition();

create or replace function public.create_order(
  p_items jsonb,
  p_shipping jsonb,
  p_coupon text default null
)
returns public.orders
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_user_id uuid := auth.uid();
  v_item jsonb;
  v_product public.products%rowtype;
  v_product_id bigint;
  v_quantity integer;
  v_size text;
  v_color text;
  v_subtotal numeric := 0;
  v_discount numeric := 0;
  v_shipping_fee numeric;
  v_threshold numeric;
  v_shipping_cost numeric;
  v_coupon_percent integer;
  v_lines jsonb := '[]'::jsonb;
  v_order public.orders%rowtype;
begin
  if v_user_id is null then
    raise exception 'Authentication required' using errcode = '28000';
  end if;
  if p_items is null or jsonb_typeof(p_items) <> 'array' then
    raise exception 'Cart must contain at least one item';
  end if;
  if jsonb_array_length(p_items) = 0 then
    raise exception 'Cart must contain at least one item';
  end if;
  if p_shipping is null or jsonb_typeof(p_shipping) <> 'object' then
    raise exception 'Shipping details are required';
  end if;
  if coalesce(p_shipping->>'firstName', '') = ''
     or coalesce(p_shipping->>'lastName', '') = ''
     or coalesce(p_shipping->>'phone', '') = ''
     or coalesce(p_shipping->>'address', '') = ''
     or coalesce(p_shipping->>'city', '') = ''
     or coalesce(p_shipping->>'governorate', '') = '' then
    raise exception 'Complete the required shipping details';
  end if;

  select shipping_fee, free_shipping_threshold
    into v_shipping_fee, v_threshold
  from public.settings where id = 1;
  if not found then
    raise exception 'Store shipping settings are missing';
  end if;

  for v_item in select value from jsonb_array_elements(p_items)
  loop
    if jsonb_typeof(v_item) <> 'object'
       or coalesce(v_item->>'product_id', '') = ''
       or coalesce(v_item->>'quantity', '') = '' then
      raise exception 'Each cart item needs product_id and quantity';
    end if;

    v_product_id := (v_item->>'product_id')::bigint;
    v_quantity := (v_item->>'quantity')::integer;
    v_size := v_item->>'size';
    v_color := v_item->>'color';
    if v_quantity < 1 or v_quantity > 20 then
      raise exception 'Quantity must be between 1 and 20';
    end if;
    if coalesce(v_size, '') = '' or coalesce(v_color, '') = '' then
      raise exception 'Each item needs a size and color';
    end if;

    select * into v_product
    from public.products
    where id = v_product_id and active
    for update;
    if not found then
      raise exception 'Product % is unavailable', v_product_id;
    end if;
    if not (v_size = any(v_product.sizes)) then
      raise exception 'Invalid size for product %', v_product_id;
    end if;
    if not (v_color = any(v_product.colors)) then
      raise exception 'Invalid color for product %', v_product_id;
    end if;
    if v_product.stock < v_quantity then
      raise exception 'Insufficient stock for product %', v_product_id;
    end if;

    update public.products set stock = stock - v_quantity where id = v_product_id;
    v_subtotal := v_subtotal + (v_product.price * v_quantity);
    v_lines := v_lines || jsonb_build_array(jsonb_build_object(
      'product_id', v_product.id,
      'name', v_product.name,
      'category', v_product.category,
      'unit_price', v_product.price,
      'quantity', v_quantity,
      'size', v_size,
      'color', v_color,
      'image', v_product.image
    ));
  end loop;

  if nullif(trim(coalesce(p_coupon, '')), '') is not null then
    select percent into v_coupon_percent
    from public.coupons
    where code = upper(trim(p_coupon)) and active
      and (expires_at is null or expires_at > now());
    if not found then
      raise exception 'Coupon is invalid or expired';
    end if;
    v_discount := round(v_subtotal * v_coupon_percent / 100.0, 2);
  end if;

  -- Preserve the current app's rule: free shipping only above the threshold.
  v_shipping_cost := case when v_subtotal > v_threshold then 0 else v_shipping_fee end;

  insert into public.orders (user_id, total, status, shipping, lines)
  values (v_user_id, v_subtotal - v_discount + v_shipping_cost,
          'Processing', p_shipping, v_lines)
  returning * into v_order;
  return v_order;
end;
$function$;

revoke all on function public.create_order(jsonb, jsonb, text) from public, anon, authenticated;
grant execute on function public.create_order(jsonb, jsonb, text) to authenticated;
