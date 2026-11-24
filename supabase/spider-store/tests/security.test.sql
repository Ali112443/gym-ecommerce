-- Read-only catalog assertions for an isolated database after applying the
-- Spider Store migration. This file does not create fixtures or change rows.
begin;
do $security_tests$
declare
  v_rpc oid := to_regprocedure('public.create_order(jsonb,jsonb,text,text,uuid)');
  v_cancel oid := to_regprocedure('public.cancel_own_order(bigint)');
  v_dashboard oid := to_regprocedure('public.spider_admin_dashboard(integer)');
  v_rpc_config text[];
  v_rpc_def text;
  v_cancel_def text;
  v_policy text;
begin
  if v_rpc is null then raise exception 'FAIL: create_order RPC is missing'; end if;
  if has_function_privilege('anon',v_rpc,'EXECUTE') then raise exception 'FAIL: anon can execute create_order'; end if;
  if not has_function_privilege('authenticated',v_rpc,'EXECUTE') then raise exception 'FAIL: authenticated cannot execute create_order'; end if;
  select proconfig,pg_get_functiondef(oid) into v_rpc_config,v_rpc_def from pg_proc where oid=v_rpc;
  if not (select prosecdef from pg_proc where oid=v_rpc) then raise exception 'FAIL: create_order is not SECURITY DEFINER'; end if;
  if not coalesce(v_rpc_config @> array['search_path=""'],false) then raise exception 'FAIL: create_order does not pin an empty search_path'; end if;
  if position('auth.uid()' in v_rpc_def)=0 then raise exception 'FAIL: create_order does not bind the order to auth.uid()'; end if;
  if position('pg_advisory_xact_lock' in v_rpc_def)=0 then raise exception 'FAIL: create_order has no per-user idempotency lock'; end if;
  if position('for update' in lower(v_rpc_def))=0 then raise exception 'FAIL: create_order does not lock products/variants'; end if;
  if position('order by 1' in lower(v_rpc_def))=0 then raise exception 'FAIL: product locks are not ordered deterministically'; end if;
  if position('stock>=qty' in replace(lower(v_rpc_def),' ',''))=0 then raise exception 'FAIL: stock decrement is not guarded atomically'; end if;
  if position('item->>''price''' in v_rpc_def)>0 then raise exception 'FAIL: client supplied price is referenced'; end if;
  if position('jsonb_array_length(p_items)>50' in replace(v_rpc_def,' ',''))=0 then raise exception 'FAIL: cart line count is not bounded'; end if;

  if has_table_privilege('anon','public.orders','INSERT') or has_table_privilege('authenticated','public.orders','INSERT') then raise exception 'FAIL: clients can directly insert orders'; end if;
  if has_table_privilege('anon','public.orders','UPDATE') then raise exception 'FAIL: anon can update orders'; end if;
  if has_table_privilege('anon','public.products','INSERT') or has_table_privilege('anon','public.products','UPDATE') or has_table_privilege('anon','public.products','DELETE') then raise exception 'FAIL: anon can write products'; end if;
  if has_table_privilege('authenticated','public.profiles','UPDATE') then raise exception 'FAIL: authenticated users can update privileged profile fields'; end if;
  if has_table_privilege('anon','public.product_variants','SELECT') then raise exception 'FAIL: anon can read exact variant inventory'; end if;
  if has_column_privilege('anon','public.product_variants','stock','SELECT') then raise exception 'FAIL: anon can read exact stock counts'; end if;
  if not has_table_privilege('anon','public.product_variant_availability','SELECT') then raise exception 'FAIL: public availability view is not readable'; end if;
  if not has_column_privilege('anon','public.spider_store_settings','store_name','SELECT') then raise exception 'FAIL: anon cannot read configured store settings'; end if;
  if not has_column_privilege('anon','public.spider_store_shipping_areas','code','SELECT') then raise exception 'FAIL: anon cannot read active delivery areas'; end if;
  if v_cancel is null or not has_function_privilege('authenticated',v_cancel,'EXECUTE') or has_function_privilege('anon',v_cancel,'EXECUTE') then raise exception 'FAIL: own-order cancellation RPC grants are wrong'; end if;
  select pg_get_functiondef(v_cancel) into v_rpc_def;
  if position('auth.uid()' in v_rpc_def)=0 or position('user_id' in v_rpc_def)=0 or position('Processing' in v_rpc_def)=0 then raise exception 'FAIL: customer cancellation is not owner/status checked'; end if;
  if v_dashboard is null or has_function_privilege('anon',v_dashboard,'EXECUTE') or not has_function_privilege('authenticated',v_dashboard,'EXECUTE') then raise exception 'FAIL: dashboard RPC grants are wrong'; end if;

  if not exists(select 1 from pg_class where oid='public.orders'::regclass and relrowsecurity) then raise exception 'FAIL: orders RLS is disabled'; end if;
  if not exists(select 1 from pg_class where oid='public.product_variants'::regclass and relrowsecurity) then raise exception 'FAIL: product variant RLS is disabled'; end if;
  select qual into v_policy from pg_policies where schemaname='public' and tablename='orders' and policyname='spider_read_own_orders' and cmd='SELECT';
  if v_policy is null or position('auth.uid()' in v_policy)=0 or position('user_id' in v_policy)=0 then raise exception 'FAIL: own-order policy is missing or incomplete'; end if;
  if not exists(select 1 from pg_policies where schemaname='public' and tablename='orders' and policyname='spider_admin_updates_orders' and qual like '%is_admin%') then raise exception 'FAIL: order updates are not admin-gated'; end if;
  if not exists(select 1 from pg_policies where schemaname='public' and tablename='product_variants' and policyname='variants_admin_manage' and qual like '%is_admin%') then raise exception 'FAIL: variant management is not admin-gated'; end if;
  if not exists(select 1 from pg_policies where schemaname='public' and tablename='spider_store_coupons' and policyname='coupons_admin_manage' and qual like '%is_admin%') then raise exception 'FAIL: coupon management is not admin-gated'; end if;

  if not exists(select 1 from pg_indexes where schemaname='public' and indexname='orders_user_idempotency_key_uidx') then raise exception 'FAIL: idempotency unique index is missing'; end if;
  if not exists(select 1 from pg_indexes where schemaname='public' and indexname='products_active_created_at_idx') then raise exception 'FAIL: newest catalog index is missing'; end if;
  if not exists(select 1 from pg_trigger where tgrelid='public.orders'::regclass and tgname='enforce_order_status_transition' and not tgisinternal) then raise exception 'FAIL: order transition/cancellation trigger is missing'; end if;
  select pg_get_functiondef(to_regprocedure('public.enforce_order_transitions()')) into v_cancel_def;
  if v_cancel_def is null or position('stock=stock+qty' in replace(v_cancel_def,' ',''))=0 or position('stock_deducted' in v_cancel_def)=0 then raise exception 'FAIL: cancellation does not restore stock under the stock_deducted guard'; end if;
end;
$security_tests$;
rollback;
