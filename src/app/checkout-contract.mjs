export function buildCreateOrderArgs(cart, shipping, paymentMethod, couponCode, idempotencyKey) {
  const items = cart.map(({ product, quantity, size, color }) => ({
    product_id: product.id,
    quantity,
    size,
    color,
  }));
  const coupon = couponCode.trim().toUpperCase();
  return {
    p_items: items,
    p_shipping: shipping,
    p_payment_method: paymentMethod,
    p_coupon_code: coupon || null,
    p_idempotency_key: idempotencyKey,
  };
}

export function orderRecordFromRpc(data) {
  return Array.isArray(data) ? data[0] ?? null : data ?? null;
}

export function checkoutErrorMessage(error) {
  const message = String(error?.message ?? '').toLowerCase();
  const code = String(error?.code ?? '');
  if (code === '28000' || message.includes('authentication required') || message.includes('jwt'))
    return 'Your session has expired. Sign in again to place this order.';
  if (message.includes('insufficient') || message.includes('stock'))
    return 'There is not enough stock for one or more selected variants. Review your cart and try again.';
  if (message.includes('variant unavailable') || message.includes('product variant unavailable'))
    return 'One of your selected size and color combinations is no longer available.';
  if (message.includes('coupon')) return 'That coupon is invalid, inactive, or expired.';
  if (message.includes('delivery area')) return 'This delivery area is unavailable. Choose another area.';
  if (message.includes('product unavailable') || message.includes('inactive product'))
    return 'One of the products in your cart is no longer available.';
  if (message.includes('payment method')) return 'That payment method is not currently configured by the store.';
  if (code === '23505' || message.includes('duplicate'))
    return 'This order request was already received. Check your orders before retrying.';
  return error?.message || 'Could not place the order. Please try again.';
}
