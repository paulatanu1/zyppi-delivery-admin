import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  effect,
  inject,
  signal,
} from '@angular/core';
import { FormsModule } from '@angular/forms';
import { QueryDocumentSnapshot } from 'firebase/firestore';
import { NzAlertModule } from 'ng-zorro-antd/alert';
import { NzButtonModule } from 'ng-zorro-antd/button';
import { NzIconModule } from 'ng-zorro-antd/icon';
import { NzMessageService } from 'ng-zorro-antd/message';
import { NzSwitchModule } from 'ng-zorro-antd/switch';
import { NzTabsModule } from 'ng-zorro-antd/tabs';
import { NzTagModule } from 'ng-zorro-antd/tag';
import { LoadStatus, friendlyFirestoreError } from '../../core/firebase/live';
import { WhenPipe } from '../../shared/pipes/when.pipe';
import { Confirm } from '../../shared/ui/confirm';
import { PageHeader } from '../../shared/ui/page-header';
import { PageState } from '../../shared/ui/page-state';
import { StaffApi } from '../staff/staff.api';
import { ReleasePublishForm } from './release-publish-form';
import { ReleasesApi } from './releases.api';
import {
  APP_LABELS,
  AppRelease,
  DEFAULT_RERUN_AFTER_MS,
  PARTNER_APPS,
  PartnerApp,
  ReleaseHistoryRow,
  SweepResult,
  describeSweep,
  formatBytes,
  isAllowedReleaseUrl,
  releaseErrorMessage,
  shortHash,
  toFailure,
  toSweep,
} from './releases.models';

/** The last switch-on (or its failure) for one app, until the page closes. */
interface EnforceOutcome {
  swept: SweepResult | null;
  /** SWEEP_FAILED: the switch is on, the sweep stopped early. */
  failed: boolean;
  /** When "Run sweep again" unlocks (ms epoch); null = now. */
  rerunAt: number | null;
}

type PerApp<T> = Record<PartnerApp, T>;

/**
 * Settings → App releases (super_admin only): the website APKs of the
 * seller and rider apps (config/appReleases), publishing a build
 * (adminPublishRelease), the server-side minimum-version switch with its
 * sweep (adminSetServerEnforce), and the release audit history.
 */
@Component({
  selector: 'z-releases-page',
  imports: [
    FormsModule,
    NzAlertModule,
    NzButtonModule,
    NzIconModule,
    NzSwitchModule,
    NzTabsModule,
    NzTagModule,
    WhenPipe,
    PageHeader,
    PageState,
    ReleasePublishForm,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './releases-page.html',
  styleUrl: './releases-page.scss',
})
export class ReleasesPage {
  private readonly api = inject(ReleasesApi);
  private readonly confirm = inject(Confirm);
  private readonly toast = inject(NzMessageService);

  readonly releases = this.api.watchReleases();
  private readonly staffApi = inject(StaffApi);
  readonly apps = PARTNER_APPS;
  readonly labels = APP_LABELS;

  readonly enforceSaving = signal<PartnerApp | null>(null);
  readonly enforceError = signal<PerApp<string | null>>({ seller: null, rider: null });
  readonly outcome = signal<PerApp<EnforceOutcome | null>>({ seller: null, rider: null });
  /** Ticks once a second while a rerun countdown runs. */
  private readonly now = signal(Date.now());
  private timer: ReturnType<typeof setInterval> | null = null;

  readonly historyStatus = signal<LoadStatus>('loading');
  readonly historyError = signal<string | null>(null);
  readonly history = signal<ReleaseHistoryRow[]>([]);
  readonly historyCursor = signal<QueryDocumentSnapshot | null>(null);
  readonly loadingMore = signal(false);

  /** publishedBy uid → email, read once per uid (no staff listener). */
  private readonly staffEmail = signal<ReadonlyMap<string, string>>(new Map());
  private readonly askedUids = new Set<string>();
  /** Bumped per history load; only the latest load may write its result. */
  private historySeq = 0;

  constructor() {
    void this.reloadHistory();
    effect(() => {
      const value = this.releases.value();
      const uids = PARTNER_APPS.map((a) => value?.[a]?.publishedBy ?? null).filter(
        (u): u is string => !!u && !this.askedUids.has(u),
      );
      if (uids.length) void this.loadEmails(uids);
    });
    inject(DestroyRef).onDestroy(() => this.stopTimer());
  }

  private async loadEmails(uids: string[]): Promise<void> {
    uids.forEach((u) => this.askedUids.add(u));
    try {
      const found = await this.staffApi.emailsOf(uids);
      this.staffEmail.update((m) => new Map([...m, ...found]));
    } catch {
      // Not critical: the card falls back to the uid.
    }
  }

  release(app: PartnerApp): AppRelease | null {
    return this.releases.value()?.[app] ?? null;
  }

  enforced(app: PartnerApp): boolean {
    return this.releases.value()?.serverEnforce[app] ?? false;
  }

  publishedBy(r: AppRelease): string {
    if (!r.publishedBy) return '—';
    return this.staffEmail().get(r.publishedBy) ?? r.publishedBy;
  }

  safeUrl(url: string): string | null {
    return isAllowedReleaseUrl(url) ? url : null;
  }

  short(hex: string): string {
    return shortHash(hex);
  }

  size(bytes: number): string {
    return formatBytes(bytes);
  }

  sweepLines(app: PartnerApp, s: SweepResult): string[] {
    return describeSweep(app, s);
  }

  /** Seconds until "Run sweep again" unlocks; 0 = now. */
  secondsLeft(app: PartnerApp): number {
    const at = this.outcome()[app]?.rerunAt;
    return at ? Math.max(0, Math.ceil((at - this.now()) / 1000)) : 0;
  }

  async copy(text: string): Promise<void> {
    try {
      await navigator.clipboard.writeText(text);
      this.toast.success('Copied');
    } catch {
      this.toast.error('Couldn’t copy');
    }
  }

  async toggleEnforce(app: PartnerApp): Promise<void> {
    if (this.enforceSaving()) return;
    const r = this.release(app);
    const on = !this.enforced(app);
    if (on && !r) return;
    const who = app === 'rider' ? 'rider' : 'shop';
    const ok = await this.confirm.ask(
      on
        ? {
            title: `Switch on server enforcement for the ${APP_LABELS[app]}?`,
            content: `The server then refuses going online from builds below versionCode ${r!.minSupportedVersionCode} (${r!.minSupportedVersionName}), and builds that don’t report a version. Right away, every online ${who} on such a build is set offline (the sweep)${app === 'rider' ? '; riders holding an order, return or offer are left online' : ''}. Nobody is stopped mid-delivery. Other servers pick up the switch within a minute, so you’ll be offered a second sweep after that.`,
            okText: 'Switch on and sweep',
            danger: true,
          }
        : {
            title: `Switch off server enforcement for the ${APP_LABELS[app]}?`,
            content:
              'Old builds can go online again (the app’s own update screen still applies). Nobody is brought back online automatically.',
            okText: 'Switch off',
          },
    );
    if (ok) await this.setEnforce(app, on);
  }

  /** "Run sweep again": switch on again, which sweeps again. */
  rerun(app: PartnerApp): void {
    if (this.secondsLeft(app) > 0) return;
    if (!this.enforced(app)) {
      // Switched off meanwhile (here or by another admin): ask again.
      this.dismissOutcome(app);
      void this.toggleEnforce(app);
      return;
    }
    void this.setEnforce(app, true);
  }

  dismissOutcome(app: PartnerApp): void {
    this.outcome.update((o) => ({ ...o, [app]: null }));
    this.syncTimer();
  }

  private async setEnforce(app: PartnerApp, on: boolean): Promise<void> {
    this.enforceSaving.set(app);
    this.enforceError.update((e) => ({ ...e, [app]: null }));
    try {
      const res = await this.api.setServerEnforce(app, on);
      if (on) {
        const wait = res.rerunAfterMs ?? DEFAULT_RERUN_AFTER_MS;
        this.outcome.update((o) => ({
          ...o,
          [app]: { swept: toSweep(res.swept), failed: false, rerunAt: Date.now() + wait },
        }));
        this.toast.success(`${APP_LABELS[app]}: server enforcement on`);
      } else {
        this.outcome.update((o) => ({ ...o, [app]: null }));
        this.toast.success(`${APP_LABELS[app]}: server enforcement off`);
      }
    } catch (e) {
      const failure = toFailure(e);
      if (failure.reason === 'SWEEP_FAILED') {
        // The switch committed before the sweep; rerunning is the fix.
        this.outcome.update((o) => ({
          ...o,
          [app]: { swept: toSweep(failure.details['swept']), failed: true, rerunAt: null },
        }));
      }
      this.enforceError.update((er) => ({
        ...er,
        [app]: releaseErrorMessage(failure, { app, current: this.release(app) }),
      }));
    } finally {
      this.enforceSaving.set(null);
      this.syncTimer();
      void this.reloadHistory();
    }
  }

  private syncTimer(): void {
    const running = PARTNER_APPS.some((a) => this.secondsLeft(a) > 0);
    if (running && !this.timer) {
      this.timer = setInterval(() => {
        this.now.set(Date.now());
        if (!PARTNER_APPS.some((a) => this.secondsLeft(a) > 0)) this.stopTimer();
      }, 1000);
    } else if (!running) {
      this.stopTimer();
    }
    this.now.set(Date.now());
  }

  private stopTimer(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  onPublished(): void {
    void this.reloadHistory();
  }

  async reloadHistory(): Promise<void> {
    const seq = ++this.historySeq;
    this.historyStatus.set('loading');
    this.loadingMore.set(false);
    try {
      const page = await this.api.history(null);
      if (seq !== this.historySeq) return; // a newer load started
      this.history.set(page.rows);
      this.historyCursor.set(page.cursor);
      this.historyStatus.set('ready');
    } catch (e) {
      if (seq !== this.historySeq) return;
      this.historyError.set(friendlyFirestoreError(e));
      this.historyStatus.set('error');
    }
  }

  async moreHistory(): Promise<void> {
    const cursor = this.historyCursor();
    if (!cursor || this.loadingMore()) return;
    const seq = this.historySeq;
    this.loadingMore.set(true);
    try {
      const page = await this.api.history(cursor);
      if (seq !== this.historySeq) return; // a reload replaced the list
      this.history.update((rows) => [...rows, ...page.rows]);
      this.historyCursor.set(page.cursor);
    } catch (e) {
      if (seq === this.historySeq) this.toast.error(friendlyFirestoreError(e));
    } finally {
      if (seq === this.historySeq) this.loadingMore.set(false);
    }
  }
}
