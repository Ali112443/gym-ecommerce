import { Injectable, inject, signal } from '@angular/core';
import { Product } from './store.service';
import { SupabaseService } from './supabase.service';

export type NewProduct = Pick<
  Product,
  'name' | 'category' | 'price' | 'description' | 'colors' | 'sizes' | 'image'
>;

// أعمدة الداتابيز snake_case، والـ Product عندك camelCase
function toProduct(row: any): Product {
  return {
    id: row.id,
    name: row.name,
    category: row.category,
    price: Number(row.price),
    oldPrice: row.old_price ?? undefined,
    rating: Number(row.rating),
    reviews: row.reviews,
    image: row.image,
    badge: row.badge ?? undefined,
    description: row.description,
    colors: row.colors,
    sizes: row.sizes,
  };
}

@Injectable({ providedIn: 'root' })
export class ProductService {
  private supabase = inject(SupabaseService).client;

  readonly products = signal<Product[]>([]);
  readonly loading = signal(false);
  readonly error = signal('');

  constructor() {
    this.load();
  }

  async load() {
    this.loading.set(true);
    this.error.set('');
    const { data, error } = await this.supabase.from('products').select('*').order('id');
    if (error) this.error.set(error.message);
    else this.products.set((data ?? []).map(toProduct));
    this.loading.set(false);
  }

  async create(input: NewProduct) {
    const { error } = await this.supabase.from('products').insert(input);
    if (error) throw new Error(error.message);
    await this.load();
  }
  async update(id: number, input: Partial<NewProduct>) {
  const { data, error } = await this.supabase
    .from('products')
    .update(input)
    .eq('id', id)
    .select();
  if (error) throw new Error(error.message);
  // لو الـ RLS منعت التعديل، Supabase مبيرجعش error، بيرجع مصفوفة فاضية
  if (!data?.length) throw new Error('Update failed: not allowed or product not found');
  await this.load();
}

  async remove(id: number) {
    const { error } = await this.supabase.from('products').delete().eq('id', id);
    if (error) throw new Error(error.message);
    await this.load();
  }

  async uploadImage(file: File): Promise<string> {
    const ext = file.name.split('.').pop() ?? 'jpg';
    const path = `${crypto.randomUUID()}.${ext}`;
    const { error } = await this.supabase.storage.from('product-images').upload(path, file);
    if (error) throw new Error(error.message);
    return this.supabase.storage.from('product-images').getPublicUrl(path).data.publicUrl;
  }
}