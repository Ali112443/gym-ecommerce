import { Component, computed, inject, OnDestroy, OnInit, signal } from '@angular/core';
import { StoreService } from '../../store.service';
import { RouterLink } from '@angular/router';
import { DecimalPipe } from '@angular/common';
import { ProductService } from '../../product.service';
import { StoreConfigService } from '../../store-config.service';

@Component({
  imports: [RouterLink, DecimalPipe],
  selector: 'app-home',
  styleUrl: './home.css',
  templateUrl: './home.html',
})
export class Home implements OnInit, OnDestroy {
  readonly productService = inject(ProductService);
  readonly store = inject(StoreService);
  readonly storeConfig = inject(StoreConfigService);
  readonly category = signal('All');
  readonly query = signal('');
  readonly sort = signal('featured');
  readonly maxPrice = signal(99999);
  private searchTimer: ReturnType<typeof setTimeout> | null = null;

  ngOnInit() { void this.refreshCatalog(); }
  ngOnDestroy() { if (this.searchTimer) clearTimeout(this.searchTimer); }

  private refreshCatalog() {
    return this.productService.loadCatalogPage({
      query: this.query(), category: this.category(), sort: this.sort(), maxPrice: this.maxPrice(),
    });
  }
  setCategory(value: string) { this.category.set(value); void this.refreshCatalog(); }
  setSort(value: string) { this.sort.set(value); void this.refreshCatalog(); }
  setMaxPrice(value: number) { this.maxPrice.set(value); void this.refreshCatalog(); }
  setQuery(value: string) {
    this.query.set(value);
    if (this.searchTimer) clearTimeout(this.searchTimer);
    this.searchTimer = setTimeout(() => void this.refreshCatalog(), 250);
  }
  loadMore() {
    return this.productService.loadCatalogPage({
      query: this.query(), category: this.category(), sort: this.sort(), maxPrice: this.maxPrice(),
    }, true);
  }

  readonly filteredProducts = computed(() => this.productService.products());
}
