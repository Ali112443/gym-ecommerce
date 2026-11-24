# Independent white-label Supabase baseline

This directory initializes a **fresh Supabase project for one client**. Each client gets a separate project, database, Auth tenant, Storage bucket, and deployment. There is no shared store table or tenant ID.

The baseline contains no Spider Store data or client-specific brand, currency, shipping values, coupon, payment instructions, or secrets.

## Migration inventory

| File | Purpose |
| --- | --- |
| `migrations/20261122000100_initial_schema.sql` | Creates profiles, categories, products, coupons, settings, orders, order items, reviews, constraints, indexes, identity columns, and enables RLS. |
| `migrations/20261122000200_security_and_business_logic.sql` | Creates the Auth profile trigger, admin role RPC, verified-purchase review logic, RLS policies, narrow grants, order creation, and cancellation rules. |
| `migrations/20261122000300_storage.sql` | Creates/configures the public product image bucket with MIME/size limits and admin-only writes. |
| `bootstrap/first-admin.sql` | One-time manual bootstrap after creating and verifying the first Auth account. It is not an automatic migration. |
| `preflight.sql` | Read-only verification queries for keys, data, foreign keys, identity sequences, grants, policies, RLS, settings, and Storage. |
| `drafts/single-store/` | Archived, unexecuted drafts for the existing Spider Store schema. Do not move these into `migrations/` or apply them to client projects. |

## Requirements and behavior

- Run the baseline only against a **new, empty Supabase project**. It is not a migration for the existing Spider Store database.
- Public users can read active products, active categories, safe store settings, product images, and public review fields.
- Authenticated users can read their own profile and orders. Admins can read/manage the project’s data.
- A profile is created by the Auth trigger with role `customer`. Signup metadata cannot assign `admin`.
- Clients cannot directly insert orders or order items. `create_order` reads product prices, checks variants and stock, validates a configured payment method and coupon, computes totals, deducts stock, and saves line snapshots in one transaction.
- Raw carts are limited to 50 lines; duplicate product/size/color lines are combined and their combined quantity is capped at 20. Product rows are locked by ascending ID to reduce deadlocks.
- Cancelling an order restores stock only when `stock_deducted` is true, and atomically flips the flag to false. Existing orders that might later be imported should start with the flag false until their prior stock handling is reconciled.
- Product deletion is restricted when order items or reviews reference that product. Deactivate products instead of deleting historical products.
- Reviews require a delivered purchase, one review per customer/product, and public select permissions omit the reviewer’s Auth user ID.
- The settings row is deliberately **not seeded**. Checkout stays disabled until a client configures store branding, currency, shipping, and at least one enabled payment method.
- `settings.payment_methods` is public display/configuration data only. Never put provider secrets, service-role keys, SMTP credentials, webhook signing keys, or payment API secrets in it. Keep them in that client project’s Edge Function secrets or Vault.
- The image bucket is public for reads, limited to 5 MiB and JPEG, PNG, WebP, or AVIF. Admins alone can upload, replace, and delete.
- Supabase Auth and Storage schemas/roles must exist. This baseline targets a managed Supabase project or its local Supabase CLI stack, not plain PostgreSQL.

## Local-only setup and verification

These commands are **instructions for a future operator**. They were not run while preparing this baseline.

1. Install the current Supabase CLI and Docker, then open this repository.
2. Start the local Supabase stack:

   ```sh
   supabase start
   ```

3. Apply the migrations only to the disposable local database:

   ```sh
   supabase db reset
   ```

   This recreates the local database and applies all migrations in timestamp order. Do not add client seed values to the baseline migration files.
4. Open local Supabase Studio from the CLI status output and inspect Auth, Storage, RLS, grants, and settings.
5. Run the read-only checks in `preflight.sql` against the local database. Review the NOTICE output from the foreign-key and identity checks.

The Supabase CLI creates `supabase/config.toml` with `supabase init`; this repository includes a template config with localhost Auth redirects. Use Supabase CLI 3.1.0 or later if the project later adopts JSONC configuration.

## First administrator setup

1. In the client project’s Auth dashboard, invite/create the intended owner account.
2. Have the owner complete the invitation and verify their email.
3. Open `bootstrap/first-admin.sql`, replace the sentinel with the exact verified email, review the target project, then run that script manually in that project’s SQL Editor as its owner.
4. Confirm the profile now has role `admin`. All subsequent role changes go through `public.admin_set_user_role(user_id, role)`; the last admin cannot be demoted.
5. Do not automate this script in deployment and do not put an elevated key in the Angular app.

## Fresh client project setup

The following remote commands are intentionally **not** run by this task.

1. Create a new Supabase project for the client. Record its project ref and database password in an approved secrets manager.
2. Check the project ref carefully. Never link this template deployment to the existing Spider Store project.
3. Authenticate the CLI and link only the new client project:

   ```sh
   supabase login
   supabase link --project-ref <CLIENT_PROJECT_REF>
   ```

4. Review the target and pending migration list without applying changes:

   ```sh
   supabase db push --dry-run --remote
   ```

5. After separate approval, apply the baseline:

   ```sh
   supabase db push --remote
   ```

6. Run `preflight.sql` in that project’s SQL Editor and review every result before bootstrapping the owner.
7. Set the Auth Site URL and redirect allowlist to the client’s own deployment domain. Configure custom SMTP before production signup traffic.
8. Configure the client’s store settings and enabled payment methods using the eventual admin settings UI. Until that UI exists, set them with a client-specific, reviewed SQL statement kept outside the reusable migration baseline.
9. Put any payment provider secrets in the project’s Edge Function secrets or Vault. Keep each client’s secrets separate.
10. Deploy the Angular application with only that client’s Supabase URL and publishable key. Map the client’s custom domain, DNS records, and HTTPS to that independent deployment.

Never use `supabase db reset --remote` on an existing client project; it is destructive. Use additive migrations for later template upgrades and back up each client database before applying upgrades.

## Frontend work still required

The database baseline is not the frontend integration. The Angular application must later:

- Replace the checked-in Spider Store Supabase URL/key with per-deployment configuration. Publishable keys are browser-safe with RLS; service-role/secret keys are not.
- Load the configured settings row before rendering store branding, prices, checkout, and payment options.
- Add stock, active, category ID, and currency-aware formatting to product models and admin forms.
- Store cart lines as product ID, quantity, size, and color; refresh product details from the database before display and checkout.
- Call `create_order` and use the returned order ID/totals rather than computing authoritative totals locally.
- Load orders and order items from Supabase, display the order status flow, and handle rejected/out-of-stock carts.
- Move wishlist and reviews from local storage into authenticated database operations.
- Keep theme preference local; it is presentation state, not client business data.

## Remaining decisions and risks

- Choose the initial client’s currency, shipping semantics, branding, contacts, and payment methods outside the reusable baseline.
- Configure at least one payment method object in the settings row with `code` and boolean `enabled`; checkout rejects unconfigured methods.
- Confirm the 50-line and 20-per-variant limits and the rule that free shipping uses the pre-discount subtotal and activates at or above the threshold.
- Review whether admin cancellation after shipment should restore stock immediately or require a return/inspection workflow. The current rule restores on any allowed transition to cancelled.
- Set production Auth email confirmation and custom SMTP settings per client project.
- Keep template upgrades additive. Never apply the fresh-install baseline to a populated client database; write and review a separate upgrade migration.
- This baseline has not been applied to any database. SQL syntax and behavior still require local Supabase validation before any client project is initialized.
