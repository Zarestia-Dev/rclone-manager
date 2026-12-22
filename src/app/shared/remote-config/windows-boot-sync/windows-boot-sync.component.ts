import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  inject,
  input,
  signal,
} from '@angular/core';
import { NgTemplateOutlet } from '@angular/common';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { FormControl, ReactiveFormsModule } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { TranslatePipe } from '@ngx-translate/core';
import { filter, merge } from 'rxjs';
import { EventListenersService } from 'src/app/services/infrastructure/system/event-listeners.service';
import { FileSystemService } from 'src/app/services/operations/file-system.service';
import {
  BootSyncStatus,
  WindowsBootSyncService,
} from 'src/app/services/operations/windows-boot-sync.service';
import {
  AlertBannerComponent,
  AlertSeverity,
  SEVERITY_TONE,
} from 'src/app/shared/components/alert-banner/alert-banner.component';
import { SettingGroupComponent } from 'src/app/shared/components/setting-group/setting-group.component';
import { SettingRowComponent } from 'src/app/shared/components/setting-row/setting-row.component';
import { CopyToClipboardDirective } from 'src/app/shared/directives/copy-to-clipboard.directive';

/** One line of the task's state: what it says, and how much it asks of the user. */
interface BootSyncNotice {
  key: string;
  severity: AlertSeverity;
  /** A heading for the line, such as "Last run". */
  label?: string;
}

@Component({
  selector: 'app-windows-boot-sync',
  imports: [
    AlertBannerComponent,
    CopyToClipboardDirective,
    MatButtonModule,
    MatFormFieldModule,
    MatIconModule,
    MatInputModule,
    NgTemplateOutlet,
    ReactiveFormsModule,
    SettingGroupComponent,
    SettingRowComponent,
    TranslatePipe,
  ],
  templateUrl: './windows-boot-sync.component.html',
  styleUrl: './windows-boot-sync.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class WindowsBootSyncComponent {
  readonly remote = input.required<string>();
  readonly profile = input.required<string>();
  protected readonly boot = inject(WindowsBootSyncService);
  private readonly fileSystem = inject(FileSystemService);
  protected readonly status = signal<BootSyncStatus | null>(null);
  protected readonly configuring = signal(false);
  protected readonly pending = signal(false);
  protected readonly showPassword = signal(false);
  protected readonly severityTone = SEVERITY_TONE;
  protected readonly configPath = new FormControl('', { nonNullable: true });
  protected readonly configPassword = new FormControl('', { nonNullable: true });
  private readonly selection = computed(() => ({
    remote: this.remote(),
    profile: this.profile(),
    backend: this.boot.backendName(),
  }));
  private readGeneration = 0;

  private readonly approvalNotice = computed((): BootSyncNotice | null => {
    switch (this.status()?.approvalState) {
      case 'current':
        return { key: 'wizards.bootSync.approvalCurrent', severity: 'success' };
      case 'reapprovalRequired':
        return { key: 'wizards.bootSync.needsApproval', severity: 'warning' };
      case 'invalid':
        return { key: 'wizards.bootSync.approvalInvalid', severity: 'error' };
      default:
        return null;
    }
  });

  private readonly taskNotice = computed((): BootSyncNotice | null => {
    switch (this.status()?.taskState) {
      case 'missing':
        return { key: 'wizards.bootSync.taskMissing', severity: 'info' };
      case 'mismatch':
        return { key: 'wizards.bootSync.taskMismatch', severity: 'error' };
      case 'disabled':
        return { key: 'wizards.bootSync.taskDisabled', severity: 'warning' };
      case 'unavailable':
        return { key: 'wizards.bootSync.taskUnavailable', severity: 'warning' };
      default:
        return null;
    }
  });

  private readonly resultNotice = computed((): BootSyncNotice | null => {
    const result = this.status()?.taskResult;
    if (result === null || result === undefined) return null;
    const notice = (key: string, severity: AlertSeverity): BootSyncNotice => ({
      key,
      severity,
      label: 'wizards.bootSync.lastRun',
    });
    switch (result >>> 0) {
      case 0:
        return notice('wizards.bootSync.completed', 'success');
      case 0x41301:
      case 47:
        return notice('wizards.bootSync.running', 'info');
      case 0x41303:
        return notice('wizards.bootSync.notRun', 'info');
      case 0x80070569:
        return notice('wizards.bootSync.batchLogonDenied', 'error');
      case 0x8007052e:
      case 0x80070532:
      case 0x80070773:
        return notice('wizards.bootSync.checkCredentials', 'error');
      case 41:
        return notice('backendErrors.bootSync.standardAccountRequired', 'error');
      case 43:
      case 44:
        return notice('wizards.bootSync.approvalRejected', 'error');
      case 45:
        return notice('wizards.bootSync.configUnavailable', 'error');
      default:
        return notice('wizards.bootSync.failed', 'error');
    }
  });

  private readonly notices = computed(() =>
    [this.approvalNotice(), this.taskNotice(), this.resultNotice()].filter(
      (notice): notice is BootSyncNotice => notice !== null
    )
  );
  /** What is in order is a line under the title; what needs the user is a banner. */
  protected readonly statusLines = computed(() =>
    this.notices().filter(({ severity }) => severity === 'success' || severity === 'info')
  );
  protected readonly problems = computed(() =>
    this.notices().filter(({ severity }) => severity === 'warning' || severity === 'error')
  );

  constructor() {
    const events = inject(EventListenersService);
    merge(
      events
        .listenToEngineStatus()
        .pipe(filter(event => event.status === 'ready' || event.status === 'restarted')),
      events.listenToRemoteSettingsChanged().pipe(filter(remote => remote === this.remote()))
    )
      .pipe(
        takeUntilDestroyed(),
        filter(() => this.status()?.prepared === true)
      )
      .subscribe(() => void this.refresh());
    effect(() => {
      this.selection();
      this.configuring.set(false);
      this.showPassword.set(false);
      this.status.set(null);
      this.configPath.reset();
      this.configPassword.reset();
      void this.refresh();
    });
  }

  protected async refresh(): Promise<void> {
    const generation = ++this.readGeneration;
    try {
      const status = await this.boot.status(this.selection());
      if (generation === this.readGeneration) this.status.set(status);
    } catch {
      if (generation === this.readGeneration) this.status.set(null);
    }
  }

  protected async prepare(): Promise<void> {
    if (this.pending() || !this.configPath.value.trim() || !this.configPassword.value) return;
    this.pending.set(true);
    const selection = this.selection();
    try {
      await this.boot.prepare(selection, this.configPath.value.trim(), this.configPassword.value);
      if (selection === this.selection()) {
        this.cancelSetup();
        await this.refresh();
      }
    } catch {
      // The service reports the error. Keep the form editable for another attempt.
    } finally {
      this.pending.set(false);
    }
  }

  protected cancelSetup(): void {
    this.configuring.set(false);
    this.showPassword.set(false);
    this.configPassword.reset();
  }

  /** The configuration file is on the Windows host, so the picker of that host chooses it. */
  protected async browseConfig(): Promise<void> {
    try {
      const path = await this.fileSystem.selectFile(this.configPath.value.trim() || undefined);
      if (path) this.configPath.setValue(path);
    } catch {
      // The picker was closed without a choice.
    }
  }

  protected async reapprove(): Promise<void> {
    if (this.pending()) return;
    this.pending.set(true);
    try {
      await this.boot.reapprove(this.selection());
      await this.refresh();
    } catch {
      // The service shows how to resolve the problem.
    } finally {
      this.pending.set(false);
    }
  }

  protected async forget(): Promise<void> {
    if (this.pending()) return;
    this.pending.set(true);
    try {
      await this.boot.forget(this.selection());
      await this.refresh();
    } catch {
      // The service reports the error.
    } finally {
      this.pending.set(false);
    }
  }
}
