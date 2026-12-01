import { Component, inject, OnInit, signal } from '@angular/core';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { StoreConfigService, PaymentMethod, StoreCoupon } from '../../store-config.service';

@Component({
  selector: 'app-admin-settings',
  imports: [ReactiveFormsModule, RouterLink],
  templateUrl: './admin-settings.html',
  styleUrl: './admin-settings.css',
})
export class AdminSettings implements OnInit {
  readonly settings = inject(StoreConfigService);
  private readonly fb = inject(FormBuilder);
  readonly saving = signal(false);
  readonly alertSaving = signal(false);
  readonly areaSaving = signal(false);
  readonly couponSaving = signal(false);
  readonly message = signal('');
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

  async ngOnInit() {
    await this.settings.load();
    try { await this.settings.loadCoupons(); }
    catch (error) { this.message.set(error instanceof Error ? error.message : 'Could not load coupons'); }
    const config = this.settings.config();
    if (config) this.form.patchValue(config);
    const limits = await this.settings.loadAdminLimits();
    if (limits) this.form.patchValue(limits);
    const threshold = await this.settings.loadLowStockThreshold();
    this.alertThresholdControl.setValue(threshold);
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
    if (!confirm(`Delete delivery area ${code}?`)) return;
    try { await this.settings.removeArea(code); }
    catch (error) { this.message.set(error instanceof Error ? error.message : 'Could not remove area'); }
  }
  async removeCoupon(code: string) {
    if (!confirm(`Delete coupon ${code}?`)) return;
    try { await this.settings.removeCoupon(code); }
    catch (error) { this.message.set(error instanceof Error ? error.message : 'Could not remove coupon'); }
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
}
