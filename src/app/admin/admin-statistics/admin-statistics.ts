import { Component, computed, inject, OnInit, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { SupabaseService } from '../../supabase.service';
import { StoreConfigService } from '../../store-config.service';
import {
  computeDelta,
  computeStatisticsRange,
  formatCairoDateInput,
  getCairoDateParts,
  type StatisticsPreset,
} from './statistics-helpers.mjs';

export interface StatisticsDailyPoint {
  day: string;
  revenue: number;
  order_count: number;
}

export interface StatisticsTopProduct {
  product_id: number;
  name: string;
  units: number;
  revenue: number;
}

export interface StatisticsPeriodBlock {
  revenue: number;
  delivered_revenue: number;
  order_count: number;
  avg_order_value: number;
  units_sold: number;
  discount_total: number;
  cancelled_count: number;
  orders_by_status: Record<string, number>;
  top_products: StatisticsTopProduct[];
  daily_series: StatisticsDailyPoint[];
}

export interface LowStockVariantItem {
  id: number;
  product_id: number;
  product_name: string;
  size: string;
  color: string;
  stock: number;
  threshold?: number;
}

export interface AdminStatisticsResponse {
  range: {
    from: string;
    to: string;
    previous_from: string;
    previous_to: string;
    timezone: string;
  };
  current: StatisticsPeriodBlock;
  previous: StatisticsPeriodBlock;
  low_stock: LowStockVariantItem[];
}

interface KpiCardView {
  key: string;
  label: string;
  currentFormatted: string;
  previousFormatted: string;
  diffFormatted: string;
  pctFormatted: string;
  tone: 'positive' | 'negative' | 'neutral';
}

interface ChartBarPair {
  index: number;
  day: string;
  prevDay: string;
  currentRevenue: number;
  previousRevenue: number;
  currentOrders: number;
  previousOrders: number;
  currentHeightPct: number;
  previousHeightPct: number;
}

const STATUS_KEYS = ['Processing', 'Shipped', 'Delivered', 'Cancelled'] as const;

@Component({
  selector: 'app-admin-statistics',
  imports: [RouterLink],
  templateUrl: './admin-statistics.html',
  styleUrl: './admin-statistics.css',
})
export class AdminStatistics implements OnInit {
  private readonly supabase = inject(SupabaseService).client;
  readonly storeConfig = inject(StoreConfigService);

  readonly preset = signal<StatisticsPreset>('this_month');
  readonly customFrom = signal('');
  readonly customTo = signal('');
  readonly loading = signal(false);
  readonly error = signal('');
  readonly stats = signal<AdminStatisticsResponse | null>(null);

  readonly presets: { value: StatisticsPreset; label: string }[] = [
    { value: 'this_month', label: 'This month' },
    { value: 'last_month', label: 'Last month' },
    { value: 'last_7_days', label: 'Last 7 days' },
    { value: 'last_30_days', label: 'Last 30 days' },
    { value: 'custom', label: 'Custom range' },
  ];

  private readonly numberFmt = new Intl.NumberFormat('en-US', {
    minimumFractionDigits: 0,
    maximumFractionDigits: 2,
  });

  async ngOnInit() {
    const today = getCairoDateParts(new Date());
    const firstOfMonth = { year: today.year, month: today.month, day: 1 };
    this.customFrom.set(formatCairoDateInput(firstOfMonth));
    this.customTo.set(formatCairoDateInput(today));
    await this.storeConfig.load();
    await this.loadStatistics();
  }

  selectPreset(next: StatisticsPreset) {
    this.preset.set(next);
    if (next !== 'custom') {
      void this.loadStatistics();
    }
  }

  applyCustomRange() {
    if (this.preset() !== 'custom') this.preset.set('custom');
    void this.loadStatistics();
  }

  async loadStatistics() {
    const range = computeStatisticsRange(this.preset(), new Date(), this.customFrom(), this.customTo());
    if (!range) {
      this.error.set('Select a valid start and end date (start must not be after end).');
      return;
    }
    const spanDays = (new Date(range.to).getTime() - new Date(range.from).getTime()) / 86_400_000;
    if (spanDays > 366) {
      this.error.set('Date range cannot exceed 366 days.');
      return;
    }

    this.loading.set(true);
    this.error.set('');
    try {
      const { data, error } = await this.supabase.rpc('spider_admin_statistics', {
        p_from: range.from,
        p_to: range.to,
      });
      if (error) throw new Error(error.message);
      if (!data || typeof data !== 'object') throw new Error('Invalid statistics payload');
      this.stats.set(data as AdminStatisticsResponse);
    } catch (err) {
      this.error.set(err instanceof Error ? err.message : 'Could not load statistics');
    } finally {
      this.loading.set(false);
    }
  }

  formatMoney(value: number | null | undefined): string {
    const cur = this.storeConfig.currencyCode() || 'EGP';
    return `${cur} ${this.numberFmt.format(Number(value ?? 0))}`;
  }

  formatCount(value: number | null | undefined): string {
    return this.numberFmt.format(Number(value ?? 0));
  }

  private buildCard(
    key: string,
    label: string,
    currentVal: number,
    previousVal: number,
    isMoney: boolean,
    invertTone = false,
  ): KpiCardView {
    const { diff, pct } = computeDelta(currentVal, previousVal);
    const fmt = (n: number) => (isMoney ? this.formatMoney(n) : this.formatCount(n));
    const sign = diff > 0 ? '+' : diff < 0 ? '-' : '';
    const diffFormatted = diff === 0 ? (isMoney ? this.formatMoney(0) : '0') : `${sign}${fmt(Math.abs(diff))}`;
    const pctFormatted = pct === null ? '—' : `${pct > 0 ? '+' : ''}${pct.toFixed(1)}%`;

    let tone: 'positive' | 'negative' | 'neutral' = 'neutral';
    if (diff > 0) tone = invertTone ? 'negative' : 'positive';
    else if (diff < 0) tone = invertTone ? 'positive' : 'negative';

    return {
      key,
      label,
      currentFormatted: fmt(currentVal),
      previousFormatted: fmt(previousVal),
      diffFormatted,
      pctFormatted,
      tone,
    };
  }

  readonly kpiCards = computed<KpiCardView[]>(() => {
    const s = this.stats();
    if (!s) return [];
    const cur = s.current;
    const prev = s.previous;
    return [
      this.buildCard('revenue', 'Revenue (excl. cancelled)', Number(cur.revenue), Number(prev.revenue), true),
      this.buildCard('delivered_revenue', 'Delivered revenue', Number(cur.delivered_revenue), Number(prev.delivered_revenue), true),
      this.buildCard('order_count', 'Total orders', Number(cur.order_count), Number(prev.order_count), false),
      this.buildCard('avg_order_value', 'Avg order value', Number(cur.avg_order_value), Number(prev.avg_order_value), true),
      this.buildCard('units_sold', 'Units sold', Number(cur.units_sold), Number(prev.units_sold), false),
      this.buildCard('discount_total', 'Discounts granted', Number(cur.discount_total), Number(prev.discount_total), true),
      this.buildCard('cancelled_count', 'Cancelled orders', Number(cur.cancelled_count), Number(prev.cancelled_count), false, true),
    ];
  });

  readonly chartMaxRevenue = computed(() => {
    const s = this.stats();
    if (!s) return 0;
    const curMax = Math.max(0, ...(s.current.daily_series ?? []).map((d) => Number(d.revenue ?? 0)));
    const prevMax = Math.max(0, ...(s.previous.daily_series ?? []).map((d) => Number(d.revenue ?? 0)));
    return Math.max(curMax, prevMax);
  });

  readonly chartBars = computed<ChartBarPair[]>(() => {
    const s = this.stats();
    if (!s) return [];
    const curSeries = s.current.daily_series ?? [];
    const prevSeries = s.previous.daily_series ?? [];
    const maxRev = Math.max(1, this.chartMaxRevenue());

    return curSeries.map((point, index) => {
      const prev = prevSeries[index];
      const currentRevenue = Number(point.revenue ?? 0);
      const previousRevenue = Number(prev?.revenue ?? 0);
      return {
        index,
        day: point.day,
        prevDay: prev?.day ?? '—',
        currentRevenue,
        previousRevenue,
        currentOrders: Number(point.order_count ?? 0),
        previousOrders: Number(prev?.order_count ?? 0),
        currentHeightPct: Number(((currentRevenue / maxRev) * 100).toFixed(2)),
        previousHeightPct: Number(((previousRevenue / maxRev) * 100).toFixed(2)),
      };
    });
  });

  readonly statusRows = computed(() => {
    const s = this.stats();
    if (!s) return [];
    const total = Math.max(1, Number(s.current.order_count ?? 0));
    return STATUS_KEYS.map((status) => {
      const current = Number(s.current.orders_by_status?.[status] ?? 0);
      const previous = Number(s.previous.orders_by_status?.[status] ?? 0);
      const sharePct = s.current.order_count > 0 ? Number(((current / total) * 100).toFixed(1)) : 0;
      return { status, current, previous, sharePct };
    });
  });
}
