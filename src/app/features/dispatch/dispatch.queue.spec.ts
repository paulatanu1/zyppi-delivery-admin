import { deleteApp, initializeApp } from 'firebase/app';
import {
  collection,
  getFirestore,
  limit,
  query,
  queryEqual,
  terminate,
  where,
} from 'firebase/firestore';
import { queueQuery } from './dispatch.api';
import { QUEUE_STATES, QUEUE_STATUSES, isQueueOrder, toQueueOrder } from './dispatch.models';

/** Batch 7 (F8): cancelled orders must not fill the dispatch queue's limit. */
describe('dispatch queue', () => {
  const app = initializeApp({ projectId: 'demo-queue-spec', apiKey: 'demo' }, 'queue-spec');
  const db = getFirestore(app);
  afterAll(async () => {
    await terminate(db);
    await deleteApp(app);
  });

  it('filters on open order statuses in the query, next to the dispatch state', () => {
    // Building it also proves the SDK accepts two `in` filters.
    const q = queueQuery(db);
    const expected = query(
      collection(db, 'orders'),
      where('dispatch.state', 'in', ['unassigned', 'offered', 'issue']),
      where('status', 'in', ['placed', 'packed', 'out_for_delivery']),
      limit(200),
    );
    expect(queryEqual(q, expected)).toBe(true);
    const oldQuery = query(
      collection(db, 'orders'),
      where('dispatch.state', 'in', ['unassigned', 'offered', 'issue']),
      limit(200),
    );
    expect(queryEqual(q, oldQuery)).toBe(false);
  });

  it('never asks for cancelled or delivered orders', () => {
    expect(QUEUE_STATUSES).not.toContain('cancelled');
    expect(QUEUE_STATUSES).not.toContain('delivered');
    expect(QUEUE_STATES).toEqual(['unassigned', 'offered', 'issue']);
  });

  it('drops a cancelled order that still says unassigned', () => {
    const rows = [
      toQueueOrder('a', { status: 'placed', dispatch: { state: 'unassigned' } }),
      toQueueOrder('b', { status: 'cancelled', dispatch: { state: 'unassigned' } }),
      toQueueOrder('c', { status: 'delivered', dispatch: { state: 'issue' } }),
      toQueueOrder('d', { status: 'out_for_delivery', dispatch: { state: 'issue' } }),
      toQueueOrder('e', { status: 'packed', dispatch: { state: 'assigned' } }),
    ];
    expect(rows.filter(isQueueOrder).map((o) => o.id)).toEqual(['a', 'd']);
  });
});
