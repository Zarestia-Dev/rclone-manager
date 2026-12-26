import { computed, DestroyRef, inject, Injectable, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { fromEvent } from 'rxjs';
import { TauriBaseService } from './tauri-base.service';
import { androidBridge, isAndroid } from './api-client.service';
import { LocalStorageService } from '../../ui/state/local-storage.service';
import { AppSettingsService } from '../../settings/app-settings.service';

const BATTERY_PROMPT_DISMISSED_KEY = 'android.batteryPromptDismissed';
const STORAGE_PROMPT_DISMISSED_KEY = 'android.storagePromptDismissed';

/**
 * What the Android app asks the user to allow: access to the phone's files, running without
 * battery optimization, and notifications. The backend drives the foreground service itself.
 */
@Injectable({
  providedIn: 'root',
})
export class AndroidPermissionsService extends TauriBaseService {
  private readonly appSettingsService = inject(AppSettingsService);
  private readonly destroyRef = inject(DestroyRef);
  private readonly localStorage = inject(LocalStorageService);

  private readonly keepAliveEnabled = signal(true);
  private readonly batteryPromptDismissed = signal(
    this.localStorage.get<boolean>(BATTERY_PROMPT_DISMISSED_KEY, false)
  );
  private readonly storagePromptDismissed = signal(
    this.localStorage.get<boolean>(STORAGE_PROMPT_DISMISSED_KEY, false)
  );

  // Both count as allowed until Android says otherwise, so nothing is asked for elsewhere.
  readonly batteryOptimizationIgnored = signal(true);
  readonly allFilesAccessGranted = signal(true);

  // Doze suspends the network and timers of apps that are not exempt, which stops background
  // work even while the foreground service is running.
  readonly showBatteryPrompt = computed(
    () =>
      this.keepAliveEnabled() &&
      !this.batteryOptimizationIgnored() &&
      !this.batteryPromptDismissed()
  );

  // Local folders outside the app's own storage need all files access, before Android 11 the
  // storage permission.
  readonly showStoragePrompt = computed(
    () => !this.allFilesAccessGranted() && !this.storagePromptDismissed()
  );

  initialize(): void {
    if (!this.isTauri || !isAndroid()) return;

    this.refresh();

    // The system dialogs and settings cover the app, so an answer is known once it is shown again.
    fromEvent(document, 'visibilitychange')
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(() => {
        if (!document.hidden) this.refresh();
      });

    this.appSettingsService
      .selectSetting('general.keep_alive')
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(setting => {
        if (setting?.value === undefined) return;
        const enabled = Boolean(setting.value);
        // Without the permission the service runs, but its notification stays hidden.
        if (enabled && !this.keepAliveEnabled()) {
          androidBridge()?.requestNotifications?.();
        }
        this.keepAliveEnabled.set(enabled);
      });
  }

  private refresh(): void {
    const bridge = androidBridge();
    this.batteryOptimizationIgnored.set(bridge?.isBatteryOptimizationIgnored?.() ?? true);
    this.allFilesAccessGranted.set(bridge?.isAllFilesAccessGranted?.() ?? true);
  }

  requestIgnoreBatteryOptimizations(): void {
    androidBridge()?.requestIgnoreBatteryOptimizations?.();
  }

  requestAllFilesAccess(): void {
    androidBridge()?.requestAllFilesAccess?.();
  }

  dismissBatteryPrompt(): void {
    this.batteryPromptDismissed.set(true);
    this.localStorage.set(BATTERY_PROMPT_DISMISSED_KEY, true);
  }

  dismissStoragePrompt(): void {
    this.storagePromptDismissed.set(true);
    this.localStorage.set(STORAGE_PROMPT_DISMISSED_KEY, true);
  }
}
