import { Timestamp } from 'firebase/firestore';

/** zyppi-APP functions/src/dispatch (rider app). */
export type DispatchState =
  'searching' | 'offered' | 'assigned' | 'manual' | 'unassigned' | 'issue';

export interface OnlineRider {
  id: string;
  name: string;
  phone: string;
  serviceAreaId: string;
  activeOrderId: string | null;
  offerOrderId: string | null;
  onBreakUntil: Timestamp | null;
  pingAt: Timestamp | null;
  lat: number | null;
  lng: number | null;
  inSlot: boolean;
  codBalancePaise: number;
}

export interface QueueOrder {
  id: string;
  shortId: string;
  status: string;
  serviceAreaId: string;
  placedAt: Timestamp | null;
  totalPaise: number;
  cod: boolean;
  state: DispatchState;
  tried: number;
  offerRiderId: string | null;
  offerExpiresAt: Timestamp | null;
  riderId: string | null;
  riderName: string | null;
  cannotDeliver: { reason: string; note: string | null } | null;
  addressText: string;
  flags: OrderFlags;
}

/**
 * What ops should look at on an order (zyppi-APP functions):
 * arrivedFar — "arrived" away from the customer's pin, or with no fresh
 * GPS / no pin (dispatch/delivery.ts riderArrived); needsReview — set at
 * placing (orders/quote.ts, e.g. coupon_overuse); staleStep — a step the
 * rider app queued offline expired before it was sent (riderReportStaleStep).
 */
export interface OrderFlags {
  arrivedFar: { distanceM: number | null; noCoords: boolean; at: Timestamp | null } | null;
  needsReview: string | null;
  staleStep: { kind: string; queuedAt: Timestamp | null; reportedAt: Timestamp | null } | null;
}

export interface SosAlert {
  id: string;
  riderId: string;
  riderName: string;
  riderPhone: string;
  kinds: string[];
  lastKind: string;
  lat: number | null;
  lng: number | null;
  orderId: string | null;
  at: Timestamp | null;
}

/** Dispatch states the board shows (waiting, offered, or a problem). */
export const QUEUE_STATES: DispatchState[] = ['unassigned', 'offered', 'issue'];
/**
 * Order statuses that can still need a rider (orders.models OrderStatus minus
 * delivered and cancelled). zyppi-APP functions/src/account.ts OPEN_ORDER_STATUSES.
 */
export const QUEUE_STATUSES = ['placed', 'packed', 'out_for_delivery'];

/** Belt and braces for the query: an open order in a queue state. */
export function isQueueOrder(o: Pick<QueueOrder, 'status' | 'state'>): boolean {
  return QUEUE_STATUSES.includes(o.status) && QUEUE_STATES.includes(o.state);
}

const ts = (v: unknown) => (v instanceof Timestamp ? v : null);
const str = (v: unknown) => (typeof v === 'string' ? v : '');
const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const obj = (v: unknown): Record<string, unknown> =>
  v && typeof v === 'object' ? (v as Record<string, unknown>) : {};

export function toOnlineRider(id: string, d: Record<string, unknown>): OnlineRider {
  const p = obj(d['presence']);
  return {
    id,
    name: str(d['fullName']) || 'Rider',
    phone: str(d['phone']),
    serviceAreaId: str(d['serviceAreaId']),
    activeOrderId: str(p['activeOrderId']) || null,
    offerOrderId: str(p['offerOrderId']) || null,
    onBreakUntil: ts(p['onBreakUntil']),
    pingAt: ts(p['at']),
    lat: num(p['lat']),
    lng: num(p['lng']),
    inSlot: (ts(p['slotEndsAt'])?.toMillis() ?? 0) > Date.now(),
    codBalancePaise: num(d['codBalancePaise']) ?? 0,
  };
}

export function toQueueOrder(id: string, d: Record<string, unknown>): QueueOrder {
  const dispatch = obj(d['dispatch']);
  const offer = obj(d['offer']);
  const cd = obj(d['cannotDeliver']);
  return {
    id,
    shortId: /^[0-9a-f]{8}-/i.test(id) ? id.slice(0, 8).toUpperCase() : id,
    status: str(d['status']),
    serviceAreaId: str(d['serviceAreaId']),
    placedAt: ts(d['placedAt']),
    totalPaise: num(d['totalPaise']) ?? 0,
    cod: obj(d['payment'])['method'] === 'Cash on delivery',
    state: (str(dispatch['state']) || 'searching') as DispatchState,
    tried: Array.isArray(dispatch['tried']) ? dispatch['tried'].length : 0,
    offerRiderId: str(offer['riderId']) || null,
    offerExpiresAt: ts(offer['expiresAt']),
    riderId: str(d['riderId']) || null,
    riderName: str(d['riderName']) || null,
    cannotDeliver: cd['reason']
      ? { reason: str(cd['reason']), note: str(cd['note']) || null }
      : null,
    addressText: str(d['addressText']),
    flags: toOrderFlags(d),
  };
}

export function toOrderFlags(d: Record<string, unknown>): OrderFlags {
  const far = d['arrivedFar'];
  const f = obj(far);
  const stale = obj(d['staleStep']);
  const review = d['needsReview'];
  return {
    arrivedFar:
      far && typeof far === 'object'
        ? { distanceM: num(f['distanceM']), noCoords: f['noCoords'] === true, at: ts(f['at']) }
        : null,
    needsReview: typeof review === 'string' && review ? review : review === true ? 'review' : null,
    staleStep: str(stale['kind'])
      ? {
          kind: str(stale['kind']),
          queuedAt: ts(stale['queuedAt']),
          reportedAt: ts(stale['reportedAt']),
        }
      : null,
  };
}

export const NEEDS_REVIEW_LABELS: Record<string, string> = {
  coupon_overuse: 'Coupon used past its limit',
};

const STALE_STEP_LABELS: Record<string, string> = {
  arrived: '“At the door”',
  deliver: '“Delivered”',
};

export interface FlagTag {
  key: 'arrivedFar' | 'needsReview' | 'staleStep';
  label: string;
  color: string;
}

/** Tags for the dispatch board and the order drawer, most urgent first. */
export function orderFlagTags(f: OrderFlags): FlagTag[] {
  const tags: FlagTag[] = [];
  if (f.staleStep) {
    const step = STALE_STEP_LABELS[f.staleStep.kind] ?? f.staleStep.kind;
    tags.push({ key: 'staleStep', label: `${step} saved offline, never sent`, color: 'volcano' });
  }
  if (f.arrivedFar) {
    const a = f.arrivedFar;
    const label = a.noCoords
      ? 'Arrived: address has no pin'
      : a.distanceM == null
        ? 'Arrived: no fresh GPS'
        : `Arrived ${Math.round(a.distanceM)} m from the pin`;
    tags.push({ key: 'arrivedFar', label, color: 'orange' });
  }
  if (f.needsReview) {
    tags.push({
      key: 'needsReview',
      label: `Review: ${NEEDS_REVIEW_LABELS[f.needsReview] ?? f.needsReview}`,
      color: 'gold',
    });
  }
  return tags;
}

export function toSos(id: string, d: Record<string, unknown>): SosAlert {
  const p = obj(d['position']);
  return {
    id,
    riderId: str(d['riderId']),
    riderName: str(d['riderName']) || 'Rider',
    riderPhone: str(d['riderPhone']),
    kinds: Array.isArray(d['kinds'])
      ? d['kinds'].filter((k): k is string => typeof k === 'string')
      : [],
    lastKind: str(d['lastKind']),
    lat: num(p['lat']),
    lng: num(p['lng']),
    orderId: str(d['orderId']) || null,
    at: ts(d['at']),
  };
}

export type RiderActivity = 'delivering' | 'offered' | 'break' | 'idle' | 'stale';

/** "No signal" is never shown sooner than this (QA D-8). */
export const MIN_STALE_MS = 5 * 60_000;

/**
 * How old a rider's last saved position may be before the board shows
 * "No signal": config/riders `dispatch.pingFreshSeconds` (what dispatch
 * itself trusts), and at least MIN_STALE_MS. A still, idle rider's position
 * is only re-saved by a heartbeat every few minutes (Batch 7 B7-3/B7-7), so
 * the old fixed 3 minutes flagged healthy riders (QA D-8).
 */
export function staleAfterMs(pingFreshSeconds: number | null | undefined): number {
  const fresh =
    typeof pingFreshSeconds === 'number' && Number.isFinite(pingFreshSeconds)
      ? pingFreshSeconds * 1000
      : 0;
  return Math.max(MIN_STALE_MS, fresh);
}

/** What an online rider is doing; "stale" when no position for `staleMs` ([staleAfterMs]). */
export function activityOf(
  r: OnlineRider,
  nowMs = Date.now(),
  staleMs = MIN_STALE_MS,
): RiderActivity {
  if (r.activeOrderId) return 'delivering';
  if (r.offerOrderId) return 'offered';
  if ((r.onBreakUntil?.toMillis() ?? 0) > nowMs) return 'break';
  if (!r.pingAt || nowMs - r.pingAt.toMillis() > staleMs) return 'stale';
  return 'idle';
}

export const ACTIVITY_META: Record<RiderActivity, { label: string; color: string }> = {
  delivering: { label: 'On a delivery', color: 'blue' },
  offered: { label: 'Offered an order', color: 'purple' },
  break: { label: 'On a break', color: 'gold' },
  idle: { label: 'Free', color: 'green' },
  stale: { label: 'No signal', color: 'default' },
};

export const CANNOT_DELIVER_LABELS: Record<string, string> = {
  customer_unreachable: 'Customer not reachable',
  customer_refused: 'Customer refused',
  wrong_address: 'Wrong address',
  unsafe_location: 'Unsafe location',
  other: 'Other',
};

export const SOS_LABELS: Record<string, string> = {
  ambulance: 'Called ambulance',
  accident: 'Called accident team',
  police: 'Called police',
};

/** "2 min ago". */
export function ago(t: Timestamp | null, nowMs = Date.now()): string {
  if (!t) return '—';
  const s = Math.max(0, Math.round((nowMs - t.toMillis()) / 1000));
  if (s < 60) return `${s} s ago`;
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  return `${Math.round(s / 3600)} h ago`;
}

export function mapsLink(lat: number | null, lng: number | null): string | null {
  return lat != null && lng != null
    ? `https://www.google.com/maps/search/?api=1&query=${lat},${lng}`
    : null;
}
