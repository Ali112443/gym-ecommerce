import { Component, computed, inject, OnInit, signal } from '@angular/core';
import { DecimalPipe } from '@angular/common';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { StoreConfigService, PaymentMethod, StoreCoupon } from '../../store-config.service';
import { ProductService } from '../../product.service';
import { Product } from '../../store.service';

@Component({
  selector: 'app-admin-settings',
  imports: [ReactiveFormsModule, RouterLink, DecimalPipe],
  templateUrl: './admin-settings.html',
  styleUrl: './admin-settings.css',
})
export class AdminSettings implements OnInit {
  readonly settings = inject(StoreConfigService);
  readonly productService = inject(ProductService);
  private readonly fb = inject(FormBuilder);
  readonly saving = signal(false);
  readonly alertSaving = signal(false);
  readonly areaSaving = signal(false);
  readonly couponSaving = signal(false);
  readonly bundleSaving = signal(false);
  readonly discountSaving = signal(false);
  readonly message = signal('');
  readonly selectedBundleIds = signal<number[]>([]);
  readonly discountPresets = [10, 15, 20, 25, 30];

  readonly activeProducts = computed(() =>
    this.productService.products().filter((p) => p.active !== false),
  );
  readonly selectableBundleProducts = computed(() =>
    this.activeProducts().filter((p) => p.category.toLowerCase() !== 'bundles'),
  );
  readonly activeBundles = computed(() =>
    this.activeProducts().filter((p) => p.category.toLowerCase() === 'bundles'),
  );
  readonly discountedProducts = computed(() =>
    this.activeProducts().filter((p) => Boolean(p.oldPrice && p.oldPrice > p.price)),
  );
  readonly selectedBundleProducts = computed(() => {
    const ids = new Set(this.selectedBundleIds());
    return this.selectableBundleProducts().filter((p) => ids.has(p.id));
  });
  readonly bundleRegularTotal = computed(() =>
    this.selectedBundleProducts().reduce((sum, p) => sum + p.price, 0),
  );
  readonly alertThresholdControl = this.fb.nonNullable.control(5, [
    Validators.required,
    Validators.min(0),
    Validators.max(10000),
  ]);
  readonly paymentOptions: { value: PaymentMethod; label: string }[] = [
    { value: 'instapay', label: 'InstaPay' },
    { value: 'vodafone_cash', label: 'Vodafone Cash' },
    { value: 'cash_on_delivery', label: 'Cash on delivery' },
  ];
  readonly form = this.fb.nonNullable.group({
    store_name: ['', [Validators.required, Validators.maxLength(120)]],
    logo_url: ['', Validators.pattern(/^$|^https:\/\/.+/i)],
    primary_color: ['', Validators.pattern(/^$|^#[0-9a-f]{6}$/i)],
    accent_color: ['', Validators.pattern(/^$|^#[0-9a-f]{6}$/i)],
    background_color: ['', Validators.pattern(/^$|^#[0-9a-f]{6}$/i)],
    text_color: ['', Validators.pattern(/^$|^#[0-9a-f]{6}$/i)],
    contact_email: ['', Validators.email], contact_phone: [''], whatsapp_number: [''],
    instapay_details: [''], vodafone_cash_details: [''],
    payment_methods: this.fb.nonNullable.control<PaymentMethod[]>([]),
    currency_code: ['', [Validators.required, Validators.pattern(/^[A-Z]{3}$/)]],
    shipping_fee: this.fb.control<number | null>(null, [Validators.required, Validators.min(0)]),
    free_shipping_threshold: this.fb.control<number | null>(null, [Validators.required, Validators.min(0)]),
    min_order_total: [0, [Validators.required, Validators.min(0)]],
    max_order_total: [100000, [Validators.required, Validators.min(1)]],
    max_pending_orders_per_user: [3, [Validators.required, Validators.min(1), Validators.max(100)]],
    max_orders_per_hour_per_user: [5, [Validators.required, Validators.min(1), Validators.max(100)]],
    unpaid_order_expiry_minutes: [1440, [Validators.required, Validators.min(15), Validators.max(43200)]],
  });
  readonly areaForm = this.fb.nonNullable.group({
    code: ['', [Validators.required, Validators.pattern(/^[a-z0-9_-]{1,64}$/)]],
    name: ['', Validators.required], delivery_fee: [0, [Validators.required, Validators.min(0)]],
  });
  readonly couponForm = this.fb.nonNullable.group({
    code: ['', Validators.required], percent: [1, [Validators.required, Validators.min(1), Validators.max(100)]],
    active: [true], starts_at: [''], expires_at: [''],
    min_subtotal: [0, [Validators.required, Validators.min(0)]],
    max_uses: this.fb.control<number | null>(null, [Validators.min(1)]),
    max_uses_per_user: [1, [Validators.required, Validators.min(1)]],
  });
  readonly bundleForm = this.fb.nonNullable.group({
    name: ['', [Validators.required, Validators.maxLength(160)]],
    price: [0, [Validators.required, Validators.min(1)]],
    stock: [15, [Validators.required, Validators.min(1), Validators.max(1000)]],
    description: ['', Validators.maxLength(600)],
  });
  readonly discountForm = this.fb.nonNullable.group({
    productId: [0, [Validators.required, Validators.min(1)]],
    percent: [15, [Validators.required, Validators.min(1), Validators.max(90)]],
    salePrice: [0, [Validators.required, Validators.min(1)]],
  });

  async ngOnInit() {
    await Promise.all([
      this.settings.load(),
      this.productService.load(),
    ]);
    try { await this.settings.loadCoupons(); }
    catch (error) { this.message.set(error instanceof Error ? error.message : 'Could not load coupons'); }
    const config = this.settings.config();
    if (config) this.form.patchValue(config);
    const limits = await this.settings.loadAdminLimits();
    if (limits) this.form.patchValue(limits);
    const threshold = await this.settings.loadLowStockThreshold();
    this.alertThresholdControl.setValue(threshold);
    const firstProd = this.activeProducts()[0];
    if (firstProd) this.selectDiscountProduct(firstProd.id);
  }

  async saveAlertThreshold() {
    if (this.alertSaving()) return;
    if (this.alertThresholdControl.invalid) {
      this.alertThresholdControl.markAsTouched();
      return;
    }
    this.alertSaving.set(true);
    this.message.set('');
    try {
      await this.settings.saveLowStockThreshold(Number(this.alertThresholdControl.value));
      this.message.set('Global low-stock alert threshold saved.');
    } catch (error) {
      this.message.set(error instanceof Error ? error.message : 'Could not save low-stock threshold');
    } finally {
      this.alertSaving.set(false);
    }
  }

  isPaymentEnabled(method: PaymentMethod) { return this.form.controls.payment_methods.value.includes(method); }
  togglePayment(method: PaymentMethod, enabled: boolean) {
    const current = this.form.controls.payment_methods.value.filter((value) => value !== method);
    this.form.controls.payment_methods.setValue(enabled ? [...current, method] : current);
  }

  async saveSettings() {
    if (this.saving()) return;
    if (this.form.invalid) { this.form.markAllAsTouched(); return; }
    this.saving.set(true); this.message.set('');
    try {
      await this.settings.saveConfig(this.form.getRawValue());
      this.message.set('Store settings saved.');
    } catch (error) { this.message.set(error instanceof Error ? error.message : 'Could not save settings'); }
    finally { this.saving.set(false); }
  }

  async saveArea() {
    if (this.areaSaving()) return;
    if (this.areaForm.invalid) { this.areaForm.markAllAsTouched(); return; }
    this.areaSaving.set(true); this.message.set('');
    try {
      await this.settings.saveArea({ ...this.areaForm.getRawValue(), active: true });
      this.areaForm.reset({ code: '', name: '', delivery_fee: 0 });
    } catch (error) { this.message.set(error instanceof Error ? error.message : 'Could not save delivery area'); }
    finally { this.areaSaving.set(false); }
  }

  editArea(code: string) {
    const area = this.settings.areas().find((item) => item.code === code);
    if (area) this.areaForm.patchValue({ ...area, delivery_fee: area.delivery_fee ?? 0 });
  }
  async removeArea(code: string) {
    if (this.areaSaving()) return;
    if (!confirm(`Delete delivery area ${code}?`)) return;
    this.areaSaving.set(true); this.message.set('');
    try { await this.settings.removeArea(code); }
    catch (error) { this.message.set(error instanceof Error ? error.message : 'Could not remove area'); }
    finally { this.areaSaving.set(false); }
  }
  async removeCoupon(code: string) {
    if (this.couponSaving()) return;
    if (!confirm(`Delete coupon ${code}?`)) return;
    this.couponSaving.set(true); this.message.set('');
    try { await this.settings.removeCoupon(code); }
    catch (error) { this.message.set(error instanceof Error ? error.message : 'Could not remove coupon'); }
    finally { this.couponSaving.set(false); }
  }

  async saveCoupon() {
    if (this.couponSaving()) return;
    if (this.couponForm.invalid) { this.couponForm.markAllAsTouched(); return; }
    this.couponSaving.set(true); this.message.set('');
    const value = this.couponForm.getRawValue();
    const coupon: StoreCoupon = {
      ...value,
      code: value.code.trim().toUpperCase(),
      starts_at: value.starts_at ? new Date(value.starts_at).toISOString() : null,
      expires_at: value.expires_at ? new Date(value.expires_at).toISOString() : null,
      max_uses: value.max_uses ? Number(value.max_uses) : null,
    };
    try {
      await this.settings.saveCoupon(coupon);
      this.couponForm.reset({ code: '', percent: 1, active: true, starts_at: '', expires_at: '', min_subtotal: 0, max_uses: null, max_uses_per_user: 1 });
    } catch (error) { this.message.set(error instanceof Error ? error.message : 'Could not save coupon'); }
    finally { this.couponSaving.set(false); }
  }

  editCoupon(code: string) {
    const coupon = this.settings.coupons().find((item) => item.code === code);
    if (!coupon) return;
    const datetime = (value: string | null) => value ? new Date(value).toISOString().slice(0, 16) : '';
    this.couponForm.patchValue({ ...coupon, starts_at: datetime(coupon.starts_at), expires_at: datetime(coupon.expires_at) });
  }

  /* ========== Create Bundle ========== */
  isInBundle(productId: number): boolean {
    return this.selectedBundleIds().includes(productId);
  }

  toggleBundleProduct(productId: number) {
    const current = this.selectedBundleIds();
    const next = current.includes(productId)
      ? current.filter((id) => id !== productId)
      : [...current, productId];
    this.selectedBundleIds.set(next);
    const regular = this.bundleRegularTotal();
    if (regular > 0) {
      this.bundleForm.controls.price.setValue(Math.round(regular * 0.85));
    } else {
      this.bundleForm.controls.price.setValue(0);
    }
  }

  applyBundleDiscountPreset(percent: number) {
    const regular = this.bundleRegularTotal();
    if (regular <= 0) return;
    this.bundleForm.controls.price.setValue(Math.max(1, Math.round(regular * (1 - percent / 100))));
  }

  bundleSavingsPercent(): number {
    const regular = this.bundleRegularTotal();
    const bundlePrice = Number(this.bundleForm.controls.price.value || 0);
    if (regular <= 0 || bundlePrice <= 0 || bundlePrice >= regular) return 0;
    return Math.round(((regular - bundlePrice) / regular) * 100);
  }

  async createBundle() {
    if (this.bundleSaving()) return;
    const items = this.selectedBundleProducts();
    if (items.length < 2) {
      this.message.set('Please select at least 2 products to create a bundle.');
      return;
    }
    if (this.bundleForm.invalid) {
      this.bundleForm.markAllAsTouched();
      return;
    }
    const { name, price, stock, description } = this.bundleForm.getRawValue();
    const regularTotal = this.bundleRegularTotal();
    const includedNames = items.map((p) => p.name).join(' + ');
    const fullDescription = description.trim()
      ? `${description.trim()} — Includes: ${includedNames}.`
      : `Value bundle pack including: ${includedNames}.`;

    this.bundleSaving.set(true);
    this.message.set('');
    try {
      await this.productService.createBundle({
        name,
        price: Number(price),
        old_price: regularTotal > Number(price) ? regularTotal : null,
        description: fullDescription,
        image: items[0].image,
        sizes: ['S', 'M', 'L', 'XL'],
        initialStock: Number(stock),
      });
      await this.productService.load();
      this.selectedBundleIds.set([]);
      this.bundleForm.reset({ name: '', price: 0, stock: 15, description: '' });
      this.message.set(`Bundle "${name.trim()}" created and published to the storefront.`);
    } catch (error) {
      this.message.set(error instanceof Error ? error.message : 'Could not create bundle');
    } finally {
      this.bundleSaving.set(false);
    }
  }

  async deactivateBundle(bundle: Product) {
    if (this.bundleSaving()) return;
    if (!confirm(`Remove bundle "${bundle.name}" from the storefront?`)) return;
    this.bundleSaving.set(true);
    this.message.set('');
    try {
      await this.productService.setActive(bundle.id, false);
      await this.productService.load();
      this.message.set(`Bundle "${bundle.name}" removed from the storefront.`);
    } catch (error) {
      this.message.set(error instanceof Error ? error.message : 'Could not remove bundle');
    } finally {
      this.bundleSaving.set(false);
    }
  }

  /* ========== Product Discounts ========== */
  selectedDiscountProduct(): Product | null {
    const id = Number(this.discountForm.controls.productId.value);
    return this.activeProducts().find((p) => p.id === id) ?? null;
  }

  discountBasePrice(product: Product | null): number {
    if (!product) return 0;
    return product.oldPrice && product.oldPrice > product.price ? product.oldPrice : product.price;
  }

  selectDiscountProduct(productId: number) {
    const product = this.activeProducts().find((p) => p.id === Number(productId));
    if (!product) return;
    const base = this.discountBasePrice(product);
    const pct = product.oldPrice && product.oldPrice > product.price
      ? Math.round(((product.oldPrice - product.price) / product.oldPrice) * 100)
      : 15;
    const salePrice = product.oldPrice && product.oldPrice > product.price
      ? product.price
      : Math.max(1, Math.round(base * (1 - pct / 100)));
    this.discountForm.patchValue({ productId: product.id, percent: pct, salePrice });
  }

  onDiscountPercentChange(rawPercent: number) {
    const product = this.selectedDiscountProduct();
    if (!product) return;
    const pct = Math.max(1, Math.min(90, Number(rawPercent) || 1));
    const base = this.discountBasePrice(product);
    const salePrice = Math.max(1, Math.round(base * (1 - pct / 100)));
    this.discountForm.patchValue({ percent: pct, salePrice }, { emitEvent: false });
  }

  onDiscountSalePriceChange(rawSalePrice: number) {
    const product = this.selectedDiscountProduct();
    if (!product) return;
    const base = this.discountBasePrice(product);
    const sale = Number(rawSalePrice) || 0;
    if (base > 0 && sale > 0 && sale < base) {
      const pct = Math.max(1, Math.min(90, Math.round(((base - sale) / base) * 100)));
      this.discountForm.controls.percent.setValue(pct, { emitEvent: false });
    }
  }

  productDiscountPercent(product: Product): number {
    if (!product.oldPrice || product.oldPrice <= product.price) return 0;
    return Math.round(((product.oldPrice - product.price) / product.oldPrice) * 100);
  }

  async applyProductDiscount() {
    if (this.discountSaving()) return;
    const product = this.selectedDiscountProduct();
    if (!product) {
      this.message.set('Please select a product first.');
      return;
    }
    const base = this.discountBasePrice(product);
    const salePrice = Number(this.discountForm.controls.salePrice.value);
    if (!Number.isFinite(salePrice) || salePrice <= 0 || salePrice >= base) {
      this.message.set(`Sale price must be greater than 0 and lower than ${base}.`);
      return;
    }
    this.discountSaving.set(true);
    this.message.set('');
    try {
      await this.productService.applyDiscount(product.id, salePrice, base);
      await this.productService.load();
      this.selectDiscountProduct(product.id);
      this.message.set(`Discount applied to "${product.name}" (now ${this.settings.currencyCode()} ${salePrice}).`);
    } catch (error) {
      this.message.set(error instanceof Error ? error.message : 'Could not apply product discount');
    } finally {
      this.discountSaving.set(false);
    }
  }

  async clearProductDiscount(product: Product) {
    if (this.discountSaving()) return;
    const restored = this.discountBasePrice(product);
    this.discountSaving.set(true);
    this.message.set('');
    try {
      await this.productService.removeDiscount(product.id, restored);
      await this.productService.load();
      if (this.selectedDiscountProduct()?.id === product.id) {
        this.selectDiscountProduct(product.id);
      }
      this.message.set(`Discount removed from "${product.name}" (restored to ${this.settings.currencyCode()} ${restored}).`);
    } catch (error) {
      this.message.set(error instanceof Error ? error.message : 'Could not remove product discount');
    } finally {
      this.discountSaving.set(false);
    }
  }
}
