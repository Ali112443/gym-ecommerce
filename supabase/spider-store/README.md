# Spider Store backend integration

This folder contains an **unapplied upgrade draft** for the existing Spider Store schema. It is separate from `supabase/migrations/`, which initializes a fresh white-label client project. Never apply the fresh-project baseline to the populated Spider Store database.

## Existing schema and Angular contract

The current Spider Store Angular code reads `public.products`, `public.profiles`, and `public.orders`; the order schema stores line snapshots in `orders.lines` JSONB and shipping details in `orders.shipping` JSONB. Product categories are strings on products, cart state remains local, and there is no live categories, addresses, cart, order-items, or customer-address table in this existing Spider Store contract. This upgrade keeps those names and JSON snapshots so existing services/history remain compatible.

The separate fresh-project baseline uses normalized `categories`, `order_items`, `settings`, and `product_reviews`. That architecture is for a fresh independent Supabase project only. Do not mix its migrations into this existing Spider Store upgrade.

## Changes and existing-data effects

- Adds `product_variants` with one row per current size/color combination. Every imported combination starts at stock **0**. No stock count is inferred. Product IDs, product rows, and old `products.stock` values (if that column already exists) are retained; old product-wide stock is not used to sell a variant.
- When an admin adds sizes/colors, a trigger creates missing combinations at zero. Removed combinations are marked inactive rather than deleted, preserving variant IDs and any order references. Re-adding a combination reactivates its row; the owner must verify its stock before selling it.
- Adds unconfigured store settings, delivery areas, and an empty coupon table. No branding, currency, fees, payment account details, enabled methods, or coupons are seeded. Checkout fails closed until the owner configures required settings and at least one active delivery area/payment method.
- Adds nullable payment snapshot/amount fields to orders. Existing rows keep NULL for fields that cannot be safely reconstructed, including payment state, subtotal, coupon, and payment details. Existing `shipping` and `lines` JSON are not rewritten.
- New manual transfers start `pending`; COD starts `unpaid`. Only an admin can mark an order `manually_confirmed`. This records a human confirmation only; no payment is automatically verified.
- Immediate cancellation/restock is allowed only while an order is `Processing`. A shipped order cannot be cancelled/restocked until a returns workflow physically verifies returned inventory. Cancelling a pending-payment order changes it to unpaid. A cancelled manually-confirmed order does not imply that a refund was issued.
- A public availability view exposes whether an active variant can be ordered, not its exact stock count. Admin inventory uses the protected table. The server remains authoritative for exact quantity.

## Settings the owner must enter

Use the guarded `/admin/settings` page after applying this migration and granting the intended first admin:

- Store name, logo, brand colors, contact and WhatsApp details, currency code.
- InstaPay and Vodafone Cash account instructions; enabled methods are explicit checkboxes. COD can be enabled independently.
- A base delivery fee, free-shipping threshold, and one or more delivery areas with optional per-area fee overrides.
- Coupon code, percentage, activation, and optional start/end times.

Provider secrets and service-role credentials do not belong in these public settings. Account instructions are customer-visible display data. No payment number or account is hardcoded in Angular.

## Order RPC

Angular calls `public.create_order(p_items, p_shipping, p_payment_method, p_coupon_code, p_idempotency_key)` as an authenticated user.

- `p_items`: array of `{ product_id, quantity, size, color }`; no client price or total is accepted.
- `p_shipping`: email, phone, first/last name, address, city, and configured delivery-area code in `governorate`, with optional notes.
- `p_payment_method`: `instapay`, `vodafone_cash`, or `cash_on_delivery`; the selected method must be enabled and configured.
- `p_coupon_code`: optional; coupon is revalidated in the database.
- `p_idempotency_key`: UUID reused for a retry of the same checkout payload.

The function validates input and configured settings, locks products in ascending ID order and variants in ID order, validates the selected size/color row, calculates database prices/discount/delivery fee/total, decrements exact variant stock, snapshots amounts/payment instructions, and inserts the order in the same transaction. A repeated key for the same customer returns the existing order. RLS permits customers to read only their own orders; direct customer inserts remain revoked. Admin order updates are limited by RLS and a transition trigger.

## Safe staging and rollback

1. Obtain a fresh schema export from the intended Spider Store project, including table/column types/defaults, constraints/indexes, all policies and grants, function definitions/owners, triggers, RLS/FORCE RLS, sequences, and Storage policies. Review it with `preflight.sql`.
2. Back up and verify restore into an isolated staging clone. Record current grants, policies, triggers, constraints, and sequence state. Unknown policies/triggers and conflicting object names cause the migration to stop rather than be replaced.
3. Apply only this Spider Store file to that isolated clone after separate operator approval. Do not run it against production from this workspace. The transaction rolls back on failure; successful application should be rolled back by disabling checkout and using a reviewed forward fix. Do not drop new columns/tables after they contain customer orders.
4. Review the generated zero-stock variants. A store operator must physically count each size/color and enter exact counts in Admin → Products. Do not use old aggregate product stock to fill variants automatically.
5. Configure settings, delivery areas, coupon rules, and payment methods. Test as anon, customer A, customer B, and admin. Verify payment manually before shipping transfer orders.
6. Deploy code only after staging integration and restore tests pass. No database connection or SQL execution was made while preparing this draft.

The migration is intentionally not under `supabase/migrations/`; normal `supabase db push` from the template will not pick it up. It is not fully rerunnable: its preflight rejects already-created Phase 1 objects. Do not use a destructive reset against a populated project.

## Local checks and tests

- `tests/order-rules.test.mjs` covers storefront variant availability, quantity caps, status progress, manual-payment shipment gating, and cancellation eligibility. Run with `npm run test:rules`.
- `tests/security.test.sql` contains read-only catalog/ACL/RLS assertions for an isolated database after this Spider Store migration. It does not seed data. This workspace has no Supabase CLI or isolated Spider Store database configured, so the SQL assertions have not been executed.
- `preflight.sql` is read-only. It lists current schema, conflicts, policies, grants, functions/triggers, inventory candidates, RLS, and sequence state.

## Current boundaries and remaining integration

- Product search, category filtering, sorting, price filtering, and pagination use server-side Supabase queries through `ProductService.loadCatalogPage`; search covers the existing product name/category fields. No separate category table is introduced because the current product model stores category as text. Product details load public variant availability separately; admin inventory reads exact stock under authenticated admin RLS. The database indexes support variant lookup and owner order history.
- Cart, wishlist, and presentation theme remain browser state. The checkout cart is not authoritative: current database product and variant availability/prices are rechecked in the RPC.
- Storage remains a public-read `product-images` bucket with admin-only writes and MIME/size restrictions in the clean-project Storage migration. The exact policies on the existing Spider Store project must be verified against its catalog export before relying on them.
- Reviews are local-only in the existing Angular app; the current Spider Store upgrade does not create review tables or claim reviews are database-backed.
- Orders with payment state NULL are historical/unknown, not inferred as unpaid. Admins must not mark a transfer confirmed without checking the received payment out of band.
  SUPABASE_URL=https://impwuikkkzjagpqmnuhp.supabase.co
  SUPABASE_ANON_KEY=sb_publishable_tRBS8aM1SFkJDGIjwaSGMQ_7919ckmc
  TEST_CUSTOMER1_EMAIL=ziad@example.com
  TEST_CUSTOMER1_PASSWORD=123456
  TEST_CUSTOMER2_EMAIL=Aliemara1212@gmail.com
  TEST_CUSTOMER2_PASSWORD=123456
  TEST_ADMIN_EMAIL=emaraaali5@gmail.com
  TEST_ADMIN_PASSWORD=Aliemara11com!
