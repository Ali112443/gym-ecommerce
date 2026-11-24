import { Component, computed, inject, OnInit } from '@angular/core';
import { StoreService } from '../../store.service';
import { RouterLink } from '@angular/router';
import { DecimalPipe } from '@angular/common';
import { ProductService } from '../../product.service';
import { StoreConfigService } from '../../store-config.service';

@Component({
  imports: [RouterLink, DecimalPipe],
  selector: 'app-wishlist',
  styleUrl: './wishlist.css',
  templateUrl: './wishlist.html',
})
export class Wishlist implements OnInit {
  readonly productService = inject(ProductService);
  readonly store = inject(StoreService);
  readonly storeConfig = inject(StoreConfigService);
  ngOnInit() { if (!this.productService.products().length) void this.productService.loadCatalogPage({ query: '', category: 'All', sort: 'newest', maxPrice: 99999 }); }

  readonly saved = computed(() =>
    this.productService
      .products()
      .filter((product) => this.store.wishlist().includes(product.id)),
  );
}
