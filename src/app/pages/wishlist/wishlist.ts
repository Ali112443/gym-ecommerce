import { Component, computed, inject } from '@angular/core';
import { StoreService } from '../../store.service';
import { RouterLink } from '@angular/router';
import { DecimalPipe } from '@angular/common';
import { ProductService } from '../../product.service';

@Component({
  imports: [RouterLink, DecimalPipe],
  selector: 'app-wishlist',
  styleUrl: './wishlist.css',
  templateUrl: './wishlist.html',
})
export class Wishlist {
  readonly productService = inject(ProductService);
  readonly store = inject(StoreService);

  readonly saved = computed(() =>
    this.productService
      .products()
      .filter((product) => this.store.wishlist().includes(product.id)),
  );
}