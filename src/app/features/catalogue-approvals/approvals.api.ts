import { Injectable, inject } from '@angular/core';
import {
  Timestamp,
  collection,
  documentId,
  getDocs,
  limit,
  orderBy,
  query,
  where,
} from 'firebase/firestore';
import { Callables } from '../../core/firebase/callable';
import { FIRESTORE } from '../../core/firebase/firebase';
import { Live, liveQuery } from '../../core/firebase/live';
import { Product, toProduct } from '../catalog/catalog.models';

/**
 * Seller screen review, "Catalogue approvals" (approved 2026-12-23): a
 * seller's own new product is live at once with products/{id}.review
 * "pending"; a suggested sub-category waits in categoryRequests. Server:
 * functions/src/marketplace/product_requests.ts.
 */

/** Most rows a queue shows at once; older ones appear as these are done. */
export const QUEUE_SIZE = 100;
/** Rows in the Done tab (read once, newest first). */
export const DONE_SIZE = 40;

export type Review = 'pending' | 'checked' | 'taken_down';

export interface SellerProduct extends Product {
  review: Review;
  reviewNote: string | null;
  sellerId: string;
  sellerName: string;
  createdAt: Timestamp | null;
  reviewedAt: Timestamp | null;
}

export interface CategoryRequest {
  id: string;
  name: string;
  parentId: string;
  sellerId: string;
  sellerName: string;
  productId: string | null;
  status: 'pending' | 'approved' | 'rejected';
  subcategoryId: string | null;
  reviewNote: string | null;
  at: Timestamp | null;
}

const ts = (v: unknown): Timestamp | null => (v instanceof Timestamp ? v : null);
const str = (v: unknown): string => (typeof v === 'string' ? v : '');

export function toSellerProduct(id: string, d: Record<string, unknown>): SellerProduct {
  const review = d['review'];
  return {
    ...toProduct(id, d),
    review: review === 'checked' || review === 'taken_down' ? review : 'pending',
    reviewNote: str(d['reviewNote']) || null,
    sellerId: str(d['createdBySeller']),
    sellerName: str(d['createdBySellerName']),
    createdAt: ts(d['createdAt']),
    reviewedAt: ts(d['reviewedAt']),
  };
}

export function toCategoryRequest(id: string, d: Record<string, unknown>): CategoryRequest {
  const status = d['status'];
  return {
    id,
    name: str(d['name']),
    parentId: str(d['parentId']),
    sellerId: str(d['sellerId']),
    sellerName: str(d['sellerName']),
    productId: str(d['productId']) || null,
    status: status === 'approved' || status === 'rejected' ? status : 'pending',
    subcategoryId: str(d['subcategoryId']) || null,
    reviewNote: str(d['reviewNote']) || null,
    at: ts(d['at']),
  };
}

/** Requests for the same new sub-category (same parent, same name in any case). */
export interface SubcategoryGroup {
  key: string;
  name: string;
  parentId: string;
  requests: CategoryRequest[];
  sellers: string[];
  /** The oldest request: how long it has waited. */
  at: Timestamp | null;
}

export function groupCategoryRequests(list: CategoryRequest[]): SubcategoryGroup[] {
  const groups = new Map<string, SubcategoryGroup>();
  for (const r of list) {
    const key = `${r.parentId}/${r.name.trim().toLowerCase()}`;
    const g = groups.get(key) ?? {
      key,
      name: r.name.trim(),
      parentId: r.parentId,
      requests: [],
      sellers: [],
      at: r.at,
    };
    g.requests.push(r);
    if (r.sellerName && !g.sellers.includes(r.sellerName)) g.sellers.push(r.sellerName);
    if (r.at && (!g.at || r.at.toMillis() < g.at.toMillis())) g.at = r.at;
    groups.set(key, g);
  }
  return [...groups.values()].sort((a, b) => (a.at?.toMillis() ?? 0) - (b.at?.toMillis() ?? 0));
}

/**
 * Existing sub-categories under the same parent whose name shares a word
 * (4+ letters, simple plural ignored) with [name]: "Merge if it's the same thing".
 */
export function similarNames(name: string, existing: string[]): string[] {
  const words = (s: string) =>
    new Set(
      s
        .toLowerCase()
        .split(/[^\p{L}\p{M}\p{N}]+/u)
        .filter((w) => w.length >= 4)
        .map((w) => w.replace(/s$/, '')),
    );
  const mine = words(name);
  if (!mine.size) return [];
  return existing.filter((e) => [...words(e)].some((w) => mine.has(w)));
}

/** "2 h", "3 d": how long something has waited. */
export function waited(at: Timestamp | null, now = Date.now()): string {
  if (!at) return '—';
  const mins = Math.max(0, Math.round((now - at.toMillis()) / 60000));
  if (mins < 60) return `${mins} min`;
  const hours = Math.round(mins / 60);
  return hours < 24 ? `${hours} h` : `${Math.round(hours / 24)} d`;
}

@Injectable({ providedIn: 'root' })
export class ApprovalsApi {
  private readonly db = inject(FIRESTORE);
  private readonly callables = inject(Callables);

  /** Injection context only. Newest first. Index (review, createdAt desc). */
  watchProductsToCheck(): Live<SellerProduct[]> {
    return liveQuery(
      query(
        collection(this.db, 'products'),
        where('review', '==', 'pending'),
        orderBy('createdAt', 'desc'),
        limit(QUEUE_SIZE),
      ),
      (s) => s.docs.map((d) => toSellerProduct(d.id, d.data())),
    );
  }

  /** Injection context only. Index (status, at). */
  watchCategoryRequests(): Live<CategoryRequest[]> {
    return liveQuery(
      query(
        collection(this.db, 'categoryRequests'),
        where('status', '==', 'pending'),
        orderBy('at', 'desc'),
        limit(QUEUE_SIZE),
      ),
      (s) => s.docs.map((d) => toCategoryRequest(d.id, d.data())),
    );
  }

  /** The Done tab, read once (no listener). */
  async done(): Promise<{ products: SellerProduct[]; subcategories: CategoryRequest[] }> {
    const [p, c] = await Promise.all([
      getDocs(
        query(
          collection(this.db, 'products'),
          where('review', 'in', ['checked', 'taken_down']),
          orderBy('createdAt', 'desc'),
          limit(DONE_SIZE),
        ),
      ),
      getDocs(
        query(
          collection(this.db, 'categoryRequests'),
          where('status', 'in', ['approved', 'rejected']),
          orderBy('at', 'desc'),
          limit(DONE_SIZE),
        ),
      ),
    ]);
    return {
      products: p.docs.map((d) => toSellerProduct(d.id, d.data())),
      subcategories: c.docs.map((d) => toCategoryRequest(d.id, d.data())),
    };
  }

  /** Up to 30 products by id (the ones waiting to move into a sub-category). */
  async productsById(ids: string[]): Promise<Product[]> {
    const unique = [...new Set(ids)].slice(0, 30);
    if (!unique.length) return [];
    const s = await getDocs(
      query(collection(this.db, 'products'), where(documentId(), 'in', unique)),
    );
    return s.docs.map((d) => toProduct(d.id, d.data()));
  }

  markChecked(productId: string) {
    return this.callables.call<{ productId: string }, { ok: boolean }>('adminMarkProductChecked', {
      productId,
    });
  }

  takeDown(productId: string, reason: string) {
    return this.callables.call<{ productId: string; reason: string }, { switchedOff: number }>(
      'adminTakeDownSellerProduct',
      { productId, reason },
    );
  }

  /** Approve under [name] (a new name, or an existing sub-category's to merge), or reject. */
  resolveCategoryRequest(
    requestId: string,
    action: 'approve' | 'reject',
    opts: { name?: string; reason?: string } = {},
  ) {
    return this.callables.call<Record<string, unknown>, { subcategoryId: string | null }>(
      'adminResolveCategoryRequest',
      { requestId, action, ...opts },
    );
  }
}
