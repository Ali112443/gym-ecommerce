import { Component, computed, effect, ElementRef, HostListener, inject, OnDestroy, OnInit, signal, viewChild } from '@angular/core';
import { DatePipe, DecimalPipe, NgTemplateOutlet } from '@angular/common';
import { toSignal } from '@angular/core/rxjs-interop';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { map } from 'rxjs';
import { ProductService } from '../../product.service';
import { Product, ProductVariant } from '../../store.service';
import { StoreConfigService } from '../../store-config.service';

const split = (text: string) =>
  text
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean);

export type AdminStockFilter = 'all' | 'low' | 'out';
export type AdminProductSort = 'newest' | 'name' | 'stock_asc' | 'price_asc' | 'price_desc';
export type VariantSaveStatus = 'idle' | 'saving' | 'saved' | 'error';

interface ConfirmActionState {
  title: string;
  body: string;
  confirmLabel: string;
  danger: boolean;
  run: () => Promise<void>;
}

@Component({
  selector: 'app-admin-products',
  imports: [ReactiveFormsModule, DecimalPipe, DatePipe, RouterLink, NgTemplateOutlet],
  templateUrl: './admin-products.html',
  styleUrl: './admin-products.css',
})
export class AdminProducts implements OnInit, OnDestroy {
  readonly productService = inject(ProductService);
  readonly storeConfig = inject(StoreConfigService);
  private readonly fb = inject(FormBuilder);
  private readonly route = inject(ActivatedRoute);

  private readonly focusProductParam = toSignal(
    this.route.queryParamMap.pipe(map((p) => Number(p.get('product') || 0))),
    { initialValue: Number(this.route.snapshot.queryParamMap.get('product') || 0) },
  );

  // Toolbar search, filters, sort & pagination (presentational UI state)
  readonly searchQuery = signal('');
  readonly categoryFilter = signal('all');
  readonly activeFilter = signal<'all' | 'active' | 'inactive'>('all');
  readonly stockFilter = signal<AdminStockFilter>('all');
  readonly sortBy = signal<AdminProductSort>('newest');
  readonly pageSize = signal<10 | 20 | 50>(20);
  readonly currentPage = signal(1);
  readonly pageSizeOptions: readonly (10 | 20 | 50)[] = [10, 20, 50];

  // Expandable rows, row actions menu, drawer, modal & toast state
  readonly expandedIds = signal<Record<number, boolean>>({});
  readonly openMenuId = signal<number | null>(null);
  readonly drawerOpen = signal(false);
  readonly confirmDialog = signal<ConfirmActionState | null>(null);
  readonly globalThreshold = signal(5);

  // Variant inline quick-stock drafts & save states
  readonly stockDrafts = signal<Record<number, number>>({});
  readonly variantSaveState = signal<Record<number, VariantSaveStatus>>({});
  readonly variantErrorText = signal<Record<number, string>>({});

  readonly saving = signal(false);
  readonly message = signal('');
  readonly toastTone = signal<'info' | 'error'>('info');
  readonly editingId = signal<number | null>(null);
  readonly previewImage = signal<string | null>(null);

  readonly fileInput = viewChild<ElementRef<HTMLInputElement>>('fileInput');
  readonly tableScroll = viewChild<ElementRef<HTMLElement>>('tableScroll');
  readonly skeletonRows = [1, 2, 3, 4, 5, 6];

  private file: File | null = null;
  private toastTimer: ReturnType<typeof setTimeout> | null = null;
  private readonly variantClearTimers = new Map<number, ReturnType<typeof setTimeout>>();

  readonly form = this.fb.nonNullable.group({
    name: ['', Validators.required],
    category: ['T-Shirts', Validators.required],
    price: [0, [Validators.required, Validators.min(1)]],
    description: ['', Validators.required],
    colors: ['Black, Grey', Validators.required],
    sizes: ['S, M, L, XL', Validators.required],
  });

  readonly availableCategories = computed(() => {
    const set = new Set<string>(this.productService.categories());
    for (const p of this.productService.products()) {
      if (p.category?.trim()) set.add(p.category.trim());
    }
    return [...set].sort((a, b) => a.localeCompare(b));
  });

  readonly hasActiveToolbarFilters = computed(
    () =>
      this.searchQuery().trim().length > 0 ||
      this.categoryFilter() !== 'all' ||
      this.activeFilter() !== 'all' ||
      this.stockFilter() !== 'all' ||
      this.sortBy() !== 'newest',
  );

  readonly filteredProducts = computed(() => {
    const q = this.searchQuery().trim().toLowerCase();
    const cat = this.categoryFilter();
    const act = this.activeFilter();
    const stk = this.stockFilter();
    const sort = this.sortBy();

    const filtered = this.productService.products().filter((p) => {
      if (act === 'active' && !p.active) return false;
      if (act === 'inactive' && p.active) return false;
      if (cat !== 'all' && p.category !== cat) return false;
      if (
        q &&
        !p.name.toLowerCase().includes(q) &&
        !p.category.toLowerCase().includes(q) &&
        !String(p.id).includes(q)
      ) {
        return false;
      }
      if (stk === 'out' && this.totalActiveStock(p) > 0) return false;
      if (stk === 'low' && !(this.totalActiveStock(p) > 0 && this.hasLowStockVariant(p))) {
        return false;
      }
      return true;
    });

    return [...filtered].sort((a, b) => {
      if (sort === 'name') return a.name.localeCompare(b.name);
      if (sort === 'stock_asc') return this.totalActiveStock(a) - this.totalActiveStock(b);
      if (sort === 'price_asc') return a.price - b.price;
      if (sort === 'price_desc') return b.price - a.price;
      return b.id - a.id;
    });
  });

  readonly totalPages = computed(() =>
    Math.max(1, Math.ceil(this.filteredProducts().length / this.pageSize())),
  );

  readonly safePage = computed(() => Math.min(this.currentPage(), this.totalPages()));

  readonly pagedProducts = computed(() => {
    const size = this.pageSize();
    const start = (this.safePage() - 1) * size;
    return this.filteredProducts().slice(start, start + size);
  });

  readonly pageRangeLabel = computed(() => {
    const total = this.filteredProducts().length;
    if (total === 0) return '0 products';
    const size = this.pageSize();
    const start = (this.safePage() - 1) * size + 1;
    const end = Math.min(total, start + size - 1);
    return `${start}–${end} of ${total}`;
  });

  constructor() {
    effect(() => {
      const pid = this.focusProductParam();
      if (pid > 0) {
        this.expandedIds.update((cur) => ({ ...cur, [pid]: true }));
        const prod = this.productService.products().find((p) => p.id === pid);
        if (prod) this.searchQuery.set(prod.name);
      }
    });
  }

  async ngOnInit() {
    await Promise.all([
      this.storeConfig.load(),
      this.refreshAdminCatalog(),
      this.productService.loadRecentStockAlerts(),
      this.storeConfig.loadLowStockThreshold().then((t) => this.globalThreshold.set(t)),
    ]);
  }

  ngOnDestroy() {
    if (this.toastTimer) clearTimeout(this.toastTimer);
    for (const timer of this.variantClearTimers.values()) clearTimeout(timer);
  }

  private notify(text: string, tone: 'info' | 'error' = 'info') {
    this.toastTone.set(tone);
    this.message.set(text);
    if (this.toastTimer) clearTimeout(this.toastTimer);
    if (text) {
      this.toastTimer = setTimeout(() => this.message.set(''), 4000);
    }
  }

  dismissToast() {
    if (this.toastTimer) clearTimeout(this.toastTimer);
    this.message.set('');
  }

  refreshAdminCatalog(append = false) {
    return this.productService.loadAdminCatalogPage(this.activeFilter(), append);
  }

  refreshStockAlerts() {
    return this.productService.loadRecentStockAlerts();
  }

  // Toolbar handlers
  onSearchInput(val: string) {
    this.searchQuery.set(val);
    this.currentPage.set(1);
  }

  onCategoryChange(val: string) {
    this.categoryFilter.set(val);
    this.currentPage.set(1);
  }

  onActiveFilterChange(val: 'all' | 'active' | 'inactive') {
    this.activeFilter.set(val);
    this.currentPage.set(1);
    void this.refreshAdminCatalog();
  }

  onStockFilterChange(val: AdminStockFilter) {
    this.stockFilter.set(val);
    this.currentPage.set(1);
  }

  onSortChange(val: AdminProductSort) {
    this.sortBy.set(val);
    this.currentPage.set(1);
  }

  onPageSizeChange(size: number) {
    const valid = size === 10 || size === 50 ? size : 20;
    this.pageSize.set(valid);
    this.currentPage.set(1);
    this.scrollTableTop();
  }

  goToPage(page: number) {
    const next = Math.min(this.totalPages(), Math.max(1, page));
    this.currentPage.set(next);
    this.scrollTableTop();
  }

  resetToolbar() {
    this.searchQuery.set('');
    this.categoryFilter.set('all');
    const neededReload = this.activeFilter() !== 'all';
    this.activeFilter.set('all');
    this.stockFilter.set('all');
    this.sortBy.set('newest');
    this.currentPage.set(1);
    if (neededReload) void this.refreshAdminCatalog();
  }

  private scrollTableTop() {
    const el = this.tableScroll()?.nativeElement;
    if (el) el.scrollTo({ top: 0, behavior: 'smooth' });
  }

  // Status & stock helpers
  effectiveThreshold(variant: ProductVariant): number {
    return variant.lowStockThreshold ?? this.globalThreshold();
  }

  isVariantAtOrBelowThreshold(variant: ProductVariant): boolean {
    return variant.active && (variant.stock ?? 0) <= this.effectiveThreshold(variant);
  }

  totalActiveStock(product: Product): number {
    return (product.variants ?? [])
      .filter((v) => v.active)
      .reduce((sum, v) => sum + Math.max(0, Number(v.stock ?? 0)), 0);
  }

  hasLowStockVariant(product: Product): boolean {
    return (product.variants ?? []).some((v) => this.isVariantAtOrBelowThreshold(v));
  }

  productStatusBadge(product: Product): { label: string; toneClass: string } {
    if (!product.active) return { label: 'Inactive', toneClass: 'is-muted' };
    const total = this.totalActiveStock(product);
    if (total === 0) return { label: 'Out of stock', toneClass: 'is-negative' };
    if (this.hasLowStockVariant(product)) return { label: 'Low stock', toneClass: 'is-alert' };
    return { label: 'Active', toneClass: 'is-positive' };
  }

  // Row expansion & actions menu
  isExpanded(productId: number): boolean {
    return Boolean(this.expandedIds()[productId]);
  }

  toggleExpand(productId: number) {
    this.openMenuId.set(null);
    this.expandedIds.update((cur) => ({ ...cur, [productId]: !cur[productId] }));
  }

  toggleActionsMenu(productId: number, event: Event) {
    event.stopPropagation();
    this.openMenuId.update((cur) => (cur === productId ? null : productId));
  }

  @HostListener('document:click')
  closeMenusOnOutsideClick() {
    if (this.openMenuId() !== null) this.openMenuId.set(null);
  }

  @HostListener('document:keydown.escape')
  onEscapeKey() {
    if (this.openMenuId() !== null) {
      this.openMenuId.set(null);
      return;
    }
    if (this.confirmDialog() && !this.saving()) {
      this.confirmDialog.set(null);
      return;
    }
    if (this.drawerOpen() && !this.saving()) {
      this.cancelEdit();
    }
  }

  // Add / Edit Drawer
  openCreateDrawer() {
    this.openMenuId.set(null);
    this.resetForm();
    this.form.patchValue({
      name: '',
      category: this.availableCategories()[0] || 'T-Shirts',
      price: 0,
      description: '',
      colors: 'Black, Grey',
      sizes: 'S, M, L, XL',
    });
    this.drawerOpen.set(true);
  }

  startEdit(product: Product) {
    this.openMenuId.set(null);
    this.editingId.set(product.id);
    this.previewImage.set(product.image || null);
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
    this.drawerOpen.set(true);
  }

  cancelEdit() {
    this.drawerOpen.set(false);
    this.resetForm();
  }

  private resetForm() {
    this.form.reset();
    this.file = null;
    this.editingId.set(null);
    this.previewImage.set(null);
    const input = this.fileInput();
    if (input) input.nativeElement.value = '';
  }

  onFile(event: Event) {
    const selected = (event.target as HTMLInputElement).files?.[0] ?? null;
    this.file = selected;
  }

  async submit() {
    if (this.saving()) return;
    const editing = this.editingId();
    const file = this.file;

    if (this.form.invalid || (!editing && !file)) {
      this.form.markAllAsTouched();
      this.notify(
        editing ? 'Please fill in all required fields.' : 'Fill in all fields and choose a product image.',
        'error',
      );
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
        this.notify('Product updated.');
      } else {
        const image = await this.productService.uploadImage(file!);
        await this.productService.create({ ...data, image });
        this.notify('Product added.');
      }
      await this.refreshAdminCatalog();
      this.drawerOpen.set(false);
      this.resetForm();
    } catch (e) {
      this.notify(e instanceof Error ? e.message : 'Could not save product', 'error');
    } finally {
      this.saving.set(false);
    }
  }

  // Confirm Modal Actions (Delete, Activate/Deactivate, Variant Toggle)
  requestRemove(product: Product) {
    this.openMenuId.set(null);
    this.confirmDialog.set({
      title: 'Delete product?',
      body: `Permanently delete "${product.name}"? Products referenced by past orders cannot be deleted.`,
      confirmLabel: 'Delete product',
      danger: true,
      run: async () => {
        await this.productService.remove(product.id);
        await this.refreshAdminCatalog();
        if (this.editingId() === product.id) this.cancelEdit();
        this.notify('Product deleted.');
      },
    });
  }

  requestToggleActive(product: Product) {
    this.openMenuId.set(null);
    const nextActive = !product.active;
    this.confirmDialog.set({
      title: `${nextActive ? 'Activate' : 'Deactivate'} product?`,
      body: nextActive
        ? `"${product.name}" will become visible to customers in the storefront.`
        : `"${product.name}" will be hidden from the storefront catalog.`,
      confirmLabel: nextActive ? 'Activate' : 'Deactivate',
      danger: !nextActive,
      run: async () => {
        await this.productService.setActive(product.id, nextActive);
        await this.refreshAdminCatalog();
        this.notify(`Product ${nextActive ? 'activated' : 'deactivated'}.`);
      },
    });
  }

  requestToggleVariant(variant: ProductVariant) {
    const nextActive = !variant.active;
    this.confirmDialog.set({
      title: `${nextActive ? 'Enable' : 'Disable'} variant?`,
      body: `${nextActive ? 'Enable' : 'Disable'} size ${variant.size} / ${variant.color}?`,
      confirmLabel: nextActive ? 'Enable variant' : 'Disable variant',
      danger: !nextActive,
      run: async () => {
        await this.productService.setVariantActive(variant.id, nextActive);
        await this.refreshAdminCatalog();
        this.notify(`Variant ${nextActive ? 'enabled' : 'disabled'}.`);
      },
    });
  }

  async confirmModalAction() {
    const dialog = this.confirmDialog();
    if (!dialog || this.saving()) return;
    this.saving.set(true);
    try {
      await dialog.run();
      this.confirmDialog.set(null);
    } catch (e) {
      this.confirmDialog.set(null);
      this.notify(e instanceof Error ? e.message : 'Action failed', 'error');
    } finally {
      this.saving.set(false);
    }
  }

  // Quick Variant Stock Editor (- / input / +) & Threshold Override
  displayedVariantStock(variant: ProductVariant): number {
    const draft = this.stockDrafts()[variant.id];
    return draft !== undefined ? draft : Math.max(0, Number(variant.stock ?? 0));
  }

  onVariantDraftInput(variant: ProductVariant, raw: string) {
    const parsed = Math.max(0, Math.floor(Number(raw) || 0));
    this.stockDrafts.update((cur) => ({ ...cur, [variant.id]: parsed }));
  }

  async stepVariantStock(variant: ProductVariant, delta: number) {
    const current = this.displayedVariantStock(variant);
    const next = Math.max(0, current + delta);
    if (next === current && current === (variant.stock ?? 0)) return;
    this.stockDrafts.update((cur) => ({ ...cur, [variant.id]: next }));
    await this.commitVariantStock(variant, String(next));
  }

  async commitVariantStock(variant: ProductVariant, rawValue: string) {
    const trimmed = rawValue.trim();
    const parsed = trimmed === '' ? 0 : Number(trimmed);
    if (!Number.isInteger(parsed) || parsed < 0) {
      this.setVariantStatus(variant.id, 'error', 'Enter a whole number ≥ 0');
      return;
    }
    const existing = Number(variant.stock ?? 0);
    if (parsed === existing && this.variantSaveState()[variant.id] !== 'error') {
      this.stockDrafts.update((cur) => {
        const copy = { ...cur };
        delete copy[variant.id];
        return copy;
      });
      return;
    }

    this.setVariantStatus(variant.id, 'saving');
    try {
      await this.productService.setVariantStock(variant.id, parsed);
      this.stockDrafts.update((cur) => {
        const copy = { ...cur };
        delete copy[variant.id];
        return copy;
      });
      this.setVariantStatus(variant.id, 'saved');
    } catch (error) {
      this.setVariantStatus(
        variant.id,
        'error',
        error instanceof Error ? error.message : 'Could not save stock',
      );
    }
  }

  private setVariantStatus(id: number, status: VariantSaveStatus, errMsg = '') {
    const prevTimer = this.variantClearTimers.get(id);
    if (prevTimer) clearTimeout(prevTimer);

    this.variantSaveState.update((cur) => ({ ...cur, [id]: status }));
    this.variantErrorText.update((cur) => ({ ...cur, [id]: errMsg }));

    if (status === 'saved') {
      const timer = setTimeout(() => {
        this.variantSaveState.update((cur) => ({ ...cur, [id]: 'idle' }));
        this.variantClearTimers.delete(id);
      }, 2200);
      this.variantClearTimers.set(id, timer);
    }
  }

  async setVariantThreshold(id: number, rawValue: string) {
    const trimmed = rawValue.trim();
    const threshold = trimmed === '' ? null : Number(trimmed);
    this.setVariantStatus(id, 'saving');
    try {
      await this.productService.setVariantThreshold(id, threshold);
      this.setVariantStatus(id, 'saved');
      this.notify(
        threshold === null
          ? 'Variant alert threshold reset to global default.'
          : 'Variant alert threshold updated.',
      );
    } catch (error) {
      const msg = error instanceof Error ? error.message : 'Could not update alert threshold';
      this.setVariantStatus(id, 'error', msg);
      this.notify(msg, 'error');
    }
  }
}
