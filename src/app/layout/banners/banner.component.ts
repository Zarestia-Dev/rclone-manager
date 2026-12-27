import {
  Component,
  inject,
  signal,
  isDevMode,
  ChangeDetectionStrategy,
  computed,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { MatButtonModule } from '@angular/material/button';
import { MatToolbarModule } from '@angular/material/toolbar';
import { MatIconModule } from '@angular/material/icon';
import { TranslatePipe } from '@ngx-translate/core';
import { EngineFailure } from '@app/types';
// Services
import { EventListenersService } from 'src/app/services/infrastructure/system/event-listeners.service';
import { AppSettingsService } from 'src/app/services/settings/app-settings.service';
import { SystemInfoService } from 'src/app/services/infrastructure/system/system-info.service';
import { AppUpdaterService } from 'src/app/services/infrastructure/maintenance/app-updater.service';
import { SystemHealthService } from 'src/app/services/infrastructure/maintenance/system-health.service';
import { AndroidPermissionsService } from 'src/app/services/infrastructure/platform/android-permissions.service';

const ENGINE_BANNERS: Record<EngineFailure['status'], { key: string; icon: string }> = {
  passwordError: { key: 'password', icon: 'key' },
  authError: { key: 'auth', icon: 'lock' },
  portError: { key: 'port', icon: 'server' },
  pathError: { key: 'path', icon: 'circle-exclamation' },
  versionError: { key: 'version', icon: 'circle-exclamation' },
  error: { key: 'generic', icon: 'circle-exclamation' },
};

@Component({
  selector: 'app-banner',
  templateUrl: './banner.component.html',
  imports: [MatToolbarModule, MatIconModule, MatButtonModule, TranslatePipe],
  styleUrls: ['./banner.component.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class BannerComponent {
  private readonly eventListenersService = inject(EventListenersService);
  private readonly systemInfoService = inject(SystemInfoService);
  private readonly appSettingsService = inject(AppSettingsService);
  private readonly appUpdaterService = inject(AppUpdaterService);
  private readonly permissions = inject(AndroidPermissionsService);

  readonly permissionPrompts = [
    {
      key: 'banners.battery',
      visible: this.permissions.showBatteryPrompt,
      allow: (): void => this.permissions.requestIgnoreBatteryOptimizations(),
      dismiss: (): void => this.permissions.dismissBatteryPrompt(),
    },
    {
      key: 'banners.storage',
      visible: this.permissions.showStoragePrompt,
      allow: (): void => this.permissions.requestAllFilesAccess(),
      dismiss: (): void => this.permissions.dismissStoragePrompt(),
    },
  ];
  readonly showDevelopmentBanner = signal(isDevMode());
  readonly minRcloneVersion = this.systemInfoService.minRcloneVersion;
  private readonly flatpakDismissed = signal(false);

  readonly showFlatpakWarning = computed(() => {
    const buildType = this.appUpdaterService.buildType();
    const dismissed = this.flatpakDismissed();
    if (buildType !== 'flatpak' || dismissed) return false;

    return !!this.appSettingsService.options()?.['runtime.flatpak_warn']?.value;
  });

  // Merges the initial network state with real-time updates into a single signal.
  readonly isMeteredConnection = signal(false);

  private readonly systemHealth = inject(SystemHealthService);
  readonly engineBanner = computed(() => {
    const failure = this.systemHealth.engineFailure();
    return failure && ENGINE_BANNERS[failure.status];
  });

  constructor() {
    this.systemInfoService.isNetworkMetered().then(isMetered => {
      this.isMeteredConnection.set(isMetered);
    });

    this.eventListenersService
      .listenToNetworkStatusChanged()
      .pipe(takeUntilDestroyed())
      .subscribe(p => {
        this.isMeteredConnection.set(!!p?.isMetered);
      });
  }

  async dismissFlatpakWarning(): Promise<void> {
    this.flatpakDismissed.set(true);
    await this.appSettingsService.saveSetting('runtime', 'flatpak_warn', false);
  }
}
