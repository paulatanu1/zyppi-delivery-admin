import { ImportRow } from '../catalog/catalog.api';
import { rupeesToPaise } from '../catalog/catalog.models';

/** Header row of the bulk-upload template, in order (the catalogue sheet layout). */
export const TEMPLATE_COLUMNS = [
  'product_id',
  'key',
  'name',
  'description',
  'category',
  'subcategory',
  'variant',
  'Purchase Price (₹)',
  'Sell to Me Price (₹)',
  'Actual Sale Price (₹)',
  'Product MRP (₹)',
  'image',
  'active',
] as const;

type Column =
  | 'product_id'
  | 'key'
  | 'name'
  | 'description'
  | 'category'
  | 'subcategory'
  | 'variant'
  | 'cost'
  | 'price'
  | 'mrp'
  | 'image'
  | 'active';

/** Sale price minus purchase price above this (paise) is flagged for a second look. */
export const MARGIN_WARN_PAISE = 1000;

/** Header spellings people actually use → template column. */
const ALIASES: Record<string, Column> = {
  product_id: 'product_id',
  id: 'product_id',
  key: 'key',
  group: 'key',
  name: 'name',
  product: 'name',
  product_name: 'name',
  description: 'description',
  category: 'category',
  subcategory: 'subcategory',
  sub_category: 'subcategory',
  variant: 'variant',
  size: 'variant',
  unit: 'variant',
  price: 'price',
  selling_price: 'price',
  sale_price: 'price',
  actual_sale_price: 'price',
  mrp: 'mrp',
  product_mrp: 'mrp',
  cost: 'cost',
  cost_price: 'cost',
  purchase_price: 'cost',
  // "Sell to Me Price (₹)" is recognised but not imported.
  image: 'image',
  image_url: 'image',
  photo: 'image',
  active: 'active',
  show_in_app: 'active',
  status: 'active',
};

export interface ParsedRow {
  /** Spreadsheet row number (header = 1). */
  row: number;
  data: ImportRow;
  /** Raw `image` cell: an https URL or a file name to match. */
  imageRef: string | null;
  problems: string[];
  /** Worth a look, but the row is still imported. */
  warnings: string[];
  /** Grouping key, same rule as the server. */
  group: string;
  /** Category › sub-category of the whole product (from its first rows). */
  place: string;
  /** "Dairy" / "Dairy › Milk Powder" when the import will create it. */
  newCategory: string | null;
}

/** What is already live, for new-category and duplicate checks. */
export interface ParseContext {
  categories: { id: string; name: string; parentId: string | null }[];
  products: { id: string; name: string }[];
  /** Off: unknown categories are problems, as the server would report. */
  createMissingCategories: boolean;
}

const cell = (v: unknown): string => (v == null ? '' : String(v).trim());
const low = (v: string | null | undefined) => (v ?? '').trim().toLowerCase();

function normalizeHeader(h: string): Column | null {
  const k = h
    .toLowerCase()
    .replace(/\(.*?\)/g, '')
    .trim()
    .replace(/[\s-]+/g, '_');
  return ALIASES[k] ?? null;
}

function parseActive(v: string): boolean | null | 'bad' {
  if (!v) return null;
  const k = v.toLowerCase();
  if (['yes', 'y', 'true', '1', 'active', 'show', 'on'].includes(k)) return true;
  if (['no', 'n', 'false', '0', 'hidden', 'hide', 'off'].includes(k)) return false;
  return 'bad';
}

/**
 * Sheet rows (objects keyed by header, as SheetJS returns) → typed rows with
 * every problem we can spot before talking to the server.
 */
export function parseRows(
  sheet: Record<string, unknown>[],
  imageFiles: string[] = [],
  ctx?: ParseContext,
): ParsedRow[] {
  const files = new Set(imageFiles.map((f) => f.toLowerCase()));
  const parsed = sheet.map((raw, i): ParsedRow => {
    const get: Partial<Record<Column, string>> = {};
    for (const [h, v] of Object.entries(raw)) {
      const col = normalizeHeader(h);
      if (col && !get[col]) get[col] = cell(v);
    }
    const problems: string[] = [];
    const warnings: string[] = [];
    const price = get.price ? rupeesToPaise(get.price) : null;
    const cost = get.cost ? rupeesToPaise(get.cost) : null;
    if (get.cost && cost === null)
      problems.push(`Purchase price “${get.cost}” isn’t a valid amount`);
    if (cost !== null && price !== null) {
      if (cost > price) warnings.push('Purchase price is above the sale price');
      else if (price - cost > MARGIN_WARN_PAISE) {
        warnings.push(`Margin ₹${(price - cost) / 100} is above ₹${MARGIN_WARN_PAISE / 100}`);
      }
    }
    const mrp = get.mrp ? rupeesToPaise(get.mrp) : null;
    if (get.price && price === null) problems.push(`Price “${get.price}” isn’t a valid amount`);
    if (get.mrp && mrp === null) problems.push(`MRP “${get.mrp}” isn’t a valid amount`);
    if (price !== null && price <= 0) problems.push('Price must be more than ₹0');
    if (price !== null && mrp !== null && mrp < price) problems.push('MRP is below the price');
    const hasVariant = !!(get.variant || get.price || get.mrp);
    if (hasVariant && !get.variant) problems.push('Size/variant is empty');
    if (hasVariant && price === null && !get.price) problems.push('Price is empty');
    if (!hasVariant && !get.product_id) problems.push('Add a size and price');

    const active = parseActive(get.active ?? '');
    if (active === 'bad') problems.push(`Active must be yes or no (got “${get.active}”)`);

    let imageRef: string | null = get.image || null;
    if (imageRef && !/^https:\/\//i.test(imageRef)) {
      const base = imageRef.split(/[\\/]/).pop()!.toLowerCase();
      if (!files.has(base)) problems.push(`Image file “${imageRef}” wasn’t selected`);
      imageRef = imageRef.split(/[\\/]/).pop()!;
    }

    const productId = get.product_id || null;
    const key = get.key || null;
    const group = productId
      ? `id:${productId}`
      : key
        ? `key:${key.toLowerCase()}`
        : `name:${(get.name ?? '').toLowerCase()}|${(get.category ?? '').toLowerCase()}`;

    return {
      row: i + 2,
      group,
      imageRef,
      problems,
      warnings,
      place: '',
      newCategory: null,
      data: {
        row: i + 2,
        productId,
        key,
        name: get.name || null,
        description: get.description || null,
        category: get.category || null,
        subcategory: get.subcategory || null,
        variant: get.variant || null,
        pricePaise: price,
        mrpPaise: mrp,
        imageUrl: null,
        active: active === 'bad' ? null : active,
        costPaise: cost,
      },
    };
  });

  // Group checks: a new product needs a name and a category somewhere in its rows.
  const groups = new Map<string, ParsedRow[]>();
  for (const r of parsed) groups.set(r.group, [...(groups.get(r.group) ?? []), r]);
  const live = new Map((ctx?.products ?? []).map((p) => [low(p.name), p]));
  for (const rows of groups.values()) {
    const cat = rows.find((r) => r.data.category)?.data.category ?? '';
    const sub = rows.find((r) => r.data.subcategory)?.data.subcategory ?? '';
    const place = cat ? (sub ? `${cat} › ${sub}` : cat) : '';
    const fresh = ctx && cat ? newCategoryOf(ctx.categories, cat, sub) : null;
    for (const r of rows) {
      r.place = place;
      r.newCategory = fresh;
    }
    if (fresh && !ctx!.createMissingCategories) {
      for (const r of rows) r.problems.push(`“${fresh}” doesn’t exist yet`);
    }
    if (rows[0].data.productId) continue;
    const missing: string[] = [];
    const name = rows.find((r) => r.data.name)?.data.name;
    if (!name) missing.push('Name is empty');
    if (!cat) missing.push('Category is empty');
    for (const r of rows) r.problems.push(...missing);
    const twin = name ? live.get(low(name)) : undefined;
    if (twin) {
      rows[0].warnings.push(
        `A live product is already called “${twin.name}”. Put ${twin.id} in product_id to update it instead`,
      );
    }
  }
  return parsed;
}

/** The part of category › sub-category that doesn't exist yet (by id or name), else null. */
function newCategoryOf(cats: ParseContext['categories'], cat: string, sub: string): string | null {
  const top = cats.find((c) => !c.parentId && (c.id === cat || low(c.name) === low(cat)));
  if (!top) return sub ? `${cat} › ${sub}` : cat;
  if (!sub) return null;
  const child = cats.find(
    (c) => c.parentId === top.id && (c.id === sub || low(c.name) === low(sub)),
  );
  return child ? null : `${top.name} › ${sub}`;
}

/** Whole products per request, ≤ `max` rows each (server cap 300). */
export function chunkByGroup(rows: ParsedRow[], max = 250): ParsedRow[][] {
  const groups = new Map<string, ParsedRow[]>();
  for (const r of rows) groups.set(r.group, [...(groups.get(r.group) ?? []), r]);
  const chunks: ParsedRow[][] = [];
  let current: ParsedRow[] = [];
  for (const g of groups.values()) {
    if (current.length && current.length + g.length > max) {
      chunks.push(current);
      current = [];
    }
    current.push(...g);
  }
  if (current.length) chunks.push(current);
  return chunks;
}

/** True if the sheet has at least the columns we need to make sense of it. */
export function missingColumns(headers: string[]): string[] {
  const cols = new Set(headers.map(normalizeHeader).filter(Boolean));
  const need: Column[] = ['variant', 'price'];
  return need.filter((c) => !cols.has(c));
}
