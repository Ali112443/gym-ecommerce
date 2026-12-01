import { Component, ElementRef, inject, OnInit, signal, viewChild } from '@angular/core';
import { DatePipe, DecimalPipe } from '@angular/common';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { ProductService } from '../../product.service';
import { Product } from '../../store.service';
import { StoreConfigService } from '../../store-config.service';

const split = (text: string) =>
  text.split(',').map((item) => item.trim()).filter(Boolean);

@Component({
  selector: 'app-admin-products',
  imports: [ReactiveFormsModule, DecimalPipe, DatePipe, RouterLink],
  templateUrl: './admin-products.html',
  styleUrl: './admin-products.css',
})
export class AdminProducts implements OnInit {
  readonly productService = inject(ProductService);
  readonly storeConfig = inject(StoreConfigService);
  private fb = inject(FormBuilder);

  readonly saving = signal(false);
  readonly message = signal('');
  readonly editingId = signal<number | null>(null);
  readonly activeFilter = signal<'all' | 'active' | 'inactive'>('all');
  readonly fileInput = viewChild<ElementRef<HTMLInputElement>>('fileInput');
  private file: File | null = null;

  async ngOnInit() {
    await Promise.all([
      this.refreshAdminCatalog(),
      this.productService.loadRecentStockAlerts(),
    ]);
  }
  refreshAdminCatalog(append = false) { return this.productService.loadAdminCatalogPage(this.activeFilter(), append); }
  refreshStockAlerts() { return this.productService.loadRecentStockAlerts(); }

  readonly form = this.fb.nonNullable.group({
    name: ['', Validators.required],
    category: ['T-Shirts', Validators.required],
    price: [0, [Validators.required, Validators.min(1)]],
    description: ['', Validators.required],
    colors: ['Black, Grey', Validators.required],
    sizes: ['S, M, L, XL', Validators.required],
  });

  onFile(event: Event) {
    this.file = (event.target as HTMLInputElement).files?.[0] ?? null;
  }

  startEdit(product: Product) {
    this.editingId.set(product.id);
    this.form.patchValue({
      name: product.name,
      category: product.category,
      price: product.price,
      description: product.description,
      colors: product.colors.join(', '),
      sizes: product.sizes.join(', '),
    });
    this.file = null;
    const input = this.fileInput();
    if (input) input.nativeElement.value = '';
    this.message.set('');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  cancelEdit() {
    this.resetForm();
    this.message.set('');
  }

  private resetForm() {
    this.form.reset();
    this.file = null;
    this.editingId.set(null);
    const input = this.fileInput();
    if (input) input.nativeElement.value = '';
  }

  async submit() {
    if (this.saving()) return;
    const editing = this.editingId();
    const file = this.file;

    // في الإضافة الصورة إجبارية، وفي التعديل اختيارية
    if (this.form.invalid || (!editing && !file)) {
      this.form.markAllAsTouched();
      this.message.set(editing ? 'Please fill all fields' : 'Fill all fields and choose an image');
      return;
    }

    this.saving.set(true);
    try {
      const value = this.form.getRawValue();
      const data = {
        ...value,
        colors: split(value.colors),
        sizes: split(value.sizes),
      };

      if (editing) {
        const image = file ? await this.productService.uploadImage(file) : undefined;
        await this.productService.update(editing, image ? { ...data, image } : data);
        this.message.set('Product updated ✅');
      } else {
        const image = await this.productService.uploadImage(file!);
        await this.productService.create({ ...data, image });
        this.message.set('Product added ✅');
      }
      await this.refreshAdminCatalog();
      this.resetForm();
    } catch (e) {
      this.message.set(e instanceof Error ? e.message : 'Something went wrong');
    } finally {
      this.saving.set(false);
    }
  }

  async remove(id: number) {
    if (this.saving()) return;
    if (!confirm('Delete this product?')) return;
    try {
      await this.productService.remove(id);
      await this.refreshAdminCatalog();
      if (this.editingId() === id) this.cancelEdit();
    } catch (e) {
      this.message.set(e instanceof Error ? e.message : 'Could not delete');
    }
  }

  async toggleActive(product: Product) {
    if (this.saving()) return;
    const active = !product.active;
    if (!confirm(`${active ? 'Reactivate' : 'Deactivate'} ${product.name}?`)) return;
    this.saving.set(true);
    try { await this.productService.setActive(product.id, active); this.message.set(`Product ${active ? 'activated' : 'deactivated'}.`); await this.refreshAdminCatalog(); }
    catch (error) { this.message.set(error instanceof Error ? error.message : 'Could not change product status'); }
    finally { this.saving.set(false); }
  }

  async setVariantStock(id: number, value: string) {
    const stock = Number(value);
    try {
      await this.productService.setVariantStock(id, stock);
      this.message.set('Variant stock updated.');
    } catch (error) {
      this.message.set(error instanceof Error ? error.message : 'Could not update stock');
    }
  }

  async setVariantThreshold(id: number, rawValue: string) {
    const trimmed = rawValue.trim();
    const threshold = trimmed === '' ? null : Number(trimmed);
    try {
      await this.productService.setVariantThreshold(id, threshold);
      this.message.set(threshold === null ? 'Variant alert threshold reset to global default.' : 'Variant alert threshold updated.');
    } catch (error) {
      this.message.set(error instanceof Error ? error.message : 'Could not update alert threshold');
    }
  }

  async toggleVariant(variantId: number, active: boolean) {
    if (this.saving()) return;
    if (!confirm(`${active ? 'Enable' : 'Disable'} this size/color variant?`)) return;
    this.saving.set(true);
    try { await this.productService.setVariantActive(variantId, active); await this.refreshAdminCatalog(); }
    catch (error) { this.message.set(error instanceof Error ? error.message : 'Could not update variant'); }
    finally { this.saving.set(false); }
  }
}
