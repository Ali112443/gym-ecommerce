-- Spider Store staging upgrade. Public image reads; admin-only object writes.
-- Aborts when an existing bucket/policy needs manual reconciliation.
begin;

do $preflight$
begin
  if to_regclass('storage.buckets') is null or to_regclass('storage.objects') is null then
    raise exception 'Supabase Storage is unavailable in this database';
  end if;
  if not exists (select 1 from pg_class where oid='storage.objects'::regclass and relrowsecurity) then
    raise exception 'Storage object RLS is disabled; review Supabase Storage security before applying';
  end if;
  if exists (select 1 from storage.buckets where id='product-images'
    and (public is distinct from true or file_size_limit is distinct from 5242880
      or allowed_mime_types is distinct from array['image/jpeg','image/png','image/webp','image/avif']::text[])) then
    raise exception 'Existing product-images bucket configuration differs; inspect it and do not overwrite';
  end if;
  if exists (select 1 from pg_policies where schemaname='storage' and tablename='objects'
    and (policyname in ('spider_product_images_admin_insert','spider_product_images_admin_update','spider_product_images_admin_delete')
      or coalesce(qual,'')||' '||coalesce(with_check,'') ilike '%product-images%'
      or coalesce(qual,'')='true' or coalesce(with_check,'')='true')) then
    raise exception 'Potentially conflicting Storage policy exists; review storage.objects policies before continuing';
  end if;
end;
$preflight$;

insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
select 'product-images','product-images',true,5242880,array['image/jpeg','image/png','image/webp','image/avif']::text[]
where not exists (select 1 from storage.buckets where id='product-images');

create policy spider_product_images_admin_insert on storage.objects for insert to authenticated
with check (bucket_id='product-images' and (select public.is_admin()));
create policy spider_product_images_admin_update on storage.objects for update to authenticated
using (bucket_id='product-images' and (select public.is_admin()))
with check (bucket_id='product-images' and (select public.is_admin()));
create policy spider_product_images_admin_delete on storage.objects for delete to authenticated
using (bucket_id='product-images' and (select public.is_admin()));
commit;
