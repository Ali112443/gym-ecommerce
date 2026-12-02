import { Component, computed, inject } from '@angular/core';
import { RouterLink } from '@angular/router';
import { AuthService } from '../../auth.service';
import { ProductService } from '../../product.service';
import { StoreConfigService } from '../../store-config.service';

const BADGE_LABELS: Record<string, string> = {
  cash_on_delivery: 'Cash on Delivery',
  instapay: 'InstaPay',
  vodafone_cash: 'Vodafone Cash',
};

const ASSURANCE_METHOD_LABELS: Record<string, string> = {
  cash_on_delivery: 'Cash on delivery',
  instapay: 'InstaPay accepted',
  vodafone_cash: 'Vodafone Cash accepted',
};

@Component({
  selector: 'app-footer',
  imports: [RouterLink],
  templateUrl: './footer.html',
  styleUrl: './footer.css',
})
export class Footer {
  readonly storeConfig = inject(StoreConfigService);
  readonly productService = inject(ProductService);
  readonly auth = inject(AuthService);
  readonly currentYear = new Date().getFullYear();

  readonly contactEmail = computed(() => (this.storeConfig.config()?.contact_email ?? '').trim());

  readonly categories = computed(() => this.productService.categories().slice(0, 5));

  readonly paymentLabels = computed(() =>
    (this.storeConfig.config()?.payment_methods ?? []).map((m) => BADGE_LABELS[m] ?? m),
  );

  readonly assuranceItems = computed(() => {
    const cfg = this.storeConfig.config();
    const items: string[] = [];

    if (cfg?.payment_methods?.length) {
      for (const method of cfg.payment_methods) {
        items.push(ASSURANCE_METHOD_LABELS[method] ?? method);
      }
    }

    const threshold = cfg?.free_shipping_threshold;
    if (threshold != null && Number(threshold) > 0) {
      const currency = (cfg?.currency_code ?? '').trim();
      const formatted = Number(threshold).toLocaleString('en-US');
      items.push(`Free shipping over ${currency ? currency + ' ' : ''}${formatted}`);
    }

    const activeAreas = this.storeConfig.areas().filter((area) => area.active);
    if (activeAreas.length > 0) {
      items.push(
        `Area-based delivery (${activeAreas.length} ${activeAreas.length === 1 ? 'area' : 'areas'})`,
      );
    }

    return items;
  });
}
