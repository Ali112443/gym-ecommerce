import { Component, ElementRef, inject, signal, viewChild } from '@angular/core';
import { DecimalPipe } from '@angular/common';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { ProductService } from '../../product.service';
import { Product } from '../../store.service';

const split = (text: string) =>
  text.split(',').map((item) => item.trim()).filter(Boolean);

@Component({
  selector: 'app-admin-products',
  imports: [ReactiveFormsModule, DecimalPipe],
  templateUrl: './admin-products.html',
  styleUrl: './admin-products.css',
})
export class AdminProducts {
  readonly productService = inject(ProductService);
  private fb = inject(FormBuilder);

  readonly saving = signal(false);
  readonly message = signal('');
  readonly editingId = signal<number | null>(null);
  readonly fileInput = viewChild<ElementRef<HTMLInputElement>>('fileInput');
  private file: File | null = null;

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
      const data = { ...value, colors: split(value.colors), sizes: split(value.sizes) };

      if (editing) {
        const image = file ? await this.productService.uploadImage(file) : undefined;
        await this.productService.update(editing, image ? { ...data, image } : data);
        this.message.set('Product updated ✅');
      } else {
        const image = await this.productService.uploadImage(file!);
        await this.productService.create({ ...data, image });
        this.message.set('Product added ✅');
      }
      this.resetForm();
    } catch (e) {
      this.message.set(e instanceof Error ? e.message : 'Something went wrong');
    } finally {
      this.saving.set(false);
    }
  }

  async remove(id: number) {
    if (!confirm('Delete this product?')) return;
    try {
      await this.productService.remove(id);
      if (this.editingId() === id) this.cancelEdit();
    } catch (e) {
      this.message.set(e instanceof Error ? e.message : 'Could not delete');
    }
  }
}