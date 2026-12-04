import {
  Component,
  computed,
  effect,
  ElementRef,
  HostListener,
  inject,
  OnDestroy,
  OnInit,
  signal,
  viewChild,
} from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, NavigationEnd, Router, RouterLink, RouterLinkActive } from '@angular/router';
import { filter, map } from 'rxjs';
import { ThemeService } from '../../theme.service/theme.service';
import { StoreService } from '../../store.service';
import { AuthService } from '../../auth.service';
import { StoreConfigService } from '../../store-config.service';

@Component({
  imports: [RouterLink, RouterLinkActive],
  selector: 'app-header',
  templateUrl: './header.html',
  styleUrl: './header.css',
  host: {
    '[class.is-home-overlay]': 'isHomeRoute()',
  },
})
export class Header implements OnInit, OnDestroy {
  readonly auth = inject(AuthService);
  readonly storeConfig = inject(StoreConfigService);
  readonly themeService = inject(ThemeService);
  readonly store = inject(StoreService);
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);
  private readonly hostEl = inject(ElementRef<HTMLElement>);

  private readonly searchInputRef = viewChild<ElementRef<HTMLInputElement>>('headerSearchInput');
  private readonly adminTriggerRef = viewChild<ElementRef<HTMLButtonElement>>('adminTriggerBtn');

  private readonly routeQuery = toSignal(
    this.route.queryParamMap.pipe(map((params) => params.get('q') ?? '')),
    { initialValue: this.route.snapshot.queryParamMap.get('q') ?? '' },
  );

  private readonly currentUrl = toSignal(
    this.router.events.pipe(
      filter((e): e is NavigationEnd => e instanceof NavigationEnd),
      map((e) => e.urlAfterRedirects),
    ),
    { initialValue: this.router.url },
  );

  readonly menuOpen = signal(false);
  readonly adminMenuOpen = signal(false);
  readonly searchOpen = signal(false);
  readonly searchQuery = signal('');
  readonly isScrolled = signal(false);

  readonly isHomeRoute = computed(() => {
    const pathname = this.currentUrl().split(/[?#]/)[0] || '/';
    return pathname === '/' || pathname === '/home';
  });

  readonly isHeroTransparent = computed(() => this.isHomeRoute() && !this.isScrolled());
  readonly isAdminRoute = computed(() => this.currentUrl().startsWith('/admin'));

  private readonly handleWindowScroll = () => {
    if (typeof window === 'undefined') return;
    this.isScrolled.set(window.scrollY > 24);
  };

  constructor() {
    effect(() => {
      const q = this.routeQuery();
      this.searchQuery.set(q);
      if (q.trim()) {
        this.searchOpen.set(true);
      }
    });

    effect(() => {
      // Re-evaluate scroll state whenever the active route changes.
      this.currentUrl();
      this.handleWindowScroll();
      if (typeof window !== 'undefined' && typeof window.requestAnimationFrame === 'function') {
        window.requestAnimationFrame(() => this.handleWindowScroll());
      }
    });
  }

  ngOnInit() {
    if (typeof window !== 'undefined') {
      this.handleWindowScroll();
      window.addEventListener('scroll', this.handleWindowScroll, { passive: true });
    }
  }

  ngOnDestroy() {
    if (typeof window !== 'undefined') {
      window.removeEventListener('scroll', this.handleWindowScroll);
    }
  }

  toggleMenu() {
    this.adminMenuOpen.set(false);
    this.menuOpen.update((open) => !open);
  }

  closeMenu() {
    this.menuOpen.set(false);
  }

  toggleAdminMenu(event: Event) {
    event.stopPropagation();
    this.adminMenuOpen.update((open) => !open);
  }

  closeAdminMenu() {
    this.adminMenuOpen.set(false);
  }

  openSearch(event: Event) {
    event.stopPropagation();
    this.adminMenuOpen.set(false);
    this.searchOpen.set(true);
    queueMicrotask(() => this.searchInputRef()?.nativeElement.focus());
  }

  onSearchFocusOut(event: FocusEvent) {
    if (this.searchQuery().trim()) return;
    const next = event.relatedTarget as Node | null;
    const shell = this.hostEl.nativeElement.querySelector('.header-search-shell');
    if (!next || !shell?.contains(next)) {
      this.searchOpen.set(false);
    }
  }

  onAdminFocusOut(event: FocusEvent) {
    const next = event.relatedTarget as Node | null;
    const dropdown = this.hostEl.nativeElement.querySelector('.admin-dropdown');
    if (next && !dropdown?.contains(next)) {
      this.adminMenuOpen.set(false);
    }
  }

  clearAndCloseSearch() {
    const hadQuery = this.searchQuery().trim().length > 0 || this.routeQuery().trim().length > 0;
    this.searchQuery.set('');
    this.searchOpen.set(false);
    if (hadQuery && this.currentUrl().startsWith('/products')) {
      void this.router.navigate(['/products'], { queryParams: {} });
    }
  }

  async submitSearch(event: Event) {
    event.preventDefault();
    const query = this.searchQuery().trim();
    this.closeMenu();
    this.closeAdminMenu();
    if (!query) {
      this.searchOpen.set(false);
    }
    await this.router.navigate(['/products'], {
      queryParams: query ? { q: query } : {},
    });
  }

  @HostListener('document:click', ['$event'])
  onDocumentClick(event: MouseEvent) {
    const target = event.target as Node | null;
    if (!target) return;
    const root = this.hostEl.nativeElement;
    if (this.adminMenuOpen()) {
      const dropdown = root.querySelector('.admin-dropdown');
      if (!dropdown?.contains(target)) {
        this.adminMenuOpen.set(false);
      }
    }
    if (this.searchOpen() && !this.searchQuery().trim()) {
      const searchShell = root.querySelector('.header-search-shell');
      if (!searchShell?.contains(target)) {
        this.searchOpen.set(false);
      }
    }
  }

  @HostListener('document:keydown.escape')
  closeOverlaysOnEscape() {
    if (this.adminMenuOpen()) {
      this.adminMenuOpen.set(false);
      this.adminTriggerRef()?.nativeElement.focus();
    }
    if (this.searchOpen() && !this.searchQuery().trim()) {
      this.searchOpen.set(false);
    }
    this.closeMenu();
  }
}
