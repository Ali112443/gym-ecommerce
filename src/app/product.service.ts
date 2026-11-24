import { Injectable, inject, signal } from '@angular/core';
import { Product, StoreService } from './store.service';
import { SupabaseService } from './supabase.service';
import { mapProductRow } from './product-mapper.mjs';

export type NewProduct = Pick<
  Product,
  'name' | 'category' | 'price' | 'description' | 'colors' | 'sizes' | 'image'
>;

interface ProductRow {
  id: number; name: string; category: string; price: number | string; old_price: number | string | null;
  rating: number | string; reviews: number; image: string | null; badge: string | null;
  description: string | null; colors: string[] | null; sizes: string[] | null;
  active: boolean; created_at: string | null;
}

export const toProduct = mapProductRow;

@Injectable({ providedIn: 'root' })
export class ProductService {
  private supabase = inject(SupabaseService).client;
  private store = inject(StoreService);

  readonly products = signal<Product[]>([]);
  readonly loading = signal(false);
  readonly error = signal('');
  readonly categories = signal<string[]>([]);
  readonly hasMoreCatalog = signal(false);
  readonly hasMoreAdminCatalog = signal(false);
  readonly catalogPageSize = 24;
  private catalogOffset = 0;
  private adminCatalogOffset = 0;
  private requestId = 0;

  async load() {
    const requestId = ++this.requestId;
    this.loading.set(true);
    this.error.set('');
    try {
      const [productRows, variantRows] = await Promise.all([
        this.supabase.from('products')
          .select('id,name,category,price,old_price,rating,reviews,image,badge,description,colors,sizes,active,created_at')
          .order('id', { ascending: false }),
        this.supabase.from('product_variant_availability')
          .select('id,product_id,size,color,active,available').order('id'),
      ]);
      if (productRows.error) throw new Error(productRows.error.message);
      if (variantRows.error) throw new Error(variantRows.error.message);
      if (requestId !== this.requestId) return;
      const byProduct = new Map<number, Product['variants']>();
      for (const row of variantRows.data ?? []) {
        const list = byProduct.get(Number(row.product_id)) ?? [];
          list.push({ id: Number(row.id), size: row.size, color: row.color, active: row.active,
          available: row.available === true, stock: null });
        byProduct.set(Number(row.product_id), list);
      }
      const products = (productRows.data ?? []).map((row) => toProduct(row, byProduct.get(Number(row.id)) ?? []));
      this.products.set(products);
      const byId = new Map(products.map((product) => [product.id, product]));
      this.store.saveCart(this.store.cart().map((item) => ({
        ...item,
        product: byId.get(item.product.id) ?? item.product,
      })));
    } catch (error) {
      if (requestId === this.requestId) this.error.set(error instanceof Error ? error.message : 'Could not load products');
    } finally {
      if (requestId === this.requestId) this.loading.set(false);
    }
  }

  async loadCatalogPage(filters: { query: string; category: string; sort: string; maxPrice: number }, append = false) {
    const requestId = ++this.requestId;
    const from = append ? this.catalogOffset : 0;
    this.loading.set(true); this.error.set('');
    if (!append) { this.catalogOffset = 0; this.hasMoreCatalog.set(false); }
    try {
      if (!append) {
        const categoryResult = await this.supabase.from('spider_product_categories').select('category').order('category');
        if (categoryResult.error) throw new Error(categoryResult.error.message);
        this.categories.set((categoryResult.data ?? []).map((row) => row.category).filter(Boolean));
      }
      let query = this.supabase.from('products')
        .select('id,name,category,price,old_price,rating,reviews,image,badge,description,colors,sizes,active,created_at')
        .eq('active', true);
      if (filters.category && filters.category !== 'All') query = query.eq('category', filters.category);
      const search = filters.query.trim().replace(/[^\p{L}\p{N} .'-]/gu, '').replace(/[\\%_]/g, '\\$&');
      if (search) query = query.or(`name.ilike.%${search}%,category.ilike.%${search}%`);
      if (Number.isFinite(filters.maxPrice) && filters.maxPrice < 99999) query = query.lte('price', filters.maxPrice);
      if (filters.sort === 'low') query = query.order('price', { ascending: true }).order('id');
      else if (filters.sort === 'high') query = query.order('price', { ascending: false }).order('id');
      else if (filters.sort === 'newest') query = query.order('created_at', { ascending: false, nullsFirst: false }).order('id', { ascending: false });
      else query = query.order('id', { ascending: false });
      const result = await query.range(from, from + this.catalogPageSize - 1);
      if (result.error) throw new Error(result.error.message);
      if (requestId !== this.requestId) return;
      const rows = result.data ?? [];
      const ids = rows.map((row) => Number(row.id));
      const variantsResult = ids.length
        ? await this.supabase.from('product_variant_availability')
            .select('id,product_id,size,color,active,available').in('product_id', ids).order('id')
        : { data: [], error: null };
      if (variantsResult.error) throw new Error(variantsResult.error.message);
      if (requestId !== this.requestId) return;
      const byProduct = new Map<number, Product['variants']>();
      for (const row of variantsResult.data ?? []) {
        const list = byProduct.get(Number(row.product_id)) ?? [];
        list.push({ id: Number(row.id), size: row.size, color: row.color, active: true,
          available: row.available === true, stock: null });
        byProduct.set(Number(row.product_id), list);
      }
      const products = rows.map((row) => toProduct(row as ProductRow, byProduct.get(Number(row.id)) ?? []));
      this.products.set(append ? [...this.products(), ...products] : products);
      this.catalogOffset = from + rows.length;
      this.hasMoreCatalog.set(rows.length === this.catalogPageSize);
      const byId = new Map(products.map((product) => [product.id, product]));
      this.store.saveCart(this.store.cart().map((item) => ({ ...item, product: byId.get(item.product.id) ?? item.product })));
    } catch (error) {
      if (requestId === this.requestId) this.error.set(error instanceof Error ? error.message : 'Could not load products');
    } finally {
      if (requestId === this.requestId) this.loading.set(false);
    }
  }

  async loadAdminStock() {
    const { data, error } = await this.supabase
      .from('product_variants').select('id,product_id,size,color,stock,active').order('id');
    if (error) throw new Error(error.message);
    const byProduct = new Map<number, Product['variants']>();
    for (const row of data ?? []) {
      const list = byProduct.get(Number(row.product_id)) ?? [];
      list.push({ id: Number(row.id), size: row.size, color: row.color,
        stock: Number(row.stock), active: row.active, available: row.active && Number(row.stock) > 0 });
      byProduct.set(Number(row.product_id), list);
    }
    this.products.update((items) => items.map((product) => {
      const variants = byProduct.get(product.id) ?? [];
      return { ...product, variants, stock: variants.reduce((sum, variant) => sum + (variant.stock ?? 0), 0) };
    }));
  }

  async loadAdminCatalogPage(active: 'all' | 'active' | 'inactive' = 'all', append = false) {
    const requestId = ++this.requestId;
    const offset = append ? this.adminCatalogOffset : 0;
    this.loading.set(true); this.error.set('');
    if (!append) { this.adminCatalogOffset = 0; this.hasMoreAdminCatalog.set(false); }
    try {
      let query = this.supabase.from('products')
        .select('id,name,category,price,old_price,rating,reviews,image,badge,description,colors,sizes,active,created_at');
      if (active !== 'all') query = query.eq('active', active === 'active');
      const result = await query.order('id', { ascending: false }).range(offset, offset + this.catalogPageSize - 1);
      if (result.error) throw new Error(result.error.message);
      if (requestId !== this.requestId) return;
      const rows = result.data ?? [];
      const ids = rows.map((row) => Number(row.id));
      const availability = ids.length ? await this.supabase.from('product_variant_availability')
        .select('id,product_id,size,color,active,available').in('product_id', ids).order('id') : { data: [], error: null };
      if (availability.error) throw new Error(availability.error.message);
      const variants = new Map<number, Product['variants']>();
      for (const row of availability.data ?? []) {
        const list = variants.get(Number(row.product_id)) ?? [];
        list.push({ id: Number(row.id), size: row.size, color: row.color, active: row.active, available: row.available === true, stock: null });
        variants.set(Number(row.product_id), list);
      }
      const products = rows.map((row) => toProduct(row as ProductRow, variants.get(Number(row.id)) ?? []));
      this.products.set(append ? [...this.products(), ...products] : products);
      this.adminCatalogOffset = offset + rows.length;
      this.hasMoreAdminCatalog.set(rows.length === this.catalogPageSize);
      await this.loadAdminStock();
    } catch (error) {
      if (requestId === this.requestId) this.error.set(error instanceof Error ? error.message : 'Could not load admin products');
    } finally { if (requestId === this.requestId) this.loading.set(false); }
  }

  async create(input: NewProduct) {
    const { data, error } = await this.supabase.from('products').insert(input).select('id');
    if (error) throw new Error(error.message);
    if (!data?.length) throw new Error('Product creation was not authorized');
  }
  async update(id: number, input: Partial<NewProduct>) {
  const { data, error } = await this.supabase
    .from('products')
    .update(input)
    .eq('id', id)
      .select('id');
  if (error) throw new Error(error.message);
  // لو الـ RLS منعت التعديل، Supabase مبيرجعش error، بيرجع مصفوفة فاضية
  if (!data?.length) throw new Error('Update failed: not allowed or product not found');
}

  async remove(id: number) {
    const { data, error } = await this.supabase.from('products').delete().eq('id', id).select('id');
    if (error) throw new Error(error.message);
    if (!data?.length) throw new Error('Delete was not authorized or the product was not found');
  }

  async setActive(id: number, active: boolean) {
    const { data, error } = await this.supabase.from('products').update({ active }).eq('id', id).select('id');
    if (error) throw new Error(error.message);
    if (!data?.length) throw new Error('Product status update was not authorized or product was not found');
  }

  async loadProduct(id: number) {
    if (!Number.isSafeInteger(id) || id < 1) return null;
    const { data, error } = await this.supabase.from('products')
      .select('id,name,category,price,old_price,rating,reviews,image,badge,description,colors,sizes,active,created_at')
      .eq('id', id).eq('active', true).maybeSingle();
    if (error) throw new Error(error.message);
    if (!data) return null;
    const variantsResult = await this.supabase.from('product_variant_availability')
      .select('id,product_id,size,color,active,available').eq('product_id', id).order('id');
    if (variantsResult.error) throw new Error(variantsResult.error.message);
    const variants = (variantsResult.data ?? []).map((row) => ({ id: Number(row.id), size: row.size,
      color: row.color, active: row.active, available: row.available === true, stock: null }));
    return toProduct(data as ProductRow, variants);
  }

  async refreshCartProducts() {
    const current = this.store.cart();
    const productIds = [...new Set(current.map((item) => item.product.id))];
    const latest = await Promise.all(productIds.map(async (id) => [id, await this.loadProduct(id)] as const));
    const byId = new Map(latest);
    this.store.saveCart(current.map((item) => ({
      ...item,
      product: byId.get(item.product.id) ?? { ...item.product, active: false },
    })));
  }

  async setVariantStock(id: number, stock: number) {
    if (!Number.isInteger(stock) || stock < 0) throw new Error('Stock must be a nonnegative whole number');
    const { data, error } = await this.supabase
      .from('product_variants')
      .update({ stock, updated_at: new Date().toISOString() })
      .eq('id', id)
      .select('id');
    if (error) throw new Error(error.message);
    if (!data?.length) throw new Error('Stock update was not authorized or variant was not found');
    await this.loadAdminStock();
  }

  async setVariantActive(id: number, active: boolean) {
    const { data, error } = await this.supabase.from('product_variants').update({ active }).eq('id', id).select('id');
    if (error) throw new Error(error.message);
    if (!data?.length) throw new Error('Variant update was not authorized or variant was not found');
  }

  async uploadImage(file: File): Promise<string> {
    const allowedTypes: Record<string, string> = {
      'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/avif': 'avif',
    };
    const ext = allowedTypes[file.type];
    if (!ext) throw new Error('Choose a JPEG, PNG, WebP, or AVIF image');
    if (file.size > 5 * 1024 * 1024) throw new Error('Image must be 5 MiB or smaller');
    const path = `${crypto.randomUUID()}.${ext}`;
    const { error } = await this.supabase.storage.from('product-images').upload(path, file);
    if (error) throw new Error(error.message);
    return this.supabase.storage.from('product-images').getPublicUrl(path).data.publicUrl;
  }
}
