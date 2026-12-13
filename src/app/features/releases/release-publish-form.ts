import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  inject,
  input,
  output,
  signal,
  untracked,
} from '@angular/core';
import { FormsModule } from '@angular/forms';
import { NzAlertModule } from 'ng-zorro-antd/alert';
import { NzButtonModule } from 'ng-zorro-antd/button';
import { NzCheckboxModule } from 'ng-zorro-antd/checkbox';
import { NzFormModule } from 'ng-zorro-antd/form';
import { NzIconModule } from 'ng-zorro-antd/icon';
import { NzInputModule } from 'ng-zorro-antd/input';
import { NzInputNumberModule } from 'ng-zorro-antd/input-number';
import { NzMessageService } from 'ng-zorro-antd/message';
import { NzSwitchModule } from 'ng-zorro-antd/switch';
import { Confirm } from '../../shared/ui/confirm';
import { ReleasesApi } from './releases.api';
import {
  APP_LABELS,
  AppRelease,
  FormErrors,
  MAX_NOTE_LENGTH,
  NOTE_LANG_LABELS,
  NoteLang,
  PartnerApp,
  PublishForm,
  RELEASE_NOTE_LANGS,
  initialForm,
  releaseErrorMessage,
  releasePath,
  toFailure,
  toPublishRequest,
  validatePublishForm,
} from './releases.models';

interface CertConflict {
  previous: string;
  uploaded: string;
}

/**
 * Publish one app's uploaded APK (adminPublishRelease). The release script
 * has already put the file in Storage; this names it and sets the minimum,
 * rollout and notes. CERT_CHANGED offers a deliberate override
 * (allowCertChange, audited on the server).
 */
@Component({
  selector: 'z-release-publish-form',
  imports: [
    FormsModule,
    NzAlertModule,
    NzButtonModule,
    NzCheckboxModule,
    NzFormModule,
    NzIconModule,
    NzInputModule,
    NzInputNumberModule,
    NzSwitchModule,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <form nz-form nzLayout="vertical" (ngSubmit)="submit()" [attr.aria-label]="title()">
      <div class="grid gap-x-4 sm:grid-cols-2">
        <nz-form-item>
          <nz-form-label [nzFor]="id('code')" nzRequired>versionCode</nz-form-label>
          <nz-form-control
            [nzValidateStatus]="status('versionCode')"
            [nzErrorTip]="err().versionCode"
          >
            <nz-input-number
              [nzId]="id('code')"
              name="versionCode"
              class="w-full"
              [nzMin]="1"
              [nzPrecision]="0"
              [nzPlaceHolder]="current() ? 'above ' + current()!.latestVersionCode : 'e.g. 14'"
              [ngModel]="form().versionCode"
              (ngModelChange)="patch('versionCode', $event)"
            />
          </nz-form-control>
        </nz-form-item>
        <nz-form-item>
          <nz-form-label [nzFor]="id('name')" nzRequired>versionName</nz-form-label>
          <nz-form-control
            [nzValidateStatus]="status('versionName')"
            [nzErrorTip]="err().versionName"
          >
            <input
              nz-input
              [id]="id('name')"
              name="versionName"
              autocomplete="off"
              placeholder="x.y.z"
              [ngModel]="form().versionName"
              (ngModelChange)="patch('versionName', $event)"
            />
          </nz-form-control>
        </nz-form-item>
        <nz-form-item>
          <nz-form-label [nzFor]="id('minCode')" nzRequired>Minimum versionCode</nz-form-label>
          <nz-form-control
            [nzValidateStatus]="status('minSupportedVersionCode')"
            [nzErrorTip]="err().minSupportedVersionCode"
            nzExtra="Builds below this are blocked."
          >
            <nz-input-number
              [nzId]="id('minCode')"
              name="minSupportedVersionCode"
              class="w-full"
              [nzMin]="1"
              [nzPrecision]="0"
              [ngModel]="form().minSupportedVersionCode"
              (ngModelChange)="patch('minSupportedVersionCode', $event)"
            />
          </nz-form-control>
        </nz-form-item>
        <nz-form-item>
          <nz-form-label [nzFor]="id('minName')" nzRequired>Minimum versionName</nz-form-label>
          <nz-form-control
            [nzValidateStatus]="status('minSupportedVersionName')"
            [nzErrorTip]="err().minSupportedVersionName"
            nzExtra="Also mirrored to Services → minimum version for older builds."
          >
            <input
              nz-input
              [id]="id('minName')"
              name="minSupportedVersionName"
              autocomplete="off"
              placeholder="x.y.z"
              [ngModel]="form().minSupportedVersionName"
              (ngModelChange)="patch('minSupportedVersionName', $event)"
            />
          </nz-form-control>
        </nz-form-item>
        <nz-form-item>
          <nz-form-label [nzFor]="id('rollout')" nzRequired>Rollout %</nz-form-label>
          <nz-form-control
            [nzValidateStatus]="status('rolloutPercent')"
            [nzErrorTip]="err().rolloutPercent"
            nzExtra="Share of partners shown the soft update prompt."
          >
            <nz-input-number
              [nzId]="id('rollout')"
              name="rolloutPercent"
              class="w-full"
              [nzMin]="0"
              [nzMax]="100"
              [nzPrecision]="0"
              [ngModel]="form().rolloutPercent"
              (ngModelChange)="patch('rolloutPercent', $event)"
            />
          </nz-form-control>
        </nz-form-item>
        <nz-form-item>
          <nz-form-control
            nzExtra="On: every build below this one is blocked, not only those below the minimum."
          >
            <label class="flex items-center gap-3 mt-7 font-bold text-[13px]">
              <nz-switch
                name="forceUpdate"
                [ngModel]="form().forceUpdate"
                (ngModelChange)="patch('forceUpdate', $event)"
              />
              Force update
            </label>
          </nz-form-control>
        </nz-form-item>
      </div>

      <div class="grid gap-x-4 sm:grid-cols-2">
        @for (l of langs; track l) {
          <nz-form-item>
            <nz-form-label [nzFor]="id('note-' + l)">Notes · {{ langLabels[l] }}</nz-form-label>
            <nz-form-control>
              <textarea
                nz-input
                rows="2"
                [id]="id('note-' + l)"
                [name]="'note-' + l"
                [maxlength]="maxNote"
                [ngModel]="form().notes[l]"
                (ngModelChange)="patchNote(l, $event)"
              ></textarea>
            </nz-form-control>
          </nz-form-item>
        }
      </div>
      @if (shown() && err().notes) {
        <p class="z-danger text-[13px] -mt-2 mb-3" role="alert">{{ err().notes }}</p>
      }

      <nz-form-item>
        <nz-form-label [nzFor]="id('cert')">Signing certificate SHA-256 (optional)</nz-form-label>
        <nz-form-control
          [nzValidateStatus]="status('certSha256')"
          [nzErrorTip]="err().certSha256"
          nzExtra="Cross-check: paste the fingerprint from docs/RELEASE.md; publishing stops if the upload differs."
        >
          <input
            nz-input
            class="mono"
            [id]="id('cert')"
            name="certSha256"
            autocomplete="off"
            spellcheck="false"
            [ngModel]="form().certSha256"
            (ngModelChange)="patch('certSha256', $event)"
          />
        </nz-form-control>
      </nz-form-item>

      @if (certConflict(); as c) {
        <div class="cert z-card p-4 mb-4" role="alert">
          <p class="font-extrabold">Different signing key</p>
          <p class="text-[13px] mt-1">
            This APK is signed with another key than the published release. Phones with the current
            app can’t update to it; partners would have to uninstall first. Only go ahead if you
            replaced the key on purpose.
          </p>
          <dl class="mt-3 text-[13px]">
            <dt class="font-bold">Published</dt>
            <dd class="mono">{{ c.previous }}</dd>
            <dt class="font-bold mt-2">Uploaded</dt>
            <dd class="mono">{{ c.uploaded }}</dd>
          </dl>
          <div
            nz-checkbox
            class="mt-3"
            name="allowCertChange"
            [ngModelOptions]="{ standalone: true }"
            [(ngModel)]="allowCertChange"
          >
            I changed the signing key on purpose
          </div>
          <div class="mt-3">
            <button
              nz-button
              nzDanger
              type="button"
              [disabled]="!allowCertChange()"
              [nzLoading]="busy()"
              (click)="publishWithNewKey()"
            >
              Publish with the new key
            </button>
          </div>
        </div>
      }

      @if (error()) {
        <nz-alert class="block mb-4" nzType="error" nzShowIcon [nzMessage]="error()!" />
      }

      <div class="flex flex-wrap items-center gap-3">
        <button nz-button nzType="primary" type="submit" [nzLoading]="busy()">
          <span nz-icon nzType="upload"></span>Publish {{ title() }}
        </button>
        <span class="z-caption">Expects {{ expectedPath() }}</span>
      </div>
    </form>
  `,
  styles: `
    .mono {
      font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
      font-size: 12px;
      overflow-wrap: anywhere;
    }
    .cert {
      border-color: var(--z-danger);
      background: var(--z-danger-soft);
    }
    dd {
      margin: 0;
    }
    .z-danger {
      color: var(--z-danger);
    }
  `,
})
export class ReleasePublishForm {
  private readonly api = inject(ReleasesApi);
  private readonly confirm = inject(Confirm);
  private readonly toast = inject(NzMessageService);

  readonly app = input.required<PartnerApp>();
  readonly current = input<AppRelease | null>(null);
  readonly published = output<void>();

  readonly langs = RELEASE_NOTE_LANGS;
  readonly langLabels = NOTE_LANG_LABELS;
  readonly maxNote = MAX_NOTE_LENGTH;

  readonly form = signal<PublishForm>(initialForm(null));
  /** The admin typed something: live updates no longer reset the form. */
  private readonly dirty = signal(false);
  /** Errors show after the first publish attempt. */
  readonly shown = signal(false);
  readonly busy = signal(false);
  readonly error = signal<string | null>(null);
  readonly certConflict = signal<CertConflict | null>(null);
  readonly allowCertChange = signal(false);

  readonly title = computed(() => APP_LABELS[this.app()]);
  readonly err = computed<FormErrors>(() =>
    this.shown() ? validatePublishForm(this.form(), this.current()) : {},
  );
  readonly expectedPath = computed(() => {
    const f = this.form();
    return f.versionCode && f.versionName.trim()
      ? releasePath(this.app(), f.versionCode, f.versionName.trim())
      : `releases/${this.app()}/{versionCode}/zyppi-${this.app()}-{versionName}.apk`;
  });

  constructor() {
    // Carry the published minimum into an untouched form.
    effect(() => {
      const current = this.current();
      if (!untracked(this.dirty)) this.form.set(initialForm(current));
    });
  }

  id(part: string): string {
    return `${this.app()}-${part}`;
  }

  status(field: keyof FormErrors): 'error' | '' {
    return this.err()[field] ? 'error' : '';
  }

  patch<K extends keyof PublishForm>(key: K, value: PublishForm[K]): void {
    this.form.update((f) => ({ ...f, [key]: value }));
    this.touched();
  }

  patchNote(lang: NoteLang, value: string): void {
    this.form.update((f) => ({ ...f, notes: { ...f.notes, [lang]: value } }));
    this.touched();
  }

  private touched(): void {
    this.dirty.set(true);
    this.error.set(null);
    this.certConflict.set(null);
    this.allowCertChange.set(false);
  }

  async submit(): Promise<void> {
    if (this.busy()) return;
    this.shown.set(true);
    const f = this.form();
    if (Object.keys(validatePublishForm(f, this.current())).length) return;
    const ok = await this.confirm.ask({
      title: `Publish ${this.title()} ${f.versionName.trim()} (${f.versionCode})?`,
      content: `The website download switches to this build at once. Builds below ${f.minSupportedVersionName.trim()} (${f.minSupportedVersionCode}) are blocked${f.forceUpdate ? ', and every older build must update (force update)' : ''}; ${f.rolloutPercent}% of the rest see the update prompt.`,
      okText: 'Publish',
    });
    if (ok) await this.send(false);
  }

  async publishWithNewKey(): Promise<void> {
    const c = this.certConflict();
    if (!c || !this.allowCertChange() || this.busy()) return;
    const ok = await this.confirm.ask({
      title: 'Publish under a new signing key?',
      content:
        'Every partner has to uninstall the current app before installing this one. The override is recorded in the audit log.',
      okText: 'Publish with the new key',
      danger: true,
    });
    if (ok) await this.send(true);
  }

  private async send(allowCertChange: boolean): Promise<void> {
    const f = this.form();
    this.busy.set(true);
    this.error.set(null);
    try {
      const r = await this.api.publish(toPublishRequest(this.app(), f, allowCertChange));
      this.toast.success(
        `${this.title()} ${r.latestVersionName} (${r.latestVersionCode}) published`,
      );
      this.certConflict.set(null);
      this.allowCertChange.set(false);
      this.shown.set(false);
      this.dirty.set(false);
      this.form.set(initialForm(r));
      this.published.emit();
    } catch (e) {
      const failure = toFailure(e);
      if (failure.reason === 'CERT_CHANGED' && !allowCertChange) {
        this.certConflict.set({
          previous: String(failure.details['previous'] ?? ''),
          uploaded: String(failure.details['uploaded'] ?? ''),
        });
        this.allowCertChange.set(false);
      }
      this.error.set(
        releaseErrorMessage(failure, {
          app: this.app(),
          versionCode: f.versionCode ?? undefined,
          versionName: f.versionName.trim(),
          current: this.current(),
        }),
      );
    } finally {
      this.busy.set(false);
    }
  }
}
