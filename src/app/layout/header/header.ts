import { Component, effect, HostListener, inject, signal } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router, RouterLink, RouterLinkActive } from '@angular/router';
import { map } from 'rxjs';
import { ThemeService } from '../../theme.service/theme.service';
import { StoreService } from '../../store.service';
import { AuthService } from '../../auth.service';
import { StoreConfigService } from '../../store-config.service';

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
  private readonly route = inject(ActivatedRoute);

  private readonly routeQuery = toSignal(
    this.route.queryParamMap.pipe(map((params) => params.get('q') ?? '')),
    { initialValue: this.route.snapshot.queryParamMap.get('q') ?? '' },
  );

  readonly menuOpen = signal(false);
  readonly searchQuery = signal('');

  constructor() {
    effect(() => {
      this.searchQuery.set(this.routeQuery());
    });
  }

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
  }

  @HostListener('document:keydown.escape')
  closeMenuOnEscape() {
    this.closeMenu();
  }
}
