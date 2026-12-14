import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  computed,
  effect,
  inject,
  signal,
  untracked,
} from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { NzButtonModule } from 'ng-zorro-antd/button';
import { NzIconModule } from 'ng-zorro-antd/icon';
import { NzInputModule } from 'ng-zorro-antd/input';
import { NzSegmentedModule } from 'ng-zorro-antd/segmented';
import { NzSelectModule } from 'ng-zorro-antd/select';
import { NzTableModule } from 'ng-zorro-antd/table';
import { NzTagModule } from 'ng-zorro-antd/tag';
import { LoadStatus, friendlyFirestoreError } from '../../core/firebase/live';
import { RupeesPipe } from '../../shared/pipes/rupees.pipe';
import { WhenPipe } from '../../shared/pipes/when.pipe';
import { PageHeader } from '../../shared/ui/page-header';
import { PageState } from '../../shared/ui/page-state';
import { CatalogApi, ProductCursor } from '../catalog/catalog.api';
import { Category, Product, categoryPath } from '../catalog/catalog.models';
import { ProductFilter, ProductPager, ProductStatusFilter } from '../catalog/product-query';
import { ProductEditor } from './product-editor';

@Component({
  selector: 'z-products-page',
  imports: [
    FormsModule,
    RouterLink,
    NzButtonModule,
    NzIconModule,
    NzInputModule,
    NzSegmentedModule,
    NzSelectModule,
    NzTableModule,
    NzTagModule,
    RupeesPipe,
    WhenPipe,
    PageHeader,
    PageState,
    ProductEditor,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './products-page.html',
  styles: `
    .thumb {
      width: 44px;
      height: 44px;
      border-radius: 10px;
      object-fit: contain;
      background: var(--z-surface-2);
      flex: none;
    }
    .thumb.empty {
      display: grid;
      place-items: center;
      color: var(--z-ink-3);
    }
    tr.row {
      cursor: pointer;
    }
  `,
})
export class ProductsPage {
  private readonly api = inject(CatalogApi);

  readonly categories = this.api.watchCategories();
  /** Pages of 50 from the server (no listener on the whole catalogue). */
  readonly pager = new ProductPager<ProductCursor>(
    (plan, after, size) => this.api.productPage(plan, after, size),
    (id) => this.api.productById(id),
  );
  readonly counts = signal<{ all: number; active: number; hidden: number } | null>(null);
  readonly countsError = signal<string | null>(null);
  readonly status = computed<LoadStatus>(() => {
    const c = this.categories.status();
    if (c !== 'ready') return c;
    if (this.countsError()) return 'error';
    return this.counts() ? 'ready' : 'loading';
  });

  readonly search = signal('');
  readonly categoryFilter = signal<string | null>(null);
  readonly statusFilter = signal<ProductStatusFilter>('all');
  readonly editing = signal<Product | 'new' | null>(null);
  /** The server query's inputs; null until categories load (sub vs top). */
  private readonly filter = computed<ProductFilter | null>(
    () => {
      if (this.categories.status() !== 'ready') return null;
      const categoryId = this.categoryFilter();
      return {
        search: this.search().trim(),
        categoryId,
        categoryIsSub: !!(categoryId && this.catMap().get(categoryId)?.parentId),
        status: this.statusFilter(),
      };
    },
    { equal: (a, b) => JSON.stringify(a) === JSON.stringify(b) },
  );

  readonly catMap = computed(
    () => new Map((this.categories.value() ?? []).map((c) => [c.id, c] as [string, Category])),
  );
  /** Top-level categories plus their sub-categories, for the filter. */
  readonly categoryOptions = computed(() => {
    const cats = this.categories.value() ?? [];
    return cats
      .filter((c) => !c.parentId)
      .flatMap((top) => [
        { label: top.name, value: top.id },
        ...cats
          .filter((c) => c.parentId === top.id)
          .map((s) => ({ label: `${top.name} › ${s.name}`, value: s.id })),
      ]);
  });

  readonly statusOptions = computed(() => {
    const c = this.counts();
    const n = (x: number | undefined) => (x == null ? '' : ` ${x}`);
    return [
      { label: `All${n(c?.all)}`, value: 'all' },
      { label: `In app${n(c?.active)}`, value: 'active' },
      { label: `Hidden${n(c?.hidden)}`, value: 'hidden' },
    ];
  });

  constructor() {
    void this.loadCounts();
    // Re-query when a filter changes; typing waits 300 ms.
    let timer: ReturnType<typeof setTimeout> | undefined;
    let lastSearch: string | null = null;
    effect(() => {
      const filter = this.filter();
      if (!filter) return;
      clearTimeout(timer);
      const typed = lastSearch !== null && filter.search !== lastSearch;
      lastSearch = filter.search;
      const run = () => untracked(() => void this.pager.reset(filter));
      if (typed) timer = setTimeout(run, 300);
      else run();
    });
    inject(DestroyRef).onDestroy(() => clearTimeout(timer));
  }

  private async loadCounts(): Promise<void> {
    this.countsError.set(null);
    try {
      const c = await this.api.productCounts();
      this.counts.set({ all: c.all, active: c.all - c.hidden, hidden: c.hidden });
    } catch (e) {
      this.countsError.set(friendlyFirestoreError(e));
    }
  }

  /** A product was saved or deleted: re-read the rows and counts. */
  onProductChanged(): void {
    void this.pager.reload();
    void this.loadCounts();
  }

  path(p: Product): string {
    return categoryPath(this.catMap(), p.categoryId, p.subcategoryId);
  }

  priceRange(p: Product): [number, number] | null {
    if (!p.variants.length) return null;
    const prices = p.variants.map((v) => v.pricePaise);
    return [Math.min(...prices), Math.max(...prices)];
  }

  retry(): void {
    this.categories.retry();
    void this.loadCounts();
    void this.pager.reload();
  }
}
