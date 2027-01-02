import { computed, inject, Injectable, signal } from '@angular/core';
import { TauriBaseService } from '../infrastructure/platform/tauri-base.service';
import { firstValueFrom, Observable } from 'rxjs';
import { map, distinctUntilChanged, filter, first } from 'rxjs/operators';
import {
  SettingMetadata,
  SettingsChangeEvent,
  BackendsRemotesLayout,
  ConfigValue,
} from '@app/types';
import { takeUntilDestroyed, toObservable } from '@angular/core/rxjs-interop';
import { EventListenersService } from '../infrastructure/system/event-listeners.service';

export type MascotTalk = 'all' | 'problems' | 'nothing';

@Injectable({
  providedIn: 'root',
})
export class AppSettingsService extends TauriBaseService {
  private eventListeners = inject(EventListenersService);

  private readonly _options = signal<Record<string, SettingMetadata> | null>(null);
  private settingsLoad: Promise<void> | null = null;
  private settingsRevision = 0;
  public readonly options = this._options.asReadonly();
  public readonly options$ = toObservable(this._options);

  public readonly isTrayAvailable = computed(() => {
    const setting = this._options()?.['general.tray_enabled'];
    return setting?.value === true;
  });

  /** Tia, the mascot, may be seen. */
  public readonly isMascotShown = computed(
    () => this._options()?.['general.show_mascot']?.value === true
  );
  /** What Tia tells by itself. Asked for something, it always answers. */
  public readonly mascotTalk = computed(
    () => this._options()?.['general.mascot_talk']?.value as MascotTalk | undefined
  );

  /** Secrets are masked; also before the settings are read. */
  public readonly restrictMode = computed(
    () => (this._options()?.['general.restrict']?.value as boolean | undefined) ?? true
  );

  constructor() {
    super();

    this.eventListeners
      .listenToSystemSettingsChanged()
      .pipe(takeUntilDestroyed())
      .subscribe(payload => {
        this.updateStateFromEvent(payload);
      });

    this.setupLanguageChangeListener();
    this.eventListeners
      .listenToVaultState()
      .pipe(takeUntilDestroyed())
      .subscribe(payload => {
        if (payload.isLocked) {
          this.settingsRevision++;
          this.settingsLoad = null;
          this._options.set(null);
        }
      });
  }

  loadSettings(): Promise<void> {
    if (this._options()) return Promise.resolve();
    if (this.settingsLoad) return this.settingsLoad;

    const revision = this.settingsRevision;
    this.settingsLoad = this.invokeCommand<{ options: Record<string, SettingMetadata> }>(
      'load_settings'
    )
      .then(response => {
        if (revision !== this.settingsRevision) throw new Error('Settings session ended');
        this._options.set(response.options);
      })
      .finally(() => {
        if (revision === this.settingsRevision) this.settingsLoad = null;
      });
    return this.settingsLoad;
  }

  /**
   * Apply the saved UI language to the translation service
   */
  async applySavedLanguage(defaultLang = 'en-US'): Promise<string> {
    const savedLang = (await this.getSettingValue<string>('general.language')) || defaultLang;

    if (!this.translate.getCurrentLang() || savedLang !== this.translate.getCurrentLang()) {
      this.translate.use(savedLang);
    }

    return savedLang;
  }

  selectSetting(key: string): Observable<SettingMetadata | undefined> {
    return this.options$.pipe(
      filter((options): options is Record<string, SettingMetadata> => options !== null),
      map(options => options[key]),
      distinctUntilChanged()
    );
  }

  async getSettingValue<T = unknown>(key: string): Promise<T | undefined> {
    // Fast path: once settings are loaded (the common case after app boot),
    // skip the observable dance entirely and read synchronously.
    const current = this._options();
    if (current) {
      return current[key]?.value as T | undefined;
    }
    const setting$ = this.options$.pipe(
      filter(options => options !== null),
      first(),
      map(options => options?.[key]?.value as T)
    );
    return firstValueFrom(setting$);
  }

  async saveSetting(category: string, key: string, value: unknown): Promise<void> {
    return this.invokeCommand('save_setting', { category, key, value });
  }

  async resetSetting(category: string, key: string): Promise<unknown> {
    const fullKey = `${category}.${key}`;
    return this.invokeWithNotification(
      'reset_setting',
      { category, key },
      {
        errorKey: 'settings.resetFailed',
        errorParams: { key: fullKey },
      }
    );
  }

  async resetSettings(): Promise<boolean> {
    const confirmed = await this.notificationService.confirmModal(
      this.translate.instant('settings.resetAll.title'),
      this.translate.instant('settings.resetAll.message'),
      'common.yes',
      'common.no',
      {
        icon: 'rotate-right',
        color: 'warn',
      }
    );

    if (confirmed) {
      await this.invokeWithNotification('reset_settings', undefined, {
        successKey: 'settings.resetSuccess',
      });
      return true;
    }
    return false;
  }

  /**
   * Merges incoming changes from backend events into the current state.
   */
  private updateStateFromEvent(payload: SettingsChangeEvent): void {
    const currentState = this._options();

    if (payload.category === '*' && payload.key === '*') {
      // Matches the resetAll settings event payload shape
      this._options.set(null);
      void this.loadSettings()
        .then(() => this.applySavedLanguage())
        .catch(error => {
          console.error('Failed to reload settings:', error);
        });
      return;
    }
    if (!currentState) return;

    const fullKey = `${payload.category}.${payload.key}`;
    const newValue = payload.value;

    if (currentState[fullKey]) {
      // Only update if the value actually changed
      if (currentState[fullKey].value !== newValue) {
        const newState: Record<string, SettingMetadata> = {
          ...currentState,
          [fullKey]: {
            ...currentState[fullKey],
            value: newValue as ConfigValue,
          },
        };
        this._options.set(newState);
      }
    }
  }

  private setupLanguageChangeListener(): void {
    this.eventListeners
      .listenToLanguageChanged()
      .pipe(takeUntilDestroyed())
      .subscribe(lang => {
        if (lang !== this.translate.getCurrentLang()) {
          this.translate.use(lang);
        }
      });
  }

  /**
   * Save remote-specific settings
   */
  async saveRemoteSettings(
    remoteName: string,
    settings: Record<string, unknown>,
    backendName?: string
  ): Promise<void> {
    return this.invokeCommand('save_remote_settings', {
      remoteName,
      settings,
      backendName: backendName ?? null,
    });
  }

  /**
   * Reads the settings of every remote from the backend, each time.
   *
   * Do not call this to look something up: `RemoteFacadeService` already holds these settings,
   * loads them again when they change, and offers them as signals (`remoteSettings()` for all
   * remotes, `getRemoteSettings(name)` for one). Reading them there costs no round trip. The
   * facade loads them from here, and so does a flow that saves and then reads again: the facade's
   * copy may not have caught up with the save yet.
   */
  async getRemoteSettings(): Promise<Record<string, Record<string, unknown>>> {
    return this.invokeCommand('get_settings');
  }

  /**
   * Reset settings for a specific remote
   */
  async resetRemoteSettings(remoteName: string): Promise<void> {
    await this.invokeWithNotification(
      'delete_remote_settings',
      { remoteName },
      {
        successKey: 'settings.remoteResetSuccess',
        successParams: { remote: remoteName },
      }
    );
  }

  /**
   * Remove a backend's remote layout configuration
   */
  async removeBackendLayout(backendName: string): Promise<void> {
    const allLayouts =
      (await this.getSettingValue<BackendsRemotesLayout>('runtime.remote_layouts')) || {};

    if (allLayouts[backendName]) {
      delete allLayouts[backendName];
      await this.saveSetting('runtime', 'remote_layouts', allLayouts);
    }
  }
}
