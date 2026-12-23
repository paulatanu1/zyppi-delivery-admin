import { Timestamp } from 'firebase/firestore';
import {
  CategoryRequest,
  groupCategoryRequests,
  similarNames,
  toCategoryRequest,
  toSellerProduct,
  waited,
} from './approvals.api';

const at = (ms: number) => Timestamp.fromMillis(ms);
const req = (over: Partial<CategoryRequest>): CategoryRequest => ({
  id: 'r',
  name: 'Peanuts',
  parentId: 'c1',
  sellerId: 's1',
  sellerName: 'Paul Stores',
  productId: 'p1',
  status: 'pending',
  subcategoryId: null,
  reviewNote: null,
  at: at(1000),
  ...over,
});

describe('catalogue approvals helpers', () => {
  it('groups the same sub-category name under one parent, oldest first', () => {
    const groups = groupCategoryRequests([
      req({ id: 'a', name: 'Cold-pressed oils', parentId: 'oil', at: at(3000) }),
      req({
        id: 'b',
        name: 'cold-pressed oils ',
        parentId: 'oil',
        sellerName: 'Sen',
        at: at(2000),
      }),
      req({ id: 'c', name: 'Cold-pressed oils', parentId: 'other', at: at(5000) }),
      req({ id: 'd', name: 'Puja items', parentId: 'home', at: at(1000) }),
    ]);
    expect(groups.map((g) => g.requests.map((r) => r.id))).toEqual([['d'], ['a', 'b'], ['c']]);
    expect(groups[1].sellers).toEqual(['Paul Stores', 'Sen']);
    expect(groups[1].at?.toMillis()).toBe(2000);
  });

  it('finds similar existing names by shared words', () => {
    expect(similarNames('Cold-pressed oils', ['Mustard oil', 'Ghee', 'Pressed juices'])).toEqual([
      'Pressed juices',
    ]);
    expect(similarNames('Peanut', ['Peanuts & nuts', 'Dals'])).toEqual(['Peanuts & nuts']);
    expect(similarNames('Oil', ['Mustard oil'])).toEqual([]);
  });

  it('says how long something waited', () => {
    const now = 10 * 24 * 3600 * 1000;
    expect(waited(at(now - 5 * 60000), now)).toBe('5 min');
    expect(waited(at(now - 2 * 3600000), now)).toBe('2 h');
    expect(waited(at(now - 3 * 24 * 3600000), now)).toBe('3 d');
    expect(waited(null, now)).toBe('—');
  });

  it('reads products and requests defensively', () => {
    const p = toSellerProduct('p1', {
      name: 'Roasted Peanuts',
      categoryId: 'c1',
      review: 'odd',
      createdBySeller: 's1',
      createdBySellerName: 'Paul Stores',
      variants: [{ id: 'v1', label: '200 g', mrpPaise: 4000, pricePaise: 4000 }],
    });
    expect(p.review).toBe('pending');
    expect(p.sellerName).toBe('Paul Stores');
    expect(p.variants[0].label).toBe('200 g');
    const r = toCategoryRequest('r1', { name: 'Peanuts', status: 'approved', productId: '' });
    expect(r.status).toBe('approved');
    expect(r.productId).toBeNull();
  });
});
