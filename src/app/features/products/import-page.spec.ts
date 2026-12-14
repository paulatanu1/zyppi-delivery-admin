import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Live } from '../../core/firebase/live';
import { CatalogApi } from '../catalog/catalog.api';
import { Category, Product } from '../catalog/catalog.models';
import { ImportPage } from './import-page';

const flush = () => new Promise((r) => setTimeout(r, 0));

function fakeLive<T>(value: T): Live<T> {
  return {
    value: signal(value),
    status: signal('ready' as const),
    error: signal(null),
    retry: () => undefined,
  } as unknown as Live<T>;
}

describe('ImportPage catalogue read (QA A3)', () => {
  let reads: number;
  let page: ImportPage;

  beforeEach(() => {
    reads = 0;
    TestBed.configureTestingModule({
      providers: [
        {
          provide: CatalogApi,
          useValue: {
            watchCategories: () => fakeLive<Category[]>([]),
            allProducts: async (): Promise<Product[]> => {
              reads++;
              return [];
            },
          },
        },
      ],
    });
    page = TestBed.runInInjectionContext(() => new ImportPage());
  });

  const pick = async (name = 'products.csv') => {
    const file = new File(['name,variant,price\nMilk,1 L,60\n'], name, { type: 'text/csv' });
    page.onSheetPicked({ target: { files: [file], value: '' } } as unknown as Event);
    for (let i = 0; i < 20 && page.products.status() !== 'ready'; i++) await flush();
  };

  it('opening the page reads no products', async () => {
    await flush();
    expect(reads).toBe(0);
    expect(page.products.status()).toBe('idle');
  });

  it('choosing a file reads them once; another file before importing reads nothing more', async () => {
    await pick();
    expect(page.fileName()).toBe('products.csv');
    expect(reads).toBe(1);
    expect(page.liveReady()).toBe(true);
    await pick('other.csv');
    expect(reads).toBe(1);
  });

  it('after an import the next file reads them again (and nothing is read until then)', async () => {
    await pick();
    page.products.forget(); // what runImport() does when it finishes
    await flush();
    expect(reads).toBe(1);
    expect(page.liveReady()).toBe(false);
    await pick('next.csv');
    expect(reads).toBe(2);
  });
});
