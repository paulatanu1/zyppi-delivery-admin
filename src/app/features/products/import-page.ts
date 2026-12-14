import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { NzAlertModule } from 'ng-zorro-antd/alert';
import { NzButtonModule } from 'ng-zorro-antd/button';
import { NzIconModule } from 'ng-zorro-antd/icon';
import { NzProgressModule } from 'ng-zorro-antd/progress';
import { NzStepsModule } from 'ng-zorro-antd/steps';
import { NzSwitchModule } from 'ng-zorro-antd/switch';
import { NzTableModule } from 'ng-zorro-antd/table';
import { NzTagModule } from 'ng-zorro-antd/tag';
import { OnDemandLoad } from '../../core/firebase/live';
import { RupeesPipe } from '../../shared/pipes/rupees.pipe';
import { PageHeader } from '../../shared/ui/page-header';
import { IMAGE_TYPES } from '../../shared/util/image';
import { CatalogApi } from '../catalog/catalog.api';
import {
  ParsedRow,
  TEMPLATE_COLUMNS,
  chunkByGroup,
  missingColumns,
  parseRows,
} from './import.parse';

type Step = 0 | 1 | 2 | 3;

interface Outcome {
  row: number;
  name: string;
  status: 'created' | 'updated' | 'error' | 'skipped';
  message: string;
}

const COLUMN_HELP: [string, string][] = [
  [
    'product_id',
    'Leave empty for new products. To update one, paste its id (from the Products page export).',
  ],
  [
    'key',
    'Same key on several rows = one product with several sizes. Optional for single-size products.',
  ],
  [
    'name',
    'Product name with brand in CAPITAL LETTERS, e.g. “AMUL GOLD Full Cream Milk”. Needed once per new product.',
  ],
  ['description', 'Optional.'],
  [
    'category',
    'Top-level category name, e.g. “Dairy”. A new name creates the category (see the Categories sheet for existing ones).',
  ],
  ['subcategory', 'Optional sub-category under that category. A new name creates it.'],
  ['variant', 'Size of this row, e.g. “500 g”. One row per size.'],
  [
    'Purchase Price (₹)',
    'Supplier / purchase cost in ₹. Optional; staff-only, never shown in the app.',
  ],
  ['Sell to Me Price (₹)', 'Leave blank (not imported).'],
  ['Actual Sale Price (₹)', 'Your selling price in ₹, e.g. 56 or 56.50.'],
  ['Product MRP (₹)', 'Printed MRP in ₹. Empty = same as the sale price (no discount).'],
  [
    'image',
    'An https:// link (copied into Zyppi storage on import), or a photo file name you select below (e.g. butter.jpg).',
  ],
  ['active', 'yes / no. Empty = yes for new products.'],
];

/** Loads a cross-site photo with CORS and re-encodes it (lossless PNG; compressImage shrinks it next). */
function imageViaBrowser(url: string, timeoutMs = 15_000): Promise<Blob> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    const timer = setTimeout(() => reject(new Error('timeout')), timeoutMs);
    img.crossOrigin = 'anonymous';
    img.referrerPolicy = 'no-referrer';
    img.onerror = () => {
      clearTimeout(timer);
      reject(new Error('not loadable'));
    };
    img.onload = () => {
      clearTimeout(timer);
      const canvas = document.createElement('canvas');
      canvas.width = img.naturalWidth;
      canvas.height = img.naturalHeight;
      if (!canvas.width || !canvas.height) return reject(new Error('empty'));
      try {
        canvas.getContext('2d')!.drawImage(img, 0, 0);
        // Throws (SecurityError) when the site didn't allow CORS.
        canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('blocked'))), 'image/png');
      } catch (e) {
        reject(e as Error);
      }
    };
    img.src = url;
  });
}

/** Photo links copied at the same time. */
const IMAGE_CONCURRENCY = 5;

@Component({
  selector: 'z-import-page',
  imports: [
    FormsModule,
    RouterLink,
    NzAlertModule,
    NzButtonModule,
    NzIconModule,
    NzProgressModule,
    NzStepsModule,
    NzSwitchModule,
    NzTableModule,
    NzTagModule,
    RupeesPipe,
    PageHeader,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './import-page.html',
  styles: `
    .drop {
      display: flex;
      flex-direction: column;
      align-items: center;
      gap: 8px;
      padding: 32px 16px;
      border: 1.5px dashed var(--z-line-2);
      border-radius: var(--z-radius-card);
      background: var(--z-surface-2);
      text-align: center;
      cursor: pointer;
    }
    .drop:hover,
    .drop:focus-within,
    .drop.drag {
      border-color: var(--z-brand);
    }
    code {
      font-size: 12px;
      font-weight: 700;
    }
  `,
})
export class ImportPage {
  private readonly api = inject(CatalogApi);
  private readonly categories = this.api.watchCategories();
  /**
   * The whole catalogue, for the checks (existing ids, duplicates). Read
   * only when a file is chosen for an import, not when the page opens, and
   * marked stale after an import so the next file reads it again (QA A3).
   */
  readonly products = new OnDemandLoad(() => this.api.allProducts());

  readonly step = signal<Step>(0);
  readonly fileName = signal<string | null>(null);
  readonly images = signal<File[]>([]);
  private readonly sheetRaw = signal<Record<string, unknown>[]>([]);
  readonly createMissing = signal(true);
  readonly copyImages = signal(true);
  readonly createdCategories = signal<string[]>([]);
  readonly imageIssues = signal<Outcome[]>([]);
  /** Re-checked whenever the file, photos, switches or live catalogue change. */
  readonly rows = computed<ParsedRow[]>(() => {
    const raw = this.sheetRaw();
    if (!raw.length) return [];
    return parseRows(
      raw,
      this.images().map((f) => f.name),
      {
        categories: this.categories.value() ?? [],
        products: this.products.value() ?? [],
        createMissingCategories: this.createMissing(),
      },
    );
  });
  /** Categories (live) and products (read for this file) must be loaded before the checks mean anything. */
  readonly liveReady = computed(
    () => this.categories.status() === 'ready' && this.products.status() === 'ready',
  );
  readonly fileError = signal<string | null>(null);
  readonly onlyProblems = signal(false);
  readonly dragging = signal(false);
  readonly progress = signal(0);
  readonly progressText = signal('');
  readonly outcomes = signal<Outcome[]>([]);
  readonly fatal = signal<string | null>(null);
  readonly help = COLUMN_HELP;
  protected readonly imageTypes = IMAGE_TYPES.join(',');

  /** Products whose every row is clean are imported; the rest are skipped. */
  readonly badGroups = computed(
    () =>
      new Set(
        this.rows()
          .filter((r) => r.problems.length)
          .map((r) => r.group),
      ),
  );
  readonly summary = computed(() => {
    const rows = this.rows();
    const groups = new Set(rows.map((r) => r.group));
    const bad = this.badGroups();
    return {
      rows: rows.length,
      products: groups.size,
      ready: [...groups].filter((g) => !bad.has(g)).length,
      problemRows: rows.filter((r) => r.problems.length).length,
      warningRows: rows.filter((r) => r.warnings.length).length,
      updates: [...groups].filter((g) => g.startsWith('id:')).length,
    };
  });
  /** Categories the import will create: "Dairy", "Dairy › Milk Powder"… */
  readonly newCategories = computed(() => {
    const out = new Set<string>();
    for (const r of this.rows()) {
      if (!r.newCategory) continue;
      const [top] = r.newCategory.split(' › ');
      const topIsNew = !(this.categories.value() ?? []).some(
        (c) => !c.parentId && c.name.trim().toLowerCase() === top.trim().toLowerCase(),
      );
      if (topIsNew) out.add(top);
      out.add(r.newCategory);
    }
    return [...out];
  });
  /** Products per category › sub-category, for the review. */
  readonly byPlace = computed(() => {
    const m = new Map<string, { place: string; products: Set<string>; isNew: boolean }>();
    for (const r of this.rows()) {
      const k = r.place.toLowerCase();
      const e = m.get(k) ?? { place: r.place || '—', products: new Set(), isNew: false };
      e.products.add(r.group);
      e.isNew ||= !!r.newCategory;
      m.set(k, e);
    }
    return [...m.values()]
      .map((e) => ({ place: e.place, count: e.products.size, isNew: e.isNew }))
      .sort((a, b) => a.place.localeCompare(b.place));
  });
  /** Grouped by category, products kept together in sheet order. */
  readonly visibleRows = computed(() => {
    const list = this.onlyProblems()
      ? this.rows().filter((r) => this.badGroups().has(r.group) || r.warnings.length)
      : this.rows();
    return [...list].sort(
      (a, b) => a.place.localeCompare(b.place, undefined, { sensitivity: 'base' }) || a.row - b.row,
    );
  });
  readonly result = computed(() => {
    const o = this.outcomes();
    const products = (s: Outcome['status']) =>
      new Set(o.filter((x) => x.status === s).map((x) => x.name)).size;
    return {
      created: products('created'),
      updated: products('updated'),
      failed: o.filter((x) => x.status === 'error' || x.status === 'skipped'),
    };
  });

  rowName(r: ParsedRow): string {
    return (
      r.data.name ||
      this.rows().find((x) => x.group === r.group && x.data.name)?.data.name ||
      r.data.productId ||
      '—'
    );
  }

  // ---- Step 0: template ------------------------------------------------

  async downloadTemplate(): Promise<void> {
    const XLSX = await import('xlsx');
    const wb = XLSX.utils.book_new();
    const sample = [
      [
        '',
        'amul-butter',
        'AMUL Butter',
        'Pasteurised salted butter',
        'Dairy',
        'Paneer, Butter & Cheese',
        '100 g',
        52,
        '',
        56,
        60,
        'https://example.com/amul-butter.jpg',
        'yes',
      ],
      ['', 'amul-butter', '', '', '', '', '500 g', 265, '', 275, 290, '', ''],
      [
        '',
        '',
        'Robusta Banana',
        '',
        'Fresh Fruits & Vegetables',
        'Fresh Fruits',
        '6 pcs',
        42,
        '',
        48,
        '',
        'banana.jpg',
        '',
      ],
    ];
    const sheet = XLSX.utils.aoa_to_sheet([[...TEMPLATE_COLUMNS], ...sample]);
    sheet['!cols'] = TEMPLATE_COLUMNS.map((c) => ({
      wch: c === 'description' ? 32 : c === 'name' || c === 'image' ? 24 : c.length > 12 ? 20 : 14,
    }));
    XLSX.utils.book_append_sheet(wb, sheet, 'Products');

    const cats = this.categories.value() ?? [];
    const catRows = cats
      .filter((c) => !c.parentId)
      .flatMap((top) => {
        const subs = cats.filter((c) => c.parentId === top.id);
        return subs.length ? subs.map((s) => [top.name, s.name]) : [[top.name, '']];
      });
    XLSX.utils.book_append_sheet(
      wb,
      XLSX.utils.aoa_to_sheet([['category', 'subcategory'], ...catRows]),
      'Categories',
    );
    XLSX.utils.book_append_sheet(
      wb,
      XLSX.utils.aoa_to_sheet([['column', 'what to put'], ...COLUMN_HELP]),
      'How to fill',
    );
    XLSX.writeFile(wb, 'zyppi-products-template.xlsx');
  }

  // ---- Step 1: files ---------------------------------------------------

  onSheetPicked(e: Event): void {
    const input = e.target as HTMLInputElement;
    const file = input.files?.[0];
    input.value = '';
    if (file) void this.readSheet(file);
  }

  onSheetDropped(e: DragEvent): void {
    e.preventDefault();
    this.dragging.set(false);
    const file = e.dataTransfer?.files?.[0];
    if (file) void this.readSheet(file);
  }

  onImagesPicked(e: Event): void {
    const input = e.target as HTMLInputElement;
    const picked = [...(input.files ?? [])].filter((f) => IMAGE_TYPES.includes(f.type));
    input.value = '';
    const byName = new Map(this.images().map((f) => [f.name.toLowerCase(), f]));
    for (const f of picked) byName.set(f.name.toLowerCase(), f);
    this.images.set([...byName.values()]);
  }

  clearImages(): void {
    this.images.set([]);
  }

  private async readSheet(file: File): Promise<void> {
    this.fileError.set(null);
    if (!/\.(xlsx|xls|csv)$/i.test(file.name)) {
      this.fileError.set('Use an .xlsx or .csv file.');
      return;
    }
    if (file.size > 5 * 1024 * 1024) {
      this.fileError.set('That file is over 5 MB. Split it into smaller files.');
      return;
    }
    try {
      const XLSX = await import('xlsx');
      const wb = XLSX.read(await file.arrayBuffer(), { type: 'array' });
      const sheet = wb.Sheets[wb.SheetNames[0]];
      const raw = XLSX.utils.sheet_to_json<Record<string, unknown>>(sheet, {
        defval: '',
        raw: false,
      });
      const nonEmpty = raw.filter((r) => Object.values(r).some((v) => String(v).trim() !== ''));
      if (nonEmpty.length === 0) {
        this.fileError.set('The first sheet has no rows under the header.');
        return;
      }
      if (nonEmpty.length > 2000) {
        this.fileError.set('Up to 2,000 rows per file. Split it into smaller files.');
        return;
      }
      const missing = missingColumns(Object.keys(raw[0] ?? {}));
      if (missing.length) {
        this.fileError.set(`Missing column(s): ${missing.join(', ')}. Start from the template.`);
        return;
      }
      this.sheetRaw.set(nonEmpty);
      this.fileName.set(file.name);
      // The one full catalogue read, now that an import is under way.
      const st = this.products.status();
      if (st === 'idle' || st === 'error') void this.products.fetch();
    } catch {
      this.fileError.set('Couldn’t read that file. Save it as .xlsx and try again.');
    }
  }

  review(): void {
    this.onlyProblems.set(false);
    this.step.set(2);
  }

  startOver(): void {
    this.sheetRaw.set([]);
    this.fileName.set(null);
    this.images.set([]);
    this.outcomes.set([]);
    this.createdCategories.set([]);
    this.imageIssues.set([]);
    this.fatal.set(null);
    this.step.set(1);
  }

  // ---- Step 3: import --------------------------------------------------

  async runImport(): Promise<void> {
    this.step.set(3);
    this.fatal.set(null);
    this.progress.set(0);
    const bad = this.badGroups();
    const good = this.rows().filter((r) => !bad.has(r.group));
    const outcomes: Outcome[] = this.rows()
      .filter((r) => bad.has(r.group))
      .map((r) => ({
        row: r.row,
        name: this.rowName(r),
        status: 'skipped' as const,
        message: r.problems.join('; ') || 'Another row of this product has a problem',
      }));

    try {
      // 1) Photos: picked files are uploaded; https links are copied into
      //    our Storage (when switched on). Each distinct one once.
      const refs = good.map((r) => r.imageRef).filter((x): x is string => !!x);
      const isLink = (x: string) => /^https:/i.test(x);
      // File names match case-insensitively; link paths are case-sensitive.
      const keyOf = (x: string) => (isLink(x) ? x : x.toLowerCase());
      const wanted = [
        ...new Map(
          refs.filter((x) => !isLink(x) || this.copyImages()).map((x) => [keyOf(x), x]),
        ).values(),
      ];
      const urls = new Map<string, string>();
      const imageErrors = new Map<string, string>();
      let done = 0;
      const copyOne = async (name: string) => {
        try {
          const blob = isLink(name)
            ? await this.fetchLink(name)
            : this.images().find((f) => f.name.toLowerCase() === name.toLowerCase())!;
          urls.set(keyOf(name), await this.api.uploadImage(blob, 'products'));
        } catch (e) {
          imageErrors.set(keyOf(name), (e as Error).message || 'Couldn’t process it');
        }
        done++;
        this.progressText.set(`Copying photo ${done} of ${wanted.length}…`);
        this.progress.set(Math.round((done / Math.max(wanted.length, 1)) * 40));
      };
      const queue = [...wanted];
      await Promise.all(
        Array.from({ length: Math.min(IMAGE_CONCURRENCY, queue.length) }, async () => {
          for (let next = queue.shift(); next; next = queue.shift()) await copyOne(next);
        }),
      );
      const imageFor = (ref: string | null): string | null => {
        if (!ref) return null;
        const k = keyOf(ref);
        if (urls.has(k)) return urls.get(k)!;
        return isLink(ref) && !this.copyImages() ? ref : null;
      };

      // 2) Rows → callable, whole products per request.
      const chunks = chunkByGroup(good);
      for (const [i, chunk] of chunks.entries()) {
        this.progressText.set(`Saving products (batch ${i + 1} of ${chunks.length})…`);
        const res = await this.api.importProducts(
          chunk.map((r) => ({ ...r.data, imageUrl: imageFor(r.imageRef) })),
          { createMissingCategories: this.createMissing() },
        );
        this.createdCategories.update((l) => [...l, ...(res.createdCategories ?? [])]);
        const byRow = new Map(chunk.map((r) => [r.row, r]));
        for (const x of res.results) {
          const r = byRow.get(x.row)!;
          outcomes.push({
            row: x.row,
            name: this.rowName(r),
            status: x.status,
            message: x.message ?? '',
          });
          const imgError = r.imageRef ? imageErrors.get(keyOf(r.imageRef)) : undefined;
          if (imgError && x.status !== 'error') {
            this.imageIssues.update((l) => [
              ...l,
              {
                row: x.row,
                name: this.rowName(r),
                status: x.status,
                message:
                  x.status === 'updated'
                    ? `Photo not changed. The image couldn’t be copied: ${imgError}`
                    : `Imported without a photo. The image couldn’t be copied: ${imgError}`,
              },
            ]);
          }
        }
        this.progress.set(40 + Math.round(((i + 1) / chunks.length) * 60));
      }
      this.progressText.set('Done');
    } catch (e) {
      this.fatal.set(
        `${(e as Error).message} Products saved before this point are kept. Check the Products page before uploading the same file again, or its new products would be added twice.`,
      );
    } finally {
      this.outcomes.set(outcomes.sort((a, b) => a.row - b.row));
      this.progress.set(100);
      // Stale now: the next file reads the catalogue again, so it is checked
      // against what was just saved (no read until then).
      this.products.forget();
    }
  }

  /**
   * A photo link's bytes, to be stored in our Storage: through the server
   * first (most shop CDNs block browsers); if that fails (some sites block
   * cloud servers), loaded in the browser as a CORS image when the site
   * allows it. The admin CSP allows https images but not fetch() to other
   * sites, hence <img> + canvas. The link itself is never saved.
   */
  private async fetchLink(url: string): Promise<Blob> {
    try {
      return await this.api.fetchImageFromUrl(url);
    } catch (serverError) {
      const blob = await imageViaBrowser(url).catch(() => null);
      if (blob) return blob;
      throw serverError;
    }
  }

  async downloadErrors(): Promise<void> {
    const XLSX = await import('xlsx');
    const failed = new Set(this.result().failed.map((f) => f.row));
    const messages = new Map(this.result().failed.map((f) => [f.row, f.message]));
    const rows = this.sheetRaw()
      .map((r, i) => ({ ...r, error: messages.get(i + 2) ?? '' }))
      .filter((_, i) => failed.has(i + 2));
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(rows), 'Fix and re-upload');
    XLSX.writeFile(wb, 'zyppi-products-errors.xlsx');
  }
}
