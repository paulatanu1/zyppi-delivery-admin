import { Injectable, inject } from '@angular/core';
import {
  QueryConstraint,
  QueryDocumentSnapshot,
  Timestamp,
  collection,
  doc,
  documentId,
  getCountFromServer,
  getDoc,
  getDocs,
  limit,
  onSnapshot,
  orderBy,
  query,
  startAfter,
  where,
} from 'firebase/firestore';
import { getDownloadURL, ref, uploadBytes } from 'firebase/storage';
import { Callables } from '../../core/firebase/callable';
import { FIRESTORE, STORAGE } from '../../core/firebase/firebase';
import { Live, liveQuery } from '../../core/firebase/live';
import { compressImage } from '../../shared/util/image';
import {
  Category,
  Product,
  StockRow,
  Store,
  outsideSeller,
  toCategory,
  toProduct,
} from './catalog.models';
import { ProductPage, ProductQueryPlan } from './product-query';

/** Where a product page ends (opaque to pages). */
export type ProductCursor = QueryDocumentSnapshot;

export type ImageFolder = 'products' | 'categories' | 'banners' | 'notifications';

export interface ProductPayload {
  id?: string;
  name: string;
  description: string;
  categoryId: string;
  subcategoryId: string | null;
  imageUrl: string | null;
  isActive: boolean;
  /** Omitted = keep the stored one (also for gtin and details). */
  brand?: string | null;
  variants: {
    id?: string;
    label: string;
    pricePaise: number;
    mrpPaise: number;
    /** GTIN (any EAN / UPC form; the server stores GTIN-14) or null to clear. */
    gtin?: string | null;
  }[];
}

export interface CategoryPayload {
  id?: string;
  name: string;
  parentId: string | null;
  imageUrl: string | null;
  colorHex: string | null;
  borderColorHex: string | null;
}

export interface ImportRow {
  row: number;
  productId?: string | null;
  key?: string | null;
  name?: string | null;
  description?: string | null;
  category?: string | null;
  subcategory?: string | null;
  variant?: string | null;
  pricePaise?: number | null;
  mrpPaise?: number | null;
  imageUrl?: string | null;
  active?: boolean | null;
  /** Purchase price; stored staff-only in productCosts. */
  costPaise?: number | null;
}

export interface ImportResult {
  created: number;
  updated: number;
  failedRows: number;
  /** "Dairy", "Dairy › Milk Powder"… made by this request. */
  createdCategories?: string[];
  results: {
    row: number;
    status: 'created' | 'updated' | 'error';
    productId?: string;
    message?: string;
  }[];
}

export type StockReason = 'restock' | 'count' | 'damage' | 'expired' | 'return' | 'correction';

export interface StockChange {
  storeId: string;
  productId: string;
  variantId: string;
  mode: 'add' | 'set';
  value: number;
}

export interface Movement {
  id: string;
  delta: number;
  before: number;
  after: number;
  /** Staff reasons, plus `order` / `order_cancel` written by orders. */
  reason: StockReason | 'order' | 'order_cancel';
  orderId: string | null;
  note: string | null;
  actorEmail: string | null;
  at: Timestamp | null;
}

/** Catalog reads (live for small collections, paged for products) and writes (callables only). */
@Injectable({ providedIn: 'root' })
export class CatalogApi {
  private readonly db = inject(FIRESTORE);
  private readonly storage = inject(STORAGE);
  private readonly callables = inject(Callables);

  /** Injection context only. */
  watchCategories(): Live<Category[]> {
    return liveQuery(query(collection(this.db, 'categories'), orderBy('sortOrder')), (s) =>
      s.docs.map((d) => toCategory(d.id, d.data())),
    );
  }

  /** Products by id, kept for the session (names for labels and pickers). */
  private readonly known = new Map<string, Product>();

  /**
   * The whole catalogue, read once (no listener). Only where every product
   * is really needed: the bulk-upload checks and the stock count sheet.
   */
  async allProducts(): Promise<Product[]> {
    const s = await getDocs(query(collection(this.db, 'products'), orderBy('name')));
    const list = s.docs.map((d) => toProduct(d.id, d.data()));
    list.forEach((p) => this.known.set(p.id, p));
    return list;
  }

  /**
   * One page of the products list (see product-query.ts). Indexes:
   * status only → (isActive, name); search → keywords, or (isActive,
   * keywords) which exists; category → equality only, no composite.
   */
  async productPage(
    plan: ProductQueryPlan,
    after: ProductCursor | null,
    size: number,
  ): Promise<ProductPage<ProductCursor>> {
    const parts: QueryConstraint[] = plan.equals.map(([f, v]) => where(f, '==', v));
    if (plan.keyword) parts.push(where('keywords', 'array-contains', plan.keyword));
    if (plan.orderByName) parts.push(orderBy('name'));
    if (after) parts.push(startAfter(after));
    parts.push(limit(size));
    const s = await getDocs(query(collection(this.db, 'products'), ...parts));
    const items = s.docs.map((d) => toProduct(d.id, d.data()));
    items.forEach((p) => this.known.set(p.id, p));
    return { items, cursor: s.docs.at(-1) ?? null, more: s.size === size };
  }

  async productById(id: string): Promise<Product | null> {
    const s = await getDoc(doc(this.db, 'products', id));
    if (!s.exists()) return null;
    const p = toProduct(s.id, s.data());
    this.known.set(p.id, p);
    return p;
  }

  /** Products by id (30 per query), from the session cache where known. */
  async productsByIds(ids: Iterable<string>): Promise<Map<string, Product>> {
    const want = [...new Set(ids)].filter(Boolean);
    const missing = want.filter((id) => !this.known.has(id));
    for (let i = 0; i < missing.length; i += 30) {
      const s = await getDocs(
        query(collection(this.db, 'products'), where(documentId(), 'in', missing.slice(i, i + 30))),
      );
      s.docs.forEach((d) => this.known.set(d.id, toProduct(d.id, d.data())));
    }
    return new Map(
      want.filter((id) => this.known.has(id)).map((id) => [id, this.known.get(id)!] as const),
    );
  }

  /** Picker search: up to `n` products whose name or brand has a word starting with `word`. */
  async searchProducts(word: string, n = 20, activeOnly = false): Promise<Product[]> {
    const parts: QueryConstraint[] = [where('keywords', 'array-contains', word), limit(n)];
    if (activeOnly) parts.unshift(where('isActive', '==', true));
    const s = await getDocs(query(collection(this.db, 'products'), ...parts));
    const list = s.docs.map((d) => toProduct(d.id, d.data()));
    list.forEach((p) => this.known.set(p.id, p));
    return list;
  }

  /** Counted on the server (1 read per 1,000 products). */
  async productCounts(): Promise<{ all: number; hidden: number }> {
    const col = collection(this.db, 'products');
    const [all, hidden] = await Promise.all([
      getCountFromServer(col),
      getCountFromServer(query(col, where('isActive', '==', false))),
    ]);
    return { all: all.data().count, hidden: hidden.data().count };
  }

  /** Products in one category (top-level: categoryId; sub: subcategoryId), counted on the server. */
  async categoryCount(id: string, sub: boolean): Promise<number> {
    const s = await getCountFromServer(
      query(collection(this.db, 'products'), where(sub ? 'subcategoryId' : 'categoryId', '==', id)),
    );
    return s.data().count;
  }

  /** After a save or delete, so labels re-read the product. */
  forget(id: string): void {
    this.known.delete(id);
  }

  /** Injection context only. */
  watchStores(): Live<Store[]> {
    return liveQuery(query(collection(this.db, 'stores'), orderBy('name')), (s) =>
      s.docs.map((d) => ({
        id: d.id,
        name: (d.get('name') as string) ?? d.id,
        serviceAreaId: (d.get('serviceAreaId') as string) ?? '',
        isActive: d.get('isActive') === true,
        sellerId: outsideSeller(d.get('sellerId')),
      })),
    );
  }

  /** Live stock of one store; returns the unsubscribe (the page switches stores). */
  listenStock(
    storeId: string,
    next: (rows: StockRow[]) => void,
    fail: (e: Error) => void,
  ): () => void {
    return onSnapshot(
      query(collection(this.db, 'inventory'), where('storeId', '==', storeId)),
      (s) =>
        next(
          s.docs.map((d) => ({
            storeId,
            sellerId: outsideSeller(d.get('sellerId')),
            variantId: (d.get('variantId') as string) ?? '',
            productId: (d.get('productId') as string) ?? '',
            quantity: Number(d.get('quantity')) || 0,
          })),
        ),
      fail,
    );
  }

  async movements(storeId: string, variantId: string): Promise<Movement[]> {
    const snap = await getDocs(
      query(
        collection(this.db, 'inventoryMovements'),
        where('storeId', '==', storeId),
        where('variantId', '==', variantId),
        orderBy('at', 'desc'),
        limit(50),
      ),
    );
    return snap.docs.map((d) => ({
      id: d.id,
      delta: d.get('delta') ?? 0,
      before: d.get('before') ?? 0,
      after: d.get('after') ?? 0,
      reason: d.get('reason'),
      note: d.get('note') ?? null,
      orderId: d.get('orderId') ?? null,
      actorEmail: d.get('actorEmail') ?? null,
      at: d.get('at') instanceof Timestamp ? d.get('at') : null,
    }));
  }

  saveProduct(p: ProductPayload): Promise<{ id: string; created: boolean }> {
    if (p.id) this.forget(p.id);
    return this.callables.call('adminSaveProduct', p);
  }

  saveCategory(c: CategoryPayload): Promise<{ id: string }> {
    return this.callables.call('adminSaveCategory', c);
  }

  deleteProduct(id: string): Promise<unknown> {
    this.forget(id);
    return this.callables.call('adminDeleteProduct', { id });
  }

  deleteCategory(id: string): Promise<unknown> {
    return this.callables.call('adminDeleteCategory', { id });
  }

  reorderCategories(parentId: string | null, ids: string[]): Promise<unknown> {
    return this.callables.call('adminReorderCategories', { parentId, ids });
  }

  importProducts(
    rows: ImportRow[],
    options: { createMissingCategories?: boolean } = {},
  ): Promise<ImportResult> {
    this.known.clear();
    return this.callables.call('adminImportProducts', {
      rows,
      createMissingCategories: options.createMissingCategories === true,
    });
  }

  /** Bulk import: fetches an https photo link server-side (shop CDNs block browsers). */
  async fetchImageFromUrl(url: string): Promise<Blob> {
    const res = await this.callables.call<{ url: string }, { contentType: string; data: string }>(
      'adminImportImage',
      { url },
    );
    const bytes = Uint8Array.from(atob(res.data), (c) => c.charCodeAt(0));
    return new Blob([bytes], { type: res.contentType });
  }

  /** Purchase prices by variant id (from the bulk import); {} when none. */
  async productCosts(productId: string): Promise<Record<string, number>> {
    const snap = await getDoc(doc(this.db, 'productCosts', productId));
    return (snap.get('variants') as Record<string, number> | undefined) ?? {};
  }

  adjustStock(items: StockChange[], reason: StockReason, note = ''): Promise<{ updated: number }> {
    return this.callables.call('adminAdjustStock', { items, reason, note });
  }

  /** Compresses to WebP and uploads under catalog/<folder>/, banners/ or notifications/ (public read). */
  async uploadImage(file: Blob, folder: ImageFolder): Promise<string> {
    const blob = await compressImage(file);
    const dir = folder === 'banners' || folder === 'notifications' ? folder : `catalog/${folder}`;
    const r = ref(this.storage, `${dir}/${crypto.randomUUID()}.webp`);
    await uploadBytes(r, blob, {
      contentType: 'image/webp',
      cacheControl: 'public,max-age=31536000',
    });
    return getDownloadURL(r);
  }
}

export const STOCK_REASONS: { value: StockReason; label: string }[] = [
  { value: 'restock', label: 'Restock (new delivery)' },
  { value: 'count', label: 'Stock count' },
  { value: 'damage', label: 'Damaged' },
  { value: 'expired', label: 'Expired' },
  { value: 'return', label: 'Customer return' },
  { value: 'correction', label: 'Correction' },
];
