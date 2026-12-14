import { Product } from './catalog.models';
import {
  FetchProductPage,
  NO_PRODUCT_FILTER,
  ProductFilter,
  ProductPager,
  ProductQueryPlan,
  idLike,
  matchesPlan,
  mergeProducts,
  productQueryPlan,
  searchWords,
} from './product-query';

const product = (id: string, name: string, extra: Partial<Product> = {}): Product => ({
  id,
  name,
  description: '',
  categoryId: 'dairy',
  subcategoryId: null,
  imageUrl: null,
  isActive: true,
  brand: null,
  variants: [],
  updatedAt: null,
  ...extra,
});

const filter = (f: Partial<ProductFilter>): ProductFilter => ({ ...NO_PRODUCT_FILTER, ...f });

describe('productQueryPlan', () => {
  it('browses the whole list by name with no filter', () => {
    const plan = productQueryPlan(NO_PRODUCT_FILTER);
    expect(plan).toMatchObject({ mode: 'browse', equals: [], keyword: null, orderByName: true });
  });

  it('adds isActive for a status (needs the isActive + name index)', () => {
    expect(productQueryPlan(filter({ status: 'hidden' })).equals).toEqual([['isActive', false]]);
    expect(productQueryPlan(filter({ status: 'active' }))).toMatchObject({
      equals: [['isActive', true]],
      orderByName: true,
    });
  });

  it('filters a category on the right field and skips orderBy (no composite index)', () => {
    expect(productQueryPlan(filter({ categoryId: 'dairy' }))).toMatchObject({
      equals: [['categoryId', 'dairy']],
      orderByName: false,
    });
    expect(
      productQueryPlan(filter({ categoryId: 'milk', categoryIsSub: true, status: 'active' })),
    ).toMatchObject({
      equals: [
        ['isActive', true],
        ['subcategoryId', 'milk'],
      ],
      orderByName: false,
    });
  });

  it('searches on the longest typed word, lower-cased and capped at 30 chars', () => {
    const plan = productQueryPlan(filter({ search: 'Amul  Toned-Milk' }));
    expect(plan).toMatchObject({ mode: 'search', keyword: 'toned', orderByName: false });
    expect(plan.words).toEqual(['amul', 'toned', 'milk']);
    const long = 'x'.repeat(40);
    expect(productQueryPlan(filter({ search: long })).keyword).toBe('x'.repeat(30));
  });

  it('keeps the status on the server in a search, the category on the client', () => {
    const plan = productQueryPlan(
      filter({ search: 'milk', status: 'active', categoryId: 'dairy' }),
    );
    expect(plan.equals).toEqual([['isActive', true]]);
  });

  it('treats one letter as too short and browses instead', () => {
    expect(productQueryPlan(filter({ search: 'm' }))).toMatchObject({
      mode: 'browse',
      tooShort: true,
    });
    expect(productQueryPlan(filter({ search: '' })).tooShort).toBe(false);
  });

  it('tries an id only for id-looking text', () => {
    expect(idLike('8f1c2a90-1111-4c4c-9999-000000000000')).not.toBeNull();
    expect(idLike('chocolate')).toBeNull();
    expect(idLike('a/b-12345678')).toBeNull();
    expect(productQueryPlan(filter({ search: 'milk' })).idGuess).toBeNull();
  });

  it('splits words like the server keywords', () => {
    expect(searchWords("Haldiram's Bhujia 200g")).toEqual(['haldiram', 's', 'bhujia', '200g']);
  });
});

describe('matchesPlan', () => {
  const milk = product('p1', 'Toned Milk', { brand: 'Amul', subcategoryId: 'milk' });

  it('needs every typed word to start a word of the name or brand', () => {
    const f = filter({ search: 'amul mil' });
    expect(matchesPlan(milk, f, productQueryPlan(f))).toBe(true);
    const g = filter({ search: 'amul curd' });
    expect(matchesPlan(milk, g, productQueryPlan(g))).toBe(false);
  });

  it('checks category (top or sub) and status on search hits', () => {
    const f = filter({ search: 'milk', categoryId: 'milk' });
    expect(matchesPlan(milk, f, productQueryPlan(f))).toBe(true);
    const g = filter({ search: 'milk', categoryId: 'bakery' });
    expect(matchesPlan(milk, g, productQueryPlan(g))).toBe(false);
    const h = filter({ search: 'milk', status: 'hidden' });
    expect(matchesPlan(milk, h, productQueryPlan(h))).toBe(false);
  });

  it('lets an exact id hit through', () => {
    const id = '8f1c2a90-1111-4c4c-9999-000000000000';
    const f = filter({ search: id });
    expect(matchesPlan(product(id, 'Bread'), f, productQueryPlan(f))).toBe(true);
  });
});

describe('mergeProducts', () => {
  it('appends a page without repeating products', () => {
    const a = product('a', 'A');
    const b = product('b', 'B');
    const c = product('c', 'C');
    expect(mergeProducts([a, b], [b, c, c]).map((p) => p.id)).toEqual(['a', 'b', 'c']);
  });
});

/** A fake server over a fixed catalogue, paged by index. */
function fakeServer(all: Product[]) {
  const calls: { plan: ProductQueryPlan; after: number | null; size: number }[] = [];
  const fetch: FetchProductPage<number> = async (plan, after, size) => {
    calls.push({ plan, after, size });
    let rows = [...all];
    for (const [f, v] of plan.equals) rows = rows.filter((p) => p[f] === v);
    if (plan.keyword) {
      rows = rows.filter((p) => searchWords(p.name).some((w) => w.startsWith(plan.keyword!)));
    }
    if (plan.orderByName) rows.sort((x, y) => x.name.localeCompare(y.name));
    const start = after ?? 0;
    const items = rows.slice(start, start + size);
    return { items, cursor: start + items.length, more: items.length === size };
  };
  return { fetch, calls };
}

describe('ProductPager', () => {
  const catalogue = Array.from({ length: 7 }, (_, i) =>
    product(`p${i}`, `Item ${String.fromCharCode(71 - i)}`, { isActive: i % 2 === 0 }),
  );

  it('loads the first page, then more, in name order', async () => {
    const server = fakeServer(catalogue);
    const pager = new ProductPager(server.fetch, undefined, 3);
    await pager.reset(NO_PRODUCT_FILTER);
    expect(pager.status()).toBe('ready');
    expect(pager.items().map((p) => p.name)).toEqual(['Item A', 'Item B', 'Item C']);
    expect(pager.more()).toBe(true);
    await pager.loadMore();
    await pager.loadMore();
    expect(pager.items()).toHaveLength(7);
    expect(pager.more()).toBe(false);
    expect(server.calls.map((c) => c.after)).toEqual([null, 3, 6]);
    expect(server.calls.every((c) => c.size === 3)).toBe(true);
  });

  it('sends the status filter to the server', async () => {
    const server = fakeServer(catalogue);
    const pager = new ProductPager(server.fetch, undefined, 50);
    await pager.reset(filter({ status: 'hidden' }));
    expect(pager.items().every((p) => !p.isActive)).toBe(true);
    expect(pager.items()).toHaveLength(3);
    expect(server.calls[0].plan.equals).toEqual([['isActive', false]]);
  });

  it('searches by keyword and adds an exact id hit first', async () => {
    const id = '8f1c2a90-1111-4c4c-9999-000000000000';
    const extra = product(id, 'Brown Bread');
    const server = fakeServer([...catalogue, product('m1', 'Toned Milk')]);
    const pager = new ProductPager(server.fetch, async (x) => (x === id ? extra : null));
    await pager.reset(filter({ search: 'tone' }));
    expect(pager.items().map((p) => p.id)).toEqual(['m1']);
    await pager.reset(filter({ search: id }));
    expect(pager.items().map((p) => p.id)).toEqual([id]);
  });

  it('drops a slow answer for a filter that has since changed', async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const server = fakeServer(catalogue);
    const slow: FetchProductPage<number> = async (plan, after, size) => {
      if (plan.equals.length) await gate;
      return server.fetch(plan, after, size);
    };
    const pager = new ProductPager(slow, undefined, 50);
    const first = pager.reset(filter({ status: 'active' }));
    await pager.reset(NO_PRODUCT_FILTER);
    release();
    await first;
    expect(pager.items()).toHaveLength(7);
  });

  it('a filter change during "load more" does not leave it stuck (QA A1)', async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    let hold = false;
    const server = fakeServer(catalogue);
    const gated: FetchProductPage<number> = async (plan, after, size) => {
      if (hold && after !== null) await gate;
      return server.fetch(plan, after, size);
    };
    const pager = new ProductPager(gated, undefined, 3);
    await pager.reset(NO_PRODUCT_FILTER);
    hold = true;
    const stale = pager.loadMore();
    expect(pager.loadingMore()).toBe(true);
    await pager.reset(NO_PRODUCT_FILTER);
    expect(pager.loadingMore()).toBe(false);
    release();
    await stale;
    expect(pager.loadingMore()).toBe(false);
    expect(pager.items()).toHaveLength(3);
    hold = false;
    await pager.loadMore();
    expect(pager.items()).toHaveLength(6);
  });

  it('shows an error state and recovers on reload', async () => {
    let fail = true;
    const server = fakeServer(catalogue);
    const flaky: FetchProductPage<number> = async (...a) => {
      if (fail) throw Object.assign(new Error('x'), { code: 'permission-denied' });
      return server.fetch(...a);
    };
    const pager = new ProductPager(flaky);
    await pager.reset(NO_PRODUCT_FILTER);
    expect(pager.status()).toBe('error');
    expect(pager.error()).toContain('role');
    fail = false;
    await pager.reload();
    expect(pager.status()).toBe('ready');
    expect(pager.items()).toHaveLength(7);
  });
});
