import { Component, computed, inject, input, OnDestroy, OnInit, signal } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { DecimalPipe } from '@angular/common';
import { map } from 'rxjs';
import { StoreService } from '../../store.service';
import { ProductService } from '../../product.service';
import { StoreConfigService } from '../../store-config.service';

@Component({
  imports: [RouterLink, DecimalPipe],
  selector: 'app-home',
  styleUrl: './home.css',
  templateUrl: './home.html',
})
export class Home implements OnInit, OnDestroy {
  readonly catalogOnly = input(false);

  readonly productService = inject(ProductService);
  readonly store = inject(StoreService);
  readonly storeConfig = inject(StoreConfigService);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);

  readonly urlQuery = toSignal(
    this.route.queryParamMap.pipe(map((params) => (params.get('q') ?? '').trim())),
    { initialValue: (this.route.snapshot.queryParamMap.get('q') ?? '').trim() },
  );

  readonly category = signal('All');
  readonly query = signal('');
  readonly sort = signal('featured');
  readonly maxPrice = signal(99999);
  readonly skeletonSlots = [1, 2, 3, 4, 5, 6, 7, 8];
  private searchTimer: ReturnType<typeof setTimeout> | null = null;

  readonly activeSearch = computed(() => (this.query().trim() || this.urlQuery()).trim());

  ngOnInit() {
    void this.refreshCatalog();
  }

  ngOnDestroy() {
    if (this.searchTimer) clearTimeout(this.searchTimer);
  }

  private refreshCatalog() {
    return this.productService.loadCatalogPage({
      query: this.query(),
      category: this.category(),
      sort: this.sort(),
      maxPrice: this.maxPrice(),
    });
  }

  setCategory(value: string) {
    this.category.set(value);
    void this.refreshCatalog();
  }

  setSort(value: string) {
    this.sort.set(value);
    void this.refreshCatalog();
  }

  setMaxPrice(value: number) {
    this.maxPrice.set(value);
    void this.refreshCatalog();
  }

  setQuery(value: string) {
    this.query.set(value);
    if (this.searchTimer) clearTimeout(this.searchTimer);
    this.searchTimer = setTimeout(() => void this.refreshCatalog(), 250);
  }

  clearSearch() {
    const hadInlineQuery = this.query().trim().length > 0;
    this.query.set('');
    if (this.searchTimer) clearTimeout(this.searchTimer);
    void this.router.navigate([], {
      relativeTo: this.route,
      queryParams: { q: null },
      queryParamsHandling: 'merge',
    });
    if (hadInlineQuery) {
      void this.refreshCatalog();
    }
  }

  resetFilters() {
    this.category.set('All');
    this.sort.set('featured');
    this.maxPrice.set(99999);
    this.clearSearch();
    void this.refreshCatalog();
  }

  loadMore() {
    return this.productService.loadCatalogPage(
      {
        query: this.query(),
        category: this.category(),
        sort: this.sort(),
        maxPrice: this.maxPrice(),
      },
      true,
    );
  }

  readonly filteredProducts = computed(() => {
    const items = this.productService.products();
    const q = this.activeSearch().toLowerCase();
    if (!q) return items;
    return items.filter(
      (p) =>
        p.name.toLowerCase().includes(q) ||
        p.category.toLowerCase().includes(q) ||
        (p.description ?? '').toLowerCase().includes(q),
    );
  });
}
