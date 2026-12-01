import { DecimalPipe } from '@angular/common';
import { Component, computed, effect, inject, signal } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { map } from 'rxjs';
import { StoreService } from '../../store.service';
import { ProductService } from '../../product.service';
import { StoreConfigService } from '../../store-config.service';
import { AuthService } from '../../auth.service';
import { ReviewService } from '../../review.service';
import { variantOptionHasAvailability } from '../../order-rules.mjs';

const SWATCH_MAP: Record<string, string> = {
  black: '#0a0a0a',
  white: '#ffffff',
  grey: '#8e8e93',
  gray: '#8e8e93',
  charcoal: '#36393f',
  navy: '#1d2d44',
  blue: '#2563eb',
  red: '#dc2626',
  green: '#15803d',
  olive: '#4d5d3b',
  beige: '#e5dcc5',
  cream: '#f5f0e1',
  sand: '#d6c7b2',
  brown: '#6f4e37',
  orange: '#e8470b',
  smoke: '#d4d4d8',
};

@Component({
  imports: [DecimalPipe, RouterLink, ReactiveFormsModule],
  selector: 'app-product-detail',
  templateUrl: './product-detail.html',
  styleUrl: './product-detail.css',
})
export class ProductDetail {
  private readonly route = inject(ActivatedRoute);
  private readonly fb = inject(FormBuilder);
  readonly productService = inject(ProductService);
  readonly store = inject(StoreService);
  readonly storeConfig = inject(StoreConfigService);
  readonly auth = inject(AuthService);
  readonly reviewService = inject(ReviewService);

  readonly productId = toSignal(
    this.route.paramMap.pipe(map((params) => Number(params.get('id')))),
    { initialValue: Number(this.route.snapshot.paramMap.get('id')) },
  );
  readonly product = computed(() =>
    this.productService.products().find((item) => item.id === this.productId()),
  );

  readonly selectedSize = signal('');
  readonly selectedColor = signal('');
  readonly quantity = signal(1);
  readonly imageLoaded = signal(false);
  readonly added = signal(false);
  readonly loading = signal(false);
  readonly error = signal('');
  readonly reviewMessage = signal('');
  readonly reviewError = signal('');

  readonly reviewForm = this.fb.nonNullable.group({
    rating: [5, [Validators.required, Validators.min(1), Validators.max(5)]],
    comment: ['', [Validators.required, Validators.minLength(3), Validators.maxLength(1000)]],
  });

  readonly activeColor = computed(() => {
    const item = this.product();
    if (!item) return '';
    return this.selectedColor() || item.colors[0] || '';
  });

  readonly activeSize = computed(() => {
    const item = this.product();
    if (!item) return '';
    return this.selectedSize() || item.sizes[0] || '';
  });

  readonly currentStock = computed(() => {
    const item = this.product();
    if (!item) return 0;
    return this.variantStock(this.activeSize(), this.activeColor());
  });

  readonly exactVariantStock = computed<number | null>(() => {
    const item = this.product();
    if (!item) return null;
    const match = (item.variants ?? []).find(
      (v) => v.active && v.size === this.activeSize() && v.color === this.activeColor(),
    );
    return match?.stock ?? null;
  });

  readonly inCartCount = computed(() => {
    const item = this.product();
    if (!item) return 0;
    const size = this.activeSize();
    const color = this.activeColor();
    return this.store
      .cart()
      .filter((c) => c.product.id === item.id && c.size === size && c.color === color)
      .reduce((sum, c) => sum + c.quantity, 0);
  });

  readonly maxAddable = computed(() =>
    Math.max(0, Math.min(20, this.currentStock()) - this.inCartCount()),
  );

  private loadSequence = 0;

  constructor() {
    effect(() => {
      void this.loadDetails(this.productId());
    });
  }

  private async loadDetails(id: number) {
    const sequence = ++this.loadSequence;
    this.error.set('');
    this.added.set(false);
    this.quantity.set(1);
    this.imageLoaded.set(false);
    this.reviewMessage.set('');
    this.reviewError.set('');
    if (!Number.isSafeInteger(id) || id < 1) return;
    this.loading.set(true);
    try {
      const [product] = await Promise.all([
        this.productService.loadProduct(id),
        this.reviewService.loadForProduct(id),
      ]);
      if (sequence !== this.loadSequence) return;
      if (product) {
        const firstAvail = (product.variants ?? []).find((v) => v.active && v.available);
        this.selectedColor.set(firstAvail?.color ?? product.colors[0] ?? '');
        this.selectedSize.set(firstAvail?.size ?? product.sizes[0] ?? '');
        this.productService.products.update((items) => [
          ...items.filter((item) => item.id !== product.id),
          product,
        ]);
      }
    } catch (error) {
      if (sequence === this.loadSequence) {
        this.error.set(error instanceof Error ? error.message : 'Could not load product details.');
      }
    } finally {
      if (sequence === this.loadSequence) this.loading.set(false);
    }
  }

  selectColor(color: string) {
    this.selectedColor.set(color);
    this.added.set(false);
    this.quantity.set(1);
  }

  selectSize(size: string) {
    this.selectedSize.set(size);
    this.added.set(false);
    this.quantity.set(1);
  }

  stepQuantity(delta: number) {
    const limit = Math.max(1, this.maxAddable());
    this.quantity.update((q) => Math.min(limit, Math.max(1, q + delta)));
  }

  swatchColor(name: string): string {
    const lower = name.trim().toLowerCase();
    for (const [key, hex] of Object.entries(SWATCH_MAP)) {
      if (lower.includes(key)) return hex;
    }
    return 'var(--text-secondary)';
  }

  async submitReview() {
    const item = this.product();
    if (!item || this.reviewService.submitting()) return;
    if (this.reviewForm.invalid) {
      this.reviewForm.markAllAsTouched();
      this.reviewError.set('Select a rating (1–5) and enter at least 3 characters.');
      return;
    }
    this.reviewError.set('');
    this.reviewMessage.set('');
    const { rating, comment } = this.reviewForm.getRawValue();
    const error = await this.reviewService.submitReview(item.id, Number(rating), comment);
    if (error) {
      this.reviewError.set(error);
      return;
    }
    this.reviewForm.reset({ rating: 5, comment: '' });
    this.reviewMessage.set('Thank you! Your review has been published.');
    const refreshed = await this.productService.loadProduct(item.id);
    if (refreshed) {
      this.productService.products.update((items) => [
        ...items.filter((p) => p.id !== refreshed.id),
        refreshed,
      ]);
    }
  }

  variantStock(size: string, color: string): number {
    const product = this.product();
    return product ? this.store.variantStock(product, size, color) : 0;
  }

  atCartStockLimit(size: string, color: string): boolean {
    const product = this.product();
    if (!product) return true;
    const stock = this.variantStock(size, color);
    if (stock < 1) return true;
    const inCart = this.store
      .cart()
      .filter((item) => item.product.id === product.id && item.size === size && item.color === color)
      .reduce((sum, item) => sum + item.quantity, 0);
    return inCart >= stock;
  }

  hasAvailableSize(size: string) {
    const product = this.product();
    return product
      ? this.selectedColor()
        ? this.variantStock(size, this.selectedColor()) > 0
        : variantOptionHasAvailability(product.variants, 'size', size)
      : false;
  }

  hasAvailableColor(color: string) {
    const product = this.product();
    return product
      ? this.selectedSize()
        ? this.variantStock(this.selectedSize(), color) > 0
        : variantOptionHasAvailability(product.variants, 'color', color)
      : false;
  }

  addToBag() {
    const item = this.product();
    const size = this.activeSize();
    const color = this.activeColor();
    if (!item || this.variantStock(size, color) < 1) return;
    const toAdd = Math.min(this.quantity(), this.maxAddable());
    if (toAdd < 1) return;
    for (let i = 0; i < toAdd; i += 1) {
      this.store.addToCart(item, size, color);
    }
    this.quantity.set(1);
    this.added.set(true);
  }
}
