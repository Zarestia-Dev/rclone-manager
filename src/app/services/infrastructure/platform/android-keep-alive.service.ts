import { computed, DestroyRef, inject, Injectable, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { fromEvent } from 'rxjs';
import { TauriBaseService } from './tauri-base.service';
import { androidBridge, isAndroid } from './api-client.service';
import { LocalStorageService } from '../../ui/state/local-storage.service';
import { AppSettingsService } from '../../settings/app-settings.service';

const BATTERY_PROMPT_DISMISSED_KEY = 'android.batteryPromptDismissed';

/**
 * The foreground service and its notification are driven by the backend, which also runs
 * without this page. This only asks the user for the notification permission
 * and to exempt the app from battery optimization.
 */
@Injectable({
  providedIn: 'root',
})
export class AndroidKeepAliveService extends TauriBaseService {
  private readonly appSettingsService = inject(AppSettingsService);
  private readonly destroyRef = inject(DestroyRef);
  private readonly localStorage = inject(LocalStorageService);

  private readonly isKeepAliveSettingEnabled = signal<boolean>(true);
  readonly isBatteryOptimizationIgnored = signal<boolean>(true);
  private readonly batteryPromptDismissed = signal<boolean>(
    this.localStorage.get<boolean>(BATTERY_PROMPT_DISMISSED_KEY, false)
  );

  // Doze suspends the network and timers of apps that are not exempt, which stops background
  // work even while the foreground service is running.
  readonly showBatteryOptimizationPrompt = computed(
    () =>
      this.isKeepAliveSettingEnabled() &&
      !this.isBatteryOptimizationIgnored() &&
      !this.batteryPromptDismissed()
  );

  private initialized = false;

  initialize(): void {
    if (!this.isTauri || !isAndroid() || this.initialized) {
      return;
    }
    this.initialized = true;

    this.refreshBatteryOptimizationStatus();

    // The system dialog leaves the app, so the answer is only known once it is shown again.
    fromEvent(document, 'visibilitychange')
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(() => {
        if (!document.hidden) {
          this.refreshBatteryOptimizationStatus();
        }
      });

    this.appSettingsService
      .selectSetting('general.keep_alive')
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(setting => {
        if (setting?.value === undefined) return;
        const enabled = Boolean(setting.value);
        // Without the permission the service runs, but its notification stays hidden.
        if (enabled && !this.isKeepAliveSettingEnabled()) {
          androidBridge()?.requestNotifications?.();
        }
        this.isKeepAliveSettingEnabled.set(enabled);
      });
  }

  refreshBatteryOptimizationStatus(): void {
    const bridge = androidBridge();
    if (!bridge?.isBatteryOptimizationIgnored) return;
    try {
      this.isBatteryOptimizationIgnored.set(bridge.isBatteryOptimizationIgnored());
    } catch (err) {
      console.error('[AndroidKeepAliveService] Failed to check battery optimization:', err);
    }
  }

  requestIgnoreBatteryOptimizations(): void {
    try {
      androidBridge()?.requestIgnoreBatteryOptimizations?.();
    } catch (err) {
      console.error('[AndroidKeepAliveService] Failed to request the battery exemption:', err);
    }
  }

  dismissBatteryOptimizationPrompt(): void {
    this.batteryPromptDismissed.set(true);
    this.localStorage.set(BATTERY_PROMPT_DISMISSED_KEY, true);
  }
}
