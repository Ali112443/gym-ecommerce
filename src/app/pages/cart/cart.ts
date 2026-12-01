import { Component, inject, OnInit } from '@angular/core';
import { StoreService } from '../../store.service';
import { ProductService } from '../../product.service';
import { RouterLink } from '@angular/router';
import { DecimalPipe } from '@angular/common';
import { StoreConfigService } from '../../store-config.service';

@Component({
  imports: [RouterLink, DecimalPipe],
  selector: 'app-cart',
  styleUrl: './cart.css',
  templateUrl: './cart.html',
})
export class Cart implements OnInit {
    readonly store = inject(StoreService);
  readonly productService = inject(ProductService);
  readonly storeConfig = inject(StoreConfigService);
  couponCode = '';
  couponMessage = '';
  readonly loading = this.productService.loading;
  readonly error = this.productService.error;
  readonly unavailable = (item: import('../../store.service').CartItem) =>
    !item.product.active || this.store.variantStock(item.product, item.size, item.color) < 1;
  async ngOnInit() {
    try {
      await Promise.all([this.productService.refreshCartProducts(), this.storeConfig.load()]);
      const clamped = this.store.cart().map((item) => {
        const stock = this.store.variantStock(item.product, item.size, item.color);
        return stock > 0 && item.quantity > stock ? { ...item, quantity: stock } : item;
      });
      this.store.saveCart(clamped);
    }
    catch (error) { this.productService.error.set(error instanceof Error ? error.message : 'Could not refresh cart product availability.'); }
  }
  atMaxStock(item: import('../../store.service').CartItem): boolean {
    const otherProductQuantity = this.store
      .cart()
      .filter((current) => current !== item && current.product.id === item.product.id && current.size === item.size && current.color === item.color)
      .reduce((sum, current) => sum + current.quantity, 0);
    return item.quantity + otherProductQuantity >= this.store.variantStock(item.product, item.size, item.color);
  }
  quantity(item: { product: import('../../store.service').Product; quantity: number; size: string; color: string }, change: number) {
    const otherProductQuantity = this.store
      .cart()
      .filter((current) => current !== item && current.product.id === item.product.id && current.size === item.size && current.color === item.color)
      .reduce((sum, current) => sum + current.quantity, 0);
    const variantStock = this.store.variantStock(item.product, item.size, item.color);
    if (change > 0 && item.quantity + otherProductQuantity >= variantStock) return;
    const maxQuantity = Math.max(1, Math.min(20, variantStock - otherProductQuantity));
    this.store.saveCart(
      this.store
        .cart()
        .map((current) =>
          current === item
            ? {
                ...current,
                quantity: Math.min(maxQuantity, Math.max(1, current.quantity + change)),
              }
            : current,
        ),
    );
  }
  remove(item: import('../../store.service').CartItem) {
    this.store.saveCart(this.store.cart().filter((current) => current !== item));
  }
  applyCoupon() {
    const code = this.couponCode.trim().toUpperCase();
    if (!code) {
      this.couponMessage = 'Enter a coupon code.';
      return;
    }
    this.store.coupon.set(code);
    this.couponMessage = 'The coupon will be validated securely at checkout.';
  }
}
