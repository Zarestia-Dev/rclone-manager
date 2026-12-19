import * as validationUtils from 'src/app/shared/validators';
import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  inject,
  OnInit,
  signal,
  untracked,
} from '@angular/core';
import { FormBuilder, FormGroup, ReactiveFormsModule, Validators } from '@angular/forms';
import { MAT_DIALOG_DATA, MatDialogRef } from '@angular/material/dialog';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatInputModule } from '@angular/material/input';
import { MatSelectModule } from '@angular/material/select';
import { BackendService } from 'src/app/services/infrastructure/system/backend.service';
import type {
  BackendInfo,
  BackendModalData,
  ConfigEncryption,
  FilePickerConfig,
  TestConnectionResult,
} from '@app/types';
import type { AlertSeverity } from 'src/app/shared/components/alert-banner/alert-banner.component';
import { MatCheckboxModule } from '@angular/material/checkbox';
import { MatTabsModule } from '@angular/material/tabs';
import { MatExpansionModule } from '@angular/material/expansion';
import { BackendSecurityComponent } from './backend-security/backend-security.component';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import { FileSystemService } from 'src/app/services/operations/file-system.service';
import { MatSlideToggle } from '@angular/material/slide-toggle';
import { NotificationService } from 'src/app/services/ui/notification.service';
import { ModalService } from 'src/app/services/ui/modal.service';
import { BackendTranslationService } from 'src/app/services/i18n/backend-translation.service';

import { EscapeCloseDirective } from '../../../../shared/directives/escape-close.directive';
import { AlertBannerComponent } from 'src/app/shared/components/alert-banner/alert-banner.component';
import { PillDirective } from 'src/app/shared/directives/pill.directive';

type CopyKey = 'copyBackendFrom' | 'copyRemotesFrom' | 'copyFlowFrom';

const NO_COPY_SOURCE = 'none';
const SECURITY_TAB = 1;

/** Keys under `modals.backend.remoteSecurity`. */
interface SecurityStatus {
  severity: AlertSeverity;
  icon: string;
  key: string;
  hint?: string;
}
const DEFAULT_HOST = 'localhost';
const DEFAULT_PORT = 51900;

const OS_ICONS = [
  ['linux', 'linux'],
  ['darwin', 'apple'],
  ['macos', 'apple'],
  ['windows', 'windows'],
] as const;

const backendIcon = (backend: BackendInfo): string => {
  if (backend.isLocal) return 'home';
  const os = backend.os?.toLowerCase() ?? '';
  return OS_ICONS.find(([name]) => os.includes(name))?.[1] ?? 'cloud';
};

const noCopySources = (): Record<CopyKey, string> => ({
  copyBackendFrom: NO_COPY_SOURCE,
  copyRemotesFrom: NO_COPY_SOURCE,
  copyFlowFrom: NO_COPY_SOURCE,
});

@Component({
  selector: 'app-backend-modal',
  hostDirectives: [EscapeCloseDirective],
  imports: [
    ReactiveFormsModule,
    MatButtonModule,
    MatIconModule,
    MatFormFieldModule,
    MatInputModule,
    MatSelectModule,
    MatCheckboxModule,
    MatTabsModule,
    BackendSecurityComponent,
    TranslatePipe,
    MatExpansionModule,
    MatSlideToggle,
    AlertBannerComponent,
    PillDirective,
  ],
  templateUrl: './backend-modal.component.html',
  styleUrls: ['./backend-modal.component.scss', '../../../../styles/_shared-modal.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class BackendModalComponent implements OnInit {
  private readonly dialogRef = inject(MatDialogRef<BackendModalComponent>);
  private readonly data = inject<BackendModalData | null>(MAT_DIALOG_DATA, { optional: true });
  private readonly notificationService = inject(NotificationService);
  protected readonly modalService = inject(ModalService);
  private readonly backendService = inject(BackendService);
  private readonly fb = inject(FormBuilder);
  private readonly translate = inject(TranslateService);
  private readonly fileSystemService = inject(FileSystemService);
  private readonly backendTranslation = inject(BackendTranslationService);

  /** Cached validator factories — capture getters so the validator sees fresh state per CD cycle. */
  private readonly duplicateNameValidator = validationUtils.duplicateNameValidator({
    getExisting: () => this.backends(),
    getEditingName: () => this.editingName() ?? undefined,
    getMode: () =>
      (this.formMode() === 'add' ? 'create' : this.formMode()) as 'create' | 'edit' | null,
  });
  /** An in-process backend's address is not in use, so a real rcd may take it. */
  private readonly duplicateHostValidator = validationUtils.duplicateHostValidator({
    getExisting: () => this.backends().filter(b => !b.isInProcess),
    getEditingName: () => this.editingName() ?? undefined,
  });

  readonly backends = this.backendService.backends;
  readonly activeBackend = this.backendService.activeBackend;
  readonly isLoading = this.backendService.isLoading;

  readonly formMode = signal<'add' | 'edit' | null>(null);
  readonly editingName = signal<string | null>(null);
  readonly selectedTabIndex = signal(0);

  readonly isSaving = signal(false);

  readonly testingBackend = signal<string | null>(null);
  readonly switchingTo = signal<string | null>(null);
  readonly showPassword = signal(false);
  readonly showConfigPassword = signal(false);
  /** Settings a new backend can start from; the source is chosen per group. */
  readonly copyFields = [
    {
      key: 'copyBackendFrom',
      labelKey: 'modals.backend.copyOptions.backendConfig',
      icon: 'file-lines',
    },
    { key: 'copyRemotesFrom', labelKey: 'modals.backend.copyOptions.remotesConfig', icon: 'cloud' },
    { key: 'copyFlowFrom', labelKey: 'modals.backend.copyOptions.flowConfig', icon: 'workflow' },
  ] as const;
  readonly copySources = signal<Record<CopyKey, string>>(noCopySources());

  readonly testingForm = signal(false);
  readonly formTestResult = signal<TestConnectionResult | null>(null);
  private formTestRequest = 0;

  readonly backendForm: FormGroup;

  readonly backendsWithMetadata = computed(() =>
    this.backends().map(backend => {
      const status = backend.status?.type;
      return {
        ...backend,
        icon: backendIcon(backend),
        statusClass: status === 'connected' || status === 'error' ? status : 'unknown',
        statusKey: `modals.backend.status.${status === 'connected' || status === 'error' ? status : 'notTested'}`,
        statusMessage: backend.status?.type === 'error' ? backend.status.message : '',
      };
    })
  );

  private readonly editingBackend = computed(() =>
    this.formMode() === 'edit'
      ? this.backends().find(b => b.name === this.editingName())
      : undefined
  );
  readonly hasConfigPassword = computed(() => this.editingBackend()?.hasConfigPassword ?? false);
  readonly editingBackendRuntimePath = computed(
    () => this.editingBackend()?.runtimeConfigPath ?? null
  );
  readonly isActiveEditing = computed(() => this.editingBackend()?.isActive ?? false);
  readonly editingLocal = computed(() => this.editingBackend()?.isLocal ?? false);
  /** Only the config file and the security settings apply to a backend that runs inside the app. */
  readonly editingInProcess = computed(() => this.editingBackend()?.isInProcess ?? false);

  /** Editing a backend that already has a custom password: an empty field keeps it. */
  readonly keepsStoredPassword = signal(false);

  /** A remote backend's config file, read when its Security tab is shown. */
  readonly configEncryption = signal<ConfigEncryption | null>(null);
  readonly configEncryptionError = signal('');
  readonly checkingEncryption = signal(false);
  private encryptionRequest = 0;
  /** What the check depends on: a new connection or stored password reads the file again. */
  private readonly encryptionCheck = computed(() => {
    const backend = this.editingBackend();
    if (!backend || backend.isLocal || this.selectedTabIndex() !== SECURITY_TAB) return null;
    return `${backend.name}|${backend.status?.type === 'connected'}|${backend.hasConfigPassword}`;
  });

  /** One banner for the stored password and what it does to the backend's config file. */
  readonly securityStatus = computed((): SecurityStatus => {
    const result = this.configEncryption();
    const stored = this.hasConfigPassword();
    if (result?.encrypted) {
      if (result.passwordWorks) {
        return {
          severity: 'success',
          icon: 'security',
          key: 'passwordWorks',
          hint: 'passwordOpens',
        };
      }
      return result.passwordWorks === false
        ? { severity: 'error', icon: 'shield-xmark', key: 'passwordWrong', hint: 'passwordFails' }
        : { severity: 'warning', icon: 'lock', key: 'encrypted', hint: 'enterPassword' };
    }
    if (result) {
      return {
        severity: 'info',
        icon: 'lock-open',
        key: 'notEncrypted',
        hint: stored ? 'passwordUnused' : undefined,
      };
    }
    const connected = this.editingBackend()?.status?.type === 'connected';
    return {
      severity: stored ? 'success' : 'dim',
      icon: stored ? 'security' : 'shield',
      key: stored ? 'passwordStored' : 'noPasswordStored',
      hint: this.checkingEncryption() ? 'checking' : connected ? undefined : 'connectToCheck',
    };
  });

  constructor() {
    this.backendForm = this.fb.group(
      {
        name: [
          '',
          [
            Validators.required,
            Validators.pattern(/^[^/\\:*?"<>|]+$/),
            this.duplicateNameValidator,
          ],
        ],
        host: [DEFAULT_HOST, [Validators.required]],
        port: [DEFAULT_PORT, [Validators.required, Validators.min(1024), Validators.max(65535)]],
        username: [''],
        password: [''],
        config_password: [''],
        config_path: [''],
        has_auth: [false],
      },
      { validators: [this.duplicateHostValidator] }
    );

    effect(() => {
      if (this.encryptionCheck() !== null) untracked(() => void this.checkConfigEncryption());
    });
  }

  async ngOnInit(): Promise<void> {
    await this.backendService.loadBackends();
    const target = this.backends().find(b => b.name === this.data?.securityOf);
    if (target) {
      this.startEdit(target);
      this.selectedTabIndex.set(SECURITY_TAB);
    }
    // The list is a snapshot; probe the remotes so every card shows their current state.
    void this.backendService.refreshStatuses();
  }

  setCopySource(key: CopyKey, source: string): void {
    this.copySources.update(current => ({ ...current, [key]: source }));
  }

  /** Only the groups with a chosen source, in the shape the add command takes. */
  private chosenCopySources(): Partial<Record<CopyKey, string>> {
    return Object.fromEntries(
      Object.entries(this.copySources()).filter(([, source]) => source !== NO_COPY_SOURCE)
    );
  }

  toggleAddForm(): void {
    if (this.formMode() !== null) {
      this.cancelEdit();
      return;
    }
    this.formMode.set('add');
    this.selectedTabIndex.set(0);
    this.copySources.set(noCopySources());
  }

  startEdit(backend: BackendInfo): void {
    const hasCustomAuth = backend.hasAuth && !backend.isAuthGenerated;
    this.formMode.set('edit');
    this.editingName.set(backend.name);
    this.selectedTabIndex.set(0);
    this.keepsStoredPassword.set(hasCustomAuth);

    // The stored password never reaches the UI; an empty field keeps it.
    this.backendForm.patchValue({
      name: backend.name,
      host: backend.host,
      port: backend.port,
      has_auth: hasCustomAuth,
      username: backend.username ?? '',
      password: '',
      config_password: '',
      config_path: backend.configPath ?? '',
    });

    this.updateAuthValidators(hasCustomAuth);
    this.backendForm.get('name')?.disable();
  }

  cancelEdit(): void {
    this.formMode.set(null);
    this.editingName.set(null);
    this.selectedTabIndex.set(0);
    this.resetForm();
    this.backendForm.get('name')?.enable();
  }

  private resetForm(): void {
    this.backendForm.reset({ host: DEFAULT_HOST, port: DEFAULT_PORT, has_auth: false });
    this.keepsStoredPassword.set(false);
    this.updateAuthValidators(false);
    this.showPassword.set(false);
    this.showConfigPassword.set(false);
    this.onConnectionFieldChange();
  }

  async testFormConnection(): Promise<void> {
    const { host, port, has_auth, username, password } = this.backendForm.getRawValue();
    if (!host || !Number(port)) return;

    const request = ++this.formTestRequest;
    this.testingForm.set(true);
    this.formTestResult.set(null);
    const result = await this.backendService.testConnectionDetails({
      host,
      port: Number(port),
      username: has_auth ? username || undefined : undefined,
      password: has_auth ? password || undefined : undefined,
      name: this.editingName() ?? undefined,
    });
    // A field changed while the test ran: its result describes other values.
    if (request !== this.formTestRequest) return;
    this.formTestResult.set(result);
    this.testingForm.set(false);
  }

  onConnectionFieldChange(): void {
    this.formTestRequest++;
    this.formTestResult.set(null);
    this.testingForm.set(false);
  }

  async switchToBackend(name: string): Promise<void> {
    if (name === this.activeBackend() || this.switchingTo()) return;
    this.switchingTo.set(name);
    try {
      await this.backendService.switchBackend(name);
    } catch {
      // The service has reported the failure; the list shows what the probe found.
      await this.backendService.loadBackends();
    } finally {
      this.switchingTo.set(null);
    }
  }

  async testBackend(name: string): Promise<void> {
    this.testingBackend.set(name);
    try {
      const result = await this.backendService.testConnection(name);
      if (result.success) {
        this.notificationService.showSuccess(
          this.translate.instant('modals.backend.notifications.connectionSuccess') +
            (result.version ? ` (${result.version})` : '')
        );
      } else {
        this.notificationService.showError(result.message ?? '');
      }
    } finally {
      this.testingBackend.set(null);
    }
  }

  async saveBackend(): Promise<void> {
    if (this.backendForm.invalid) return;

    const formValue = this.backendForm.getRawValue();
    const editingName = this.editingName();

    this.isSaving.set(true);
    try {
      if (this.formMode() === 'edit' && editingName) {
        await this.backendService.updateBackend(
          this.backendService.mapFormToConfig(formValue, editingName)
        );
      } else {
        await this.backendService.addBackend({
          ...this.backendService.mapFormToConfig(formValue),
          ...this.chosenCopySources(),
        });
      }
      this.cancelEdit();
    } catch (error) {
      this.notificationService.showError(
        this.translate.instant('modals.backend.notifications.saveFailed', {
          message: this.backendTranslation.translateBackendMessage(error),
        })
      );
    } finally {
      this.isSaving.set(false);
    }
  }

  async removeBackend(name: string): Promise<void> {
    const confirmed = await this.notificationService.confirmModal(
      this.translate.instant('modals.backend.delete.title'),
      this.translate.instant('modals.backend.delete.message', { name }),
      this.translate.instant('common.delete'),
      this.translate.instant('common.cancel'),
      { icon: 'warning', color: 'warn' }
    );

    if (!confirmed) return;

    try {
      await this.backendService.removeBackend(name);
    } catch (error) {
      this.notificationService.showError(
        this.translate.instant('modals.backend.notifications.deleteFailed', {
          message: this.backendTranslation.translateBackendMessage(error),
        })
      );
    }
  }

  setAuthStatus(enabled: boolean): void {
    this.backendForm.get('has_auth')?.setValue(enabled);
    this.updateAuthValidators(enabled);
  }

  private updateAuthValidators(enabled: boolean): void {
    const usernameCtrl = this.backendForm.get('username');
    const passwordCtrl = this.backendForm.get('password');

    usernameCtrl?.setValidators(enabled ? [Validators.required] : []);
    passwordCtrl?.setValidators(
      enabled && !this.keepsStoredPassword() ? [Validators.required] : []
    );

    usernameCtrl?.updateValueAndValidity();
    passwordCtrl?.updateValueAndValidity();
  }

  /** Reads the edited remote backend's config file, which only a connected backend can do. */
  private async checkConfigEncryption(): Promise<void> {
    const backend = this.editingBackend();
    const request = ++this.encryptionRequest;
    this.configEncryption.set(null);
    this.configEncryptionError.set('');
    if (!backend || backend.status?.type !== 'connected') {
      this.checkingEncryption.set(false);
      return;
    }
    this.checkingEncryption.set(true);
    try {
      const result = await this.backendService.configEncryption(backend.name);
      if (request === this.encryptionRequest) this.configEncryption.set(result);
    } catch (error) {
      if (request === this.encryptionRequest) {
        this.configEncryptionError.set(this.backendTranslation.translateBackendMessage(error));
      }
    } finally {
      if (request === this.encryptionRequest) this.checkingEncryption.set(false);
    }
  }

  async removeConfigPassword(): Promise<void> {
    const backend = this.editingBackend();
    if (!backend) return;

    this.isSaving.set(true);
    try {
      await this.backendService.updateBackend({
        name: backend.name,
        host: backend.host,
        port: backend.port,
        configPath: backend.configPath,
        configPassword: '', // explicitly empty → Rust clears it
      });
    } catch (error) {
      this.notificationService.showError(
        this.translate.instant('modals.backend.notifications.saveFailed', {
          message: this.backendTranslation.translateBackendMessage(error),
        })
      );
    } finally {
      this.isSaving.set(false);
    }
  }

  async selectConfigFile(): Promise<void> {
    if (!this.isActiveEditing()) return;

    const currentPath = this.backendForm.get('config_path')?.value || undefined;

    try {
      let selectedPath: string | null = null;

      if (this.editingLocal()) {
        selectedPath = await this.fileSystemService.selectFile(currentPath);
      } else {
        const config: FilePickerConfig = {
          mode: 'local',
          selection: 'files',
          multi: false,
          initialLocation: currentPath,
        };
        const result = await this.fileSystemService.selectPathWithNautilus(config);
        if (!result.cancelled && result.paths.length > 0) {
          selectedPath = result.paths[0];
        }
      }

      if (selectedPath) {
        this.backendForm.patchValue({ config_path: selectedPath });
        this.backendForm.markAsDirty();
      }
    } catch (error) {
      const msg = String(error);
      if (msg.includes('cancelled') || msg.includes('File selection cancelled')) return;
      this.notificationService.showError(
        this.translate.instant('modals.backend.notifications.fileSelectFailed')
      );
    }
  }

  toggleFieldPassword(key: 'password' | 'configPassword'): void {
    if (key === 'configPassword') {
      this.showConfigPassword.update(v => !v);
    } else {
      this.showPassword.update(v => !v);
    }
  }

  close(): void {
    this.dialogRef.close();
  }
}
