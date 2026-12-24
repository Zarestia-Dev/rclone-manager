import { DestroyRef, Injectable, signal, computed, inject } from '@angular/core';
import { MatBottomSheet, MatBottomSheetRef } from '@angular/material/bottom-sheet';
import { EMPTY, firstValueFrom, from, catchError, exhaustMap, filter } from 'rxjs';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { RepairData, RepairSheetType, PasswordPromptResult } from '@app/types';
import { SystemInfoService } from '../system/system-info.service';
import { InstallationService } from '../../settings/installation.service';
import { AppSettingsService } from '../../settings/app-settings.service';
import { RclonePasswordService } from '../../security/rclone-password.service';
import { EventListenersService } from '../system/event-listeners.service';
import { BackendService } from '../system/backend.service';

interface ActiveRepairSheet {
  ref: MatBottomSheetRef<unknown>;
  type: RepairSheetType | RepairData['type'];
}

/** A missing rclone needs no explanation beyond the install step itself. */
function isMissingRclone(error: unknown): boolean {
  return String(error).includes('backendErrors.rclone.notFound');
}

@Injectable({ providedIn: 'root' })
export class SystemHealthService {
  private readonly systemInfoService = inject(SystemInfoService);
  private readonly installationService = inject(InstallationService);
  private readonly appSettingsService = inject(AppSettingsService);
  private readonly rclonePasswordService = inject(RclonePasswordService);
  private readonly eventListenersService = inject(EventListenersService);
  private readonly backendService = inject(BackendService);
  private readonly bottomSheet = inject(MatBottomSheet);
  private readonly destroyRef = inject(DestroyRef);

  private readonly activeSheets = new Set<ActiveRepairSheet>();
  private hasReportedRclonePathError = false;
  private hasReportedRcloneVersionError = false;
  private hasReportedRcloneAuthError = false;
  private hasReportedRclonePortError = false;
  private onboardingCompleted = false;

  readonly rcloneInstalled = signal<boolean | null>(null);
  /**
   * The backend error when an rclone was found but cannot be used (too old, or it does not run).
   * `null` when rclone works or is simply missing.
   */
  readonly rcloneUnusableReason = signal<unknown>(null);
  readonly mountPluginInstalled = signal<boolean | null>(null);
  readonly configEncrypted = signal<boolean | null>(null);
  readonly passwordUnlocked = signal(false);
  readonly skipMountPluginCheck = signal(false);

  /** The one answer to "is the mount plugin missing": unknown (`null`) is not missing. */
  readonly mountPluginMissing = computed(() => this.mountPluginInstalled() === false);

  readonly isCheckingRclone = signal(false);
  readonly isCheckingMountPlugin = signal(false);
  readonly isCheckingEncryption = signal(false);

  readonly isInitialized = computed(
    () =>
      this.rcloneInstalled() !== null &&
      (this.skipMountPluginCheck() || this.mountPluginInstalled() !== null) &&
      this.configEncrypted() !== null
  );

  readonly isLoading = computed(
    () => this.isCheckingRclone() || this.isCheckingMountPlugin() || this.isCheckingEncryption()
  );

  readonly passwordRequired = computed(
    () => this.configEncrypted() === true && !this.passwordUnlocked()
  );

  constructor() {
    this.setupRcloneEngineListeners();
    this.setupMountPluginListener();
    this.setupSettingsListener();
  }

  private setupSettingsListener(): void {
    this.appSettingsService
      .selectSetting('core.skip_mount_plugin_check')
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(setting => {
        const skip = setting?.value === true;
        this.setSkipMountPluginCheck(skip);
      });
  }

  setSkipMountPluginCheck(skip: boolean): void {
    this.skipMountPluginCheck.set(skip);
    if (skip) {
      this.closeSheetsByType(RepairSheetType.MOUNT_PLUGIN);
    }
  }

  async runAllChecks(): Promise<void> {
    await Promise.all([this.checkRclone(), this.checkMountPlugin(), this.checkConfigEncryption()]);
  }

  setOnboardingCompleted(completed: boolean): void {
    this.onboardingCompleted = completed;
  }

  async checkMountPluginAndPromptRepair(): Promise<void> {
    const skip =
      this.skipMountPluginCheck() ||
      (await this.appSettingsService.getSettingValue<boolean>('core.skip_mount_plugin_check')) ===
        true;
    try {
      // Skipping only silences the repair sheet; the state is still read for the banners.
      const ok = await this.checkMountPlugin();
      if (ok === false && !skip && !this.skipMountPluginCheck()) {
        await this.showRepairSheet({ type: RepairSheetType.MOUNT_PLUGIN });
      }
    } catch (error) {
      console.error('Error checking mount plugin status:', error);
    }
  }

  async checkRclone(): Promise<boolean> {
    this.isCheckingRclone.set(true);
    try {
      const installed = await this.systemInfoService.isRcloneAvailable();
      this.rcloneInstalled.set(installed);
      this.rcloneUnusableReason.set(null);
      return installed;
    } catch (error) {
      console.error('Error checking rclone:', error);
      this.rcloneInstalled.set(false);
      this.rcloneUnusableReason.set(isMissingRclone(error) ? null : error);
      return false;
    } finally {
      this.isCheckingRclone.set(false);
    }
  }

  async checkMountPlugin(): Promise<boolean> {
    this.isCheckingMountPlugin.set(true);
    try {
      const installed = await this.installationService.isMountPluginInstalled();
      this.mountPluginInstalled.set(installed);
      return installed;
    } catch (error) {
      console.error('Error checking mount plugin:', error);
      this.mountPluginInstalled.set(false);
      return false;
    } finally {
      this.isCheckingMountPlugin.set(false);
    }
  }

  async checkConfigEncryption(): Promise<boolean> {
    this.isCheckingEncryption.set(true);
    try {
      const encrypted = await this.rclonePasswordService.isConfigEncrypted();
      this.configEncrypted.set(encrypted);

      if (encrypted) {
        const stored = await this.rclonePasswordService.getStoredPassword();
        if (stored) {
          try {
            await this.rclonePasswordService.validatePassword(stored);
            await this.rclonePasswordService.setConfigPasswordEnv(stored);
            this.passwordUnlocked.set(true);
          } catch {
            this.passwordUnlocked.set(false);
          }
        }
      } else {
        this.passwordUnlocked.set(true);
      }

      return encrypted;
    } catch (error) {
      console.error('Error checking config encryption:', error);
      this.configEncrypted.set(null);
      return false;
    } finally {
      this.isCheckingEncryption.set(false);
    }
  }

  markPasswordUnlocked(): void {
    this.passwordUnlocked.set(true);
  }

  markRcloneInstalled(): void {
    this.rcloneInstalled.set(true);
    this.rcloneUnusableReason.set(null);
  }

  reset(): void {
    this.rcloneInstalled.set(null);
    this.rcloneUnusableReason.set(null);
    this.mountPluginInstalled.set(null);
    this.configEncrypted.set(null);
    this.passwordUnlocked.set(false);
  }

  async showRepairSheet(data: RepairData): Promise<void> {
    const { RepairSheetComponent } =
      await import('../../../features/components/repair-sheet/repair-sheet.component');
    const sheetRef = this.bottomSheet.open(RepairSheetComponent, { data, disableClose: true });
    const sheetItem: ActiveRepairSheet = { ref: sheetRef, type: data.type };
    this.activeSheets.add(sheetItem);
    sheetRef.afterDismissed().subscribe(() => this.activeSheets.delete(sheetItem));
  }

  async openRepairSheetWithResult(data: RepairData): Promise<PasswordPromptResult | null> {
    const { RepairSheetComponent } =
      await import('../../../features/components/repair-sheet/repair-sheet.component');
    const sheetRef = this.bottomSheet.open(RepairSheetComponent, { data, disableClose: true });
    const sheetItem: ActiveRepairSheet = { ref: sheetRef, type: data.type };
    this.activeSheets.add(sheetItem);
    try {
      return ((await firstValueFrom(sheetRef.afterDismissed())) as PasswordPromptResult) ?? null;
    } catch (error) {
      console.error('Error in repair sheet:', error);
      return null;
    } finally {
      this.activeSheets.delete(sheetItem);
    }
  }

  hasActiveSheetOfType(type: RepairSheetType | RepairData['type']): boolean {
    return [...this.activeSheets].some(s => s.type === type);
  }

  closeSheetsByType(...types: (RepairSheetType | RepairData['type'])[]): void {
    for (const sheet of [...this.activeSheets]) {
      if (types.includes(sheet.type)) {
        sheet.ref.dismiss();
      }
    }
  }

  handleRclonePathError(alreadyReported: boolean): void {
    if (alreadyReported) return;
    this.showRepairSheet({ type: RepairSheetType.RCLONE_BINARY });
  }

  handleRcloneVersionError(alreadyReported: boolean): void {
    if (alreadyReported) return;
    this.showRepairSheet({ type: RepairSheetType.RCLONE_VERSION });
  }

  async handlePasswordRequired(isPromptInProgress: boolean): Promise<boolean> {
    if (isPromptInProgress || this.hasActiveSheetOfType(RepairSheetType.RCLONE_PASSWORD)) {
      return false;
    }
    try {
      const result = await this.promptForPassword();
      if (result?.password) {
        await this.rclonePasswordService.setConfigPasswordEnv(result.password);
        this.markPasswordUnlocked();
        return true;
      }
      return false;
    } catch (error) {
      console.error('Error handling password requirement:', error);
      throw error;
    }
  }

  async promptForPassword(): Promise<PasswordPromptResult | null> {
    return this.openRepairSheetWithResult({
      type: RepairSheetType.RCLONE_PASSWORD,
      requiresPassword: true,
      showStoreOption: true,
      passwordDescription:
        'Your rclone configuration requires a password to access encrypted remotes.',
    });
  }

  /**
   * Whoever installs the plugin (the repair sheet from a banner, the wizard, onboarding, another
   * window), the backend announces it. Listening for the whole session, not only after the start-up
   * prompt, is what makes every banner that reads `mountPluginMissing` go away.
   */
  private setupMountPluginListener(): void {
    this.eventListenersService
      .listenToMountPluginInstalled()
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(() => setTimeout(() => void this.recheckMountPluginStatus(), 1000));
  }

  private async recheckMountPluginStatus(): Promise<void> {
    if (await this.checkMountPlugin()) {
      this.closeSheetsByType(RepairSheetType.MOUNT_PLUGIN);
    } else {
      console.warn('Mount plugin install event received but plugin still not detected');
    }
  }

  private setupRcloneEngineListeners(): void {
    this.eventListenersService
      .listenToRcloneEngineReady()
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(() => {
        this.hasReportedRclonePathError = false;
        this.hasReportedRcloneVersionError = false;
        this.hasReportedRcloneAuthError = false;
        this.hasReportedRclonePortError = false;
        this.closeSheetsByType(
          RepairSheetType.RCLONE_BINARY,
          RepairSheetType.RCLONE_VERSION,
          RepairSheetType.RCLONE_PASSWORD,
          RepairSheetType.RCLONE_AUTH,
          RepairSheetType.RCLONE_PORT
        );
      });

    this.eventListenersService
      .listenToRcloneEnginePathError()
      .pipe(
        filter(() => this.onboardingCompleted),
        takeUntilDestroyed(this.destroyRef)
      )
      .subscribe(() => {
        this.handleRclonePathError(this.hasReportedRclonePathError);
        this.hasReportedRclonePathError = true;
      });

    this.eventListenersService
      .listenToRcloneEngineVersionError()
      .pipe(
        filter(() => this.onboardingCompleted),
        takeUntilDestroyed(this.destroyRef)
      )
      .subscribe(() => {
        this.handleRcloneVersionError(this.hasReportedRcloneVersionError);
        this.hasReportedRcloneVersionError = true;
      });

    this.eventListenersService
      .listenToRcloneEnginePasswordError()
      .pipe(
        filter(() => this.onboardingCompleted && !this.passwordUnlocked()),
        exhaustMap(() => from(this.handlePasswordRequired(false)).pipe(catchError(() => EMPTY))),
        takeUntilDestroyed(this.destroyRef)
      )
      .subscribe();

    this.eventListenersService
      .listenToRcloneEngineAuthError()
      .pipe(
        filter(() => this.onboardingCompleted),
        takeUntilDestroyed(this.destroyRef)
      )
      .subscribe(({ message }) => {
        if (this.hasReportedRcloneAuthError) return;
        if (this.hasActiveSheetOfType(RepairSheetType.RCLONE_AUTH)) return;
        this.hasReportedRcloneAuthError = true;
        this.showRepairSheet({
          type: RepairSheetType.RCLONE_AUTH,
          authError: message,
          isRemote: !this.backendService.isLocalBackend(),
        });
      });

    this.eventListenersService
      .listenToRcloneEnginePortError()
      .pipe(
        filter(() => this.onboardingCompleted),
        takeUntilDestroyed(this.destroyRef)
      )
      .subscribe(({ port, message }) => {
        if (this.hasReportedRclonePortError) return;
        if (this.hasActiveSheetOfType(RepairSheetType.RCLONE_PORT)) return;
        this.hasReportedRclonePortError = true;
        this.showRepairSheet({
          type: RepairSheetType.RCLONE_PORT,
          port,
          portError: message,
        });
      });
  }
}
