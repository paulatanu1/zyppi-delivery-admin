import { Injectable, inject } from '@angular/core';
import {
  QueryConstraint,
  QueryDocumentSnapshot,
  collection,
  doc,
  getDocs,
  limit,
  orderBy,
  query,
  startAfter,
  where,
} from 'firebase/firestore';
import { Callables } from '../../core/firebase/callable';
import { FIRESTORE } from '../../core/firebase/firebase';
import { Live, liveDoc } from '../../core/firebase/live';
import {
  APP_RELEASES_DOC,
  AppRelease,
  AppReleases,
  EnforceResponse,
  HISTORY_PAGE_SIZE,
  PartnerApp,
  PublishRequest,
  RELEASE_AUDIT_ACTIONS,
  ReleaseHistoryRow,
  parseAppReleases,
  toReleaseHistoryRow,
} from './releases.models';

/** adminSetServerEnforce runs with timeoutSeconds: 300; wait that long (plus slack). */
export const ENFORCE_TIMEOUT_MS = 310_000;

export interface HistoryPage {
  rows: ReleaseHistoryRow[];
  cursor: QueryDocumentSnapshot | null;
}

@Injectable({ providedIn: 'root' })
export class ReleasesApi {
  private readonly db = inject(FIRESTORE);
  private readonly callables = inject(Callables);

  /** Injection context only. One document (public read). */
  watchReleases(): Live<AppReleases> {
    return liveDoc(doc(this.db, APP_RELEASES_DOC), (s) => parseAppReleases(s.data()));
  }

  /**
   * Release audit rows, newest first, one bounded page at a time (no
   * listener). auditLogs is super_admin read; `action in […]` + `at desc`
   * uses the existing (action ASC, at DESC) index.
   */
  async history(after: QueryDocumentSnapshot | null): Promise<HistoryPage> {
    const parts: QueryConstraint[] = [
      where('action', 'in', [...RELEASE_AUDIT_ACTIONS]),
      orderBy('at', 'desc'),
    ];
    if (after) parts.push(startAfter(after));
    parts.push(limit(HISTORY_PAGE_SIZE));
    const snap = await getDocs(query(collection(this.db, 'auditLogs'), ...parts));
    return {
      rows: snap.docs
        .map((d) => toReleaseHistoryRow(d.id, d.data()))
        .filter((r): r is ReleaseHistoryRow => r !== null),
      cursor: snap.docs.length === HISTORY_PAGE_SIZE ? snap.docs[snap.docs.length - 1] : null,
    };
  }

  /** Validated + audited on the server (super_admin only). */
  publish(req: PublishRequest): Promise<AppRelease> {
    return this.callables.call<PublishRequest, AppRelease>('adminPublishRelease', req);
  }

  /** Switching on also sweeps old builds offline (super_admin only). */
  setServerEnforce(app: PartnerApp, on: boolean): Promise<EnforceResponse> {
    return this.callables.call<{ app: PartnerApp; on: boolean }, EnforceResponse>(
      'adminSetServerEnforce',
      { app, on },
      // The function may sweep for up to 300 s (timeoutSeconds).
      { timeout: ENFORCE_TIMEOUT_MS },
    );
  }
}
