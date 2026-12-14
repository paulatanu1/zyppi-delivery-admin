import { Signal, computed, signal } from '@angular/core';
import { Product } from './catalog.models';
import { searchWords } from './product-query';

/** What the picker needs from CatalogApi (faked in specs). */
export interface ProductLookup {
  searchProducts(word: string, n?: number, activeOnly?: boolean): Promise<Product[]>;
  productsByIds(ids: Iterable<string>): Promise<Map<string, Product>>;
}

export interface PickerOption {
  label: string;
  value: string;
}

/**
 * A product picker fed by server keyword search (nzServerSearch) instead of
 * the whole catalogue, plus names for ids already chosen (banner links,
 * notification links). Up to 20 hits per search.
 */
export class ProductPicker {
  private readonly hits = signal<Product[]>([]);
  private readonly known = signal(new Map<string, Product>());
  private readonly looked = new Set<string>();
  private timer: ReturnType<typeof setTimeout> | undefined;
  private run = 0;
  readonly searching = signal(false);

  /** Search hits first, then chosen ids not among them. */
  readonly options: Signal<PickerOption[]>;

  constructor(
    private readonly api: ProductLookup,
    selected: Signal<string[]>,
    private readonly opts: { activeOnly?: boolean; markHidden?: boolean; delayMs?: number } = {},
  ) {
    this.options = computed(() => {
      const hits = this.hits();
      const known = this.known();
      const seen = new Set(hits.map((p) => p.id));
      const chosen = selected()
        .filter((id) => !seen.has(id) && known.has(id))
        .map((id) => known.get(id)!);
      return [...hits, ...chosen].map((p) => ({ label: this.labelOf(p), value: p.id }));
    });
  }

  private labelOf(p: Product): string {
    return this.opts.markHidden && !p.isActive ? `${p.name} (hidden)` : p.name;
  }

  /** Name for a chosen id: undefined while unknown, null when it doesn't exist. */
  label(id: string | null): string | null | undefined {
    if (!id) return null;
    const p = this.known().get(id);
    if (p) return this.labelOf(p);
    return this.looked.has(id) ? null : undefined;
  }

  /** Loads names for ids not seen yet (30 per read). */
  async ensure(ids: (string | null | undefined)[]): Promise<void> {
    const want = ids.filter((id): id is string => !!id && !this.looked.has(id));
    if (!want.length) return;
    want.forEach((id) => this.looked.add(id));
    try {
      const found = await this.api.productsByIds(want);
      this.known.update((m) => new Map([...m, ...found]));
    } catch {
      want.forEach((id) => this.looked.delete(id));
    }
  }

  /** nzOnSearch: waits for a pause in typing, then asks the server. */
  search(text: string): void {
    clearTimeout(this.timer);
    const words = searchWords(text);
    const word = words.filter((w) => w.length >= 2).sort((a, b) => b.length - a.length)[0];
    const mine = ++this.run;
    if (!word) {
      this.hits.set([]);
      this.searching.set(false);
      return;
    }
    this.searching.set(true);
    this.timer = setTimeout(async () => {
      try {
        const list = await this.api.searchProducts(word.slice(0, 30), 20, this.opts.activeOnly);
        if (mine !== this.run) return;
        const matching = list.filter((p) => {
          const own = searchWords(`${p.name} ${p.brand ?? ''}`);
          return words.every((w) => own.some((o) => o.startsWith(w)));
        });
        this.hits.set(matching);
        this.known.update((m) => new Map([...m, ...matching.map((p) => [p.id, p] as const)]));
      } catch {
        if (mine === this.run) this.hits.set([]);
      } finally {
        if (mine === this.run) this.searching.set(false);
      }
    }, this.opts.delayMs ?? 250);
  }

  dispose(): void {
    clearTimeout(this.timer);
    this.run++;
  }
}
