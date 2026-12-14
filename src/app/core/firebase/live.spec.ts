import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { OnDemandLoad, liveFrom, loadOnce, pageHidden } from './live';

const flush = () => new Promise((r) => setTimeout(r, 0));

describe('liveFrom with paused', () => {
  it('detaches while paused, keeps the last value, and re-attaches', async () => {
    const paused = signal(false);
    let attached = 0;
    let detached = 0;
    let push: ((n: number) => void) | null = null;
    const l = TestBed.runInInjectionContext(() =>
      liveFrom<number, number>(
        (next) => {
          attached++;
          push = next;
          return () => {
            detached++;
            push = null;
          };
        },
        (n) => n * 2,
        { paused },
      ),
    );
    push!(1);
    expect(l.value()).toBe(2);
    paused.set(true);
    TestBed.tick();
    expect(detached).toBe(1);
    expect(push).toBeNull();
    expect(l.value()).toBe(2);
    expect(l.status()).toBe('ready');
    paused.set(false);
    TestBed.tick();
    expect(attached).toBe(2);
    push!(5);
    expect(l.value()).toBe(10);
    await flush();
  });

  it('does not attach while starting paused', () => {
    const paused = signal(true);
    let attached = 0;
    const l = TestBed.runInInjectionContext(() =>
      liveFrom<number, number>(
        () => {
          attached++;
          return () => undefined;
        },
        (n) => n,
        { paused },
      ),
    );
    TestBed.tick();
    expect(attached).toBe(0);
    expect(l.status()).toBe('loading');
    paused.set(false);
    TestBed.tick();
    expect(attached).toBe(1);
  });
});

describe('loadOnce', () => {
  it('reads once, and again on retry', async () => {
    let calls = 0;
    const l = TestBed.runInInjectionContext(() => loadOnce(async () => ++calls));
    await flush();
    expect(l.status()).toBe('ready');
    expect(l.value()).toBe(1);
    l.retry();
    await flush();
    expect(l.value()).toBe(2);
    expect(calls).toBe(2);
  });

  it('reports a failed read', async () => {
    const l = TestBed.runInInjectionContext(() =>
      loadOnce(async () => {
        throw Object.assign(new Error('x'), { code: 'unavailable' });
      }),
    );
    await flush();
    expect(l.status()).toBe('error');
    expect(l.error()).toContain('connection');
  });
});

describe('pageHidden with a grace (QA A2)', () => {
  let hidden = false;
  beforeEach(() => {
    hidden = false;
    vi.useFakeTimers();
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => hidden });
  });
  afterEach(() => {
    vi.useRealTimers();
    delete (document as { hidden?: boolean }).hidden;
  });
  const flip = (h: boolean) => {
    hidden = h;
    document.dispatchEvent(new Event('visibilitychange'));
  };

  it('turns true only after the tab stays hidden past the grace', () => {
    const h = TestBed.runInInjectionContext(() => pageHidden(60_000));
    expect(h()).toBe(false);
    flip(true);
    vi.advanceTimersByTime(59_000);
    expect(h()).toBe(false);
    vi.advanceTimersByTime(1_000);
    expect(h()).toBe(true);
    flip(false);
    expect(h()).toBe(false);
  });

  it('a quick look at another tab never pauses', () => {
    const h = TestBed.runInInjectionContext(() => pageHidden(60_000));
    flip(true);
    vi.advanceTimersByTime(30_000);
    flip(false);
    vi.advanceTimersByTime(120_000);
    expect(h()).toBe(false);
    // Hidden again: the grace starts over.
    flip(true);
    vi.advanceTimersByTime(59_999);
    expect(h()).toBe(false);
    vi.advanceTimersByTime(1);
    expect(h()).toBe(true);
  });

  it('without a grace, follows document.hidden at once', () => {
    const h = TestBed.runInInjectionContext(() => pageHidden());
    flip(true);
    expect(h()).toBe(true);
    flip(false);
    expect(h()).toBe(false);
  });
});

describe('OnDemandLoad (QA A3)', () => {
  it('reads nothing until asked, then once; forget() makes the next fetch read again', async () => {
    let calls = 0;
    const l = new OnDemandLoad(async () => ++calls);
    expect(l.status()).toBe('idle');
    expect(calls).toBe(0);
    await l.fetch();
    expect([l.status(), l.value(), calls]).toEqual(['ready', 1, 1]);
    l.forget();
    expect(l.status()).toBe('idle');
    expect(calls).toBe(1);
    await l.fetch();
    expect([l.status(), l.value(), calls]).toEqual(['ready', 2, 2]);
  });

  it('drops an answer that arrives after forget(), and reports errors', async () => {
    let release!: (n: number) => void;
    const l = new OnDemandLoad(() => new Promise<number>((r) => (release = r)));
    const p = l.fetch();
    l.forget();
    release(7);
    await p;
    expect(l.status()).toBe('idle');
    expect(l.value()).toBeUndefined();

    const bad = new OnDemandLoad(async () => {
      throw Object.assign(new Error('x'), { code: 'unavailable' });
    });
    await bad.fetch();
    expect(bad.status()).toBe('error');
    expect(bad.error()).toContain('connection');
  });
});
