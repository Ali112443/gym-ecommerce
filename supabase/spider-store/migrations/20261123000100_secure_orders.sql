-- Spider Store only. Additive draft; never run without reviewed catalog export and backup.
-- Existing product IDs and historical orders/lines are retained unchanged.
begin;

do $preflight$
declare v_name text; v_admin_oid oid; v_admin_config text[]; v_admin_def text;
begin
 if to_regclass('public.products') is null or to_regclass('public.profiles') is null or to_regclass('public.orders') is null then raise exception 'Expected products, profiles, orders'; end if;
 v_admin_oid:=to_regprocedure('public.is_admin()');
 if v_admin_oid is null then raise exception 'Expected public.is_admin(); inspect its definition'; end if;
 select proconfig,pg_get_functiondef(oid) into v_admin_config,v_admin_def from pg_proc where oid=v_admin_oid;
 if not (select prosecdef from pg_proc where oid=v_admin_oid)
    or not coalesce(v_admin_config @> array['search_path=""'],false)
    or position('auth.uid()' in v_admin_def)=0 or position('public.profiles' in v_admin_def)=0 then
   raise exception 'public.is_admin() is not the reviewed SECURITY DEFINER helper; inspect before migration';
 end if;
 if exists(select id from public.products group by id having count(*)>1) or exists(select id from public.orders group by id having count(*)>1) then raise exception 'Duplicate product/order IDs'; end if;
 if exists(select 1 from public.products where id>9007199254740991) then raise exception 'Product ID exceeds JavaScript safe integer'; end if;
 if (select count(*) from information_schema.columns where table_schema='public' and table_name='products' and column_name in('id','name','category','price','old_price','rating','reviews','image','badge','description','colors','sizes'))<>12 then raise exception 'Unexpected products schema; compare full catalog export'; end if;
 if exists(select 1 from information_schema.columns where table_schema='public' and table_name='products' and column_name='active' and data_type<>'boolean') then raise exception 'products.active has incompatible type'; end if;
 if exists(select 1 from information_schema.columns where table_schema='public' and table_name='products' and column_name='created_at' and data_type<>'timestamp with time zone') then raise exception 'products.created_at has incompatible type'; end if;
 if (select count(*) from information_schema.columns where table_schema='public' and table_name='orders' and column_name in('id','user_id','total','status','shipping','lines','created_at'))<>7 then raise exception 'Unexpected orders schema; compare full catalog export'; end if;
 if (select count(*) from information_schema.columns where table_schema='public' and table_name='orders' and column_name in('lines','shipping') and data_type='jsonb')<>2 then raise exception 'Order lines/shipping must be JSONB'; end if;
 if exists(select 1 from information_schema.columns where table_schema='public' and table_name='products' and column_name in('id','price','old_price') and ((column_name='id' and data_type<>'bigint') or (column_name in('price','old_price') and data_type<>'numeric'))) then raise exception 'Product id/price types are incompatible'; end if;
 if exists(select 1 from information_schema.columns where table_schema='public' and table_name='orders' and column_name in('id','user_id','total') and ((column_name='id' and data_type<>'bigint') or (column_name='user_id' and data_type<>'uuid') or (column_name='total' and data_type<>'numeric'))) then raise exception 'Order id/user/total types are incompatible'; end if;
 if not exists(select 1 from information_schema.columns where table_schema='public' and table_name='profiles' and column_name='id' and data_type='uuid') then raise exception 'Profile id must be uuid'; end if;
 if (select count(*) from information_schema.columns where table_schema='public' and table_name='products' and column_name in('colors','sizes') and udt_name='_text')<>2 then raise exception 'Product sizes/colors must be text arrays'; end if;
 if exists(select 1 from information_schema.columns where table_schema='public' and table_name='products' and column_name='stock' and data_type<>'integer') then raise exception 'Unexpected products.stock type'; end if;
 for v_name in select policyname from pg_policies where schemaname='public' and tablename in('products','profiles','orders') and policyname not in ('admin writes products','anyone reads products','read own profile','admin updates orders','customer creates order','read own orders','spider_admin_writes_products','spider_public_reads_products','spider_read_own_profile','spider_read_own_orders','spider_admin_updates_orders') loop raise exception 'Unreviewed policy % on protected table',v_name; end loop;
 for v_name in select trigger_name from information_schema.triggers where event_object_schema='public' and event_object_table in('products','orders') and trigger_name not in('products_prevent_ordered_delete','products_prevent_id_update','enforce_order_status_transition','orders_set_updated_at','products_set_updated_at') loop raise exception 'Unreviewed products/orders trigger %',v_name; end loop;
 if to_regclass('public.product_variants') is not null or to_regclass('public.product_variant_availability') is not null or to_regclass('public.spider_product_categories') is not null or to_regclass('public.spider_store_settings') is not null or to_regclass('public.spider_store_shipping_areas') is not null or to_regclass('public.spider_store_coupons') is not null then raise exception 'Phase 1 object already exists; inspect instead of rerunning'; end if;
 if exists(select 1 from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and p.proname='spider_set_product_created_at') then raise exception 'A product timestamp trigger helper already exists'; end if;
 if exists(select 1 from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and p.proname='cancel_own_order') then raise exception 'cancel_own_order already exists; inspect it before applying'; end if;
 if to_regprocedure('public.spider_admin_dashboard(integer)') is not null then raise exception 'spider_admin_dashboard already exists; inspect it before applying'; end if;
 if to_regclass('public.orders_user_idempotency_key_uidx') is not null or to_regclass('public.orders_user_created_at_idx') is not null then raise exception 'A Phase 1 index name is already occupied'; end if;
 if to_regclass('public.products_active_created_at_idx') is not null or to_regclass('public.products_active_category_idx') is not null or to_regclass('public.products_active_price_idx') is not null then raise exception 'A Spider catalog index name is already occupied'; end if;
 if exists(select 1 from pg_constraint where connamespace='public'::regnamespace and conname in('orders_payment_method_valid','orders_payment_status_valid','orders_payment_state_pair','orders_amounts_nonnegative')) then raise exception 'A Phase 1 constraint name is already occupied'; end if;
 if exists(select 1 from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and p.proname='create_order') then raise exception 'A create_order overload already exists; review every overload and revoke obsolete RPCs before applying'; end if;
end;
$preflight$;

do $identity$
declare t text; a smallint; s text; m bigint; l bigint; c boolean;
begin
 foreach t in array array['products','orders'] loop
  select attnum into a from pg_attribute where attrelid=to_regclass(format('public.%I',t)) and attname='id' and not attisdropped and attnotnull;
  if a is null then raise exception 'public.%.id missing or nullable',t; end if;
  if not exists(select 1 from pg_constraint where conrelid=to_regclass(format('public.%I',t)) and contype in('p','u') and conkey=array[a]::smallint[]) then execute format('alter table public.%I add constraint %I unique(id)',t,t||'_phase1_id_unique'); end if;
  if exists(select 1 from pg_attribute x left join pg_attrdef d on d.adrelid=x.attrelid and d.adnum=x.attnum where x.attrelid=to_regclass(format('public.%I',t)) and x.attname='id' and x.attidentity='' and d.oid is null) then execute format('alter table public.%I alter column id add generated by default as identity',t); end if;
  s:=pg_get_serial_sequence(format('public.%I',t),'id'); if s is null then raise exception 'No sequence for public.%.id',t; end if;
  execute format('select max(id) from public.%I',t) into m; execute format('select last_value,is_called from %s',s::regclass) into l,c;
  if m is not null and (not c or l<m) then perform pg_catalog.setval(s::regclass,m,true); end if;
 end loop;
end;
$identity$;

-- Inventory is per size/color. All existing combinations start at zero; no quantity is inferred.
create table public.product_variants(id bigint generated by default as identity primary key,product_id bigint not null references public.products(id) on delete restrict,size text not null check(length(trim(size)) between 1 and 40),color text not null check(length(trim(color)) between 1 and 60),stock integer not null default 0 check(stock>=0),active boolean not null default true,available boolean generated always as (active and stock>0) stored,created_at timestamptz not null default now(),updated_at timestamptz not null default now(),unique(product_id,size,color));
create index product_variants_product_idx on public.product_variants(product_id);
create view public.product_variant_availability as select id,product_id,size,color,active,available from public.product_variants where active;
insert into public.product_variants(product_id,size,color,stock) select p.id,trim(s.x),trim(c.x),0 from public.products p cross join lateral unnest(coalesce(p.sizes,'{}'::text[])) s(x) cross join lateral unnest(coalesce(p.colors,'{}'::text[])) c(x) where trim(s.x)<>'' and trim(c.x)<>'';

-- Add admin visibility control and ordering metadata without inventing old timestamps.
-- Existing product rows keep created_at NULL; new rows receive the database clock.
alter table public.products add column if not exists active boolean not null default true;
alter table public.products add column if not exists created_at timestamptz;
create or replace function public.spider_set_product_created_at() returns trigger language plpgsql set search_path=''
as $function$ begin if new.created_at is null then new.created_at:=clock_timestamp(); end if; return new; end; $function$;
create trigger spider_products_set_created_at before insert on public.products for each row execute function public.spider_set_product_created_at();
revoke all on function public.spider_set_product_created_at() from public,anon,authenticated;
create view public.spider_product_categories as select distinct category from public.products where active and nullif(trim(category),'') is not null;
create index products_active_created_at_idx on public.products(active,created_at desc nulls last,id desc);
create index products_active_category_idx on public.products(active,category,id desc);
create index products_active_price_idx on public.products(active,price,id desc);

create or replace function public.sync_product_variants() returns trigger language plpgsql set search_path=''
as $function$ begin update public.product_variants set active=false,updated_at=now() where product_id=new.id and (not(size=any(coalesce(new.sizes,'{}'::text[]))) or not(color=any(coalesce(new.colors,'{}'::text[])))); insert into public.product_variants(product_id,size,color,stock,active) select new.id,trim(s.x),trim(c.x),0,true from unnest(coalesce(new.sizes,'{}'::text[])) s(x) cross join unnest(coalesce(new.colors,'{}'::text[])) c(x) where trim(s.x)<>'' and trim(c.x)<>'' on conflict(product_id,size,color) do update set active=true,updated_at=now(); return new; end; $function$;
create trigger products_sync_variants after insert or update of sizes,colors on public.products for each row execute function public.sync_product_variants();
revoke all on function public.sync_product_variants() from public,anon,authenticated;

-- Empty, owner-configured settings. No store identity, payment details, fees, areas, or coupons are seeded.
create table public.spider_store_settings(id smallint primary key default 1 check(id=1),store_name text not null default '' check(length(store_name)<=120),logo_url text not null default '' check(length(logo_url)<=2048 and (logo_url='' or logo_url~'^https://')),primary_color text not null default '' check(primary_color='' or primary_color~'^#[0-9A-Fa-f]{6}$'),accent_color text not null default '' check(accent_color='' or accent_color~'^#[0-9A-Fa-f]{6}$'),background_color text not null default '' check(background_color='' or background_color~'^#[0-9A-Fa-f]{6}$'),text_color text not null default '' check(text_color='' or text_color~'^#[0-9A-Fa-f]{6}$'),contact_email text not null default '' check(length(contact_email)<=254 and (contact_email='' or contact_email~* '^[A-Z0-9._%+-]+@[A-Z0-9.-]+\\.[A-Z]{2,}$')),contact_phone text not null default '' check(length(contact_phone)<=32),whatsapp_number text not null default '' check(length(whatsapp_number)<=32),instapay_details text not null default '' check(length(instapay_details)<=200),vodafone_cash_details text not null default '' check(length(vodafone_cash_details)<=200),payment_methods text[] not null default '{}' check(payment_methods <@ array['instapay','vodafone_cash','cash_on_delivery']::text[]),currency_code text not null default '' check(currency_code='' or currency_code~'^[A-Z]{3}$'),shipping_fee numeric(12,2) check(shipping_fee is null or shipping_fee>=0),free_shipping_threshold numeric(12,2) check(free_shipping_threshold is null or free_shipping_threshold>=0),updated_at timestamptz not null default now());
insert into public.spider_store_settings(id) values(1);
create table public.spider_store_shipping_areas(code text primary key check(code~'^[a-z0-9_-]{1,64}$'),name text not null check(length(trim(name)) between 1 and 120),delivery_fee numeric(12,2) check(delivery_fee is null or delivery_fee>=0),active boolean not null default true,updated_at timestamptz not null default now());
create table public.spider_store_coupons(code text primary key check(code=upper(trim(code)) and code~'^[A-Z0-9_-]{1,64}$'),percent integer not null check(percent between 1 and 100),active boolean not null default true,starts_at timestamptz,expires_at timestamptz,check(expires_at is null or starts_at is null or expires_at>starts_at));

alter table public.orders add column if not exists stock_deducted boolean not null default false,add column if not exists idempotency_key uuid,add column if not exists payment_method text,add column if not exists payment_status text,add column if not exists subtotal numeric(12,2),add column if not exists discount_total numeric(12,2),add column if not exists shipping_fee numeric(12,2),add column if not exists coupon_code text,add column if not exists payment_details text,add column if not exists currency_code text;
alter table public.orders add constraint orders_payment_method_valid check(payment_method is null or payment_method in('instapay','vodafone_cash','cash_on_delivery')) not valid;
alter table public.orders validate constraint orders_payment_method_valid;
alter table public.orders add constraint orders_payment_status_valid check(payment_status is null or payment_status in('pending','manually_confirmed','unpaid')) not valid;
alter table public.orders validate constraint orders_payment_status_valid;
alter table public.orders add constraint orders_payment_state_pair check((payment_method is null and payment_status is null) or (payment_method is not null and payment_status is not null)) not valid;
alter table public.orders validate constraint orders_payment_state_pair;
alter table public.orders add constraint orders_amounts_nonnegative check((subtotal is null and discount_total is null and shipping_fee is null and currency_code is null) or (subtotal is not null and subtotal>=0 and discount_total is not null and discount_total between 0 and subtotal and shipping_fee is not null and shipping_fee>=0 and total=subtotal-discount_total+shipping_fee and currency_code is not null and currency_code~'^[A-Z]{3}$')) not valid;
alter table public.orders validate constraint orders_amounts_nonnegative;
create unique index orders_user_idempotency_key_uidx on public.orders(user_id,idempotency_key) where idempotency_key is not null;
create index orders_user_created_at_idx on public.orders(user_id,created_at desc);

-- Replace only known legacy policies. Preflight rejects unknown policies above.
drop policy if exists "admin writes products" on public.products; drop policy if exists "anyone reads products" on public.products; drop policy if exists "read own profile" on public.profiles; drop policy if exists "customer creates order" on public.orders; drop policy if exists "read own orders" on public.orders; drop policy if exists "admin updates orders" on public.orders;
drop policy if exists spider_admin_writes_products on public.products; drop policy if exists spider_public_reads_products on public.products; drop policy if exists spider_read_own_profile on public.profiles; drop policy if exists spider_read_own_orders on public.orders; drop policy if exists spider_admin_updates_orders on public.orders;

alter table public.products enable row level security; alter table public.profiles enable row level security; alter table public.orders enable row level security; alter table public.product_variants enable row level security; alter table public.spider_store_settings enable row level security; alter table public.spider_store_shipping_areas enable row level security; alter table public.spider_store_coupons enable row level security;
create policy spider_admin_writes_products on public.products for all to authenticated using(public.is_admin()) with check(public.is_admin());
create policy spider_public_reads_products on public.products for select to anon,authenticated using(active);
create policy spider_read_own_profile on public.profiles for select to authenticated using(id=(select auth.uid()) or public.is_admin());
create policy spider_read_own_orders on public.orders for select to authenticated using(user_id=(select auth.uid()) or public.is_admin());
create policy spider_admin_updates_orders on public.orders for update to authenticated using(public.is_admin()) with check(public.is_admin());

create policy variants_admin_manage on public.product_variants for all to authenticated using(public.is_admin()) with check(public.is_admin());
create policy settings_public_read on public.spider_store_settings for select to anon,authenticated using(true);
create policy settings_admin_manage on public.spider_store_settings for all to authenticated using(public.is_admin()) with check(public.is_admin());
create policy shipping_areas_public_read on public.spider_store_shipping_areas for select to anon,authenticated using(active);
create policy shipping_areas_admin_manage on public.spider_store_shipping_areas for all to authenticated using(public.is_admin()) with check(public.is_admin());
create policy coupons_admin_manage on public.spider_store_coupons for all to authenticated using(public.is_admin()) with check(public.is_admin());

-- Revoke only table/column ACLs for tables whose API surface this migration owns.
do $acl$ declare r record; begin for r in select distinct table_schema,table_name,column_name,privilege_type from information_schema.column_privileges where table_schema='public' and table_name in('products','profiles','orders') and grantee in('PUBLIC','anon','authenticated') loop execute format('revoke %s (%I) on table %I.%I from public,anon,authenticated',r.privilege_type,r.column_name,r.table_schema,r.table_name); end loop; end; $acl$;
revoke all on public.products,public.profiles,public.orders from public,anon,authenticated;
revoke all on public.product_variants,public.spider_store_settings,public.spider_store_shipping_areas,public.spider_store_coupons from public,anon,authenticated;
grant select(id,name,category,price,old_price,rating,reviews,image,badge,description,colors,sizes) on public.products to anon,authenticated;
grant select(active,created_at) on public.products to anon,authenticated;
grant select on public.product_variant_availability to anon,authenticated;
grant select(category) on public.spider_product_categories to anon,authenticated;
grant select(id,store_name,logo_url,primary_color,accent_color,background_color,text_color,contact_email,contact_phone,whatsapp_number,instapay_details,vodafone_cash_details,payment_methods,currency_code,shipping_fee,free_shipping_threshold) on public.spider_store_settings to anon;
grant select(code,name,delivery_fee,active) on public.spider_store_shipping_areas to anon;
grant select on public.product_variants,public.spider_store_settings,public.spider_store_shipping_areas to authenticated;
grant insert(name,category,price,old_price,image,badge,description,colors,sizes,active) on public.products to authenticated;
grant update(name,category,price,old_price,image,badge,description,colors,sizes,active) on public.products to authenticated;
grant delete on public.products to authenticated; grant select on public.profiles to authenticated; grant select,update on public.orders to authenticated;
grant insert,update,delete on public.product_variants to authenticated; grant select,insert,update,delete on public.spider_store_settings,public.spider_store_shipping_areas,public.spider_store_coupons to authenticated;
revoke all on function public.is_admin() from public,anon,authenticated; grant execute on function public.is_admin() to authenticated;
do $seq$ declare s text; begin foreach s in array array[pg_get_serial_sequence('public.products','id'),pg_get_serial_sequence('public.product_variants','id')] loop if s is not null then execute format('revoke all on sequence %s from public,anon,authenticated',s::regclass); execute format('grant usage,select on sequence %s to authenticated',s::regclass); end if; end loop; s:=pg_get_serial_sequence('public.orders','id'); if s is not null then execute format('revoke all on sequence %s from public,anon,authenticated',s::regclass); end if; end; $seq$;

create or replace function public.create_order(p_items jsonb,p_shipping jsonb,p_payment_method text,p_coupon_code text,p_idempotency_key uuid) returns public.orders language plpgsql security definer set search_path=''
as $function$
declare u uuid:=auth.uid(); item jsonb; p public.products%rowtype; v public.product_variants%rowtype; cfg public.spider_store_settings%rowtype; o public.orders%rowtype; pid bigint; qty integer; sz text; clr text; pct integer:=0; sub numeric(12,2):=0; disc numeric(12,2):=0; ship numeric(12,2); total numeric(12,2); lines jsonb:='[]'::jsonb; area_fee numeric(12,2); area_code text; area_name text; pay_state text; coupon_code text;
begin
 if u is null then raise exception 'Authentication required' using errcode='28000'; end if;
 if p_idempotency_key is null then raise exception 'Idempotency key required'; end if;
 perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(u::text||':'||p_idempotency_key::text,0));
 select * into o from public.orders where user_id=u and idempotency_key=p_idempotency_key; if found then return o; end if;
 if p_items is null or jsonb_typeof(p_items) is distinct from 'array' or jsonb_array_length(p_items)=0 or jsonb_array_length(p_items)>50 or octet_length(p_items::text)>20000 then raise exception 'Cart must contain 1 to 50 reasonably sized lines'; end if;
 if p_shipping is null or jsonb_typeof(p_shipping) is distinct from 'object' or octet_length(p_shipping::text)>6000 then raise exception 'Shipping details invalid'; end if;
 if coalesce(trim(p_shipping->>'firstName'),'')='' or length(p_shipping->>'firstName')>80 or coalesce(trim(p_shipping->>'lastName'),'')='' or length(p_shipping->>'lastName')>80 or coalesce(p_shipping->>'email','') !~* '^[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}$' or length(p_shipping->>'email')>254 or coalesce(p_shipping->>'phone','') !~ '^\+?[0-9][0-9 ()-]{6,23}$' or coalesce(trim(p_shipping->>'address'),'')='' or length(p_shipping->>'address')>240 or coalesce(trim(p_shipping->>'city'),'')='' or length(p_shipping->>'city')>100 or coalesce(trim(p_shipping->>'governorate'),'')='' or length(p_shipping->>'governorate')>64 or length(coalesce(p_shipping->>'notes',''))>1000 then raise exception 'One or more shipping fields are invalid'; end if;
 if p_payment_method is null or p_payment_method not in('instapay','vodafone_cash','cash_on_delivery') then raise exception 'Unsupported payment method'; end if;
 select * into cfg from public.spider_store_settings where id=1 for share;
 if not found or trim(cfg.store_name)='' or cfg.currency_code='' or cfg.shipping_fee is null or cfg.free_shipping_threshold is null then raise exception 'Store settings are incomplete'; end if;
 if not(p_payment_method=any(cfg.payment_methods)) then raise exception 'Payment method not enabled'; end if;
 if p_payment_method='instapay' and trim(cfg.instapay_details)='' then raise exception 'InstaPay details not configured'; end if;
 if p_payment_method='vodafone_cash' and trim(cfg.vodafone_cash_details)='' then raise exception 'Vodafone Cash details not configured'; end if;
 area_code:=p_shipping->>'governorate'; select name,delivery_fee into area_name,area_fee from public.spider_store_shipping_areas where code=area_code and active for share; if not found then raise exception 'Delivery area unavailable'; end if;
 for item in select value from jsonb_array_elements(p_items) loop
  if jsonb_typeof(item) is distinct from 'object' or coalesce(item->>'product_id','') !~ '^[1-9][0-9]{0,18}$' or coalesce(item->>'quantity','') !~ '^[1-9][0-9]{0,2}$' or (item->>'quantity')::integer>20 or length(trim(coalesce(item->>'size','')))=0 or length(item->>'size')>40 or length(trim(coalesce(item->>'color','')))=0 or length(item->>'color')>60 then raise exception 'Invalid cart line'; end if;
 end loop;
 if exists(select 1 from jsonb_array_elements(p_items) l(value) group by (value->>'product_id')::bigint,value->>'size',value->>'color' having sum((value->>'quantity')::integer)>20) then raise exception 'Combined variant quantity exceeds 20'; end if;
 for pid in select distinct (value->>'product_id')::bigint from jsonb_array_elements(p_items) l(value) order by 1 loop select * into p from public.products where id=pid for update; if not found or p.price<=0 or not p.active then raise exception 'Product unavailable'; end if; end loop;
 for pid in select distinct pv.id from jsonb_array_elements(p_items) l(value) join public.product_variants pv on pv.product_id=(value->>'product_id')::bigint and pv.size=value->>'size' and pv.color=value->>'color' and pv.active order by pv.id loop perform 1 from public.product_variants where id=pid for update; end loop;
 if length(coalesce(p_coupon_code,''))>64 or (nullif(trim(coalesce(p_coupon_code,'')),'') is not null and trim(p_coupon_code)!~*'^[A-Z0-9_-]{1,64}$') then raise exception 'Coupon code format is invalid'; end if;
 coupon_code:=nullif(upper(trim(coalesce(p_coupon_code,''))),''); if coupon_code is not null then select c.percent into pct from public.spider_store_coupons c where c.code=coupon_code and c.active and (c.starts_at is null or c.starts_at<=now()) and (c.expires_at is null or c.expires_at>now()) for share; if not found then raise exception 'Coupon invalid or expired'; end if; end if;
 for item in select jsonb_build_object('product_id',(value->>'product_id')::bigint,'quantity',sum((value->>'quantity')::integer)::integer,'size',value->>'size','color',value->>'color') from jsonb_array_elements(p_items) l(value) group by (value->>'product_id')::bigint,value->>'size',value->>'color' order by (value->>'product_id')::bigint,value->>'size',value->>'color' loop
  pid:=(item->>'product_id')::bigint; qty:=(item->>'quantity')::integer; sz:=item->>'size'; clr:=item->>'color'; select * into p from public.products where id=pid;
  if not(sz=any(p.sizes)) or not(clr=any(p.colors)) then raise exception 'Product variant unavailable'; end if;
  select * into v from public.product_variants where product_id=pid and size=sz and color=clr and active for update; if not found then raise exception 'Variant unavailable'; end if;
  update public.product_variants set stock=stock-qty,updated_at=now() where id=v.id and stock>=qty; if not found then raise exception 'Insufficient variant stock'; end if;
  sub:=sub+p.price*qty; lines:=lines||jsonb_build_array(jsonb_build_object('product_id',p.id,'variant_id',v.id,'product',jsonb_build_object('id',p.id,'name',p.name,'category',p.category,'price',p.price,'old_price',p.old_price,'rating',p.rating,'reviews',p.reviews,'image',p.image,'badge',p.badge,'description',p.description,'colors',p.colors,'sizes',p.sizes),'product_name',p.name,'unit_price',p.price,'quantity',qty,'size',sz,'color',clr,'image',p.image,'line_total',p.price*qty));
 end loop;
 disc:=round(sub*pct/100.0,2); ship:=case when sub>=cfg.free_shipping_threshold then 0 else coalesce(area_fee,cfg.shipping_fee) end; total:=sub-disc+ship; pay_state:=case when p_payment_method='cash_on_delivery' then 'unpaid' else 'pending' end;
 insert into public.orders(user_id,total,status,shipping,lines,stock_deducted,idempotency_key,payment_method,payment_status,subtotal,discount_total,shipping_fee,coupon_code,payment_details,currency_code) values(u,total,'Processing',jsonb_build_object('email',trim(p_shipping->>'email'),'phone',trim(p_shipping->>'phone'),'firstName',trim(p_shipping->>'firstName'),'lastName',trim(p_shipping->>'lastName'),'address',trim(p_shipping->>'address'),'city',trim(p_shipping->>'city'),'governorate',area_code,'governorateName',area_name,'notes',coalesce(p_shipping->>'notes','')),lines,true,p_idempotency_key,p_payment_method,pay_state,sub,disc,ship,coupon_code,case when p_payment_method='instapay' then cfg.instapay_details when p_payment_method='vodafone_cash' then cfg.vodafone_cash_details else null end,cfg.currency_code) returning * into o;
 return o;
end; $function$;
revoke all on function public.create_order(jsonb,jsonb,text,text,uuid) from public,anon,authenticated; grant execute on function public.create_order(jsonb,jsonb,text,text,uuid) to authenticated;

-- Customers can cancel only their own still-Processing order. The existing
-- transition trigger restores stock and flips stock_deducted atomically.
create function public.cancel_own_order(p_order_id bigint) returns public.orders
language plpgsql security definer set search_path=''
as $function$
declare u uuid:=auth.uid(); o public.orders%rowtype;
begin
 if u is null then raise exception 'Authentication required' using errcode='28000'; end if;
 update public.orders set status='Cancelled'
  where id=p_order_id and user_id=u and status='Processing'
  returning * into o;
 if not found then raise exception 'Order unavailable or no longer cancellable'; end if;
 return o;
end;
$function$;
revoke all on function public.cancel_own_order(bigint) from public,anon,authenticated;
grant execute on function public.cancel_own_order(bigint) to authenticated;

create or replace function public.prevent_ordered_product_delete() returns trigger language plpgsql set search_path=''
as $function$ begin if exists(select 1 from public.orders o,jsonb_array_elements(case when jsonb_typeof(o.lines)='array' then o.lines else '[]'::jsonb end) l(value) where coalesce(l.value->>'product_id',l.value#>>'{product,id}')=old.id::text) then raise exception 'Product is part of order history'; end if; return old; end; $function$;
drop trigger if exists products_prevent_ordered_delete on public.products; create trigger products_prevent_ordered_delete before delete on public.products for each row execute function public.prevent_ordered_product_delete(); revoke all on function public.prevent_ordered_product_delete() from public,anon,authenticated;
create or replace function public.prevent_product_id_update() returns trigger language plpgsql set search_path=''
as $function$ begin if new.id is distinct from old.id then raise exception 'Product IDs are immutable'; end if; return new; end; $function$;
drop trigger if exists products_prevent_id_update on public.products; create trigger products_prevent_id_update before update on public.products for each row execute function public.prevent_product_id_update(); revoke all on function public.prevent_product_id_update() from public,anon,authenticated;
create or replace function public.prevent_ordered_variant_delete() returns trigger language plpgsql set search_path=''
as $function$ begin if exists(select 1 from public.orders o,jsonb_array_elements(case when jsonb_typeof(o.lines)='array' then o.lines else '[]'::jsonb end) l(value) where (l.value->>'variant_id')::bigint=old.id) then raise exception 'Variant is part of order history'; end if; return old; end; $function$;
create trigger variants_prevent_ordered_delete before delete on public.product_variants for each row execute function public.prevent_ordered_variant_delete(); revoke all on function public.prevent_ordered_variant_delete() from public,anon,authenticated;

create or replace function public.enforce_order_transitions() returns trigger language plpgsql set search_path=''
as $function$ declare l jsonb; vid bigint; qty integer; begin
 if (to_jsonb(new)-'status'-'stock_deducted'-'payment_status') is distinct from (to_jsonb(old)-'status'-'stock_deducted'-'payment_status') then raise exception 'Only status/payment transitions are editable'; end if;
 if new.stock_deducted is distinct from old.stock_deducted and not(old.status<>'Cancelled' and new.status='Cancelled' and old.stock_deducted and not new.stock_deducted) then raise exception 'Stock flag controlled by cancellation'; end if;
 if new.payment_status is distinct from old.payment_status and not((old.payment_status='pending' and new.payment_status in('manually_confirmed','unpaid')) or (old.payment_status='unpaid' and new.payment_status='manually_confirmed')) then raise exception 'Invalid payment transition'; end if;
 if new.status is distinct from old.status and not((old.status='Processing' and new.status in('Shipped','Cancelled')) or (old.status='Shipped' and new.status='Delivered')) then raise exception 'Invalid order transition'; end if;
 if new.status='Shipped' and old.payment_method in('instapay','vodafone_cash') and old.payment_status<>'manually_confirmed' then raise exception 'Manual payment must be confirmed before shipment'; end if;
 if new.status='Cancelled' and old.status<>'Cancelled' and old.payment_status='pending' then new.payment_status:='unpaid'; end if;
 if new.status='Cancelled' and old.status<>'Cancelled' and old.stock_deducted then
  if jsonb_typeof(old.lines) is distinct from 'array' or jsonb_array_length(old.lines)=0 then raise exception 'Invalid order lines; cannot restore stock'; end if;
  for l in select value from jsonb_array_elements(old.lines) loop qty:=(l->>'quantity')::integer; vid:=nullif(l->>'variant_id','')::bigint; if qty is null or qty<1 then raise exception 'Malformed order line'; end if; if vid is null then select id into vid from public.product_variants where product_id=coalesce(l->>'product_id',l#>>'{product,id}')::bigint and size=l->>'size' and color=l->>'color' for update; end if; if vid is null then raise exception 'Cannot map order variant'; end if; update public.product_variants set stock=stock+qty,updated_at=now() where id=vid; if not found then raise exception 'Variant missing during stock restoration'; end if; end loop;
  new.stock_deducted:=false;
 end if; return new; end; $function$;
drop trigger if exists enforce_order_status_transition on public.orders; create trigger enforce_order_status_transition before update on public.orders for each row execute function public.enforce_order_transitions(); revoke all on function public.enforce_order_transitions() from public,anon,authenticated;

-- Dashboard revenue includes only orders whose payment was explicitly confirmed by an admin.
create function public.spider_admin_dashboard(p_low_stock_threshold integer default null) returns jsonb
language plpgsql security definer set search_path=''
as $function$
declare result jsonb;
begin
 if not coalesce(public.is_admin(),false) then raise exception 'Admin access required' using errcode='42501'; end if;
 if p_low_stock_threshold is not null and p_low_stock_threshold<0 then raise exception 'Invalid low-stock threshold'; end if;
 select jsonb_build_object(
  'total_orders',(select count(*) from public.orders),
  'pending_orders',(select count(*) from public.orders where status='Processing'),
  'completed_orders',(select count(*) from public.orders where status='Delivered'),
  'eligible_revenue',(select coalesce(sum(total),0) from public.orders where status<>'Cancelled' and payment_status='manually_confirmed'),
  'recent_orders',coalesce((select jsonb_agg(to_jsonb(r)) from (select id,total,status,payment_status,created_at from public.orders order by created_at desc limit 5) r),'[]'::jsonb),
  'low_stock_threshold',p_low_stock_threshold,
  'low_stock_variants',case when p_low_stock_threshold is null then '[]'::jsonb else coalesce((select jsonb_agg(to_jsonb(v)) from (select id,product_id,size,color,stock from public.product_variants where active and stock<=p_low_stock_threshold order by stock,product_id,size,color limit 50) v),'[]'::jsonb) end,
  'low_stock_count',case when p_low_stock_threshold is null then null else (select count(*) from public.product_variants where active and stock<=p_low_stock_threshold) end
 ) into result;
 return result;
end;
$function$;
revoke all on function public.spider_admin_dashboard(integer) from public,anon,authenticated;
grant execute on function public.spider_admin_dashboard(integer) to authenticated;
commit;
