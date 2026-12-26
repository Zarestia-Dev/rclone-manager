import { TestBed } from '@angular/core/testing';
import { BehaviorSubject } from 'rxjs';
import { vi, describe, it, expect, beforeEach, afterEach } from 'vitest';
import { TranslateService } from '@ngx-translate/core';
import { AndroidPermissionsService } from './android-permissions.service';
import { AppSettingsService } from '../../settings/app-settings.service';

describe('AndroidPermissionsService', () => {
  let service: AndroidPermissionsService;
  let keepAliveSetting: BehaviorSubject<{ value: boolean }>;
  let bridge: Record<
    | 'isBatteryOptimizationIgnored'
    | 'requestIgnoreBatteryOptimizations'
    | 'requestNotifications'
    | 'isAllFilesAccessGranted'
    | 'requestAllFilesAccess',
    ReturnType<typeof vi.fn>
  >;

  const setup = (userAgent = 'Mozilla/5.0 (Linux; Android 14; Pixel 7)'): void => {
    vi.spyOn(window.navigator, 'userAgent', 'get').mockReturnValue(userAgent);
    TestBed.configureTestingModule({
      providers: [
        AndroidPermissionsService,
        {
          provide: AppSettingsService,
          useValue: { selectSetting: vi.fn().mockReturnValue(keepAliveSetting) },
        },
        { provide: TranslateService, useValue: { instant: (key: string): string => key } },
      ],
    });
    service = TestBed.inject(AndroidPermissionsService);
    service.initialize();
  };

  const showAppAgain = (): boolean => document.dispatchEvent(new Event('visibilitychange'));

  beforeEach(() => {
    keepAliveSetting = new BehaviorSubject<{ value: boolean }>({ value: true });
    bridge = {
      isBatteryOptimizationIgnored: vi.fn().mockReturnValue(false),
      requestIgnoreBatteryOptimizations: vi.fn(),
      requestNotifications: vi.fn(),
      isAllFilesAccessGranted: vi.fn().mockReturnValue(false),
      requestAllFilesAccess: vi.fn(),
    };
    vi.stubGlobal('__rclone__', bridge);
    vi.stubGlobal('__TAURI_INTERNALS__', {});
  });

  afterEach(() => {
    localStorage.clear();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('prompts for what is missing until the app is shown again with it allowed', () => {
    setup();
    expect(service.showBatteryPrompt()).toBe(true);
    expect(service.showStoragePrompt()).toBe(true);

    bridge.isAllFilesAccessGranted.mockReturnValue(true);
    showAppAgain();
    expect(service.allFilesAccessGranted()).toBe(true);
    expect(service.showStoragePrompt()).toBe(false);
    expect(service.showBatteryPrompt()).toBe(true);

    bridge.isBatteryOptimizationIgnored.mockReturnValue(true);
    showAppAgain();
    expect(service.batteryOptimizationIgnored()).toBe(true);
    expect(service.showBatteryPrompt()).toBe(false);
  });

  it('prompts for the battery exemption only while keep-alive is on', () => {
    setup();
    keepAliveSetting.next({ value: false });
    expect(service.showBatteryPrompt()).toBe(false);
    keepAliveSetting.next({ value: true });
    expect(service.showBatteryPrompt()).toBe(true);
  });

  it('asks for the notification permission when keep-alive is turned on, not at start', () => {
    setup();
    keepAliveSetting.next({ value: true });
    keepAliveSetting.next({ value: false });
    expect(bridge.requestNotifications).not.toHaveBeenCalled();

    keepAliveSetting.next({ value: true });
    expect(bridge.requestNotifications).toHaveBeenCalledOnce();
  });

  it('remembers each dismissed prompt on its own', () => {
    setup();
    service.dismissStoragePrompt();
    expect(service.showStoragePrompt()).toBe(false);
    expect(service.showBatteryPrompt()).toBe(true);
    expect(localStorage.getItem('rcman.android.storagePromptDismissed')).toBe('true');
    expect(localStorage.getItem('rcman.android.batteryPromptDismissed')).toBeNull();

    service.dismissBatteryPrompt();
    expect(service.showBatteryPrompt()).toBe(false);
    expect(localStorage.getItem('rcman.android.batteryPromptDismissed')).toBe('true');
  });

  it('forwards requests to the native bridge', () => {
    setup();
    service.requestAllFilesAccess();
    expect(bridge.requestAllFilesAccess).toHaveBeenCalledOnce();
    expect(bridge.requestIgnoreBatteryOptimizations).not.toHaveBeenCalled();
    service.requestIgnoreBatteryOptimizations();
    expect(bridge.requestIgnoreBatteryOptimizations).toHaveBeenCalledOnce();
  });

  it('does nothing outside Android', () => {
    setup('Mozilla/5.0 (Windows NT 10.0; Win64; x64)');
    expect(bridge.isAllFilesAccessGranted).not.toHaveBeenCalled();
    expect(bridge.isBatteryOptimizationIgnored).not.toHaveBeenCalled();
    expect(service.showStoragePrompt()).toBe(false);
    expect(service.showBatteryPrompt()).toBe(false);
  });

  it('prompts for nothing when an older native bridge lacks the methods', () => {
    vi.stubGlobal('__rclone__', {});
    setup();
    service.requestAllFilesAccess();
    expect(service.showStoragePrompt()).toBe(false);
    expect(service.showBatteryPrompt()).toBe(false);
  });
});
