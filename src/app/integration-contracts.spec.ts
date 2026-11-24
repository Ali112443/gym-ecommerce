import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { signupResult, profileResult, safeReturnUrl } from './auth-flow.mjs';
import { buildCreateOrderArgs, checkoutErrorMessage, orderRecordFromRpc } from './checkout-contract.mjs';
import { mapProductRow } from './product-mapper.mjs';
import { variantQuantityLimit } from './order-rules.mjs';
import { validateRuntimeConfig } from './runtime-config';
import { reviewErrorMessage } from './review.service';

describe('Spider Store integration contracts', () => {
  it('keeps signup confirmation separate from an authenticated session', () => {
    expect(signupResult({ user: { email: 'shopper@example.test' }, session: null })).toEqual({
      kind: 'confirmation-required', email: 'shopper@example.test',
    });
    expect(signupResult({ user: { email: 'shopper@example.test' }, session: { access_token: 'x' } })).toEqual({ kind: 'authenticated' });
  });

  it('rejects unknown/missing profile roles', () => {
    expect(profileResult({ data: { role: 'customer' }, error: null }).role).toBe('customer');
    expect(profileResult({ data: null, error: null }).role).toBeNull();
  });

  it('maps incomplete product rows without inventing stock', () => {
    const product = mapProductRow({ id: 1, name: 'Tee', category: 'Tops', price: '10', old_price: null,
      rating: null, reviews: 0, image: null, badge: null, description: null, colors: null, sizes: null,
      active: true, created_at: null }, []);
    expect(product.image).toBe('/images/product-placeholder.svg');
    expect(product.stock).toBe(0);
    expect(product.variants).toEqual([]);
  });

  it('constructs RPC parameters without trusting client price totals', () => {
    const params = buildCreateOrderArgs([{ product: { id: 3, price: 999 }, size: 'M', color: 'Black', quantity: 2 }],
      { phone: '12345678' }, 'instapay', 'save5', 'uuid');
    expect(params.p_items).toEqual([{ product_id: 3, quantity: 2, size: 'M', color: 'Black' }]);
    expect(params).not.toHaveProperty('p_total');
    expect(params.p_coupon_code).toBe('SAVE5');
  });

  it('maps object and array RPC responses and humanizes known errors', () => {
    expect(orderRecordFromRpc([{ id: 9 }])).toEqual({ id: 9 });
    expect(orderRecordFromRpc(null)).toBeNull();
    expect(checkoutErrorMessage({ message: 'Insufficient variant stock' })).toMatch(/not enough stock/i);
  });

  it('prevents open redirects in returnUrl handling', () => {
    expect(safeReturnUrl('/checkout')).toBe('/checkout');
    expect(safeReturnUrl('/orders?tab=all')).toBe('/orders?tab=all');
    expect(safeReturnUrl('https://evil.example')).toBe('/');
    expect(safeReturnUrl('//evil.example')).toBe('/');
    expect(safeReturnUrl('/\\evil.example')).toBe('/');
    expect(safeReturnUrl('/%2fevil.example')).toBe('/');
    expect(safeReturnUrl('/sign-in')).toBe('/');
    expect(safeReturnUrl('/checkout\r\n')).toBe('/');
    expect(safeReturnUrl(null)).toBe('/');
  });

  it('validates runtime config, fails closed in production, and blocks secret keys', () => {
    const emptyFallback = { supabaseUrl: '', supabasePublishableKey: '' };
    const devFallback = { supabaseUrl: 'https://default.supabase.co', supabasePublishableKey: 'sb_publishable_dev' };

    // Production without /config/store.config.json must fail closed
    const prodMissing = validateRuntimeConfig(null, emptyFallback, { requireConfig: true, requireHttps: true });
    expect(prodMissing.config).toBeNull();
    expect(prodMissing.error).toMatch(/missing/i);

    // Dev fallback works when config file is absent
    expect(validateRuntimeConfig(null, devFallback, { requireConfig: false, requireHttps: false }).config).toEqual(devFallback);

    // Placeholder values are ignored
    expect(
      validateRuntimeConfig(
        { supabaseUrl: 'REPLACE_WITH_CLIENT_SUPABASE_URL', supabasePublishableKey: 'sb_publishable_client' },
        devFallback,
      ).config,
    ).toEqual({ supabaseUrl: 'https://default.supabase.co', supabasePublishableKey: 'sb_publishable_client' });

    // Forbidden secret keys are rejected
    const secretResult = validateRuntimeConfig(
      { supabaseUrl: 'https://client.supabase.co', supabasePublishableKey: 'sb_secret_123456' },
      emptyFallback,
      { requireConfig: true, requireHttps: true },
    );
    expect(secretResult.config).toBeNull();
    expect(secretResult.error).toMatch(/privileged key/i);

    // Production requires HTTPS
    const httpProd = validateRuntimeConfig(
      { supabaseUrl: 'http://localhost:54321', supabasePublishableKey: 'sb_publishable_local' },
      emptyFallback,
      { requireConfig: true, requireHttps: true },
    );
    expect(httpProd.config).toBeNull();
    expect(httpProd.error).toMatch(/HTTPS/i);

    // Valid production config succeeds
    expect(
      validateRuntimeConfig(
        { supabaseUrl: 'https://client.supabase.co', supabasePublishableKey: 'sb_publishable_client' },
        emptyFallback,
        { requireConfig: true, requireHttps: true },
      ),
    ).toEqual({
      config: { supabaseUrl: 'https://client.supabase.co', supabasePublishableKey: 'sb_publishable_client' },
      error: null,
    });
  });

  it('returns 0 (never Infinity) when variants are empty or inactive', () => {
    expect(variantQuantityLimit([], 'M', 'Black')).toBe(0);
    expect(variantQuantityLimit([{ active: false, size: 'M', color: 'Black', stock: 10, available: true }], 'M', 'Black')).toBe(0);
    expect(variantQuantityLimit([{ active: true, size: 'M', color: 'Black', stock: null, available: true }], 'M', 'Black')).toBe(20);
    expect(variantQuantityLimit([{ active: true, size: 'M', color: 'Black', stock: 35, available: true }], 'M', 'Black')).toBe(20);
  });

  it('maps database review errors to actionable customer messages', () => {
    expect(reviewErrorMessage({ code: '23505', message: 'duplicate key' })).toMatch(/already submitted/i);
    expect(reviewErrorMessage({ code: '42501', message: 'row-level security' })).toMatch(/delivered purchase/i);
    expect(reviewErrorMessage({ code: '42P01', message: 'relation does not exist' })).toMatch(/not enabled/i);
  });

  it('canonical SQL migration defines every table, view, and RPC expected by Angular', () => {
    const schemaSql = readFileSync(
      resolve(process.cwd(), 'supabase/canonical/migrations/20261124000100_canonical_schema.sql'),
      'utf8',
    );
    const storageSql = readFileSync(
      resolve(process.cwd(), 'supabase/canonical/migrations/20261124000200_storage.sql'),
      'utf8',
    );
    for (const identifier of [
      'create table public.profiles',
      'create table public.products',
      'create table public.product_variants',
      'create view public.product_variant_availability',
      'create view public.spider_product_categories',
      'create table public.spider_store_settings',
      'create table public.spider_store_shipping_areas',
      'create table public.spider_store_coupons',
      'create table public.orders',
      'create table public.product_reviews',
      'create or replace function public.create_order',
      'create or replace function public.cancel_own_order',
      'create or replace function public.spider_admin_dashboard',
      'create or replace function public.has_delivered_purchase',
    ]) {
      expect(schemaSql).toContain(identifier);
    }
    expect(schemaSql).toContain('grant select on public.product_reviews to anon;');
    expect(storageSql).toContain("'product-images'");
    expect(storageSql).toContain('public.is_admin()');

    const spiderReviewsSql = readFileSync(
      resolve(process.cwd(), 'supabase/spider-store/migrations/20261123000300_product_reviews.sql'),
      'utf8',
    );
    expect(spiderReviewsSql).toContain('create table public.product_reviews');
    expect(spiderReviewsSql).toContain('public.has_delivered_purchase');
    expect(spiderReviewsSql).toContain('grant select on public.product_reviews to anon;');
  });
});
