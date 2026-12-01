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
  readonly added = signal(false);
  readonly loading = signal(false);
  readonly error = signal('');
  readonly reviewMessage = signal('');
  readonly reviewError = signal('');
  readonly reviewForm = this.fb.nonNullable.group({
    rating: [5, [Validators.required, Validators.min(1), Validators.max(5)]],
    comment: ['', [Validators.required, Validators.minLength(3), Validators.maxLength(1000)]],
  });
  private loadSequence = 0;

  constructor() {
    effect(() => { void this.loadDetails(this.productId()); });
  }

  private async loadDetails(id: number) {
    const sequence = ++this.loadSequence;
    this.error.set('');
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
      if (product) this.productService.products.update((items) => [...items.filter((item) => item.id !== product.id), product]);
    } catch (error) {
      if (sequence === this.loadSequence) this.error.set(error instanceof Error ? error.message : 'Could not load product details.');
    } finally { if (sequence === this.loadSequence) this.loading.set(false); }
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
      this.productService.products.update((items) => [...items.filter((p) => p.id !== refreshed.id), refreshed]);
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
    return product ? (this.selectedColor()
      ? this.variantStock(size, this.selectedColor()) > 0
      : variantOptionHasAvailability(product.variants, 'size', size)) : false;
  }
  hasAvailableColor(color: string) {
    const product = this.product();
    return product ? (this.selectedSize()
      ? this.variantStock(this.selectedSize(), color) > 0
      : variantOptionHasAvailability(product.variants, 'color', color)) : false;
  }

  addToBag() {
    const item = this.product();
    if (!item || this.variantStock(this.selectedSize() || item.sizes[0], this.selectedColor() || item.colors[0]) < 1) return;
    this.store.addToCart(
      item,
      this.selectedSize() || item.sizes[0],
      this.selectedColor() || item.colors[0],
    );
    this.added.set(true);
  }
}
