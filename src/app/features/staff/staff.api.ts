import { Injectable, inject } from '@angular/core';
import { Timestamp, collection, doc, getDoc, orderBy, query } from 'firebase/firestore';
import { Role, isRole } from '../../core/auth/roles';
import { Callables } from '../../core/firebase/callable';
import { FIRESTORE } from '../../core/firebase/firebase';
import { Live, liveQuery } from '../../core/firebase/live';

export interface StaffMember {
  uid: string;
  email: string;
  displayName: string | null;
  role: Role;
  disabled: boolean;
  updatedAt: Timestamp | null;
  updatedBy: string | null;
}

@Injectable({ providedIn: 'root' })
export class StaffApi {
  private readonly db = inject(FIRESTORE);
  private readonly callables = inject(Callables);

  /** Injection context only. staff/{uid} is the mirror kept by adminSetRole. */
  watchStaff(): Live<StaffMember[]> {
    return liveQuery(query(collection(this.db, 'staff'), orderBy('email')), (s) =>
      s.docs
        .map((d) => {
          const role = d.get('role');
          if (!isRole(role)) return null;
          const at = d.get('updatedAt');
          return {
            uid: d.id,
            email: (d.get('email') as string) ?? '',
            displayName: (d.get('displayName') as string | null) ?? null,
            role,
            disabled: d.get('disabled') === true,
            updatedAt: at instanceof Timestamp ? at : null,
            updatedBy: (d.get('updatedBy') as string | null) ?? null,
          } satisfies StaffMember;
        })
        .filter((m): m is StaffMember => m !== null),
    );
  }

  /**
   * One-off read of just these staff/{uid} docs (no listener): uid → email
   * for the ones that exist and have one.
   */
  async emailsOf(uids: readonly string[]): Promise<Map<string, string>> {
    const unique = [...new Set(uids.filter((u) => u))];
    const snaps = await Promise.all(unique.map((uid) => getDoc(doc(this.db, 'staff', uid))));
    const out = new Map<string, string>();
    for (const s of snaps) {
      const email = s.get('email');
      if (s.exists() && typeof email === 'string' && email) out.set(s.id, email);
    }
    return out;
  }

  /** role = null removes access (and signs them out within the hour). */
  setRole(email: string, role: Role | null): Promise<{ uid: string; role: Role | null }> {
    return this.callables.call('adminSetRole', { email, role });
  }
}
