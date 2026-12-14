import { Injectable, inject } from '@angular/core';
import { Firestore, Query, collection, limit, orderBy, query, where } from 'firebase/firestore';
import { Callables } from '../../core/firebase/callable';
import { FIRESTORE } from '../../core/firebase/firebase';
import { Live, LiveOptions, liveQuery } from '../../core/firebase/live';
import {
  OnlineRider,
  QUEUE_STATES,
  QUEUE_STATUSES,
  QueueOrder,
  isQueueOrder,
  SosAlert,
  toOnlineRider,
  toQueueOrder,
  toSos,
} from './dispatch.models';

@Injectable({ providedIn: 'root' })
export class DispatchApi {
  private readonly db = inject(FIRESTORE);
  private readonly callables = inject(Callables);

  /** Injection context only. Pass `paused` to detach while nobody is looking. */
  watchOnlineRiders(options: LiveOptions = {}): Live<OnlineRider[]> {
    return liveQuery(
      query(collection(this.db, 'riders'), where('presence.online', '==', true), limit(300)),
      (s) => s.docs.map((d) => toOnlineRider(d.id, d.data())),
      options,
    );
  }

  /**
   * Injection context only. Open orders waiting for (or offered to) a rider,
   * or with a problem. Filtering on status in the query keeps cancelled and
   * delivered orders that still carry an old dispatch state out of the
   * limit, so they can't crowd live orders off the board.
   */
  watchQueue(options: LiveOptions = {}): Live<QueueOrder[]> {
    return liveQuery(
      queueQuery(this.db),
      (s) => s.docs.map((d) => toQueueOrder(d.id, d.data())).filter(isQueueOrder),
      options,
    );
  }

  /** Injection context only. */
  watchSos(): Live<SosAlert[]> {
    return liveQuery(
      query(
        collection(this.db, 'sosAlerts'),
        where('status', '==', 'open'),
        orderBy('at', 'desc'),
        limit(50),
      ),
      (s) => s.docs.map((d) => toSos(d.id, d.data())),
    );
  }

  /** Inbox row + push for approved riders (all areas when empty). */
  announce(title: string, body: string, serviceAreaIds: string[]) {
    return this.callables.call<unknown, { riders: number; pushed: number }>(
      'adminAnnounceToRiders',
      { title, body, serviceAreaIds },
    );
  }

  resolveSos(id: string, note: string) {
    return this.callables.call<unknown, { ok: true }>('adminResolveSos', { id, note });
  }
}

/** The dispatch queue query (two `in` filters: Firebase JS SDK ≥ 9.18 allows it). */
export function queueQuery(db: Firestore): Query {
  return query(
    collection(db, 'orders'),
    where('dispatch.state', 'in', QUEUE_STATES),
    where('status', 'in', QUEUE_STATUSES),
    limit(200),
  );
}
