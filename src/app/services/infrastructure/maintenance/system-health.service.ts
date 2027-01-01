import { DestroyRef, Injectable, signal, computed, inject } from '@angular/core';
import { MatBottomSheet, MatBottomSheetRef } from '@angular/material/bottom-sheet';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { EngineFailure, RepairData, RepairSheetType } from '@app/types';
import { SystemInfoService } from '../system/system-info.service';
import { InstallationService } from '../../settings/installation.service';
import { AppSettingsService } from '../../settings/app-settings.service';
import { RclonePasswordService } from '../../security/rclone-password.service';
import { EventListenersService } from '../system/event-listeners.service';
import { isServerMode } from 'src/app/services/infrastructure/platform/api-client.service';
import { BackendService } from '../system/backend.service';

const ENGINE_SHEETS: readonly RepairData['type'][] = [
  RepairSheetType.RCLONE_BINARY,
  RepairSheetType.RCLONE_VERSION,
  RepairSheetType.RCLONE_PASSWORD,
  RepairSheetType.RCLONE_AUTH,
  RepairSheetType.RCLONE_PORT,
];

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

  /** The open sheets; `null` while one still loads. */
  private readonly sheets = new Map<RepairData['type'], MatBottomSheetRef | null>();
  private onboardingCompleted = false;

  /** Why the engine cannot run, or `null` while nothing blocks it. */
  readonly engineFailure = signal<EngineFailure | null>(null);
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
      this.closeSheets([RepairSheetType.MOUNT_PLUGIN]);
    }
  }

  async runAllChecks(): Promise<void> {
    await Promise.all([this.checkRclone(), this.checkMountPlugin(), this.checkConfigEncryption()]);
  }

  setOnboardingCompleted(completed: boolean): void {
    this.onboardingCompleted = completed;
    void this.syncEngineFailure();
  }

  /** Whether an error is about the mount plugin, and the app can install it: on this computer only. */
  canInstallFor(errorKey: string | undefined): boolean {
    return (
      !isServerMode() &&
      this.backendService.isLocalBackend() &&
      /^backendErrors\.mount\.(winfsp|macfuse)Missing$/.test(errorKey ?? '')
    );
  }

  async checkMountPluginAndPromptRepair(): Promise<void> {
    const skip =
      this.skipMountPluginCheck() ||
      (await this.appSettingsService.getSettingValue<boolean>('core.skip_mount_plugin_check')) ===
        true;
    try {
      // Skipping only silences the repair sheet; the state is still read for the banners.
      const ok = await this.checkMountPlugin();
      // Opening a sheet closes the one that is open, and an engine repair comes first.
      if (!ok && !skip && !this.skipMountPluginCheck() && this.sheets.size === 0) {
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

      this.passwordUnlocked.set(
        !encrypted || (await this.rclonePasswordService.unlockWithStoredPassword())
      );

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
    if (this.sheets.has(data.type)) return;
    this.sheets.set(data.type, null);
    const { RepairSheetComponent } =
      await import('../../../features/components/repair-sheet/repair-sheet.component');
    // Closed again while it loaded.
    if (!this.sheets.has(data.type)) return;

    const sheet = this.bottomSheet.open(RepairSheetComponent, { data, disableClose: true });
    this.sheets.set(data.type, sheet);
    sheet.afterDismissed().subscribe(repaired => {
      if (this.sheets.get(data.type) === sheet) this.sheets.delete(data.type);
      // The engine may have failed again while the sheet still showed its success.
      if (repaired) void this.syncEngineFailure();
    });
  }

  private closeSheets(types: readonly RepairData['type'][]): void {
    for (const type of types) {
      const sheet = this.sheets.get(type);
      this.sheets.delete(type);
      sheet?.dismiss();
    }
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
      this.closeSheets([RepairSheetType.MOUNT_PLUGIN]);
    } else {
      console.warn('Mount plugin install event received but plugin still not detected');
    }
  }

  private setupRcloneEngineListeners(): void {
    this.eventListenersService
      .listenToEngineStatus()
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(status => {
        // The SSE client also sends `ready` when it only connected, so the engine is asked.
        if (status.status === 'ready' || status.status === 'restarted') {
          void this.syncEngineFailure();
        } else {
          this.setEngineFailure(status);
        }
      });
  }

  private async syncEngineFailure(): Promise<void> {
    try {
      this.setEngineFailure(await this.systemInfoService.getEngineFailure());
    } catch (error) {
      console.error('Error reading the engine state:', error);
    }
  }

  private setEngineFailure(failure: EngineFailure | null): void {
    this.engineFailure.set(failure);
    const repair = failure && this.repairFor(failure);
    this.closeSheets(ENGINE_SHEETS.filter(type => type !== repair?.type));
    // Until onboarding is completed, its own steps repair the engine.
    if (repair && this.onboardingCompleted) void this.showRepairSheet(repair);
  }

  private repairFor(failure: EngineFailure): RepairData | null {
    switch (failure.status) {
      case 'pathError':
        return { type: RepairSheetType.RCLONE_BINARY };
      case 'versionError':
        return { type: RepairSheetType.RCLONE_VERSION };
      case 'passwordError':
        return { type: RepairSheetType.RCLONE_PASSWORD };
      case 'authError':
        return {
          type: RepairSheetType.RCLONE_AUTH,
          error: failure.payload.message,
          isRemote: !this.backendService.isLocalBackend(),
        };
      case 'portError':
        return {
          type: RepairSheetType.RCLONE_PORT,
          port: failure.payload.port,
          error: failure.payload.message,
        };
      case 'error':
        return null;
    }
  }
}
