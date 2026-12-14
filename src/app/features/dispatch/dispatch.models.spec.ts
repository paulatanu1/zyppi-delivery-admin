import { Timestamp } from 'firebase/firestore';
import {
  MIN_STALE_MS,
  activityOf,
  ago,
  orderFlagTags,
  toOnlineRider,
  toOrderFlags,
  staleAfterMs,
  toQueueOrder,
} from './dispatch.models';
import {
  defaultRiderConfig,
  examplePay,
  toCampaign,
  toRiderConfig,
} from '../rider-settings/rider-settings.models';
import { payable } from '../rider-payouts/rider-payouts.api';

const now = Date.UTC(2026, 10, 16, 6, 0);
const at = (msAgo: number) => Timestamp.fromMillis(now - msAgo);

describe('dispatch models', () => {
  it('reads what an online rider is doing', () => {
    const r = (presence: Record<string, unknown>) =>
      activityOf(
        toOnlineRider('r1', { fullName: 'Asha', presence: { at: at(10_000), ...presence } }),
        now,
      );
    expect(r({})).toBe('idle');
    expect(r({ activeOrderId: 'o1' })).toBe('delivering');
    expect(r({ offerOrderId: 'o2' })).toBe('offered');
    expect(r({ onBreakUntil: Timestamp.fromMillis(now + 60_000) })).toBe('break');
    expect(r({ at: at(5 * 60_000 + 1) })).toBe('stale');
  });

  it('"No signal" follows pingFreshSeconds, never under 5 min (QA D-8)', () => {
    expect(staleAfterMs(undefined)).toBe(MIN_STALE_MS);
    expect(staleAfterMs(180)).toBe(5 * 60_000);
    expect(staleAfterMs(300)).toBe(5 * 60_000);
    expect(staleAfterMs(600)).toBe(10 * 60_000);
    expect(staleAfterMs(Number.NaN)).toBe(MIN_STALE_MS);
    const rider = (agoMs: number) =>
      toOnlineRider('r1', { fullName: 'Asha', presence: { at: at(agoMs) } });
    // A still rider heartbeating every 250 s is not "No signal" at 4 min.
    expect(activityOf(rider(4 * 60_000), now, staleAfterMs(300))).toBe('idle');
    expect(activityOf(rider(5 * 60_000 + 1), now, staleAfterMs(300))).toBe('stale');
    expect(activityOf(rider(8 * 60_000), now, staleAfterMs(600))).toBe('idle');
    expect(activityOf(rider(10 * 60_000 + 1), now, staleAfterMs(600))).toBe('stale');
    // The default threshold is the 5 min floor.
    expect(activityOf(rider(4 * 60_000), now)).toBe('idle');
  });

  it('reads the dispatch queue', () => {
    const o = toQueueOrder('3f2a9c1b-0000', {
      status: 'out_for_delivery',
      dispatch: { state: 'issue', tried: ['a', 'b'] },
      cannotDeliver: { reason: 'wrong_address', note: 'No such house' },
      payment: { method: 'Cash on delivery' },
      totalPaise: 45000,
    });
    expect(o).toMatchObject({ shortId: '3F2A9C1B', state: 'issue', tried: 2, cod: true });
    expect(o.cannotDeliver).toEqual({ reason: 'wrong_address', note: 'No such house' });
  });

  it('reads arrivedFar, needsReview and staleStep for ops', () => {
    const none = toOrderFlags({});
    expect(none).toEqual({ arrivedFar: null, needsReview: null, staleStep: null });
    expect(orderFlagTags(none)).toEqual([]);

    const f = toOrderFlags({
      arrivedFar: { distanceM: 812.4, at: at(60_000) },
      needsReview: 'coupon_overuse',
      staleStep: { kind: 'deliver', queuedAt: at(3 * 3600_000), reportedAt: at(1000) },
    });
    expect(f.arrivedFar).toMatchObject({ distanceM: 812.4, noCoords: false });
    expect(f.staleStep?.kind).toBe('deliver');
    expect(orderFlagTags(f).map((t) => t.label)).toEqual([
      '“Delivered” saved offline, never sent',
      'Arrived 812 m from the pin',
      'Review: Coupon used past its limit',
    ]);

    const noPin = toOrderFlags({ arrivedFar: { distanceM: null, noCoords: true } });
    expect(orderFlagTags(noPin)[0].label).toBe('Arrived: address has no pin');
    const noGps = toOrderFlags({ arrivedFar: { distanceM: null } });
    expect(orderFlagTags(noGps)[0].label).toBe('Arrived: no fresh GPS');
    // Junk is ignored.
    expect(toOrderFlags({ arrivedFar: 'x', staleStep: { kind: 3 }, needsReview: '' })).toEqual(
      none,
    );
    expect(toQueueOrder('o1', { needsReview: 'coupon_overuse' }).flags.needsReview).toBe(
      'coupon_overuse',
    );
  });

  it('says how long ago', () => {
    expect(ago(at(20_000), now)).toBe('20 s ago');
    expect(ago(at(5 * 60_000), now)).toBe('5 min ago');
    expect(ago(null, now)).toBe('—');
  });
});

describe('rider settings models', () => {
  it('fills defaults and keeps area overrides', () => {
    const c = toRiderConfig({
      pay: { a1: { basePaise: 3000 } },
      slotTemplates: { a1: [{ start: '08:00', end: '12:00' }] },
    });
    expect(c.pay['default']).toEqual(defaultRiderConfig().pay['default']);
    expect(c.pay['a1'].basePaise).toBe(3000);
    expect(c.slotTemplates['default']).toHaveLength(4);
    expect(c.slotTemplates['a1'][0]).toEqual({
      start: '08:00',
      end: '12:00',
      capacity: 5,
      bonusPaise: 0,
    });
  });

  it('works out example pay like the server', () => {
    const r = { basePaise: 2500, perKmPaise: 600, minPaise: 3000, maxPaise: 8000 };
    expect(examplePay(r, 0)).toBe(3000);
    expect(examplePay(r, 2)).toBe(2500 + 1560);
    expect(examplePay(r, 20)).toBe(8000);
  });

  it('reads campaigns and payable balances', () => {
    expect(toCampaign('c1', { title: 'x', kind: 'weekly_target', active: false })).toMatchObject({
      kind: 'weekly_target',
      active: false,
      serviceAreaIds: [],
    });
    expect(payable(50000, 12000)).toBe(38000);
    expect(payable(5000, 12000)).toBe(0);
  });
});
