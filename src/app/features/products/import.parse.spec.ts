import { chunkByGroup, missingColumns, parseRows } from './import.parse';

describe('parseRows', () => {
  it('reads template rows, aliases and rupee amounts', () => {
    const [a, b] = parseRows([
      {
        Key: 'ghee',
        'Product name': 'Amul Ghee',
        Category: 'Dairy',
        Size: '500 ml',
        'Price (₹)': '320',
        MRP: '₹340',
        Active: 'yes',
      },
      { key: 'ghee', variant: '1 L', price: 620, mrp: 650 },
    ]);
    expect(a.problems).toEqual([]);
    expect(a.data).toMatchObject({
      row: 2,
      name: 'Amul Ghee',
      variant: '500 ml',
      pricePaise: 32000,
      mrpPaise: 34000,
      active: true,
    });
    expect(b.data).toMatchObject({ row: 3, pricePaise: 62000 });
    expect(a.group).toBe(b.group);
  });

  it('flags bad amounts, MRP below price and bad yes/no', () => {
    const [r] = parseRows([
      { name: 'X', category: 'Dairy', variant: '1', price: '12.345', mrp: '5', active: 'maybe' },
    ]);
    expect(r.problems).toEqual([
      'Price “12.345” isn’t a valid amount',
      'Active must be yes or no (got “maybe”)',
    ]);
    const [s] = parseRows([{ name: 'X', category: 'Dairy', variant: '1', price: '10', mrp: '5' }]);
    expect(s.problems).toEqual(['MRP is below the price']);
  });

  it('needs a name and category for new products, not for updates', () => {
    const rows = parseRows([
      { key: 'k', variant: '1', price: 10 },
      { product_id: 'p1', price: 12, variant: '1 kg' },
      { product_id: 'p2', active: 'no' },
    ]);
    expect(rows[0].problems).toEqual(['Name is empty', 'Category is empty']);
    expect(rows[1].problems).toEqual([]);
    expect(rows[2].problems).toEqual([]);
  });

  it('matches image file names to the selected photos', () => {
    const rows = parseRows(
      [
        { name: 'A', category: 'C', variant: '1', price: 1, image: 'photos/Ghee.JPG' },
        { name: 'B', category: 'C', variant: '1', price: 1, image: 'missing.png' },
        { name: 'C', category: 'C', variant: '1', price: 1, image: 'https://cdn.x/c.png' },
      ],
      ['ghee.jpg'],
    );
    expect(rows[0].problems).toEqual([]);
    expect(rows[0].imageRef).toBe('Ghee.JPG');
    expect(rows[1].problems).toEqual(['Image file “missing.png” wasn’t selected']);
    expect(rows[2].imageRef).toBe('https://cdn.x/c.png');
  });
});

describe('chunkByGroup', () => {
  it('never splits a product across requests', () => {
    const rows = parseRows(
      Array.from({ length: 5 }, (_, i) => ({
        key: `k${Math.floor(i / 2)}`,
        name: 'N',
        category: 'C',
        variant: `${i}`,
        price: 1,
      })),
    );
    const chunks = chunkByGroup(rows, 3);
    expect(chunks.map((c) => c.length)).toEqual([2, 3]);
    // k0 | k1 + k2: each product's rows stay in one request.
    expect(chunks.map((c) => [...new Set(c.map((r) => r.group))])).toEqual([
      ['key:k0'],
      ['key:k1', 'key:k2'],
    ]);
  });
});

describe('missingColumns', () => {
  it('needs size and price columns', () => {
    expect(missingColumns(['Name', 'Size', 'Price (₹)'])).toEqual([]);
    expect(missingColumns(['name'])).toEqual(['variant', 'price']);
  });
});

describe('catalogue sheet layout (v4)', () => {
  const header = (over: Record<string, unknown>) => ({
    product_id: '',
    key: '',
    name: '',
    description: '',
    category: '',
    subcategory: '',
    variant: '',
    'Purchase Price (₹)': '',
    'Sell to Me Price (₹)': '',
    'Actual Sale Price (₹)': '',
    'Product MRP (₹)': '',
    image: '',
    active: '',
    ...over,
  });
  const ctx = {
    categories: [
      { id: 'c-dairy', name: 'Dairy', parentId: null },
      { id: 's-milk', name: 'Milk & Curd', parentId: 'c-dairy' },
    ],
    products: [{ id: 'p-toned', name: 'Toned Milk' }],
    createMissingCategories: true,
  };

  it('maps the rupee columns and ignores “Sell to Me Price”', () => {
    expect(missingColumns(Object.keys(header({})))).toEqual([]);
    const [r] = parseRows([
      header({
        key: 'ghee',
        name: 'AMUL Ghee',
        category: 'Dairy',
        variant: '500 ml',
        'Purchase Price (₹)': 300,
        'Sell to Me Price (₹)': 999,
        'Actual Sale Price (₹)': 308,
        'Product MRP (₹)': 320,
        image: 'https://cdn.example.com/ghee.jpg',
      }),
    ]);
    expect(r.problems).toEqual([]);
    expect(r.warnings).toEqual([]);
    expect(r.data).toMatchObject({ costPaise: 30000, pricePaise: 30800, mrpPaise: 32000 });
    expect(r.imageRef).toBe('https://cdn.example.com/ghee.jpg');
  });

  it('warns on wide margins and cost above price without blocking', () => {
    const [a, b] = parseRows([
      header({
        name: 'Atta',
        category: 'Dairy',
        variant: '10 kg',
        'Purchase Price (₹)': 400,
        'Actual Sale Price (₹)': 425,
      }),
      header({
        name: 'Oil',
        category: 'Dairy',
        variant: '1 L',
        'Purchase Price (₹)': 150,
        'Actual Sale Price (₹)': 140,
      }),
    ]);
    expect(a.problems).toEqual([]);
    expect(a.warnings).toEqual(['Margin ₹25 is above ₹10']);
    expect(b.warnings).toEqual(['Purchase price is above the sale price']);
    const [c] = parseRows([
      header({
        name: 'X',
        category: 'Dairy',
        variant: '1',
        'Purchase Price (₹)': 'abc',
        'Actual Sale Price (₹)': 5,
      }),
    ]);
    expect(c.problems).toEqual(['Purchase price “abc” isn’t a valid amount']);
  });

  it('marks new categories, and blocks them when creating is off', () => {
    const rows = [
      header({
        key: 'p',
        name: 'Powder',
        category: 'dairy',
        subcategory: 'Milk Powder',
        variant: '1',
        'Actual Sale Price (₹)': 5,
      }),
      header({ key: 'p', variant: '2', 'Actual Sale Price (₹)': 9 }),
      header({
        key: 's',
        name: 'Soap',
        category: 'Personal Care',
        variant: '1',
        'Actual Sale Price (₹)': 5,
      }),
      header({
        key: 'm',
        name: 'Curd',
        category: 'Dairy',
        subcategory: 'milk & curd',
        variant: '1',
        'Actual Sale Price (₹)': 5,
      }),
    ];
    const on = parseRows(rows, [], ctx);
    expect(on.map((r) => r.newCategory)).toEqual([
      'Dairy › Milk Powder',
      'Dairy › Milk Powder',
      'Personal Care',
      null,
    ]);
    expect(on[1].place).toBe('dairy › Milk Powder');
    expect(on.every((r) => r.problems.length === 0)).toBe(true);
    const off = parseRows(rows, [], { ...ctx, createMissingCategories: false });
    expect(off[2].problems).toEqual(['“Personal Care” doesn’t exist yet']);
    expect(off[3].problems).toEqual([]);
  });

  it('warns when a new product has the name of a live one', () => {
    const [r, u] = parseRows(
      [
        header({
          name: 'toned milk',
          category: 'Dairy',
          variant: '1 L',
          'Actual Sale Price (₹)': 54,
        }),
        header({
          product_id: 'p-toned',
          name: 'Toned Milk',
          variant: '1 L',
          'Actual Sale Price (₹)': 54,
        }),
      ],
      [],
      ctx,
    );
    expect(r.warnings[0]).toContain('p-toned');
    expect(u.warnings).toEqual([]);
  });
});
