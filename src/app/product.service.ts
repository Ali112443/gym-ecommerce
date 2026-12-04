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

export interface StockAlertItem {
  id: number;
  variant_id: number | null;
  label: string;
  kind: 'low' | 'out';
  stock_after: number;
  threshold: number;
  status: 'pending' | 'sent' | 'failed';
  attempts: number;
  last_error: string | null;
  created_at: string;
  sent_at: string | null;
}

export const toProduct = mapProductRow;

@Injectable({ providedIn: 'root' })
export class ProductService {
  private supabase = inject(SupabaseService).client;
  private store = inject(StoreService);

  readonly products = signal<Product[]>([]);
  readonly recentStockAlerts = signal<StockAlertItem[]>([]);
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
      const productRows = await this.supabase.from('products')
        .select('id,name,category,price,old_price,rating,reviews,image,badge,description,colors,sizes,active,created_at')
        .order('id', { ascending: false })
        .limit(100);
      if (productRows.error) throw new Error(productRows.error.message);
      if (requestId !== this.requestId) return;
      const rows = productRows.data ?? [];
      const ids = rows.map((row) => Number(row.id));
      const variantRows = ids.length
        ? await this.supabase.from('product_variant_availability')
            .select('id,product_id,size,color,active,available')
            .in('product_id', ids)
            .order('id')
            .limit(Math.max(200, ids.length * 50))
        : { data: [], error: null };
      if (variantRows.error) throw new Error(variantRows.error.message);
      if (requestId !== this.requestId) return;
      const byProduct = new Map<number, Product['variants']>();
      for (const row of variantRows.data ?? []) {
        const list = byProduct.get(Number(row.product_id)) ?? [];
          list.push({ id: Number(row.id), size: row.size, color: row.color, active: row.active,
          available: row.available === true, stock: null });
        byProduct.set(Number(row.product_id), list);
      }
      const products = rows.map((row) => toProduct(row, byProduct.get(Number(row.id)) ?? []));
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

      const [categoryResult, result] = await Promise.all([
        !append
          ? this.supabase.from('spider_product_categories').select('category').order('category')
          : Promise.resolve(null),
        query.range(from, from + this.catalogPageSize - 1),
      ]);
      if (categoryResult) {
        if (categoryResult.error) throw new Error(categoryResult.error.message);
        this.categories.set((categoryResult.data ?? []).map((row) => row.category).filter(Boolean));
      }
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

  async loadAdminStock(productIds?: number[]) {
    const ids = [
      ...new Set(
        (productIds ?? this.products().map((product) => product.id)).filter(
          (id) => Number.isSafeInteger(id) && id > 0,
        ),
      ),
    ];
    if (!ids.length) return;
    const limit = Math.max(200, ids.length * 50);

    let rows: Array<{
      id: number | string;
      product_id: number | string;
      size: string;
      color: string;
      stock: number | string;
      active: boolean;
      low_stock_threshold?: number | null;
    }> = [];

    const withThreshold = await this.supabase
      .from('product_variants')
      .select('id,product_id,size,color,stock,active,low_stock_threshold')
      .in('product_id', ids)
      .order('id')
      .limit(limit);

    if (withThreshold.error) {
      const fallback = await this.supabase
        .from('product_variants')
        .select('id,product_id,size,color,stock,active')
        .in('product_id', ids)
        .order('id')
        .limit(limit);
      if (fallback.error) throw new Error(fallback.error.message);
      rows = fallback.data ?? [];
    } else {
      rows = withThreshold.data ?? [];
    }

    const idSet = new Set(ids);
    const byProduct = new Map<number, Product['variants']>();
    for (const row of rows) {
      const list = byProduct.get(Number(row.product_id)) ?? [];
      list.push({
        id: Number(row.id),
        size: row.size,
        color: row.color,
        stock: Number(row.stock),
        active: row.active,
        available: row.active && Number(row.stock) > 0,
        lowStockThreshold: row.low_stock_threshold ?? null,
      });
      byProduct.set(Number(row.product_id), list);
    }
    this.products.update((items) => items.map((product) => {
      if (!idSet.has(product.id)) return product;
      const variants = byProduct.get(product.id) ?? [];
      return { ...product, variants, stock: variants.reduce((sum, variant) => sum + (variant.stock ?? 0), 0) };
    }));
  }

  async loadRecentStockAlerts(limit = 20) {
    const { data, error } = await this.supabase
      .from('stock_alerts')
      .select('id,variant_id,label,kind,stock_after,threshold,status,attempts,last_error,created_at,sent_at')
      .order('created_at', { ascending: false })
      .order('id', { ascending: false })
      .limit(limit);
    if (error) {
      // Gracefully keep UI usable before migration 20261201000500 is applied
      this.recentStockAlerts.set([]);
      return;
    }
    this.recentStockAlerts.set((data ?? []) as StockAlertItem[]);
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
      await this.loadAdminStock(ids);
    } catch (error) {
      if (requestId === this.requestId) this.error.set(error instanceof Error ? error.message : 'Could not load admin products');
    } finally { if (requestId === this.requestId) this.loading.set(false); }
  }

  async create(input: NewProduct) {
    const { data, error } = await this.supabase.from('products').insert(input).select('id');
    if (error) throw new Error(error.message);
    if (!data?.length) throw new Error('Product creation was not authorized');
  }

  async createBundle(input: {
    name: string;
    price: number;
    old_price: number | null;
    description: string;
    image: string;
    sizes: string[];
    initialStock: number;
  }) {
    const { data, error } = await this.supabase
      .from('products')
      .insert({
        name: input.name.trim(),
        category: 'Bundles',
        price: input.price,
        old_price: input.old_price,
        badge: 'Bundle',
        description: input.description.trim(),
        colors: ['Bundle Pack'],
        sizes: input.sizes.length ? input.sizes : ['S', 'M', 'L', 'XL'],
        image: input.image,
        active: true,
      })
      .select('id');
    if (error) throw new Error(error.message);
    if (!data?.length) throw new Error('Bundle creation was not authorized');
    const productId = Number(data[0].id);
    const stock = Math.max(1, Math.min(1000, Math.round(input.initialStock || 15)));
    const { error: varErr } = await this.supabase
      .from('product_variants')
      .update({ stock, active: true, updated_at: new Date().toISOString() })
      .eq('product_id', productId);
    if (varErr) throw new Error(varErr.message);
    return productId;
  }

  async applyDiscount(productId: number, salePrice: number, originalPrice: number) {
    if (!Number.isFinite(salePrice) || salePrice <= 0) {
      throw new Error('Sale price must be greater than 0');
    }
    if (!Number.isFinite(originalPrice) || originalPrice <= salePrice) {
      throw new Error('Original price must be higher than the discounted price');
    }
    const { data, error } = await this.supabase
      .from('products')
      .update({
        price: Number(salePrice.toFixed(2)),
        old_price: Number(originalPrice.toFixed(2)),
        badge: 'Sale',
      })
      .eq('id', productId)
      .select('id');
    if (error) throw new Error(error.message);
    if (!data?.length) throw new Error('Discount update was not authorized or product not found');
  }

  async removeDiscount(productId: number, restoredPrice: number) {
    if (!Number.isFinite(restoredPrice) || restoredPrice <= 0) {
      throw new Error('Restored price must be greater than 0');
    }
    const { data, error } = await this.supabase
      .from('products')
      .update({
        price: Number(restoredPrice.toFixed(2)),
        old_price: null,
        badge: null,
      })
      .eq('id', productId)
      .select('id');
    if (error) throw new Error(error.message);
    if (!data?.length) throw new Error('Discount removal was not authorized or product not found');
  }
  private extractStoragePath(url: string | null | undefined): string | null {
    if (!url) return null;
    const marker = '/storage/v1/object/public/product-images/';
    const index = url.indexOf(marker);
    if (index === -1) return null;
    const path = url.slice(index + marker.length).split('?')[0];
    return path || null;
  }

  private async deleteStorageImage(url: string | null | undefined) {
    const path = this.extractStoragePath(url);
    if (!path) return;
    try {
      await this.supabase.storage.from('product-images').remove([path]);
    } catch {
      // Best-effort cleanup so missing storage objects do not block product management.
    }
  }

  async update(id: number, input: Partial<NewProduct>) {
    let oldImage: string | null = null;
    if (input.image) {
      const existing = await this.supabase.from('products').select('image').eq('id', id).maybeSingle();
      oldImage = existing.data?.image ?? null;
    }
    const { data, error } = await this.supabase
      .from('products')
      .update(input)
      .eq('id', id)
      .select('id');
    if (error) throw new Error(error.message);
    // لو الـ RLS منعت التعديل، Supabase مبيرجعش error، بيرجع مصفوفة فاضية
    if (!data?.length) throw new Error('Update failed: not allowed or product not found');
    if (input.image && oldImage && oldImage !== input.image) {
      await this.deleteStorageImage(oldImage);
    }
  }

  async remove(id: number) {
    const existing = await this.supabase.from('products').select('image').eq('id', id).maybeSingle();
    const oldImage = existing.data?.image ?? null;
    const { data, error } = await this.supabase.from('products').delete().eq('id', id).select('id');
    if (error) throw new Error(error.message);
    if (!data?.length) throw new Error('Delete was not authorized or the product was not found');
    await this.deleteStorageImage(oldImage);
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
      .select('id,product_id');
    if (error) throw new Error(error.message);
    if (!data?.length) throw new Error('Stock update was not authorized or variant was not found');
    const affectedProductId = Number(data[0].product_id);
    await Promise.all([
      this.loadAdminStock(Number.isSafeInteger(affectedProductId) ? [affectedProductId] : undefined),
      this.loadRecentStockAlerts(),
    ]);
  }

  async setVariantThreshold(id: number, threshold: number | null) {
    if (threshold !== null && (!Number.isInteger(threshold) || threshold < 0 || threshold > 10000)) {
      throw new Error('Alert threshold override must be blank or a whole number between 0 and 10,000');
    }
    const { data, error } = await this.supabase
      .from('product_variants')
      .update({ low_stock_threshold: threshold, updated_at: new Date().toISOString() })
      .eq('id', id)
      .select('id,product_id');
    if (error) throw new Error(error.message);
    if (!data?.length) throw new Error('Threshold update was not authorized or variant was not found');
    const affectedProductId = Number(data[0].product_id);
    await this.loadAdminStock(Number.isSafeInteger(affectedProductId) ? [affectedProductId] : undefined);
  }

  async setVariantActive(id: number, active: boolean) {
    const { data, error } = await this.supabase.from('product_variants').update({ active }).eq('id', id).select('id');
    if (error) throw new Error(error.message);
    if (!data?.length) throw new Error('Variant update was not authorized or variant was not found');
  }

  private async matchesImageMagicBytes(file: File, mimeType: string): Promise<boolean> {
    const bytes = new Uint8Array(await file.slice(0, 16).arrayBuffer());
    if (mimeType === 'image/jpeg') {
      return bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
    }
    if (mimeType === 'image/png') {
      const sig = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
      return bytes.length >= 8 && sig.every((b, i) => bytes[i] === b);
    }
    if (mimeType === 'image/webp') {
      const text = String.fromCharCode(...bytes.slice(0, 12));
      return text.startsWith('RIFF') && text.slice(8, 12) === 'WEBP';
    }
    if (mimeType === 'image/avif') {
      const text = String.fromCharCode(...bytes.slice(0, 12));
      return text.slice(4, 8) === 'ftyp' && (text.slice(8, 12) === 'avif' || text.slice(8, 12) === 'avis');
    }
    return false;
  }

  async uploadImage(file: File): Promise<string> {
    const allowedTypes: Record<string, string> = {
      'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/avif': 'avif',
    };
    const ext = allowedTypes[file.type];
    if (!ext) throw new Error('Choose a JPEG, PNG, WebP, or AVIF image');
    if (file.size <= 0 || file.size > 5 * 1024 * 1024) throw new Error('Image must be between 1 byte and 5 MiB');
    if (!(await this.matchesImageMagicBytes(file, file.type))) {
      throw new Error('File content does not match the selected image format');
    }
    const path = `${crypto.randomUUID()}.${ext}`;
    const { error } = await this.supabase.storage.from('product-images').upload(path, file, { contentType: file.type });
    if (error) throw new Error(error.message);
    return this.supabase.storage.from('product-images').getPublicUrl(path).data.publicUrl;
  }
}
