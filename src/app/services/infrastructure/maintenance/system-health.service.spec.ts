import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { TestBed } from '@angular/core/testing';
import { MatBottomSheet, MatBottomSheetRef } from '@angular/material/bottom-sheet';
import { of, Subject } from 'rxjs';

import { SystemHealthService } from './system-health.service';
import { SystemInfoService } from '../system/system-info.service';
import { InstallationService } from '../../settings/installation.service';
import { AppSettingsService } from '../../settings/app-settings.service';
import { RclonePasswordService } from '../../security/rclone-password.service';
import { EventListenersService } from '../system/event-listeners.service';
import { BackendService } from '../system/backend.service';
import { EngineFailure, EngineStatus, RepairSheetType, SettingMetadata } from '@app/types';

describe('SystemHealthService', () => {
  let service: SystemHealthService;
  let systemInfoMock: {
    isRcloneAvailable: ReturnType<typeof vi.fn>;
    getEngineFailure: ReturnType<typeof vi.fn>;
  };
  let engineStatus: Subject<EngineStatus>;
  let installationMock: { isMountPluginInstalled: ReturnType<typeof vi.fn> };
  let appSettingsMock: {
    selectSetting: ReturnType<typeof vi.fn>;
    getSettingValue: ReturnType<typeof vi.fn>;
  };
  let rclonePasswordMock: {
    isConfigEncrypted: ReturnType<typeof vi.fn>;
    unlockWithStoredPassword: ReturnType<typeof vi.fn>;
  };
  let eventListenersMock: {
    listenToEngineStatus: ReturnType<typeof vi.fn>;
    listenToMountPluginInstalled: ReturnType<typeof vi.fn>;
  };
  let backendMock: {
    isLocalBackend: ReturnType<typeof vi.fn>;
  };
  let bottomSheetMock: {
    open: ReturnType<typeof vi.fn>;
  };

  let skipSettingSubject: Subject<SettingMetadata | undefined>;
  let mountPluginInstalledEvent: Subject<void>;

  afterEach(() => {
    vi.useRealTimers();
  });

  beforeEach(() => {
    skipSettingSubject = new Subject<SettingMetadata | undefined>();
    mountPluginInstalledEvent = new Subject<void>();
    engineStatus = new Subject<EngineStatus>();

    systemInfoMock = {
      isRcloneAvailable: vi.fn().mockResolvedValue(true),
      getEngineFailure: vi.fn().mockResolvedValue(null),
    };

    installationMock = {
      isMountPluginInstalled: vi.fn().mockResolvedValue(true),
    };

    appSettingsMock = {
      selectSetting: vi.fn().mockReturnValue(skipSettingSubject.asObservable()),
      getSettingValue: vi.fn().mockResolvedValue(false),
    };

    rclonePasswordMock = {
      isConfigEncrypted: vi.fn().mockResolvedValue(false),
      unlockWithStoredPassword: vi.fn().mockResolvedValue(false),
    };

    eventListenersMock = {
      listenToEngineStatus: vi.fn().mockReturnValue(engineStatus.asObservable()),
      listenToMountPluginInstalled: vi
        .fn()
        .mockReturnValue(mountPluginInstalledEvent.asObservable()),
    };

    backendMock = {
      isLocalBackend: vi.fn().mockReturnValue(true),
    };

    bottomSheetMock = {
      open: vi.fn().mockReturnValue({
        afterDismissed: () => of(null),
        dismiss: vi.fn(),
        instance: {},
      } as unknown as MatBottomSheetRef<unknown>),
    };

    TestBed.configureTestingModule({
      providers: [
        SystemHealthService,
        { provide: SystemInfoService, useValue: systemInfoMock },
        { provide: InstallationService, useValue: installationMock },
        { provide: AppSettingsService, useValue: appSettingsMock },
        { provide: RclonePasswordService, useValue: rclonePasswordMock },
        { provide: EventListenersService, useValue: eventListenersMock },
        { provide: BackendService, useValue: backendMock },
        { provide: MatBottomSheet, useValue: bottomSheetMock },
      ],
    });

    service = TestBed.inject(SystemHealthService);
  });

  it('installs what a mount needs only on this computer, and only what it can', () => {
    const inApp = window as unknown as Record<string, unknown>;
    const before = inApp['__TAURI_INTERNALS__'];
    const can = (key?: string): boolean => service.canInstallFor(key);
    inApp['__TAURI_INTERNALS__'] = {};
    expect(can('backendErrors.mount.winfspMissing')).toBe(true);
    expect(can('backendErrors.mount.macfuseMissing')).toBe(true);
    expect(can('backendErrors.mount.fuseMissing')).toBe(false);
    expect(can(undefined)).toBe(false);
    backendMock.isLocalBackend.mockReturnValue(false);
    expect(can('backendErrors.mount.winfspMissing')).toBe(false);
    if (before === undefined) delete inApp['__TAURI_INTERNALS__'];
    else inApp['__TAURI_INTERNALS__'] = before;
  });

  describe('engine failures', () => {
    const failures: [EngineFailure, RepairSheetType][] = [
      [{ status: 'passwordError' }, RepairSheetType.RCLONE_PASSWORD],
      [{ status: 'pathError' }, RepairSheetType.RCLONE_BINARY],
      [
        { status: 'versionError', payload: { version: '1.0.0', required: '1.76.0' } },
        RepairSheetType.RCLONE_VERSION,
      ],
      [{ status: 'authError', payload: { message: '401' } }, RepairSheetType.RCLONE_AUTH],
      [{ status: 'portError', payload: { port: 1, message: '' } }, RepairSheetType.RCLONE_PORT],
    ];
    let dismissed: Subject<unknown>;
    let dismiss: ReturnType<typeof vi.fn>;

    beforeEach(() => {
      dismissed = new Subject();
      dismiss = vi.fn();
      bottomSheetMock.open.mockReturnValue({ afterDismissed: () => dismissed, dismiss });
    });

    const settle = (): Promise<void> => new Promise(resolve => setTimeout(resolve));
    const expectSheet = (type: RepairSheetType, times = 1): Promise<void> =>
      vi.waitFor(() => {
        expect(bottomSheetMock.open).toHaveBeenCalledTimes(times);
        expect(bottomSheetMock.open).toHaveBeenLastCalledWith(
          expect.anything(),
          expect.objectContaining({ data: expect.objectContaining({ type }) })
        );
      });

    it.each(failures)('shows %o that happened before the app was ready', async (failure, type) => {
      systemInfoMock.getEngineFailure.mockResolvedValue(failure);
      service.setOnboardingCompleted(true);
      await expectSheet(type);
      expect(service.engineFailure()).toEqual(failure);
    });

    it.each(failures)('shows %o once when it is sent repeatedly', async (failure, type) => {
      systemInfoMock.getEngineFailure.mockResolvedValue(failure);
      service.setOnboardingCompleted(true);
      engineStatus.next(failure);
      engineStatus.next(failure);
      await expectSheet(type);
      await settle();
      await expectSheet(type);
    });

    it('leaves failures to onboarding until it is completed, but reports them', async () => {
      engineStatus.next({ status: 'passwordError' });
      await settle();
      expect(bottomSheetMock.open).not.toHaveBeenCalled();
      expect(service.engineFailure()).toEqual({ status: 'passwordError' });
    });

    it('has no sheet for a failure without a repair', async () => {
      service.setOnboardingCompleted(true);
      await settle();
      engineStatus.next({ status: 'error', payload: { message: 'unreachable' } });
      await settle();
      expect(bottomSheetMock.open).not.toHaveBeenCalled();
      expect(service.engineFailure()?.status).toBe('error');
    });

    it('keeps the sheet when only the connection is ready, and closes it with the engine', async () => {
      systemInfoMock.getEngineFailure.mockResolvedValue({ status: 'passwordError' });
      service.setOnboardingCompleted(true);
      await expectSheet(RepairSheetType.RCLONE_PASSWORD);

      engineStatus.next({ status: 'ready' });
      await settle();
      expect(dismiss).not.toHaveBeenCalled();

      systemInfoMock.getEngineFailure.mockResolvedValue(null);
      engineStatus.next({ status: 'ready' });
      await vi.waitFor(() => expect(dismiss).toHaveBeenCalledOnce());
      expect(service.engineFailure()).toBeNull();
    });

    it('replaces the sheet when the engine fails for another reason', async () => {
      service.setOnboardingCompleted(true);
      await settle();
      engineStatus.next({ status: 'pathError' });
      await expectSheet(RepairSheetType.RCLONE_BINARY);
      engineStatus.next({ status: 'passwordError' });
      expect(dismiss).toHaveBeenCalledOnce();
      await expectSheet(RepairSheetType.RCLONE_PASSWORD, 2);
    });

    it('does not open a sheet for a failure that ended while the sheet loaded', async () => {
      service.setOnboardingCompleted(true);
      await settle();
      engineStatus.next({ status: 'pathError' });
      engineStatus.next({ status: 'error', payload: { message: '' } });
      await settle();
      expect(bottomSheetMock.open).not.toHaveBeenCalled();
    });

    it('asks again when the engine still fails after a repair', async () => {
      systemInfoMock.getEngineFailure.mockResolvedValue({ status: 'passwordError' });
      service.setOnboardingCompleted(true);
      await expectSheet(RepairSheetType.RCLONE_PASSWORD);
      dismissed.next('success');
      await expectSheet(RepairSheetType.RCLONE_PASSWORD, 2);
    });

    it('does not replace an engine sheet with the one of the mount plugin', async () => {
      systemInfoMock.getEngineFailure.mockResolvedValue({ status: 'pathError' });
      service.setOnboardingCompleted(true);
      await expectSheet(RepairSheetType.RCLONE_BINARY);
      installationMock.isMountPluginInstalled.mockResolvedValue(false);
      await service.checkMountPluginAndPromptRepair();
      await expectSheet(RepairSheetType.RCLONE_BINARY);
    });
  });

  describe('why rclone cannot be used', () => {
    const tooOld = JSON.stringify({
      key: 'backendErrors.rclone.versionTooOld',
      params: { version: '1.53.3-DEV', required: '1.76.0' },
    });

    it('keeps the reason when the system rclone is too old', async () => {
      systemInfoMock.isRcloneAvailable.mockRejectedValue(tooOld);
      expect(await service.checkRclone()).toBe(false);
      expect(service.rcloneUnusableReason()).toBe(tooOld);
    });

    it('has no reason when rclone is simply missing', async () => {
      systemInfoMock.isRcloneAvailable.mockRejectedValue(
        JSON.stringify({ key: 'backendErrors.rclone.notFound', params: { path: 'rclone' } })
      );
      expect(await service.checkRclone()).toBe(false);
      expect(service.rcloneUnusableReason()).toBeNull();
    });

    it('drops the reason once rclone works', async () => {
      systemInfoMock.isRcloneAvailable.mockRejectedValueOnce(tooOld);
      await service.checkRclone();
      service.markRcloneInstalled();
      expect(service.rcloneUnusableReason()).toBeNull();

      systemInfoMock.isRcloneAvailable.mockRejectedValueOnce(tooOld);
      await service.checkRclone();
      await service.checkRclone();
      expect(service.rcloneUnusableReason()).toBeNull();
    });
  });

  it('should initialize with default states and listen for skip_mount_plugin_check setting', () => {
    expect(service.rcloneInstalled()).toBeNull();
    expect(service.mountPluginInstalled()).toBeNull();
    expect(service.skipMountPluginCheck()).toBe(false);
    expect(appSettingsMock.selectSetting).toHaveBeenCalledWith('core.skip_mount_plugin_check');
  });

  it('should update skipMountPluginCheck signal when setting changes', () => {
    expect(service.skipMountPluginCheck()).toBe(false);

    skipSettingSubject.next({ value: true } as SettingMetadata);
    expect(service.skipMountPluginCheck()).toBe(true);

    skipSettingSubject.next({ value: false } as SettingMetadata);
    expect(service.skipMountPluginCheck()).toBe(false);
  });

  it('requires a password only for an encrypted config that is still locked', () => {
    service.configEncrypted.set(false);
    expect(service.passwordRequired()).toBe(false);
    service.configEncrypted.set(true);
    expect(service.passwordRequired()).toBe(true);
    service.markPasswordUnlocked();
    expect(service.passwordRequired()).toBe(false);
  });

  it('does not ask for a password that is stored', async () => {
    rclonePasswordMock.isConfigEncrypted.mockResolvedValue(true);
    rclonePasswordMock.unlockWithStoredPassword.mockResolvedValue(true);
    await service.checkConfigEncryption();
    expect(service.passwordRequired()).toBe(false);
  });

  it('asks for the password of an encrypted config chosen after a plain one', async () => {
    await service.checkConfigEncryption();
    expect(service.passwordRequired()).toBe(false);

    rclonePasswordMock.isConfigEncrypted.mockResolvedValue(true);
    await service.checkConfigEncryption();
    expect(service.passwordRequired()).toBe(true);
  });

  it('should treat isInitialized as true when mount plugin is skipped even if mountPluginInstalled is null', () => {
    service.rcloneInstalled.set(true);
    service.mountPluginInstalled.set(null);
    service.configEncrypted.set(false);

    service.setSkipMountPluginCheck(false);
    expect(service.isInitialized()).toBe(false);

    service.setSkipMountPluginCheck(true);
    expect(service.isInitialized()).toBe(true);
  });

  it('checkMountPlugin should still read the real state when skipped', async () => {
    service.setSkipMountPluginCheck(true);
    installationMock.isMountPluginInstalled.mockResolvedValueOnce(true);

    const result = await service.checkMountPlugin();

    expect(result).toBe(true);
    expect(service.mountPluginInstalled()).toBe(true);
    expect(installationMock.isMountPluginInstalled).toHaveBeenCalled();
  });

  it('checkMountPlugin should report a missing plugin even when skipped', async () => {
    service.setSkipMountPluginCheck(true);
    installationMock.isMountPluginInstalled.mockResolvedValueOnce(false);

    expect(await service.checkMountPlugin()).toBe(false);
    expect(service.mountPluginInstalled()).toBe(false);
  });

  it('checkMountPlugin should query installationService when not skipped', async () => {
    service.setSkipMountPluginCheck(false);
    installationMock.isMountPluginInstalled.mockResolvedValueOnce(true);

    const result = await service.checkMountPlugin();

    expect(result).toBe(true);
    expect(installationMock.isMountPluginInstalled).toHaveBeenCalled();
    expect(service.mountPluginInstalled()).toBe(true);
  });

  it('checkMountPluginAndPromptRepair should skip prompt when skipMountPluginCheck is true', async () => {
    service.setSkipMountPluginCheck(true);

    await service.checkMountPluginAndPromptRepair();

    expect(bottomSheetMock.open).not.toHaveBeenCalled();
  });

  it('checkMountPluginAndPromptRepair should still record a missing plugin when skipped, without prompting', async () => {
    service.setSkipMountPluginCheck(true);
    installationMock.isMountPluginInstalled.mockResolvedValueOnce(false);

    await service.checkMountPluginAndPromptRepair();

    expect(service.mountPluginInstalled()).toBe(false);
    expect(bottomSheetMock.open).not.toHaveBeenCalled();
  });

  describe('mount plugin installed event', () => {
    it('reports the plugin as missing only once the check found it missing', async () => {
      expect(service.mountPluginMissing()).toBe(false);
      installationMock.isMountPluginInstalled.mockResolvedValueOnce(false);

      await service.checkMountPlugin();

      expect(service.mountPluginMissing()).toBe(true);
    });

    it('clears the missing state when the plugin gets installed, with no start-up prompt before', async () => {
      vi.useFakeTimers();
      // Seen as missing without the start-up repair sheet: the check was skipped.
      service.setSkipMountPluginCheck(true);
      installationMock.isMountPluginInstalled.mockResolvedValueOnce(false);
      await service.checkMountPluginAndPromptRepair();
      expect(service.mountPluginMissing()).toBe(true);

      installationMock.isMountPluginInstalled.mockResolvedValueOnce(true);
      mountPluginInstalledEvent.next();
      await vi.advanceTimersByTimeAsync(1000);

      expect(service.mountPluginInstalled()).toBe(true);
      expect(service.mountPluginMissing()).toBe(false);
    });

    it('closes the open mount plugin repair sheet once the plugin is detected', async () => {
      vi.useFakeTimers();
      const dismiss = vi.fn();
      bottomSheetMock.open.mockReturnValueOnce({
        afterDismissed: () => new Subject().asObservable(),
        dismiss,
        instance: {},
      });
      await service.showRepairSheet({ type: RepairSheetType.MOUNT_PLUGIN });

      installationMock.isMountPluginInstalled.mockResolvedValueOnce(true);
      mountPluginInstalledEvent.next();
      await vi.advanceTimersByTimeAsync(1000);

      expect(dismiss).toHaveBeenCalled();
    });

    it('keeps the missing state when the event comes but the plugin is still not found', async () => {
      vi.useFakeTimers();
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
      installationMock.isMountPluginInstalled.mockResolvedValue(false);

      mountPluginInstalledEvent.next();
      await vi.advanceTimersByTimeAsync(1000);

      expect(service.mountPluginMissing()).toBe(true);
      warn.mockRestore();
    });

    it('listens once, however often the start-up check runs', async () => {
      installationMock.isMountPluginInstalled.mockResolvedValue(false);

      await service.checkMountPluginAndPromptRepair();
      await service.checkMountPluginAndPromptRepair();

      expect(eventListenersMock.listenToMountPluginInstalled).toHaveBeenCalledTimes(1);
    });
  });

  it('checkMountPluginAndPromptRepair should show repair sheet when plugin missing and not skipped', async () => {
    service.setSkipMountPluginCheck(false);
    appSettingsMock.getSettingValue.mockResolvedValueOnce(false);
    installationMock.isMountPluginInstalled.mockResolvedValueOnce(false);

    await service.checkMountPluginAndPromptRepair();

    expect(bottomSheetMock.open).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        data: { type: RepairSheetType.MOUNT_PLUGIN },
        disableClose: true,
      })
    );
  });
});
