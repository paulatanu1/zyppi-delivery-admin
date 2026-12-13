import { Timestamp } from 'firebase/firestore';
import {
  AppRelease,
  PublishForm,
  compareVersionNames,
  describeSweep,
  formatBytes,
  initialForm,
  isAllowedReleaseUrl,
  normalizeSha256,
  parseAppReleases,
  releaseErrorMessage,
  shortHash,
  toFailure,
  toPublishRequest,
  toReleaseHistoryRow,
  toSweep,
  validatePublishForm,
} from './releases.models';

const SHA = 'a'.repeat(64);
const CERT = 'b'.repeat(64);

const published: AppRelease = {
  latestVersionCode: 14,
  latestVersionName: '1.4.0',
  minSupportedVersionCode: 10,
  minSupportedVersionName: '1.2.0',
  forceUpdate: false,
  apkUrl: 'https://firebasestorage.googleapis.com/v0/b/x/o/a?alt=media',
  sha256: SHA,
  sizeBytes: 24_117_248,
  certSha256: CERT,
  releaseNotes: { en: 'Fixes', bn: '', hi: '', pa: '' },
  rolloutPercent: 100,
  publishedAt: null,
  publishedBy: 'u1',
};

const valid = (over: Partial<PublishForm> = {}): PublishForm => ({
  versionCode: 15,
  versionName: '1.5.0',
  minSupportedVersionCode: 12,
  minSupportedVersionName: '1.3.0',
  forceUpdate: false,
  rolloutPercent: 50,
  notes: { en: ' New ', bn: '', hi: '', pa: '' },
  certSha256: '',
  ...over,
});

describe('compareVersionNames', () => {
  it('compares x.y.z numerically, not as text', () => {
    expect(compareVersionNames('1.10.0', '1.9.0')).toBeGreaterThan(0);
    expect(compareVersionNames('1.2.3', '1.2.3')).toBe(0);
    expect(compareVersionNames('0.9.9', '1.0.0')).toBeLessThan(0);
  });
});

describe('parseAppReleases', () => {
  it('treats a missing doc as nothing published and enforcement off', () => {
    expect(parseAppReleases(undefined)).toEqual({
      seller: null,
      rider: null,
      serverEnforce: { seller: false, rider: false },
    });
  });

  it('reads a release and keeps a Timestamp', () => {
    const at = Timestamp.fromMillis(1);
    const r = parseAppReleases({
      seller: { ...published, publishedAt: at, rolloutPercent: 140.4 },
      serverEnforce: { seller: true, rider: 'yes' },
    });
    expect(r.seller?.latestVersionName).toBe('1.4.0');
    expect(r.seller?.publishedAt).toBe(at);
    expect(r.seller?.rolloutPercent).toBe(100);
    expect(r.serverEnforce).toEqual({ seller: true, rider: false });
  });

  it('drops a malformed app and fills defaults like the server', () => {
    const r = parseAppReleases({
      rider: { latestVersionCode: 0, minSupportedVersionCode: 1 },
      seller: { latestVersionCode: 3, minSupportedVersionCode: 1, sizeBytes: -1, releaseNotes: 1 },
    });
    expect(r.rider).toBeNull();
    expect(r.seller).toMatchObject({
      latestVersionName: '',
      rolloutPercent: 100,
      sizeBytes: 0,
      forceUpdate: false,
      publishedAt: null,
      publishedBy: null,
      releaseNotes: { en: '', bn: '', hi: '', pa: '' },
    });
  });
});

describe('display helpers', () => {
  it('shortens hashes and formats sizes', () => {
    expect(shortHash(SHA)).toBe('aaaaaaaa…aaaaaa');
    expect(shortHash('')).toBe('—');
    expect(shortHash('abc')).toBe('abc');
    expect(formatBytes(24_117_248)).toBe('23.0 MB');
    expect(formatBytes(2048)).toBe('2.0 KB');
    expect(formatBytes(0)).toBe('—');
  });

  it('links only https URLs on the allowed hosts', () => {
    expect(isAllowedReleaseUrl(published.apkUrl)).toBe(true);
    expect(isAllowedReleaseUrl('https://dl.zyppi.in/a.apk')).toBe(true);
    expect(isAllowedReleaseUrl('http://zyppi.in/a.apk')).toBe(false);
    expect(isAllowedReleaseUrl('https://evil.example/a.apk')).toBe(false);
    expect(isAllowedReleaseUrl('javascript:alert(1)')).toBe(false);
  });

  it('takes plain or colon-separated SHA-256', () => {
    const colons = CERT.toUpperCase().match(/../g)!.join(':');
    expect(normalizeSha256(colons)).toBe(CERT);
    expect(normalizeSha256(` ${CERT} `)).toBe(CERT);
    expect(normalizeSha256('abc')).toBe('');
  });
});

describe('validatePublishForm', () => {
  it('accepts a valid newer build', () => {
    expect(validatePublishForm(valid(), published)).toEqual({});
    expect(
      validatePublishForm(
        valid({
          versionCode: 1,
          versionName: '0.0.1',
          minSupportedVersionCode: 1,
          minSupportedVersionName: '0.0.1',
        }),
        null,
      ),
    ).toEqual({});
  });

  it('checks formats and rollout like readPublishInput', () => {
    const e = validatePublishForm(
      valid({
        versionCode: null,
        versionName: '1.5',
        minSupportedVersionCode: 0,
        minSupportedVersionName: 'x',
        rolloutPercent: 101,
        certSha256: 'nope',
      }),
      null,
    );
    expect(Object.keys(e).sort()).toEqual([
      'certSha256',
      'minSupportedVersionCode',
      'minSupportedVersionName',
      'rolloutPercent',
      'versionCode',
      'versionName',
    ]);
    expect(validatePublishForm(valid({ rolloutPercent: 2.5 }), null).rolloutPercent).toBeDefined();
    expect(validatePublishForm(valid({ rolloutPercent: 0 }), null)).toEqual({});
  });

  it('keeps the minimum at or below the new build', () => {
    const e = validatePublishForm(
      valid({ minSupportedVersionCode: 16, minSupportedVersionName: '1.10.0' }),
      null,
    );
    expect(e.minSupportedVersionCode).toContain('above the new versionCode');
    expect(e.minSupportedVersionName).toContain('above the new versionName');
    expect(
      validatePublishForm(
        valid({ minSupportedVersionCode: 15, minSupportedVersionName: '1.5.0' }),
        null,
      ),
    ).toEqual({});
  });

  it('mirrors the checks against the published release', () => {
    expect(validatePublishForm(valid({ versionCode: 13 }), published).versionCode).toContain('14');
    expect(validatePublishForm(valid({ versionName: '1.3.9' }), published).versionName).toContain(
      '1.4.0',
    );
    // Re-publishing the same build (new notes, rollout) is allowed.
    expect(
      validatePublishForm(
        valid({
          versionCode: 14,
          versionName: '1.4.0',
          minSupportedVersionCode: 10,
          minSupportedVersionName: '1.2.0',
        }),
        published,
      ),
    ).toEqual({});
    // Min name up while the min code goes down.
    expect(
      validatePublishForm(
        valid({ minSupportedVersionCode: 9, minSupportedVersionName: '1.3.0' }),
        published,
      ).minSupportedVersionName,
    ).toContain('other way');
  });

  it('limits note length', () => {
    const notes = { en: 'x'.repeat(1001), bn: '', hi: '', pa: 'y'.repeat(1001) };
    expect(validatePublishForm(valid({ notes }), null).notes).toContain('English, Punjabi');
  });
});

describe('initialForm / toPublishRequest', () => {
  it('carries the published minimum into a fresh form', () => {
    expect(initialForm(published)).toMatchObject({
      versionCode: null,
      minSupportedVersionCode: 10,
      minSupportedVersionName: '1.2.0',
      rolloutPercent: 100,
      forceUpdate: false,
    });
    expect(initialForm(null).minSupportedVersionCode).toBeNull();
  });

  it('builds the callable request, trimmed, cert optional', () => {
    expect(toPublishRequest('rider', valid({ versionName: ' 1.5.0 ' }))).toEqual({
      app: 'rider',
      versionCode: 15,
      versionName: '1.5.0',
      minSupportedVersionCode: 12,
      minSupportedVersionName: '1.3.0',
      forceUpdate: false,
      rolloutPercent: 50,
      notes: { en: 'New', bn: '', hi: '', pa: '' },
      certSha256: null,
    });
    const r = toPublishRequest('seller', valid({ certSha256: CERT.toUpperCase() }), true);
    expect(r.certSha256).toBe(CERT);
    expect(r.allowCertChange).toBe(true);
  });
});

describe('toFailure / releaseErrorMessage', () => {
  const wrap = (code: string, message: string, details?: unknown) =>
    new Error('fallback text', { cause: { code, message, details } });
  const ctx = { app: 'seller' as const, versionCode: 15, versionName: '1.5.0', current: published };

  it('reads the reason and details from the wrapped callable error', () => {
    const f = toFailure(
      wrap('functions/failed-precondition', 'CERT_CHANGED', { previous: CERT, uploaded: SHA }),
    );
    expect(f.reason).toBe('CERT_CHANGED');
    expect(f.details).toEqual({ previous: CERT, uploaded: SHA });
    expect(releaseErrorMessage(f, ctx)).toContain('different key');
  });

  it('falls back to the Callables text for non-reason errors', () => {
    const f = toFailure(wrap('functions/permission-denied', 'Not authorized'));
    expect(f.reason).toBeNull();
    expect(releaseErrorMessage(f, ctx)).toBe('fallback text');
    expect(releaseErrorMessage(toFailure(wrap('functions/internal', 'SOMETHING_NEW')), ctx)).toBe(
      'fallback text',
    );
  });

  it('names the expected object for APK_NOT_FOUND', () => {
    const msg = releaseErrorMessage(toFailure(wrap('functions/not-found', 'APK_NOT_FOUND')), ctx);
    expect(msg).toContain('releases/seller/15/zyppi-seller-1.5.0.apk');
  });

  it('has a specific message for every server reason', () => {
    const reasons = [
      'BAD_APP',
      'BAD_VERSION_CODE',
      'BAD_VERSION_NAME',
      'BAD_MIN_VERSION_CODE',
      'BAD_MIN_VERSION_NAME',
      'MIN_NAME_ABOVE_LATEST',
      'BAD_FORCE_UPDATE',
      'BAD_ROLLOUT',
      'BAD_NOTES',
      'BAD_CERT_SHA256',
      'BAD_ALLOW_CERT_CHANGE',
      'APK_NOT_FOUND',
      'NO_SHA256',
      'NO_CERT_SHA256',
      'APK_EMPTY',
      'CERT_SHA256_MISMATCH',
      'CERT_CHANGED',
      'BAD_HOST',
      'VERSION_NOT_NEWER',
      'SAME_VERSION_DIFFERENT_FILE',
      'VERSION_NAME_DOWN',
      'MIN_NAME_CONTRADICTS_CODE',
      'APK_CHANGED',
      'LATEST_COPY_FAILED',
      'BAD_ON',
      'NO_RELEASE',
      'SWEEP_FAILED',
    ];
    const messages = reasons.map((r) => releaseErrorMessage(toFailure(wrap('x', r)), ctx));
    expect(messages).not.toContain('fallback text');
    expect(new Set(messages).size).toBe(reasons.length);
  });

  it('shows both fingerprints for CERT_SHA256_MISMATCH', () => {
    const msg = releaseErrorMessage(
      toFailure(wrap('x', 'CERT_SHA256_MISMATCH', { sent: CERT, uploaded: SHA })),
      ctx,
    );
    expect(msg).toContain(shortHash(CERT, 12, 8));
    expect(msg).toContain(shortHash(SHA, 12, 8));
  });

  it('uses the published release in VERSION_NOT_NEWER', () => {
    expect(releaseErrorMessage(toFailure(wrap('x', 'VERSION_NOT_NEWER')), ctx)).toContain('14');
  });
});

describe('sweep results', () => {
  it('reads partial counts from SWEEP_FAILED details', () => {
    expect(toSweep({ riders: 3, sellers: 'x', skippedActive: 1, truncated: true })).toEqual({
      riders: 3,
      sellers: 0,
      skippedActive: 1,
      failed: 0,
      truncated: true,
    });
    expect(toSweep(null)).toBeNull();
  });

  it('describes the counts for the app', () => {
    const s = { riders: 1, sellers: 0, skippedActive: 2, failed: 1, truncated: true };
    const lines = describeSweep('rider', s);
    expect(lines[0]).toBe('1 rider on an old build set offline');
    expect(lines).toHaveLength(4);
    expect(
      describeSweep('seller', { ...s, sellers: 5, skippedActive: 0, failed: 0, truncated: false }),
    ).toEqual(['5 shops on an old build set offline']);
  });
});

describe('toReleaseHistoryRow', () => {
  const at = Timestamp.fromMillis(5);

  it('summarises a publish row, including a deliberate key change', () => {
    const row = toReleaseHistoryRow('a1', {
      action: 'release.publish',
      target: 'config/appReleases#rider',
      actorEmail: 'boss@zyppi.in',
      actorUid: 'u1',
      at,
      before: { release: { latestVersionName: '1.4.0', latestVersionCode: 14 } },
      after: {
        release: {
          latestVersionName: '1.5.0',
          latestVersionCode: 15,
          minSupportedVersionName: '1.3.0',
          minSupportedVersionCode: 12,
          rolloutPercent: 50,
          forceUpdate: true,
        },
        certChange: { from: CERT, to: SHA, allowCertChange: true },
      },
    });
    expect(row).toMatchObject({
      app: 'rider',
      actor: 'boss@zyppi.in',
      at,
      title: 'Rider app: published 1.5.0 (15)',
    });
    expect(row!.lines).toEqual([
      'Was 1.4.0 (14)',
      'Minimum 1.3.0 (12)',
      'Rollout 50% · force update',
      expect.stringContaining('Signing key changed on purpose'),
    ]);
  });

  it('summarises a server-enforce row with its sweep', () => {
    const row = toReleaseHistoryRow('a2', {
      action: 'release.serverEnforce',
      target: 'config/appReleases#seller',
      actorUid: 'u2',
      after: {
        on: true,
        minSupportedVersionCode: 12,
        swept: { riders: 0, sellers: 2, skippedActive: 0, failed: 0, truncated: false },
        sweepError: 'boom',
      },
    });
    expect(row).toMatchObject({ app: 'seller', actor: 'u2', at: null });
    expect(row!.title).toBe('Seller app: server enforcement on');
    expect(row!.lines).toEqual([
      'Minimum versionCode 12',
      '2 shops on an old build set offline',
      'The sweep stopped early with an error',
    ]);
  });

  it('ignores other audit actions', () => {
    expect(toReleaseHistoryRow('a3', { action: 'features.update' })).toBeNull();
  });
});
