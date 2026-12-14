import { Injectable, inject } from '@angular/core';
import {
  QueryDocumentSnapshot,
  Timestamp,
  collection,
  doc,
  documentId,
  getCountFromServer,
  getDocs,
  limit,
  orderBy,
  query,
  startAfter,
  where,
} from 'firebase/firestore';
import { FIRESTORE } from '../../core/firebase/firebase';
import { Live, liveDoc, liveQuery } from '../../core/firebase/live';
import { CatalogApi } from '../catalog/catalog.api';
import { Store, outsideSeller } from '../catalog/catalog.models';
import { Order, toOrder } from '../orders/orders.models';
import { CatalogIndex, RefundLine, StockLine } from './reports.models';
import { DayStats, emptyDay, toDayStats } from './stats.models';

const DAILY = 'stats/daily/days';
const AREAS = 'stats/areas/days';
const OPEN = ['placed', 'packed', 'out_for_delivery'];
/** Stock rows per page of the inventory report. */
export const STOCK_PAGE_SIZE = 300;

/** Where a stock page ends (opaque to the page). */
export type StockCursor = QueryDocumentSnapshot;

export interface StockPage {
  lines: StockLine[];
  cursor: StockCursor | null;
  more: boolean;
}

/** Read-only: the counters are written by the onOrderWritten trigger. */
@Injectable({ providedIn: 'root' })
export class StatsApi {
  private readonly db = inject(FIRESTORE);
  private readonly catalog = inject(CatalogApi);
  /** Read once per session (whole categories + products); see catalogIndex(). */
  private catalogIndexCache: Promise<CatalogIndex> | null = null;

  /** Injection context only. One day's counters, live (empty if no orders yet). */
  watchDay(day: string): Live<DayStats> {
    return liveDoc(doc(this.db, DAILY, day), (s) =>
      s.exists() ? toDayStats(day, s.data()) : emptyDay(day),
    );
  }

  /** Injection context only. Days `from`…`to` (yyyy-mm-dd), live. */
  watchDays(from: string, to: string): Live<DayStats[]> {
    return liveQuery(this.daysQuery(from, to), (s) =>
      s.docs.map((d) => toDayStats(d.id, d.data())),
    );
  }

  async days(from: string, to: string): Promise<DayStats[]> {
    const s = await getDocs(this.daysQuery(from, to));
    return s.docs.map((d) => toDayStats(d.id, d.data()));
  }

  /** Per-area counters for the range (one doc per area per day). */
  async areaDays(from: string, to: string): Promise<DayStats[]> {
    const s = await getDocs(
      query(collection(this.db, AREAS), where('date', '>=', from), where('date', '<=', to)),
    );
    return s.docs.map((d) => toDayStats(d.id, d.data()));
  }

  /** Injection context only. Orders not yet delivered or cancelled (newest first). */
  watchOpenOrders(): Live<Order[]> {
    return liveQuery(
      query(
        collection(this.db, 'orders'),
        where('status', 'in', OPEN),
        orderBy('placedAt', 'desc'),
        limit(200),
      ),
      (s) => s.docs.map((d) => toOrder(d.id, d.data())),
    );
  }

  /** Injection context only. The latest orders, for the live feed. */
  watchLatestOrders(n = 8): Live<Order[]> {
    return liveQuery(
      query(collection(this.db, 'orders'), orderBy('placedAt', 'desc'), limit(n)),
      (s) => s.docs.map((d) => toOrder(d.id, d.data())),
    );
  }

  /** Stock rows below `below` (out of stock included), counted on the server. */
  async lowStockCount(below: number): Promise<number> {
    const s = await getCountFromServer(
      query(collection(this.db, 'inventory'), where('quantity', '<', below)),
    );
    return s.data().count;
  }

  async areaNames(): Promise<Map<string, string>> {
    const s = await getDocs(collection(this.db, 'serviceAreas'));
    return new Map(s.docs.map((d) => [d.id, (d.get('name') as string) ?? d.id]));
  }

  /**
   * Product → top-level category, for category sales. Read once per session
   * (it reads every product); a failed read is tried again next time.
   */
  catalogIndex(): Promise<CatalogIndex> {
    this.catalogIndexCache ??= this.readCatalogIndex().catch((e) => {
      this.catalogIndexCache = null;
      throw e;
    });
    return this.catalogIndexCache;
  }

  private async readCatalogIndex(): Promise<CatalogIndex> {
    const [cats, products] = await Promise.all([
      getDocs(collection(this.db, 'categories')),
      getDocs(collection(this.db, 'products')),
    ]);
    const parent = new Map(
      cats.docs.map((d) => [d.id, (d.get('parentId') as string | null) ?? null]),
    );
    const top = (id: string): string => {
      let cur = id;
      for (let i = 0; i < 5 && parent.get(cur); i++) cur = parent.get(cur)!;
      return cur;
    };
    return {
      categoryNames: new Map(cats.docs.map((d) => [d.id, (d.get('name') as string) ?? d.id])),
      productCategory: new Map(
        products.docs
          .filter((d) => typeof d.get('categoryId') === 'string')
          .map((d) => [d.id, top(d.get('categoryId') as string)]),
      ),
    };
  }

  /** Refunds created in the range (India days), newest first; capped at 1000. */
  async refunds(from: string, to: string): Promise<RefundLine[]> {
    const start = Timestamp.fromMillis(Date.parse(`${from}T00:00:00+05:30`));
    const end = Timestamp.fromMillis(Date.parse(`${to}T00:00:00+05:30`) + 86_400_000);
    const s = await getDocs(
      query(
        collection(this.db, 'refunds'),
        where('createdAt', '>=', start),
        where('createdAt', '<', end),
        orderBy('createdAt', 'desc'),
        limit(1000),
      ),
    );
    return s.docs.map((d) => ({
      createdAt: d.get('createdAt') instanceof Timestamp ? d.get('createdAt').toDate() : null,
      orderId: (d.get('orderId') as string | null) ?? null,
      amountPaise: Number(d.get('amountPaise')) || 0,
      status: (d.get('status') as string) ?? '',
      reason: (d.get('reason') as string) ?? '',
    }));
  }

  /** Stores for the inventory report's picker (a few hundred at most). */
  async stores(): Promise<Store[]> {
    const s = await getDocs(query(collection(this.db, 'stores'), orderBy('name')));
    return s.docs.map((d) => ({
      id: d.id,
      name: (d.get('name') as string) ?? d.id,
      serviceAreaId: (d.get('serviceAreaId') as string) ?? '',
      isActive: d.get('isActive') === true,
      sellerId: outsideSeller(d.get('sellerId')),
    }));
  }

  /**
   * One page of a store's stock rows with their product and variant price.
   * Only the products on the page are read (30 per query, cached for the
   * session), not the whole catalogue.
   */
  async stockPage(
    store: Pick<Store, 'id' | 'name'>,
    after: StockCursor | null,
    size = STOCK_PAGE_SIZE,
  ): Promise<StockPage> {
    const inv = await getDocs(
      query(
        collection(this.db, 'inventory'),
        where('storeId', '==', store.id),
        orderBy(documentId()),
        ...(after ? [startAfter(after)] : []),
        limit(size),
      ),
    );
    const products = await this.catalog.productsByIds(
      inv.docs.map((d) => (d.get('productId') as string) ?? ''),
    );
    const variants = new Map<string, { product: string; label: string; pricePaise: number }>();
    for (const p of products.values()) {
      for (const v of p.variants) {
        variants.set(v.id, { product: p.name || p.id, label: v.label, pricePaise: v.pricePaise });
      }
    }
    return {
      lines: inv.docs.map((d) => {
        const v = variants.get((d.get('variantId') as string) ?? '');
        return {
          product: v?.product ?? ((d.get('productId') as string) || 'Unknown product'),
          variant: v?.label ?? '',
          store: store.name,
          quantity: Number(d.get('quantity')) || 0,
          pricePaise: v?.pricePaise ?? 0,
        };
      }),
      cursor: inv.docs.at(-1) ?? null,
      more: inv.size === size,
    };
  }

  private daysQuery(from: string, to: string) {
    return query(
      collection(this.db, DAILY),
      where(documentId(), '>=', from),
      where(documentId(), '<=', to),
      orderBy(documentId()),
    );
  }
}
