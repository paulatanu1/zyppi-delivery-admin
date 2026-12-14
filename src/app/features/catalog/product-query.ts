import { Signal, computed, signal } from '@angular/core';
import { LoadStatus, friendlyFirestoreError } from '../../core/firebase/live';
import { Product } from './catalog.models';

/**
 * Server-side paging and keyword search for the products list (Batch 7,
 * D6): pages of 50 instead of a live listener on the whole collection.
 * Pure logic here; CatalogApi turns a plan into a Firestore query.
 */

export const PRODUCT_PAGE_SIZE = 50;

export type ProductStatusFilter = 'all' | 'active' | 'hidden';

export interface ProductFilter {
  search: string;
  /** A top-level category or a sub-category id. */
  categoryId: string | null;
  /** True when categoryId is a sub-category (matched on subcategoryId). */
  categoryIsSub: boolean;
  status: ProductStatusFilter;
}

export const NO_PRODUCT_FILTER: ProductFilter = {
  search: '',
  categoryId: null,
  categoryIsSub: false,
  status: 'all',
};

export type ProductEqField = 'isActive' | 'categoryId' | 'subcategoryId';

export interface ProductQueryPlan {
  /** browse = whole list (optionally filtered); search = keyword lookup. */
  mode: 'browse' | 'search';
  /** Equality filters sent to Firestore. */
  equals: [ProductEqField, string | boolean][];
  /** `keywords array-contains` value (search mode). */
  keyword: string | null;
  /**
   * orderBy('name') on the server. Only without a category filter: with one,
   * the equality-only query needs no composite index and the page is sorted
   * here instead.
   */
  orderByName: boolean;
  /** Every typed word; a hit must match them all (search mode, client side). */
  words: string[];
  /** The raw text, tried once as a product id (search mode). */
  idGuess: string | null;
  /** Search text too short to look up (under 2 letters). */
  tooShort: boolean;
}

/** Lower-cased words, punctuation as spaces: the same split as zyppi-APP shared/keywords.ts. */
export function searchWords(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .split(/\s+/)
    .filter(Boolean);
}

/**
 * Text that looks like a pasted product id (UUIDs; older ids have digits),
 * so plain words don't cost an extra read.
 */
export function idLike(text: string): string | null {
  const t = text.trim();
  return t.length >= 8 && t.length <= 200 && !/[\s/]/.test(t) && /[\d-]/.test(t) ? t : null;
}

export function productQueryPlan(f: ProductFilter): ProductQueryPlan {
  const words = searchWords(f.search);
  // The server stores prefixes (2–30 chars) of the name and of each word;
  // the longest typed word narrows the most.
  const longest = words.filter((w) => w.length >= 2).sort((a, b) => b.length - a.length)[0];
  const status: [ProductEqField, boolean][] =
    f.status === 'all' ? [] : [['isActive', f.status === 'active']];
  if (longest) {
    return {
      mode: 'search',
      // (isActive, keywords CONTAINS) is an existing index; category is
      // checked here so no new index is needed.
      equals: status,
      keyword: longest.slice(0, 30),
      orderByName: false,
      words,
      idGuess: idLike(f.search),
      tooShort: false,
    };
  }
  const equals: [ProductEqField, string | boolean][] = [...status];
  if (f.categoryId) equals.push([f.categoryIsSub ? 'subcategoryId' : 'categoryId', f.categoryId]);
  return {
    mode: 'browse',
    equals,
    keyword: null,
    orderByName: !f.categoryId,
    words: [],
    idGuess: null,
    tooShort: words.length > 0,
  };
}

/** Client-side check of a server hit against the parts the query didn't cover. */
export function matchesPlan(p: Product, f: ProductFilter, plan: ProductQueryPlan): boolean {
  if (f.status !== 'all' && p.isActive !== (f.status === 'active')) return false;
  if (plan.mode === 'browse') return true;
  if (f.categoryId && p.categoryId !== f.categoryId && p.subcategoryId !== f.categoryId) {
    return false;
  }
  if (p.id === plan.idGuess) return true;
  const own = searchWords(`${p.name} ${p.brand ?? ''}`);
  return plan.words.every((w) => own.some((o) => o.startsWith(w)));
}

/** Appends a page, keeping the first copy of any product already shown. */
export function mergeProducts(shown: Product[], page: Product[]): Product[] {
  const seen = new Set(shown.map((p) => p.id));
  return [...shown, ...page.filter((p) => !seen.has(p.id) && seen.add(p.id))];
}

export const byName = (a: Product, b: Product) => a.name.localeCompare(b.name);

/** One page from the server; `cursor` is opaque (a Firestore snapshot). */
export interface ProductPage<C = unknown> {
  items: Product[];
  cursor: C | null;
  more: boolean;
}

export type FetchProductPage<C = unknown> = (
  plan: ProductQueryPlan,
  after: C | null,
  size: number,
) => Promise<ProductPage<C>>;

/**
 * Paged product list state: first page on reset(), more on loadMore().
 * Responses for an older filter are dropped.
 */
export class ProductPager<C = unknown> {
  private readonly _items = signal<Product[]>([]);
  private readonly _status = signal<LoadStatus>('loading');
  private readonly _error = signal<string | null>(null);
  private readonly _more = signal(false);
  private readonly _loadingMore = signal(false);
  private filter: ProductFilter = NO_PRODUCT_FILTER;
  private plan = productQueryPlan(NO_PRODUCT_FILTER);
  private cursor: C | null = null;
  private run = 0;

  readonly items: Signal<Product[]> = this._items.asReadonly();
  readonly status: Signal<LoadStatus> = this._status.asReadonly();
  readonly error: Signal<string | null> = this._error.asReadonly();
  readonly more: Signal<boolean> = this._more.asReadonly();
  readonly loadingMore: Signal<boolean> = this._loadingMore.asReadonly();
  readonly tooShort = signal(false);
  readonly count = computed(() => this._items().length);

  constructor(
    private readonly fetchPage: FetchProductPage<C>,
    private readonly fetchById: (id: string) => Promise<Product | null> = async () => null,
    private readonly size = PRODUCT_PAGE_SIZE,
  ) {}

  /** New filter: clears the list and loads its first page. */
  async reset(filter: ProductFilter): Promise<void> {
    this.filter = filter;
    this.plan = productQueryPlan(filter);
    this.tooShort.set(this.plan.tooShort);
    this.cursor = null;
    this._items.set([]);
    this._more.set(false);
    // A loadMore() still in flight belongs to the old filter: its finally
    // skips the reset (run changed), so clear it here or "Load more" would
    // stay stuck (QA A1).
    this._loadingMore.set(false);
    this._status.set('loading');
    this._error.set(null);
    const mine = ++this.run;
    try {
      const [page, byId] = await Promise.all([
        this.fetchPage(this.plan, null, this.size),
        this.plan.idGuess ? this.fetchById(this.plan.idGuess).catch(() => null) : null,
      ]);
      if (mine !== this.run) return;
      const first = byId ? mergeProducts([byId], page.items) : page.items;
      this.accept(first, page);
      this._status.set('ready');
    } catch (e) {
      if (mine !== this.run) return;
      this._error.set(friendlyFirestoreError(e));
      this._status.set('error');
    }
  }

  /** Same filter again (after an edit, or retry). */
  reload(): Promise<void> {
    return this.reset(this.filter);
  }

  async loadMore(): Promise<void> {
    if (!this._more() || this._loadingMore() || this._status() !== 'ready') return;
    const mine = this.run;
    this._loadingMore.set(true);
    try {
      const page = await this.fetchPage(this.plan, this.cursor, this.size);
      if (mine !== this.run) return;
      this.accept(mergeProducts(this._items(), page.items), page);
    } catch (e) {
      if (mine === this.run) this._error.set(friendlyFirestoreError(e));
    } finally {
      if (mine === this.run) this._loadingMore.set(false);
    }
  }

  private accept(all: Product[], page: ProductPage<C>): void {
    const kept = all.filter((p) => matchesPlan(p, this.filter, this.plan));
    this._items.set(this.plan.orderByName ? kept : [...kept].sort(byName));
    this.cursor = page.cursor;
    this._more.set(page.more);
  }
}
