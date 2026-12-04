# Client Handoff Checklist

Use this checklist when provisioning a brand-new production store for a paying client. Never reuse the `spider-staging` Supabase project (`impwuikkkzjagpqmnuhp`) for client production.

## 1. Create Production Supabase Project
- [ ] Create a new Supabase project in the client's organization (closest region to target customers, e.g., `eu-central-1`).
- [ ] Save the database password securely in a password manager (never in the repo).
- [ ] Enable `pg_cron` extension (**Database -> Extensions -> pg_cron**) so unpaid-order expiry runs automatically every 15 minutes.

## 2. Initialize Database Schema (One-Click)
- [ ] Open **SQL Editor** in the new production Supabase project.
- [ ] Run [supabase/setup_new_client.sql](supabase/setup_new_client.sql) end-to-end (generated from `supabase/migrations/`).
- [ ] Optionally run [supabase/migrations/20261203000400_consolidate_permissive_policies.sql](supabase/migrations/20261203000400_consolidate_permissive_policies.sql) to clear the 4 `multiple_permissive_policies` performance advisories.
- [ ] *(QA only — do NOT run on live client store unless demo items are wanted)*: Run [supabase/demo/seed_demo.sql](supabase/demo/seed_demo.sql).

## 3. Configure Supabase Authentication (Production)
- [ ] **Authentication -> Providers -> Email**: Ensure **Confirm email** is **ON**.
- [ ] **Authentication -> SMTP Settings**: Configure a real custom SMTP provider (Resend, Postmark, SendGrid, etc.) with verified SPF/DKIM/DMARC records on the client's domain.
- [ ] **Authentication -> URL Configuration**:
  - Set **Site URL** to `https://<client-domain>`.
  - Set **Redirect URLs** to `https://<client-domain>/**` (remove `http://localhost:4200/**`).
- [ ] **Authentication -> Attack Protection / Password Security**:
  - Minimum password length `>= 8` (recommend 10+).
  - Enable **Leaked Password Protection** (HaveIBeenPwned) if on a paid Supabase plan.
  - Enable **CAPTCHA** (Cloudflare Turnstile or hCaptcha) for sign-up / login / password reset.
  - Verify standard Auth rate limits are active.

## 4. Bootstrap First Admin & Store Settings
- [ ] Have the store owner sign up normally through the deployed site and confirm their email.
- [ ] Promote the owner to `admin` in SQL Editor using [supabase/bootstrap/first-admin.sql](supabase/bootstrap/first-admin.sql) (replace email with the owner's email).
- [ ] Sign in at `/admin/settings` and configure:
  - Store name, logo URL (`https://...`), brand colors, currency code (`EGP`, `SAR`, etc.).
  - Contact email, contact phone, and **WhatsApp number** (international digits, e.g., `2010XXXXXXXX`).
  - Payment methods (`cash_on_delivery`, `instapay`, `vodafone_cash`) and real transfer details.
  - Default shipping fee, free-shipping threshold, min/max order totals, and active delivery areas.
- [ ] *(Optional — Low-Stock Alerts)*: If deploying `notify-stock-alert` Edge Function, set `WEBHOOK_SECRET` (32+ random bytes), `NOTIFIER` (`telegram` or `whatsapp`), and notifier credentials via `supabase secrets set`, then create the `INSERT` Database Webhook on `public.stock_alerts` passing header `x-webhook-secret`.

## 5. Deploy Frontend & Connect Domain
- [ ] Remove the `X-Robots-Tag: noindex, nofollow` header from [vercel.json](vercel.json) on the client production branch so search engines can index the live store.
- [ ] Set hosting environment variables (Vercel -> Project Settings -> Environment Variables):
  - `SUPABASE_URL` = `https://<client-prod-ref>.supabase.co`
  - `SUPABASE_PUBLISHABLE_KEY` = client project's **Publishable / anon** key ONLY (never `sb_secret_` or `service_role`).
  - `DEMO_MODE` = `false` (or unset).
- [ ] Deploy to Vercel and connect the custom domain with HTTPS enforced.
- [ ] Enable Supabase daily backups / Point-in-Time Recovery (PITR) on the production plan.

## 6. Key Rotation & Final QA
- [ ] Rotate any temporary API keys or test tokens used during setup.
- [ ] Run a complete end-to-end QA order on the live domain (browse -> add to cart -> sign up & confirm email -> checkout -> verify 8-character public order code on confirmation, `/orders`, and WhatsApp link -> cancel order -> verify stock restored).
- [ ] Hand over [ADMIN_GUIDE_AR.md](ADMIN_GUIDE_AR.md) to the client.
