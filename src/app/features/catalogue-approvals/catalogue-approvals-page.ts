import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  inject,
  signal,
  untracked,
} from '@angular/core';
import { FormsModule } from '@angular/forms';
import { NzAlertModule } from 'ng-zorro-antd/alert';
import { NzButtonModule } from 'ng-zorro-antd/button';
import { NzImageModule } from 'ng-zorro-antd/image';
import { NzInputModule } from 'ng-zorro-antd/input';
import { NzMessageService } from 'ng-zorro-antd/message';
import { NzModalModule } from 'ng-zorro-antd/modal';
import { NzSelectModule } from 'ng-zorro-antd/select';
import { NzTagModule } from 'ng-zorro-antd/tag';
import { loadOnce } from '../../core/firebase/live';
import { RupeesPipe } from '../../shared/pipes/rupees.pipe';
import { WhenPipe } from '../../shared/pipes/when.pipe';
import { PageHeader } from '../../shared/ui/page-header';
import { PageState } from '../../shared/ui/page-state';
import { printedGtin } from '../catalog/barcode';
import { CatalogApi } from '../catalog/catalog.api';
import { Product } from '../catalog/catalog.models';
import { ProductEditor } from '../products/product-editor';
import {
  ApprovalsApi,
  SellerProduct,
  SubcategoryGroup,
  groupCategoryRequests,
  similarNames,
  waited,
} from './approvals.api';

type Tab = 'subs' | 'products' | 'done';

/**
 * Catalog: sellers' new sub-categories and their own products (seller
 * screen review, "Catalogue approvals", approved 2026-12-23). Products
 * are already live; staff check, fix or take them down here.
 */
@Component({
  selector: 'z-catalogue-approvals-page',
  imports: [
    FormsModule,
    NzAlertModule,
    NzButtonModule,
    NzImageModule,
    NzInputModule,
    NzModalModule,
    NzSelectModule,
    NzTagModule,
    RupeesPipe,
    WhenPipe,
    PageHeader,
    PageState,
    ProductEditor,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  styles: `
    .tabs {
      display: flex;
      gap: 6px;
      background: var(--z-surface-2);
      border-radius: 14px;
      padding: 4px;
      width: max-content;
      max-width: 100%;
      overflow-x: auto;
    }
    .tabs button {
      all: unset;
      cursor: pointer;
      padding: 9px 16px;
      border-radius: var(--z-radius-control);
      font-weight: 700;
      color: var(--z-ink-2);
      display: flex;
      gap: 8px;
      align-items: center;
      white-space: nowrap;
    }
    .tabs button:focus-visible {
      outline: 2px solid var(--z-brand);
    }
    .tabs button.on {
      background: var(--z-surface);
      color: var(--z-ink);
      box-shadow: 0 2px 8px rgb(20 21 25 / 8%);
    }
    .count {
      background: var(--z-danger);
      color: #fff;
      border-radius: 9px;
      font-size: 12px;
      padding: 1px 7px;
    }
    .split {
      display: flex;
      gap: 18px;
      align-items: flex-start;
    }
    .list {
      flex: 1.4;
      min-width: 0;
      overflow: hidden;
    }
    .detail {
      flex: 1;
      min-width: 300px;
      padding: 20px;
      display: flex;
      flex-direction: column;
      gap: 14px;
      position: sticky;
      top: 12px;
    }
    @media (max-width: 960px) {
      .split {
        flex-direction: column;
        align-items: stretch;
      }
      .detail {
        position: static;
        min-width: 0;
      }
    }
    table {
      width: 100%;
      border-collapse: collapse;
    }
    th {
      text-align: left;
      font-size: 12px;
      letter-spacing: 0.08em;
      text-transform: uppercase;
      color: var(--z-ink-3);
      padding: 12px 18px;
      border-bottom: 1px solid var(--z-line);
      font-weight: 700;
    }
    td {
      padding: 14px 18px;
      border-bottom: 1px solid var(--z-line);
      vertical-align: middle;
    }
    tbody tr {
      cursor: pointer;
    }
    tbody tr:focus-visible {
      outline: 2px solid var(--z-brand);
      outline-offset: -2px;
    }
    tr.sel td {
      background: var(--z-brand-soft);
    }
    .b {
      display: inline-flex;
      align-items: center;
      font-size: 12.5px;
      font-weight: 800;
      border-radius: 9px;
      padding: 5px 9px;
      white-space: nowrap;
    }
    .bw {
      background: var(--z-warn-soft);
      color: var(--z-warn);
    }
    .bp {
      background: var(--z-brand-soft);
      color: var(--z-brand-text);
    }
    .bn {
      background: var(--z-surface-2);
      color: var(--z-ink-2);
    }
    .bd {
      background: var(--z-danger-soft);
      color: var(--z-danger);
    }
    .bo {
      background: var(--z-ok-soft);
      color: var(--z-ok);
    }
    .tile {
      width: 44px;
      height: 44px;
      border-radius: 12px;
      background: var(--z-surface-2);
      display: flex;
      align-items: center;
      justify-content: center;
      flex: none;
      overflow: hidden;
    }
    .tile img {
      max-width: 100%;
      max-height: 100%;
      object-fit: contain;
    }
    .m {
      color: var(--z-ink-3);
      font-size: 13.5px;
      font-weight: 600;
    }
    .label {
      font-size: 13px;
      font-weight: 800;
      color: var(--z-ink-2);
    }
    .hint {
      background: var(--z-warn-soft);
      color: var(--z-warn);
      border-radius: 14px;
      padding: 10px 12px;
      font-weight: 700;
      font-size: 14px;
    }
    .h {
      font-family: Sora, sans-serif;
      letter-spacing: -0.02em;
      font-weight: 700;
    }
    .photo {
      width: 100%;
      max-height: 260px;
      object-fit: contain;
      border-radius: 14px;
      background: var(--z-surface-2);
    }
  `,
  template: `
    <z-page-header
      title="Catalogue approvals"
      subtitle="Sellers' new sub-categories and their own products. Products are already live; check and fix them here."
    />
    <div class="tabs mb-4" role="tablist" aria-label="Queues">
      <button
        role="tab"
        [class.on]="tab() === 'subs'"
        [attr.aria-selected]="tab() === 'subs'"
        (click)="tab.set('subs')"
      >
        New sub-categories
        @if (groups().length) {
          <span class="count">{{ groups().length }}</span>
        }
      </button>
      <button
        role="tab"
        [class.on]="tab() === 'products'"
        [attr.aria-selected]="tab() === 'products'"
        (click)="tab.set('products')"
      >
        Own products to check
        @if (productList().length) {
          <span class="count">{{ productList().length }}{{ productsFull() ? '+' : '' }}</span>
        }
      </button>
      <button
        role="tab"
        [class.on]="tab() === 'done'"
        [attr.aria-selected]="tab() === 'done'"
        (click)="openDone()"
      >
        Done
      </button>
    </div>

    @switch (tab()) {
      @case ('subs') {
        <z-page-state
          [status]="requests.status()"
          [error]="requests.error()"
          [empty]="groups().length === 0"
          emptyTitle="No new sub-categories"
          emptyText="When a seller suggests one in the app, it waits here."
          (retry)="requests.retry()"
        >
          <div class="split">
            <div class="z-card list">
              <table>
                <thead>
                  <tr>
                    <th>Sub-category</th>
                    <th>Inside</th>
                    <th>From</th>
                    <th>Waiting</th>
                  </tr>
                </thead>
                <tbody>
                  @for (g of groups(); track g.key) {
                    <tr
                      tabindex="0"
                      [class.sel]="g.key === group()?.key"
                      (click)="selectGroup(g)"
                      (keydown.enter)="selectGroup(g)"
                    >
                      <td>
                        <b>{{ g.name }}</b>
                        <div class="m">{{ productsWaiting(g) }}</div>
                      </td>
                      <td>
                        <span class="b bp">{{ categoryName(g.parentId) }}</span>
                      </td>
                      <td>{{ g.sellers.join(', ') || '—' }}</td>
                      <td>
                        <span class="b" [class.bw]="isOld(g.at)" [class.bn]="!isOld(g.at)">{{
                          waitedFor(g.at)
                        }}</span>
                      </td>
                    </tr>
                  }
                </tbody>
              </table>
            </div>
            @if (group(); as g) {
              <div class="z-card detail" aria-live="polite">
                <div class="h text-[19px]">{{ g.name }}</div>
                <div class="m -mt-2">
                  Suggested by {{ g.sellers.join(', ') || 'a seller' }} · inside
                  {{ categoryName(g.parentId) }}
                </div>
                @if (similar(g).length) {
                  <div class="hint">
                    Similar name exists: {{ similar(g).join(', ') }}. Merge if it's the same thing.
                  </div>
                }
                @if (merging()) {
                  <label class="label" for="mergeInto">Merge into</label>
                  <nz-select
                    nzId="mergeInto"
                    nzPlaceHolder="Pick a sub-category"
                    [ngModel]="mergeInto()"
                    (ngModelChange)="mergeInto.set($event)"
                  >
                    @for (s of siblings(g); track s) {
                      <nz-option [nzValue]="s" [nzLabel]="s" />
                    }
                  </nz-select>
                } @else {
                  <label class="label" for="subName">Name (you can edit)</label>
                  <input
                    id="subName"
                    nz-input
                    nzSize="large"
                    maxlength="60"
                    [ngModel]="subName()"
                    (ngModelChange)="subName.set($event)"
                  />
                }
                <div class="label">Products waiting</div>
                @for (p of waiting(); track p.id) {
                  <div class="flex gap-[10px] items-center">
                    <span class="tile">
                      @if (p.imageUrl) {
                        <img [src]="p.imageUrl" [alt]="p.name" />
                      }
                    </span>
                    <div class="min-w-0">
                      <b>{{ p.name }}</b>
                      <div class="m">{{ packs(p) }}</div>
                    </div>
                  </div>
                } @empty {
                  <div class="m">{{ g.requests.length }} product(s)</div>
                }
                @if (error(); as e) {
                  <nz-alert nzType="error" nzShowIcon [nzMessage]="e" />
                }
                <div class="flex gap-2 mt-2 flex-wrap">
                  @if (merging()) {
                    <button
                      nz-button
                      nzType="primary"
                      nzSize="large"
                      class="flex-1"
                      [disabled]="!mergeInto()"
                      [nzLoading]="busy()"
                      (click)="approveGroup(g, mergeInto()!)"
                    >
                      Merge
                    </button>
                    <button nz-button nzSize="large" (click)="merging.set(false)">Cancel</button>
                  } @else {
                    <button
                      nz-button
                      nzType="primary"
                      nzSize="large"
                      class="flex-1"
                      [disabled]="subName().trim().length < 2"
                      [nzLoading]="busy()"
                      (click)="approveGroup(g, subName().trim())"
                    >
                      Approve
                    </button>
                    @if (siblings(g).length) {
                      <button nz-button nzSize="large" (click)="startMerge(g)">Merge into…</button>
                    }
                    <button nz-button nzDanger nzSize="large" (click)="openReject()">Reject</button>
                  }
                </div>
              </div>
            }
          </div>
        </z-page-state>
      }
      @case ('products') {
        <z-page-state
          [status]="products.status()"
          [error]="products.error()"
          [empty]="productList().length === 0"
          emptyTitle="All checked"
          emptyText="New products sellers add appear here. They are live while they wait."
          (retry)="products.retry()"
        >
          <div class="split">
            <div class="z-card list">
              <table>
                <thead>
                  <tr>
                    <th>Product</th>
                    <th>Category</th>
                    <th>From</th>
                    <th>Live for</th>
                  </tr>
                </thead>
                <tbody>
                  @for (p of productList(); track p.id) {
                    <tr
                      tabindex="0"
                      [class.sel]="p.id === product()?.id"
                      (click)="selectProduct(p)"
                      (keydown.enter)="selectProduct(p)"
                    >
                      <td>
                        <div class="flex gap-[10px] items-center">
                          <span class="tile">
                            @if (p.imageUrl) {
                              <img [src]="p.imageUrl" [alt]="p.name" />
                            }
                          </span>
                          <div class="min-w-0">
                            <b>{{ p.name }}</b>
                            <div class="m">{{ packs(p) }}</div>
                          </div>
                        </div>
                      </td>
                      <td>
                        <span class="b bp">{{ path(p) }}</span>
                      </td>
                      <td>{{ p.sellerName || '—' }}</td>
                      <td>
                        <span
                          class="b"
                          [class.bw]="isOld(p.createdAt)"
                          [class.bn]="!isOld(p.createdAt)"
                          >{{ waitedFor(p.createdAt) }}</span
                        >
                      </td>
                    </tr>
                  }
                </tbody>
              </table>
              @if (productsFull()) {
                <div class="m p-4">
                  Showing the newest {{ productList().length }}. Older ones appear as you check
                  these.
                </div>
              }
            </div>
            @if (product(); as p) {
              <div class="z-card detail" aria-live="polite">
                @if (p.imageUrl) {
                  <img nz-image class="photo" [nzSrc]="p.imageUrl" [alt]="p.name" />
                } @else {
                  <nz-alert nzType="warning" nzShowIcon nzMessage="No photo" />
                }
                <div>
                  <div class="h text-[19px]">{{ p.name }}</div>
                  <div class="m">
                    @if (p.brand) {
                      {{ p.brand }} ·
                    }
                    by {{ p.sellerName || 'a seller' }} · live since {{ p.createdAt | when }}
                  </div>
                </div>
                <div class="label">Category</div>
                <div>
                  <span class="b bp">{{ path(p) }}</span>
                </div>
                <div class="label">Packs</div>
                @for (v of p.variants; track v.id) {
                  <div class="flex justify-between gap-2">
                    <span
                      ><b>{{ v.label || 'No size' }}</b>
                      @if (v.gtin) {
                        · <span class="font-mono">{{ barcode(v.gtin) }}</span>
                      }
                    </span>
                    <span>MRP {{ v.mrpPaise | rupees }}</span>
                  </div>
                }
                <div class="m">
                  Check the name, photo, size and MRP match a real pack, and the category fits.
                </div>
                @if (error(); as e) {
                  <nz-alert nzType="error" nzShowIcon [nzMessage]="e" />
                }
                <div class="flex gap-2 mt-2 flex-wrap">
                  <button
                    nz-button
                    nzType="primary"
                    nzSize="large"
                    class="flex-1"
                    [nzLoading]="busy()"
                    (click)="markChecked(p)"
                  >
                    Looks right
                  </button>
                  <button nz-button nzSize="large" (click)="editing.set(p)">Fix it</button>
                  <button nz-button nzDanger nzSize="large" (click)="openTakeDown()">
                    Take down
                  </button>
                </div>
              </div>
            }
          </div>
        </z-page-state>
      }
      @case ('done') {
        <z-page-state
          [status]="done.status()"
          [error]="done.error()"
          [empty]="!(done.value()?.products?.length || done.value()?.subcategories?.length)"
          emptyTitle="Nothing done yet"
          emptyText="Checked products and answered sub-categories show here."
          (retry)="done.retry()"
        >
          <div class="split">
            <div class="z-card list">
              <table>
                <thead>
                  <tr>
                    <th>Product</th>
                    <th>From</th>
                    <th>Result</th>
                  </tr>
                </thead>
                <tbody>
                  @for (p of done.value()?.products ?? []; track p.id) {
                    <tr>
                      <td>
                        <b>{{ p.name }}</b>
                        <div class="m">{{ path(p) }}</div>
                      </td>
                      <td>{{ p.sellerName || '—' }}</td>
                      <td>
                        @if (p.review === 'checked') {
                          <span class="b bo">Checked</span>
                        } @else {
                          <span class="b bd">Taken down</span>
                          <div class="m">{{ p.reviewNote }}</div>
                        }
                      </td>
                    </tr>
                  }
                </tbody>
              </table>
            </div>
            <div class="z-card list">
              <table>
                <thead>
                  <tr>
                    <th>Sub-category</th>
                    <th>Inside</th>
                    <th>Result</th>
                  </tr>
                </thead>
                <tbody>
                  @for (r of done.value()?.subcategories ?? []; track r.id) {
                    <tr>
                      <td>
                        <b>{{ r.name }}</b>
                        <div class="m">{{ r.sellerName }}</div>
                      </td>
                      <td>{{ categoryName(r.parentId) }}</td>
                      <td>
                        @if (r.status === 'approved') {
                          <span class="b bo"
                            >Added as {{ categoryName(r.subcategoryId ?? '') }}</span
                          >
                        } @else {
                          <span class="b bd">Refused</span>
                          <div class="m">{{ r.reviewNote }}</div>
                        }
                      </td>
                    </tr>
                  }
                </tbody>
              </table>
            </div>
          </div>
        </z-page-state>
      }
    }

    <nz-modal
      [nzVisible]="asking() !== null"
      [nzTitle]="asking() === 'takeDown' ? 'Take down this product' : 'Refuse sub-category'"
      [nzCentered]="true"
      [nzOkText]="asking() === 'takeDown' ? 'Take down' : 'Refuse'"
      [nzOkDanger]="true"
      [nzOkLoading]="busy()"
      [nzOkDisabled]="asking() === 'takeDown' && reason().trim().length < 3"
      (nzOnOk)="confirmAsk()"
      (nzOnCancel)="asking.set(null)"
    >
      <ng-container *nzModalContent>
        <div class="flex flex-col gap-3">
          <p class="z-muted m-0">
            @if (asking() === 'takeDown') {
              Customers stop seeing it and every shop's listing of it is switched off. The seller
              sees this reason.
            } @else {
              The products stay in their main category. The seller is told.
            }
          </p>
          <textarea
            nz-input
            rows="3"
            maxlength="300"
            aria-label="Reason"
            [placeholder]="
              asking() === 'takeDown' ? 'e.g. The photo is not this product' : 'Optional'
            "
            [ngModel]="reason()"
            (ngModelChange)="reason.set($event)"
          ></textarea>
          @if (error(); as e) {
            <nz-alert nzType="error" nzShowIcon [nzMessage]="e" />
          }
        </div>
      </ng-container>
    </nz-modal>

    <z-product-editor
      [product]="editing()"
      [categories]="categories.value() ?? []"
      (changed)="onFixed()"
      (closed)="editing.set(null)"
    />
  `,
})
export class CatalogueApprovalsPage {
  private readonly api = inject(ApprovalsApi);
  private readonly catalog = inject(CatalogApi);
  private readonly toast = inject(NzMessageService);

  readonly tab = signal<Tab>('subs');
  readonly categories = this.catalog.watchCategories();
  readonly requests = this.api.watchCategoryRequests();
  readonly products = this.api.watchProductsToCheck();
  /** Read only when the Done tab is opened. */
  private doneWanted = false;
  readonly done = loadOnce(() =>
    this.doneWanted ? this.api.done() : Promise.resolve({ products: [], subcategories: [] }),
  );

  readonly groups = computed(() => groupCategoryRequests(this.requests.value() ?? []));
  readonly productList = computed(() => this.products.value() ?? []);
  readonly productsFull = computed(() => this.productList().length >= 100);

  private readonly groupKey = signal<string | null>(null);
  private readonly productId = signal<string | null>(null);
  /** The selected row, or the first one (the list changes live). */
  readonly group = computed(
    () => this.groups().find((g) => g.key === this.groupKey()) ?? this.groups()[0] ?? null,
  );
  readonly product = computed(
    () =>
      this.productList().find((p) => p.id === this.productId()) ?? this.productList()[0] ?? null,
  );

  readonly subName = signal('');
  readonly merging = signal(false);
  readonly mergeInto = signal<string | null>(null);
  readonly waiting = signal<Product[]>([]);
  readonly busy = signal(false);
  readonly error = signal<string | null>(null);
  readonly asking = signal<'takeDown' | 'refuse' | null>(null);
  readonly reason = signal('');
  readonly editing = signal<Product | null>(null);

  private readonly names = computed(
    () => new Map((this.categories.value() ?? []).map((c) => [c.id, c.name])),
  );

  constructor() {
    // A new group on the right: its name in the box, its products loaded.
    effect(() => {
      const g = this.group();
      untracked(() => {
        this.subName.set(g?.name ?? '');
        this.merging.set(false);
        this.mergeInto.set(null);
        this.error.set(null);
        this.waiting.set([]);
        const ids = (g?.requests ?? []).flatMap((r) => (r.productId ? [r.productId] : []));
        const key = g?.key;
        if (ids.length) {
          this.api.productsById(ids).then(
            (list) => key === this.group()?.key && this.waiting.set(list),
            () => undefined,
          );
        }
      });
    });
  }

  categoryName(id: string): string {
    return this.names().get(id) ?? '—';
  }

  path(p: Product): string {
    const top = this.categoryName(p.categoryId);
    return p.subcategoryId ? `${top} › ${this.categoryName(p.subcategoryId)}` : top;
  }

  packs(p: Product): string {
    return p.variants.map((v) => v.label || 'No size').join(', ');
  }

  barcode(gtin: string): string {
    return printedGtin(gtin);
  }

  waitedFor = waited;

  /** Waiting more than a day: shown amber. */
  isOld(at: { toMillis(): number } | null): boolean {
    return !!at && Date.now() - at.toMillis() > 24 * 3600 * 1000;
  }

  productsWaiting(g: SubcategoryGroup): string {
    const n = g.requests.filter((r) => r.productId).length;
    return n === 1 ? '1 product waiting to move in' : `${n} products waiting to move in`;
  }

  siblings(g: SubcategoryGroup): string[] {
    return (this.categories.value() ?? [])
      .filter((c) => c.parentId === g.parentId)
      .map((c) => c.name);
  }

  similar(g: SubcategoryGroup): string[] {
    return similarNames(g.name, this.siblings(g));
  }

  selectGroup(g: SubcategoryGroup): void {
    this.groupKey.set(g.key);
  }

  selectProduct(p: SellerProduct): void {
    this.error.set(null);
    this.productId.set(p.id);
  }

  startMerge(g: SubcategoryGroup): void {
    this.mergeInto.set(this.similar(g)[0] ?? null);
    this.merging.set(true);
  }

  openDone(): void {
    this.tab.set('done');
    this.doneWanted = true;
    this.done.retry();
  }

  openReject(): void {
    this.reason.set('');
    this.error.set(null);
    this.asking.set('refuse');
  }

  openTakeDown(): void {
    this.reason.set('');
    this.error.set(null);
    this.asking.set('takeDown');
  }

  /** Every request in the group: they are the same sub-category. */
  async approveGroup(g: SubcategoryGroup, name: string): Promise<void> {
    await this.run(async () => {
      for (const r of g.requests) {
        await this.api.resolveCategoryRequest(r.id, 'approve', { name });
      }
      this.toast.success(`${name} added under ${this.categoryName(g.parentId)}`);
    });
  }

  async markChecked(p: SellerProduct): Promise<void> {
    await this.run(async () => {
      await this.api.markChecked(p.id);
      this.toast.success(`${p.name} checked`);
    });
  }

  async confirmAsk(): Promise<void> {
    const reason = this.reason().trim();
    if (this.asking() === 'takeDown') {
      const p = this.product();
      if (!p) return;
      await this.run(async () => {
        const r = await this.api.takeDown(p.id, reason);
        this.toast.success(
          `${p.name} taken down` + (r.switchedOff ? ` · ${r.switchedOff} listing(s) off` : ''),
        );
        this.asking.set(null);
      });
    } else {
      const g = this.group();
      if (!g) return;
      await this.run(async () => {
        for (const r of g.requests) {
          await this.api.resolveCategoryRequest(r.id, 'reject', reason ? { reason } : {});
        }
        this.asking.set(null);
      });
    }
  }

  /** A fix in the editor counts as checked. */
  async onFixed(): Promise<void> {
    const p = this.editing();
    if (!p) return;
    try {
      await this.api.markChecked(p.id);
    } catch {
      // Already checked by someone else: fine.
    }
  }

  private async run(work: () => Promise<void>): Promise<void> {
    if (this.busy()) return;
    this.busy.set(true);
    this.error.set(null);
    try {
      await work();
    } catch (e) {
      this.error.set((e as Error).message);
    } finally {
      this.busy.set(false);
    }
  }
}
