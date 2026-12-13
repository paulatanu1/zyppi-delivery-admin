import { Timestamp } from 'firebase/firestore';

/**
 * Mirror of zyppi-APP functions/src/shared/app_version.ts (config/appReleases)
 * and functions/src/admin/releases.ts (adminPublishRelease,
 * adminSetServerEnforce). Website-distributed seller and rider APKs
 * (Batch 6S §2.3).
 */

export const APP_RELEASES_DOC = 'config/appReleases';

export const PARTNER_APPS = ['seller', 'rider'] as const;
export type PartnerApp = (typeof PARTNER_APPS)[number];

export const APP_LABELS: Record<PartnerApp, string> = {
  seller: 'Seller app',
  rider: 'Rider app',
};

export const RELEASE_NOTE_LANGS = ['en', 'bn', 'hi', 'pa'] as const;
export type NoteLang = (typeof RELEASE_NOTE_LANGS)[number];
export type ReleaseNotes = Record<NoteLang, string>;

export const NOTE_LANG_LABELS: Record<NoteLang, string> = {
  en: 'English',
  bn: 'Bengali',
  hi: 'Hindi',
  pa: 'Punjabi',
};

/** x.y.z, like the server's VERSION_NAME. */
export const VERSION_NAME = /^\d{1,3}\.\d{1,3}\.\d{1,3}$/;
/** Android's versionCode ceiling (server MAX_VERSION_CODE). */
export const MAX_VERSION_CODE = 2_100_000_000;
/** Server MAX_NOTE_LENGTH, per language. */
export const MAX_NOTE_LENGTH = 1000;
export const HEX_SHA256 = /^[0-9a-f]{64}$/;
/** Server SWEEP_RERUN_AFTER_MS: offered when the response doesn't say. */
export const DEFAULT_RERUN_AFTER_MS = 60_000;
/** Release audit rows shown per page (history). */
export const HISTORY_PAGE_SIZE = 20;

/** Audit actions written by functions/src/admin/releases.ts into auditLogs. */
export const RELEASE_AUDIT_ACTIONS = ['release.publish', 'release.serverEnforce'] as const;
export type ReleaseAuditAction = (typeof RELEASE_AUDIT_ACTIONS)[number];

/** One app's published build. */
export interface AppRelease {
  latestVersionCode: number;
  latestVersionName: string;
  minSupportedVersionCode: number;
  minSupportedVersionName: string;
  forceUpdate: boolean;
  apkUrl: string;
  sha256: string;
  sizeBytes: number;
  certSha256: string;
  releaseNotes: ReleaseNotes;
  rolloutPercent: number;
  publishedAt: Timestamp | null;
  publishedBy: string | null;
}

export interface AppReleases {
  seller: AppRelease | null;
  rider: AppRelease | null;
  serverEnforce: Record<PartnerApp, boolean>;
}

export const isPartnerApp = (v: unknown): v is PartnerApp =>
  typeof v === 'string' && (PARTNER_APPS as readonly string[]).includes(v);

/** x.y.z compared numerically (1.10.0 > 1.9.0): negative, 0 or positive. */
export function compareVersionNames(a: string, b: string): number {
  const pa = a.split('.').map(Number);
  const pb = b.split('.').map(Number);
  for (let i = 0; i < 3; i++) {
    const d = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (d !== 0) return d;
  }
  return 0;
}

const isCode = (v: unknown): v is number =>
  typeof v === 'number' && Number.isInteger(v) && v >= 1 && v <= MAX_VERSION_CODE;
const str = (v: unknown) => (typeof v === 'string' ? v : '');

function parseRelease(raw: unknown): AppRelease | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  if (!isCode(r['latestVersionCode']) || !isCode(r['minSupportedVersionCode'])) return null;
  const notes = (r['releaseNotes'] ?? {}) as Record<string, unknown>;
  const rollout = typeof r['rolloutPercent'] === 'number' ? Math.round(r['rolloutPercent']) : 100;
  const size = r['sizeBytes'];
  return {
    latestVersionCode: r['latestVersionCode'],
    latestVersionName: str(r['latestVersionName']),
    minSupportedVersionCode: r['minSupportedVersionCode'],
    minSupportedVersionName: str(r['minSupportedVersionName']),
    forceUpdate: r['forceUpdate'] === true,
    apkUrl: str(r['apkUrl']),
    sha256: str(r['sha256']),
    sizeBytes: typeof size === 'number' && size >= 0 ? size : 0,
    certSha256: str(r['certSha256']),
    releaseNotes: Object.fromEntries(
      RELEASE_NOTE_LANGS.map((l) => [l, str(notes[l])]),
    ) as ReleaseNotes,
    rolloutPercent: Math.min(100, Math.max(0, rollout)),
    publishedAt: r['publishedAt'] instanceof Timestamp ? r['publishedAt'] : null,
    publishedBy: typeof r['publishedBy'] === 'string' ? r['publishedBy'] : null,
  };
}

/** Tolerant read, as the server does: a missing or malformed app is null; enforce defaults off. */
export function parseAppReleases(raw: Record<string, unknown> | undefined): AppReleases {
  const enforce = (raw?.['serverEnforce'] ?? {}) as Record<string, unknown>;
  return {
    seller: parseRelease(raw?.['seller']),
    rider: parseRelease(raw?.['rider']),
    serverEnforce: { seller: enforce['seller'] === true, rider: enforce['rider'] === true },
  };
}

/** Hosts an apkUrl may point at (server RELEASE_URL_HOSTS). */
export const RELEASE_URL_HOSTS = [
  'zyppi.in',
  'firebasestorage.googleapis.com',
  'storage.googleapis.com',
] as const;

/** An https URL on an allowed host; only those are rendered as links. */
export function isAllowedReleaseUrl(url: unknown): url is string {
  if (typeof url !== 'string' || url.length > 2048) return false;
  try {
    const u = new URL(url);
    if (u.protocol !== 'https:' || u.username || u.password || u.port) return false;
    const h = u.hostname.toLowerCase();
    return RELEASE_URL_HOSTS.some(
      (allowed) => h === allowed || (allowed === 'zyppi.in' && h.endsWith('.zyppi.in')),
    );
  } catch {
    return false;
  }
}

/** The object the release script uploads (server releasePath). */
export const releasePath = (app: PartnerApp, versionCode: number, versionName: string) =>
  `releases/${app}/${versionCode}/zyppi-${app}-${versionName}.apk`;

/**
 * A SHA-256 as plain lowercase hex, or '' when it isn't one. apksigner
 * prints plain hex, keytool colon-separated pairs: both are taken.
 */
export function normalizeSha256(v: unknown): string {
  if (typeof v !== 'string') return '';
  const hex = v.trim().replace(/:/g, '').toLowerCase();
  return HEX_SHA256.test(hex) ? hex : '';
}

/** "ab12cd34…ef56" for a long hash; short values as they are. */
export function shortHash(hex: string, head = 8, tail = 6): string {
  if (!hex) return '—';
  return hex.length <= head + tail + 1 ? hex : `${hex.slice(0, head)}…${hex.slice(-tail)}`;
}

/** 24_117_248 → "23.0 MB". */
export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '—';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

// ---- Publish form -------------------------------------------------------------

/** The form as typed (number inputs give null when empty). */
export interface PublishForm {
  versionCode: number | null;
  versionName: string;
  minSupportedVersionCode: number | null;
  minSupportedVersionName: string;
  forceUpdate: boolean;
  rolloutPercent: number | null;
  notes: ReleaseNotes;
  /** Optional cross-check against the object's certSha256 metadata. */
  certSha256: string;
}

/** adminPublishRelease request (functions/src/admin/releases.ts PublishInput). */
export interface PublishRequest {
  app: PartnerApp;
  versionCode: number;
  versionName: string;
  minSupportedVersionCode: number;
  minSupportedVersionName: string;
  forceUpdate: boolean;
  rolloutPercent: number;
  notes: ReleaseNotes;
  certSha256: string | null;
  allowCertChange?: boolean;
}

export type FormField =
  | 'versionCode'
  | 'versionName'
  | 'minSupportedVersionCode'
  | 'minSupportedVersionName'
  | 'rolloutPercent'
  | 'notes'
  | 'certSha256';

export type FormErrors = Partial<Record<FormField, string>>;

const emptyNotes = (): ReleaseNotes => ({ en: '', bn: '', hi: '', pa: '' });

/** A fresh form: the minimum and notes carried from the current release. */
export function initialForm(current: AppRelease | null): PublishForm {
  return {
    versionCode: null,
    versionName: '',
    minSupportedVersionCode: current?.minSupportedVersionCode ?? null,
    minSupportedVersionName: current?.minSupportedVersionName ?? '',
    forceUpdate: false,
    rolloutPercent: 100,
    notes: emptyNotes(),
    certSha256: '',
  };
}

/**
 * The server's checks, before the call: readPublishInput (formats, min ≤
 * code, min name ≤ name, rollout 0–100, notes length, cert hex) and the
 * parts of assertAgainstPrevious the page can know from the live config
 * (versionCode not lower, versionName not lower, min name moving with min
 * code). The server checks everything again.
 */
export function validatePublishForm(f: PublishForm, current: AppRelease | null): FormErrors {
  const e: FormErrors = {};
  const name = f.versionName.trim();
  const minName = f.minSupportedVersionName.trim();
  if (!isCode(f.versionCode)) {
    e.versionCode = `Enter a whole number from 1 to ${MAX_VERSION_CODE.toLocaleString('en-IN')}.`;
  } else if (current && f.versionCode < current.latestVersionCode) {
    e.versionCode = `Must be at least the published ${current.latestVersionCode}.`;
  }
  if (!VERSION_NAME.test(name)) {
    e.versionName = 'Use the x.y.z format, e.g. 1.4.0.';
  } else if (
    current &&
    VERSION_NAME.test(current.latestVersionName) &&
    compareVersionNames(name, current.latestVersionName) < 0
  ) {
    e.versionName = `Can’t go below the published ${current.latestVersionName}.`;
  }
  if (!isCode(f.minSupportedVersionCode)) {
    e.minSupportedVersionCode = 'Enter a whole number from 1 up.';
  } else if (isCode(f.versionCode) && f.minSupportedVersionCode > f.versionCode) {
    e.minSupportedVersionCode = 'Can’t be above the new versionCode.';
  }
  if (!VERSION_NAME.test(minName)) {
    e.minSupportedVersionName = 'Use the x.y.z format, e.g. 1.2.0.';
  } else if (VERSION_NAME.test(name) && compareVersionNames(minName, name) > 0) {
    e.minSupportedVersionName = 'Can’t be above the new versionName.';
  } else if (
    current &&
    isCode(f.minSupportedVersionCode) &&
    VERSION_NAME.test(current.minSupportedVersionName) &&
    minNameContradictsCode(current, minName, f.minSupportedVersionCode)
  ) {
    e.minSupportedVersionName = `Moves the other way from the minimum code (published: ${current.minSupportedVersionName} / ${current.minSupportedVersionCode}).`;
  }
  const r = f.rolloutPercent;
  if (typeof r !== 'number' || !Number.isInteger(r) || r < 0 || r > 100) {
    e.rolloutPercent = 'Enter a whole number from 0 to 100.';
  }
  const long = RELEASE_NOTE_LANGS.filter((l) => f.notes[l].length > MAX_NOTE_LENGTH);
  if (long.length) {
    e.notes = `Keep each note under ${MAX_NOTE_LENGTH} characters (${long.map((l) => NOTE_LANG_LABELS[l]).join(', ')}).`;
  }
  if (f.certSha256.trim() && !normalizeSha256(f.certSha256)) {
    e.certSha256 = '64 hex characters (colons allowed), as apksigner or keytool print it.';
  }
  return e;
}

const sign = (n: number) => (n > 0 ? 1 : n < 0 ? -1 : 0);

/** Server MIN_NAME_CONTRADICTS_CODE: the min name moves differently from the min code. */
function minNameContradictsCode(current: AppRelease, minName: string, minCode: number): boolean {
  const byName = sign(compareVersionNames(minName, current.minSupportedVersionName));
  const byCode = sign(minCode - current.minSupportedVersionCode);
  return byName !== 0 && byName !== byCode;
}

/** The request for a valid form (validatePublishForm returned nothing). */
export function toPublishRequest(
  app: PartnerApp,
  f: PublishForm,
  allowCertChange = false,
): PublishRequest {
  const cert = normalizeSha256(f.certSha256);
  return {
    app,
    versionCode: f.versionCode as number,
    versionName: f.versionName.trim(),
    minSupportedVersionCode: f.minSupportedVersionCode as number,
    minSupportedVersionName: f.minSupportedVersionName.trim(),
    forceUpdate: f.forceUpdate,
    rolloutPercent: f.rolloutPercent as number,
    notes: Object.fromEntries(
      RELEASE_NOTE_LANGS.map((l) => [l, f.notes[l].trim()]),
    ) as ReleaseNotes,
    certSha256: cert || null,
    ...(allowCertChange ? { allowCertChange: true } : {}),
  };
}

// ---- Server enforcement ------------------------------------------------------------

/** functions/src/admin/releases.ts SweepResult. */
export interface SweepResult {
  riders: number;
  sellers: number;
  skippedActive: number;
  failed: number;
  truncated: boolean;
}

/** adminSetServerEnforce response. */
export interface EnforceResponse {
  app: PartnerApp;
  on: boolean;
  swept: SweepResult | null;
  rerunAfterMs?: number;
}

const count = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : 0);

/** A sweep result from a response or an error's details; null when absent. */
export function toSweep(raw: unknown): SweepResult | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const s = raw as Record<string, unknown>;
  return {
    riders: count(s['riders']),
    sellers: count(s['sellers']),
    skippedActive: count(s['skippedActive']),
    failed: count(s['failed']),
    truncated: s['truncated'] === true,
  };
}

/** One line per non-zero count, for the result panel and the history. */
export function describeSweep(app: PartnerApp, s: SweepResult): string[] {
  const lines: string[] = [];
  const offline = app === 'rider' ? s.riders : s.sellers;
  const who = app === 'rider' ? 'rider' : 'shop';
  lines.push(`${offline} ${who}${offline === 1 ? '' : 's'} on an old build set offline`);
  if (s.skippedActive) {
    lines.push(`${s.skippedActive} left online: holding an order, return or offer`);
  }
  if (s.failed) lines.push(`${s.failed} couldn’t be updated (see the function logs)`);
  if (s.truncated) {
    lines.push('Stopped at the page limit: some online partners weren’t checked. Sweep again.');
  }
  return lines;
}

// ---- Errors ----------------------------------------------------------------------------

/** A callable failure, unwrapped from Callables.call's Error (its `cause`). */
export interface CallableFailure {
  /** The server reason (e.g. CERT_CHANGED), or null for transport/auth errors. */
  reason: string | null;
  details: Record<string, unknown>;
  /** Callables' own friendly text, the fallback. */
  fallback: string;
}

export function toFailure(e: unknown): CallableFailure {
  const cause = ((e as { cause?: unknown })?.cause ?? e) as {
    message?: unknown;
    details?: unknown;
  };
  const reason = typeof cause?.message === 'string' ? cause.message : '';
  const d = cause?.details;
  return {
    reason: /^[A-Z][A-Z0-9_]+$/.test(reason) ? reason : null,
    details: d && typeof d === 'object' && !Array.isArray(d) ? (d as Record<string, unknown>) : {},
    fallback: e instanceof Error ? e.message : 'Something went wrong. Please try again.',
  };
}

/** What the page knew when it called (for the messages). */
export interface ErrorContext {
  app: PartnerApp;
  versionCode?: number;
  versionName?: string;
  current?: AppRelease | null;
}

const short = (v: unknown) => (typeof v === 'string' && v ? shortHash(v, 12, 8) : 'unknown');

/** Every reason adminPublishRelease / adminSetServerEnforce can refuse with, in plain words. */
export function releaseErrorMessage(f: CallableFailure, ctx: ErrorContext): string {
  const path =
    ctx.versionCode && ctx.versionName
      ? releasePath(ctx.app, ctx.versionCode, ctx.versionName)
      : `releases/${ctx.app}/{versionCode}/zyppi-${ctx.app}-{versionName}.apk`;
  const c = ctx.current;
  const d = f.details;
  switch (f.reason) {
    case 'BAD_APP':
      return 'Unknown app. Reload the page and try again.';
    case 'BAD_VERSION_CODE':
      return `versionCode must be a whole number from 1 to ${MAX_VERSION_CODE.toLocaleString('en-IN')}.`;
    case 'BAD_VERSION_NAME':
      return 'versionName must use the x.y.z format, e.g. 1.4.0.';
    case 'BAD_MIN_VERSION_CODE':
      return 'The minimum versionCode must be a whole number from 1 up to the new versionCode.';
    case 'BAD_MIN_VERSION_NAME':
      return 'The minimum versionName must use the x.y.z format.';
    case 'MIN_NAME_ABOVE_LATEST':
      return 'The minimum versionName can’t be above the new versionName.';
    case 'BAD_FORCE_UPDATE':
      return 'Force update must be on or off. Reload the page and try again.';
    case 'BAD_ROLLOUT':
      return 'Rollout must be a whole number from 0 to 100.';
    case 'BAD_NOTES':
      return `Release notes: only English, Bengali, Hindi and Punjabi, each under ${MAX_NOTE_LENGTH} characters.`;
    case 'BAD_CERT_SHA256':
      return 'The certificate fingerprint isn’t a SHA-256 (64 hex characters, colons allowed).';
    case 'BAD_ALLOW_CERT_CHANGE':
      return 'The signing-key override was malformed. Reload the page and try again.';
    case 'APK_NOT_FOUND':
      return `No uploaded APK at ${path}. Run the release script for this exact versionCode and versionName first.`;
    case 'NO_SHA256':
      return 'The uploaded APK has no sha256 metadata. Upload it again with the release script.';
    case 'NO_CERT_SHA256':
      return 'The uploaded APK has no signing-certificate metadata (certSha256). Upload it again with the release script.';
    case 'APK_EMPTY':
      return 'The uploaded APK is empty. Upload it again with the release script.';
    case 'CERT_SHA256_MISMATCH':
      return `The certificate fingerprint you entered (${short(d['sent'])}) doesn’t match the uploaded APK’s (${short(d['uploaded'])}). Check you built with the release key.`;
    case 'CERT_CHANGED':
      return `This APK is signed with a different key than the published release (was ${short(d['previous'])}, now ${short(d['uploaded'])}). Installed apps can’t update to it.`;
    case 'BAD_HOST':
      return 'The APK’s download address isn’t on the allowed hosts. Check the Storage bucket configuration.';
    case 'VERSION_NOT_NEWER':
      return c
        ? `versionCode must be at least the published ${c.latestVersionCode}.`
        : 'versionCode is lower than the published release.';
    case 'SAME_VERSION_DIFFERENT_FILE':
      return 'This versionCode is already published with a different file. Build again with a higher versionCode (and versionName).';
    case 'VERSION_NAME_DOWN':
      return c
        ? `versionName can’t go below the published ${c.latestVersionName}. A roll-back needs a higher versionName too.`
        : 'versionName is lower than the published release.';
    case 'MIN_NAME_CONTRADICTS_CODE':
      return c
        ? `The minimum versionName moves the other way from the minimum versionCode (published: ${c.minSupportedVersionName} / ${c.minSupportedVersionCode}). Move both together.`
        : 'The minimum versionName moves the other way from the minimum versionCode. Move both together.';
    case 'APK_CHANGED':
      return 'The APK was replaced while publishing, so nothing was changed. Upload it again, then publish.';
    case 'LATEST_COPY_FAILED':
      return 'Couldn’t update the download link (latest.apk). Nothing was published. Try again.';
    case 'BAD_ON':
      return 'The switch value was malformed. Reload the page and try again.';
    case 'NO_RELEASE':
      return 'Publish a release for this app before switching server enforcement on.';
    case 'SWEEP_FAILED':
      return 'Server enforcement is on, but the sweep of old builds stopped early. Run the sweep again.';
    default:
      return f.fallback;
  }
}

// ---- History (auditLogs) ----------------------------------------------------------------

export interface ReleaseHistoryRow {
  id: string;
  action: ReleaseAuditAction;
  app: PartnerApp | null;
  actor: string;
  at: Timestamp | null;
  /** One-line headline, e.g. "Published 1.4.0 (14)". */
  title: string;
  /** Extra facts, one per line. */
  lines: string[];
}

const obj = (v: unknown): Record<string, unknown> =>
  v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {};

/** An auditLogs row written by releases.ts; null for other actions. */
export function toReleaseHistoryRow(
  id: string,
  d: Record<string, unknown>,
): ReleaseHistoryRow | null {
  const action = d['action'];
  if (action !== 'release.publish' && action !== 'release.serverEnforce') return null;
  const target = str(d['target']);
  const appPart = target.split('#')[1];
  const app = isPartnerApp(appPart) ? appPart : null;
  const actor = str(d['actorEmail']) || str(d['actorUid']) || 'unknown';
  const at = d['at'] instanceof Timestamp ? d['at'] : null;
  const after = obj(d['after']);
  const before = obj(d['before']);
  const appLabel = app ? APP_LABELS[app] : 'Unknown app';

  if (action === 'release.publish') {
    const rel = obj(after['release']);
    const prev = obj(before['release']);
    const lines: string[] = [];
    if (prev['latestVersionName']) {
      lines.push(`Was ${str(prev['latestVersionName'])} (${String(prev['latestVersionCode'])})`);
    }
    lines.push(
      `Minimum ${str(rel['minSupportedVersionName'])} (${String(rel['minSupportedVersionCode'] ?? '—')})`,
    );
    lines.push(
      `Rollout ${String(rel['rolloutPercent'] ?? '—')}%${rel['forceUpdate'] === true ? ' · force update' : ''}`,
    );
    const certChange = obj(after['certChange']);
    if (certChange['to']) {
      lines.push(
        `Signing key changed on purpose: ${short(certChange['from'])} → ${short(certChange['to'])}`,
      );
    }
    return {
      id,
      action,
      app,
      actor,
      at,
      title: `${appLabel}: published ${str(rel['latestVersionName'])} (${String(rel['latestVersionCode'] ?? '—')})`,
      lines,
    };
  }

  const on = after['on'] === true;
  const lines: string[] = [];
  if (typeof after['minSupportedVersionCode'] === 'number') {
    lines.push(`Minimum versionCode ${after['minSupportedVersionCode']}`);
  }
  const swept = toSweep(after['swept']);
  if (swept && app) lines.push(...describeSweep(app, swept));
  if (after['sweepError']) lines.push('The sweep stopped early with an error');
  return {
    id,
    action,
    app,
    actor,
    at,
    title: `${appLabel}: server enforcement ${on ? 'on' : 'off'}`,
    lines,
  };
}
