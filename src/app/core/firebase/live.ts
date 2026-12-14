import { DestroyRef, Signal, computed, effect, inject, signal, untracked } from '@angular/core';
import {
  DocumentReference,
  DocumentSnapshot,
  Query,
  QuerySnapshot,
  onSnapshot,
} from 'firebase/firestore';

export type LoadStatus = 'loading' | 'ready' | 'error';

/** A Firestore listener as signals, with retry. Stops when the injector is destroyed. */
export interface Live<T> {
  status: Signal<LoadStatus>;
  value: Signal<T | undefined>;
  error: Signal<string | null>;
  retry(): void;
}

/** Options for a listener. */
export interface LiveOptions {
  /**
   * While true the listener is detached (no reads billed) and the last
   * value stays on screen; it re-attaches when this turns false.
   */
  paused?: Signal<boolean>;
}

/** A listener from any subscribe function (the Firestore ones below use it). */
export function liveFrom<S, T>(
  subscribe: (next: (s: S) => void, fail: (e: Error) => void) => () => void,
  map: (s: S) => T,
  options: LiveOptions = {},
): Live<T> {
  const value = signal<T | undefined>(undefined);
  const status = signal<LoadStatus>('loading');
  const error = signal<string | null>(null);
  let stop: (() => void) | null = null;

  const attach = () => {
    stop?.();
    stop = subscribe(
      (snap) => {
        value.set(map(snap));
        status.set('ready');
      },
      (e) => {
        error.set(friendlyFirestoreError(e));
        status.set('error');
      },
    );
  };
  const start = () => {
    status.set('loading');
    error.set(null);
    if (options.paused && untracked(options.paused)) return;
    attach();
  };

  const paused = options.paused;
  if (paused) {
    let last = untracked(paused);
    effect(() => {
      const p = paused();
      if (p === last) return;
      last = p;
      if (p) {
        stop?.();
        stop = null;
      } else {
        // Resume without the skeleton: the last value stays until the new snapshot.
        error.set(null);
        attach();
      }
    });
  }
  start();
  inject(DestroyRef).onDestroy(() => stop?.());
  return {
    status: status.asReadonly(),
    value: value.asReadonly(),
    error: error.asReadonly(),
    retry: start,
  };
}

/** Call in an injection context (constructor / field initialiser). */
export function liveDoc<T>(ref: DocumentReference, map: (snap: DocumentSnapshot) => T): Live<T> {
  return liveFrom<DocumentSnapshot, T>((next, fail) => onSnapshot(ref, next, fail), map);
}

/** Call in an injection context (constructor / field initialiser). */
export function liveQuery<T>(
  query: Query,
  map: (snap: QuerySnapshot) => T,
  options: LiveOptions = {},
): Live<T> {
  return liveFrom<QuerySnapshot, T>((next, fail) => onSnapshot(query, next, fail), map, options);
}

/**
 * A one-time read with the same signals as a listener (no live updates, so
 * no re-reads when docs change); retry() reads again. Injection context only.
 */
export function loadOnce<T>(load: () => Promise<T>): Live<T> {
  let alive = true;
  let run = 0;
  inject(DestroyRef).onDestroy(() => (alive = false));
  return liveFrom<T, T>(
    (next, fail) => {
      const mine = ++run;
      load().then(
        (v) => alive && mine === run && next(v),
        (e: Error) => alive && mine === run && fail(e),
      );
      return () => undefined;
    },
    (v) => v,
  );
}

/**
 * A one-time read that runs only when asked (fetch()), not when the page
 * opens (QA A3). forget() marks it stale so the next fetch() reads again;
 * an answer to an older fetch() is dropped.
 */
export class OnDemandLoad<T> {
  private readonly _value = signal<T | undefined>(undefined);
  private readonly _status = signal<LoadStatus | 'idle'>('idle');
  private readonly _error = signal<string | null>(null);
  private run = 0;

  readonly value: Signal<T | undefined> = this._value.asReadonly();
  /** 'idle' until fetch() (and again after forget()). */
  readonly status: Signal<LoadStatus | 'idle'> = this._status.asReadonly();
  readonly error: Signal<string | null> = this._error.asReadonly();

  constructor(private readonly load: () => Promise<T>) {}

  async fetch(): Promise<void> {
    const mine = ++this.run;
    this._status.set('loading');
    this._error.set(null);
    try {
      const v = await this.load();
      if (mine !== this.run) return;
      this._value.set(v);
      this._status.set('ready');
    } catch (e) {
      if (mine !== this.run) return;
      this._error.set(friendlyFirestoreError(e));
      this._status.set('error');
    }
  }

  forget(): void {
    this.run++;
    this._status.set('idle');
    this._error.set(null);
  }
}

/**
 * True while the browser tab is hidden (document.hidden), for pausing
 * listeners nobody is looking at. With `graceMs`, it turns true only once
 * the tab has stayed hidden that long (a quick switch to another tab keeps
 * the listeners, and re-reading everything on return would cost more than
 * it saves: QA A2); it turns false as soon as the tab is shown again.
 * Injection context only.
 */
export function pageHidden(graceMs = 0): Signal<boolean> {
  const doc = globalThis.document as Document | undefined;
  const hidden = signal(doc?.hidden === true);
  if (doc) {
    let timer: ReturnType<typeof setTimeout> | null = null;
    const clear = () => {
      if (timer !== null) clearTimeout(timer);
      timer = null;
    };
    const onChange = () => {
      clear();
      if (!doc.hidden) hidden.set(false);
      else if (graceMs <= 0) hidden.set(true);
      else timer = setTimeout(() => hidden.set(doc.hidden), graceMs);
    };
    doc.addEventListener('visibilitychange', onChange);
    inject(DestroyRef).onDestroy(() => {
      clear();
      doc.removeEventListener('visibilitychange', onChange);
    });
  }
  return hidden.asReadonly();
}

/** True when every listener is ready (for pages that need several). */
export function allReady(...lives: Live<unknown>[]): Signal<LoadStatus> {
  return computed(() => {
    const s = lives.map((l) => l.status());
    return s.includes('error') ? 'error' : s.includes('loading') ? 'loading' : 'ready';
  });
}

export function friendlyFirestoreError(e: unknown): string {
  const code = (e as { code?: string })?.code ?? '';
  if (code.endsWith('permission-denied')) return 'Your role can’t see this data.';
  if (code.endsWith('unavailable')) return 'Can’t reach the server. Check your connection.';
  return 'Couldn’t load this. Please try again.';
}
