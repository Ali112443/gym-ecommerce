import { Component, HostListener, inject, signal } from '@angular/core';
import { Router, RouterLink, RouterLinkActive } from '@angular/router';
import { ThemeService } from '../../theme.service/theme.service';
import { StoreService } from '../../store.service';
import { AuthService } from '../../auth.service';
import { StoreConfigService } from '../../store-config.service';
import { ProductService } from '../../product.service';

@Component({
  imports: [RouterLink, RouterLinkActive],
  selector: 'app-header',
  templateUrl: './header.html',
  styleUrl: './header.css',
})
export class Header {
  readonly auth = inject(AuthService);
  readonly storeConfig = inject(StoreConfigService);
  readonly themeService = inject(ThemeService);
  readonly store = inject(StoreService);
  private readonly router = inject(Router);
  private readonly productService = inject(ProductService);

  readonly menuOpen = signal(false);
  readonly searchQuery = signal('');

  toggleMenu() {
    this.menuOpen.update((open) => !open);
  }

  closeMenu() {
    this.menuOpen.set(false);
  }

  async submitSearch(event: Event) {
    event.preventDefault();
    const query = this.searchQuery().trim();
    this.closeMenu();
    await this.router.navigate(['/products'], {
      queryParams: query ? { q: query } : {},
    });
    void this.productService.loadCatalogPage({
      query,
      category: 'All',
      sort: 'featured',
      maxPrice: 99999,
    });
  }

  @HostListener('document:keydown.escape')
  closeMenuOnEscape() {
    this.closeMenu();
  }
}
