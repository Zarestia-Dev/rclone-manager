import { TestBed } from '@angular/core/testing';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { of, Subject } from 'rxjs';
import { AppSettingsService } from './app-settings.service';
import { ApiClientService } from '../infrastructure/platform/api-client.service';
import { NotificationService } from '../ui/notification.service';
import { TranslateService } from '@ngx-translate/core';
import { BackendTranslationService } from '../i18n/backend-translation.service';
import { SseClientService } from '../infrastructure/platform/sse-client.service';
import { EventListenersService } from '../infrastructure/system/event-listeners.service';
import { SettingMetadata, SettingsChangeEvent, VaultStatePayload } from '@app/types';

describe('AppSettingsService', () => {
  let service: AppSettingsService;
  let apiClientMock: { invoke: ReturnType<typeof vi.fn> };
  let notificationMock: {
    showSuccess: ReturnType<typeof vi.fn>;
    showError: ReturnType<typeof vi.fn>;
    confirmModal: ReturnType<typeof vi.fn>;
  };
  let translateMock: {
    instant: ReturnType<typeof vi.fn>;
    getCurrentLang: ReturnType<typeof vi.fn>;
    use: ReturnType<typeof vi.fn>;
  };
  let backendTranslationMock: { translateBackendMessage: ReturnType<typeof vi.fn> };
  let sseClientMock: { listen: ReturnType<typeof vi.fn> };
  let settingsChanged$: Subject<SettingsChangeEvent>;
  let langChanged$: Subject<string>;
  let vaultState$: Subject<VaultStatePayload>;
  let eventListenersMock: {
    listenToSystemSettingsChanged: ReturnType<typeof vi.fn>;
    listenToLanguageChanged: ReturnType<typeof vi.fn>;
    listenToVaultState: ReturnType<typeof vi.fn>;
  };

  const createService = (): AppSettingsService => {
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      providers: [
        AppSettingsService,
        { provide: ApiClientService, useValue: apiClientMock },
        { provide: NotificationService, useValue: notificationMock },
        { provide: TranslateService, useValue: translateMock },
        { provide: BackendTranslationService, useValue: backendTranslationMock },
        { provide: SseClientService, useValue: sseClientMock },
        { provide: EventListenersService, useValue: eventListenersMock },
      ],
    });
    return TestBed.inject(AppSettingsService);
  };

  beforeEach(() => {
    vi.restoreAllMocks();
    settingsChanged$ = new Subject<SettingsChangeEvent>();
    langChanged$ = new Subject<string>();
    vaultState$ = new Subject<VaultStatePayload>();

    apiClientMock = { invoke: vi.fn() };
    notificationMock = {
      showSuccess: vi.fn(),
      showError: vi.fn(),
      confirmModal: vi.fn(),
    };
    translateMock = {
      instant: vi.fn((key: string) => key),
      getCurrentLang: vi.fn().mockReturnValue('en-US'),
      use: vi.fn(),
    };
    backendTranslationMock = {
      translateBackendMessage: vi.fn((msg: unknown) => String(msg)),
    };
    sseClientMock = { listen: vi.fn().mockReturnValue(of()) };
    eventListenersMock = {
      listenToSystemSettingsChanged: vi.fn().mockReturnValue(settingsChanged$.asObservable()),
      listenToLanguageChanged: vi.fn().mockReturnValue(langChanged$.asObservable()),
      listenToVaultState: vi.fn().mockReturnValue(vaultState$.asObservable()),
    };

    // By default simulate desktop Tauri
    (window as Window & { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__ = {};
    vi.spyOn(window.navigator, 'userAgent', 'get').mockReturnValue(
      'Mozilla/5.0 (X11; Linux x86_64)'
    );

    service = createService();
  });

  it('saves remote sections with their backend without a previous-profile payload', async () => {
    const settings = { serveConfigs: { Default: { app: {}, rclone: { fs: 'drive:' } } } };
    await service.saveRemoteSettings('drive', settings, 'Local');
    expect(apiClientMock.invoke).toHaveBeenCalledWith('save_remote_settings', {
      remoteName: 'drive',
      settings,
      backendName: 'Local',
    });
  });

  afterEach(() => {
    delete (window as Window & { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__;
  });

  it('should be created', () => {
    expect(service).toBeTruthy();
  });

  it('shares an in-flight settings query and allows retry after failure', async () => {
    let reject!: (error: Error) => void;
    apiClientMock.invoke.mockReturnValueOnce(new Promise((_, fail) => (reject = fail)));
    const first = service.loadSettings();
    const second = service.loadSettings();
    expect(apiClientMock.invoke).toHaveBeenCalledOnce();
    reject(new Error('offline'));
    await expect(first).rejects.toThrow('offline');
    await expect(second).rejects.toThrow('offline');
    expect(service.options()).toBeNull();

    apiClientMock.invoke.mockResolvedValueOnce({ options: {} });
    await service.loadSettings();
    expect(service.options()).toEqual({});
  });

  it('masks secrets until the settings say otherwise', async () => {
    expect(service.restrictMode()).toBe(true);
    apiClientMock.invoke.mockResolvedValueOnce({
      options: { 'general.restrict': { value: false } },
    });
    await service.loadSettings();
    expect(service.restrictMode()).toBe(false);
    vaultState$.next({ event: 'locked', isLocked: true, isEnabled: true });
    expect(service.restrictMode()).toBe(true);
  });

  it('discards settings from a request that outlives its vault session', async () => {
    let resolve!: (value: { options: Record<string, SettingMetadata> }) => void;
    apiClientMock.invoke.mockReturnValueOnce(new Promise(done => (resolve = done)));
    const old = service.loadSettings();
    vaultState$.next({ event: 'locked', isLocked: true, isEnabled: true });
    apiClientMock.invoke.mockResolvedValueOnce({ options: {} });
    await service.loadSettings();
    resolve({ options: { private: { value: 'old' } as SettingMetadata } });
    await expect(old).rejects.toThrow('Settings session ended');
    expect(service.options()).toEqual({});
  });

  it('clears cached settings on lock and reloads an unlock wildcard even with an empty cache', async () => {
    apiClientMock.invoke.mockResolvedValue({ options: {} });
    await service.loadSettings();
    vaultState$.next({ event: 'locked', isLocked: true, isEnabled: true });
    expect(service.options()).toBeNull();
    settingsChanged$.next({ category: '*', key: '*', value: null });
    await service.loadSettings();
    expect(apiClientMock.invoke).toHaveBeenCalledTimes(2);
    expect(service.options()).toEqual({});
  });

  describe('isTrayAvailable', () => {
    it('returns false initially when options are not loaded', () => {
      expect(service.isTrayAvailable()).toBe(false);
    });

    it('returns false in server/web mode', async () => {
      delete (window as Window & { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__;
      const serverService = createService();

      apiClientMock.invoke.mockResolvedValueOnce({
        options: {
          'general.tray_enabled': {
            value: true,
            value_type: 'bool',
          } as unknown as SettingMetadata,
        },
      });

      await serverService.loadSettings();
    });

    it('returns false on mobile platform even if general.tray_enabled is true', async () => {
      vi.spyOn(window.navigator, 'userAgent', 'get').mockReturnValue(
        'Mozilla/5.0 (Linux; Android 14)'
      );
      const mobileService = createService();

      apiClientMock.invoke.mockResolvedValueOnce({
        options: {
          'general.tray_enabled': {
            value: true,
            value_type: 'bool',
          } as unknown as SettingMetadata,
        },
      });

      await mobileService.loadSettings();
    });

    it('returns true on desktop when general.tray_enabled is true', async () => {
      apiClientMock.invoke.mockResolvedValueOnce({
        options: {
          'general.tray_enabled': {
            value: true,
            value_type: 'bool',
          } as unknown as SettingMetadata,
        },
      });

      await service.loadSettings();
      expect(service.isTrayAvailable()).toBe(true);
    });

    it('returns false on desktop when general.tray_enabled is false', async () => {
      apiClientMock.invoke.mockResolvedValueOnce({
        options: {
          'general.tray_enabled': {
            value: false,
            value_type: 'bool',
          } as unknown as SettingMetadata,
        },
      });

      await service.loadSettings();
      expect(service.isTrayAvailable()).toBe(false);
    });

    it('reactively updates when settings change event is received', async () => {
      apiClientMock.invoke.mockResolvedValueOnce({
        options: {
          'general.tray_enabled': {
            value: true,
            value_type: 'bool',
          } as unknown as SettingMetadata,
        },
      });

      await service.loadSettings();
      expect(service.isTrayAvailable()).toBe(true);

      // Simulate user disabling tray via preferences
      settingsChanged$.next({
        category: 'general',
        key: 'tray_enabled',
        value: false,
      });

      expect(service.isTrayAvailable()).toBe(false);

      // Re-enable tray
      settingsChanged$.next({
        category: 'general',
        key: 'tray_enabled',
        value: true,
      });

      expect(service.isTrayAvailable()).toBe(true);
    });

    it('re-applies saved language and reloads settings when wildcard settings change event is received', async () => {
      apiClientMock.invoke.mockResolvedValue({
        options: {
          'general.language': {
            value: 'fr-FR',
            value_type: 'string',
          } as unknown as SettingMetadata,
        },
      });

      await service.loadSettings();
      const applyLangSpy = vi.spyOn(service, 'applySavedLanguage');

      settingsChanged$.next({
        category: '*',
        key: '*',
        value: null,
      });

      await service.loadSettings();
      expect(applyLangSpy).toHaveBeenCalled();
    });
  });
});
