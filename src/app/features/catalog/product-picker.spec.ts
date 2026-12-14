import { signal } from '@angular/core';
import { Product } from './catalog.models';
import { ProductLookup, ProductPicker } from './product-picker';

const product = (id: string, name: string, isActive = true): Product => ({
  id,
  name,
  description: '',
  categoryId: 'c',
  subcategoryId: null,
  imageUrl: null,
  isActive,
  brand: null,
  variants: [],
  updatedAt: null,
});

const tick = () => new Promise((r) => setTimeout(r, 5));

function fakeLookup(all: Product[]) {
  const searches: { word: string; n?: number; activeOnly?: boolean }[] = [];
  const byIds: string[][] = [];
  const api: ProductLookup = {
    async searchProducts(word, n, activeOnly) {
      searches.push({ word, n, activeOnly });
      return all.filter(
        (p) =>
          (!activeOnly || p.isActive) &&
          p.name
            .toLowerCase()
            .split(/\s+/)
            .some((w) => w.startsWith(word)),
      );
    },
    async productsByIds(ids) {
      const want = [...ids];
      byIds.push(want);
      return new Map(all.filter((p) => want.includes(p.id)).map((p) => [p.id, p]));
    },
  };
  return { api, searches, byIds };
}

describe('ProductPicker', () => {
  const all = [
    product('a', 'Toned Milk'),
    product('b', 'Milk Bread'),
    product('c', 'Old Milk Powder', false),
  ];

  it('asks the server for the longest word and keeps hits matching every word', async () => {
    const f = fakeLookup(all);
    const picker = new ProductPicker(f.api, signal<string[]>([]), { delayMs: 0 });
    picker.search('milk  TON');
    await tick();
    expect(f.searches).toEqual([{ word: 'milk', n: 20, activeOnly: undefined }]);
    expect(picker.options().map((o) => o.value)).toEqual(['a']);
  });

  it('does not search under 2 letters', async () => {
    const f = fakeLookup(all);
    const picker = new ProductPicker(f.api, signal<string[]>([]), { delayMs: 0 });
    picker.search('m');
    await tick();
    expect(f.searches).toHaveLength(0);
    expect(picker.options()).toEqual([]);
  });

  it('only searches products in the app when asked, and marks hidden ones', async () => {
    const f = fakeLookup(all);
    const active = new ProductPicker(f.api, signal<string[]>([]), {
      activeOnly: true,
      delayMs: 0,
    });
    active.search('milk');
    await tick();
    expect(active.options().map((o) => o.value)).toEqual(['a', 'b']);
    const marked = new ProductPicker(f.api, signal<string[]>([]), {
      markHidden: true,
      delayMs: 0,
    });
    marked.search('powder');
    await tick();
    expect(marked.options()).toEqual([{ label: 'Old Milk Powder (hidden)', value: 'c' }]);
  });

  it('names chosen ids once, and says when one is gone', async () => {
    const f = fakeLookup(all);
    const chosen = signal(['b', 'gone']);
    const picker = new ProductPicker(f.api, chosen);
    expect(picker.label('b')).toBeUndefined();
    await picker.ensure(chosen());
    await picker.ensure(chosen());
    expect(f.byIds).toEqual([['b', 'gone']]);
    expect(picker.label('b')).toBe('Milk Bread');
    expect(picker.label('gone')).toBeNull();
    expect(picker.options()).toEqual([{ label: 'Milk Bread', value: 'b' }]);
  });
});
