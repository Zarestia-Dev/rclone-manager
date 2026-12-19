import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  inject,
  input,
  signal,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { FormControl, ReactiveFormsModule } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatInputModule } from '@angular/material/input';
import { TranslatePipe } from '@ngx-translate/core';
import { filter, merge } from 'rxjs';
import { EventListenersService } from 'src/app/services/infrastructure/system/event-listeners.service';
import {
  BootSyncStatus,
  WindowsBootSyncService,
} from 'src/app/services/operations/windows-boot-sync.service';

@Component({
  selector: 'app-windows-boot-sync',
  imports: [
    MatButtonModule,
    MatFormFieldModule,
    MatInputModule,
    ReactiveFormsModule,
    TranslatePipe,
  ],
  templateUrl: './windows-boot-sync.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class WindowsBootSyncComponent {
  readonly remote = input.required<string>();
  readonly profile = input.required<string>();
  protected readonly boot = inject(WindowsBootSyncService);
  protected readonly status = signal<BootSyncStatus | null>(null);
  protected readonly configuring = signal(false);
  protected readonly pending = signal(false);
  protected readonly configPath = new FormControl('', { nonNullable: true });
  protected readonly configPassword = new FormControl('', { nonNullable: true });
  private readonly selection = computed(() => ({
    remote: this.remote(),
    profile: this.profile(),
    backend: this.boot.backendName(),
  }));
  private readGeneration = 0;

  protected readonly approvalMessage = computed(() => {
    switch (this.status()?.approvalState) {
      case 'current':
        return 'wizards.bootSync.approvalCurrent';
      case 'reapprovalRequired':
        return 'wizards.bootSync.needsApproval';
      case 'invalid':
        return 'wizards.bootSync.approvalInvalid';
      default:
        return null;
    }
  });

  protected readonly taskMessage = computed(() => {
    switch (this.status()?.taskState) {
      case 'missing':
        return 'wizards.bootSync.taskMissing';
      case 'mismatch':
        return 'wizards.bootSync.taskMismatch';
      case 'disabled':
        return 'wizards.bootSync.taskDisabled';
      case 'unavailable':
        return 'wizards.bootSync.taskUnavailable';
      default:
        return null;
    }
  });

  protected readonly resultMessage = computed(() => {
    const result = this.status()?.taskResult;
    if (result === null || result === undefined) return null;
    switch (result >>> 0) {
      case 0:
        return 'wizards.bootSync.completed';
      case 0x41301:
      case 47:
        return 'wizards.bootSync.running';
      case 0x41303:
        return 'wizards.bootSync.notRun';
      case 0x80070569:
        return 'wizards.bootSync.batchLogonDenied';
      case 0x8007052e:
      case 0x80070532:
      case 0x80070773:
        return 'wizards.bootSync.checkCredentials';
      case 41:
        return 'backendErrors.bootSync.standardAccountRequired';
      case 43:
      case 44:
        return 'wizards.bootSync.approvalRejected';
      case 45:
        return 'wizards.bootSync.configUnavailable';
      default:
        return 'wizards.bootSync.failed';
    }
  });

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
    this.configPassword.reset();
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
