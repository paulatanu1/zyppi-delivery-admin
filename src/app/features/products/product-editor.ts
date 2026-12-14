import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  inject,
  input,
  output,
  signal,
} from '@angular/core';
import { FormsModule } from '@angular/forms';
import { NzAlertModule } from 'ng-zorro-antd/alert';
import { NzButtonModule } from 'ng-zorro-antd/button';
import { NzDrawerModule } from 'ng-zorro-antd/drawer';
import { NzIconModule } from 'ng-zorro-antd/icon';
import { NzInputModule } from 'ng-zorro-antd/input';
import { NzInputNumberModule } from 'ng-zorro-antd/input-number';
import { NzMessageService } from 'ng-zorro-antd/message';
import { NzSelectModule } from 'ng-zorro-antd/select';
import { NzSwitchModule } from 'ng-zorro-antd/switch';
import { RupeesPipe } from '../../shared/pipes/rupees.pipe';
import { Confirm } from '../../shared/ui/confirm';
import { CatalogApi } from '../catalog/catalog.api';
import { Category, Product, discountPercent } from '../catalog/catalog.models';
import { barcodeProblem, barcodeValue, printedGtin } from '../catalog/barcode';
import { ImagePicker } from '../catalog/image-picker';

interface VariantDraft {
  id: string | null;
  label: string;
  /** Rupees as typed (nz-input-number), converted to paise on save. */
  price: number | null;
  mrp: number | null;
  /** Barcode as typed or read by a USB scanner (it types digits + Enter). */
  gtin: string;
}

const blankVariant = (): VariantDraft => ({
  id: null,
  label: '',
  price: null,
  mrp: null,
  gtin: '',
});

/** Create / edit one product in a side drawer (full width on phones). */
@Component({
  selector: 'z-product-editor',
  imports: [
    FormsModule,
    NzAlertModule,
    NzButtonModule,
    NzDrawerModule,
    NzIconModule,
    NzInputModule,
    NzInputNumberModule,
    NzSelectModule,
    NzSwitchModule,
    RupeesPipe,
    ImagePicker,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './product-editor.html',
  styles: `
    .variant {
      display: grid;
      grid-template-columns: minmax(0, 1.3fr) minmax(0, 1fr) minmax(0, 1fr) minmax(0, 1.4fr) auto;
      gap: 8px;
      align-items: start;
    }
    @media (max-width: 520px) {
      .variant {
        grid-template-columns: 1fr 1fr auto;
      }
      .variant .label,
      .variant .barcode {
        grid-column: 1 / -1;
      }
      .variant .barcode {
        order: 1;
      }
    }
  `,
})
export class ProductEditor {
  private readonly api = inject(CatalogApi);
  private readonly toast = inject(NzMessageService);
  private readonly confirm = inject(Confirm);

  /** null = closed; 'new' = create; a product = edit. */
  readonly product = input<Product | 'new' | null>(null);
  readonly categories = input<Category[]>([]);
  readonly closed = output<void>();
  /** After a save or delete (before closed), so the list can re-read. */
  readonly changed = output<void>();

  readonly name = signal('');
  readonly brand = signal('');
  readonly description = signal('');
  readonly categoryId = signal<string | null>(null);
  readonly subcategoryId = signal<string | null>(null);
  readonly imageUrl = signal<string | null>(null);
  readonly isActive = signal(true);
  readonly variants = signal<VariantDraft[]>([blankVariant()]);
  /** Purchase prices by variant id (bulk import; read-only here). */
  readonly costs = signal<Record<string, number>>({});
  readonly saving = signal(false);
  readonly deleting = signal(false);
  readonly error = signal<string | null>(null);
  readonly submitted = signal(false);

  readonly open = computed(() => this.product() !== null);
  readonly isNew = computed(() => this.product() === 'new');
  readonly width = computed(() => (globalThis.innerWidth < 720 ? '100%' : 640));
  readonly topOptions = computed(() =>
    this.categories()
      .filter((c) => !c.parentId)
      .map((c) => ({ label: c.name, value: c.id })),
  );
  readonly subOptions = computed(() =>
    this.categories()
      .filter((c) => c.parentId && c.parentId === this.categoryId())
      .map((c) => ({ label: c.name, value: c.id })),
  );

  /** Client-side mirror of the server checks, shown inline. */
  readonly problems = computed(() => {
    const out: string[] = [];
    const n = this.name().trim();
    if (n.length < 2) out.push('Enter a product name.');
    if (!this.categoryId()) out.push('Pick a category.');
    const labels = new Set<string>();
    const gtins = new Set<string>();
    this.variants().forEach((v, i) => {
      const k = `Variant ${i + 1}`;
      if (!v.label.trim()) out.push(`${k}: add the size, e.g. “500 g”.`);
      else if (labels.has(v.label.trim().toLowerCase())) out.push(`${k}: size listed twice.`);
      labels.add(v.label.trim().toLowerCase());
      if (!v.price || v.price <= 0) out.push(`${k}: enter the selling price.`);
      if (v.mrp != null && v.price != null && v.mrp < v.price) {
        out.push(`${k}: MRP can’t be below the selling price.`);
      }
      const bad = barcodeProblem(v.gtin);
      if (bad) out.push(`${k}: ${bad}.`);
      const g = barcodeValue(v.gtin);
      if (g && gtins.has(g)) out.push(`${k}: same barcode as another size.`);
      if (g) gtins.add(g);
    });
    return out;
  });

  constructor() {
    effect(() => {
      const p = this.product();
      this.error.set(null);
      this.submitted.set(false);
      if (p === 'new') {
        this.name.set('');
        this.brand.set('');
        this.description.set('');
        this.categoryId.set(null);
        this.subcategoryId.set(null);
        this.imageUrl.set(null);
        this.isActive.set(true);
        this.variants.set([blankVariant()]);
        this.costs.set({});
      } else if (p) {
        this.costs.set({});
        const id = p.id;
        this.api
          .productCosts(id)
          .then((c) => {
            const now = this.product();
            if (now && now !== 'new' && now.id === id) this.costs.set(c);
          })
          .catch(() => undefined);
        this.name.set(p.name);
        this.brand.set(p.brand ?? '');
        this.description.set(p.description);
        this.categoryId.set(p.categoryId || null);
        this.subcategoryId.set(p.subcategoryId);
        this.imageUrl.set(p.imageUrl);
        this.isActive.set(p.isActive);
        this.variants.set(
          p.variants.length
            ? p.variants.map((v) => ({
                id: v.id,
                label: v.label,
                price: v.pricePaise / 100,
                mrp: v.mrpPaise / 100,
                gtin: v.gtin ? printedGtin(v.gtin) : '',
              }))
            : [blankVariant()],
        );
      }
    });
  }

  setCategory(id: string | null): void {
    this.categoryId.set(id);
    this.subcategoryId.set(null);
  }

  patchVariant(i: number, patch: Partial<VariantDraft>): void {
    this.variants.update((list) => list.map((v, j) => (j === i ? { ...v, ...patch } : v)));
  }

  addVariant(): void {
    this.variants.update((list) => [...list, blankVariant()]);
  }

  removeVariant(i: number): void {
    this.variants.update((list) => list.filter((_, j) => j !== i));
  }

  discount(v: VariantDraft): number {
    return v.price && v.mrp ? discountPercent(v.price * 100, v.mrp * 100) : 0;
  }

  async save(): Promise<void> {
    this.submitted.set(true);
    if (this.problems().length) return;
    const p = this.product();
    this.saving.set(true);
    this.error.set(null);
    try {
      const res = await this.api.saveProduct({
        ...(p && p !== 'new' ? { id: p.id } : {}),
        name: this.name().trim(),
        brand: this.brand().trim() || null,
        description: this.description().trim(),
        categoryId: this.categoryId()!,
        subcategoryId: this.subcategoryId(),
        imageUrl: this.imageUrl(),
        isActive: this.isActive(),
        variants: this.variants().map((v) => ({
          ...(v.id ? { id: v.id } : {}),
          label: v.label.trim(),
          pricePaise: Math.round((v.price ?? 0) * 100),
          mrpPaise: Math.round((v.mrp ?? v.price ?? 0) * 100),
          gtin: barcodeValue(v.gtin),
        })),
      });
      this.toast.success(res.created ? 'Product created' : 'Product saved');
      this.changed.emit();
      this.closed.emit();
    } catch (e) {
      this.error.set((e as Error).message);
    } finally {
      this.saving.set(false);
    }
  }

  /** Hard delete; the server refuses while stock or seller listings remain. */
  async remove(): Promise<void> {
    const p = this.product();
    if (!p || p === 'new') return;
    const ok = await this.confirm.ask({
      title: `Delete “${p.name}”?`,
      content:
        'It is removed from the catalog for good. Products with stock or seller listings can’t be deleted; hide them instead (turn off “Show in the app”).',
      okText: 'Delete',
      danger: true,
    });
    if (!ok) return;
    this.deleting.set(true);
    this.error.set(null);
    try {
      await this.api.deleteProduct(p.id);
      this.toast.success('Product deleted');
      this.changed.emit();
      this.closed.emit();
    } catch (e) {
      this.error.set((e as Error).message);
    } finally {
      this.deleting.set(false);
    }
  }
}
