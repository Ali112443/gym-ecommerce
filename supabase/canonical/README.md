# Canonical Fresh-Install SQL Track

Use this track **only** for brand-new white-label client Supabase projects.

- `migrations/20261124000100_canonical_schema.sql`: Creates `profiles`, `products`, `product_variants`, `spider_store_settings`, `spider_store_shipping_areas`, `spider_store_coupons`, `orders`, `product_reviews`, views (`product_variant_availability`, `spider_product_categories`), triggers, RLS policies, column grants, and RPCs (`create_order`, `cancel_own_order`, `spider_admin_dashboard`, `has_delivered_purchase`, `admin_set_user_role`).
- `migrations/20261124000200_storage.sql`: Creates the `product-images` bucket (5 MiB limit; JPEG/PNG/WebP/AVIF) and admin-only write policies.

After running both migrations, promote the first verified admin using `supabase/bootstrap/first-admin.sql`.
SUPABASE_URL=
SUPABASE_ANON_KEY=مفتاح_الـ_ANON
TEST_CUSTOMER1_EMAIL=ايميل_العميل_الأول_الموجود_عندك
TEST_CUSTOMER1_PASSWORD=باسورد_العميل_الأول
TEST_CUSTOMER2_EMAIL=ايميل_العميل_التاني_الموجود_عندك
TEST_CUSTOMER2_PASSWORD=باسورد_العميل_التاني
TEST_ADMIN_EMAIL=ايميل_الأدمن_الموجود_عندك
TEST_ADMIN_PASSWORD=باسورد_الأدمن
