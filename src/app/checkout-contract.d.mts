import type { CartItem } from './store.service';
export function buildCreateOrderArgs(cart: CartItem[], shipping: unknown, paymentMethod: string, couponCode: string,
  idempotencyKey: string): { p_items: Array<{ product_id: number; quantity: number; size: string; color: string }>;
  p_shipping: unknown; p_payment_method: string; p_coupon_code: string | null; p_idempotency_key: string };
export function orderRecordFromRpc(data: unknown): Record<string, unknown> | null;
export function checkoutErrorMessage(error: { code?: string; message?: string } | null | undefined): string;
