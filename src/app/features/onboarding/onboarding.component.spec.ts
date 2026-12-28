import { TestBed, ComponentFixture } from '@angular/core/testing';
import { signal } from '@angular/core';
import { NEVER, of } from 'rxjs';
import { vi, describe, it, expect, beforeEach, afterEach } from 'vitest';
import { provideTranslateService, TranslateService } from '@ngx-translate/core';

import { OnboardingComponent } from './onboarding.component';
import { axeViolations } from 'src/testing/axe';
import { InstallationService } from 'src/app/services/settings/installation.service';
import { AppSettingsService } from 'src/app/services/settings/app-settings.service';
import { EventListenersService } from 'src/app/services/infrastructure/system/event-listeners.service';
import { RclonePasswordService } from 'src/app/services/security/rclone-password.service';
import { SystemHealthService } from 'src/app/services/infrastructure/maintenance/system-health.service';
import { BackupRestoreUiService } from 'src/app/services/settings/backup-restore-ui.service';
import { ModalService } from 'src/app/services/ui/modal.service';
import { UiStateService } from 'src/app/services/ui/state/ui-state.service';
import { BackendService } from '../../services/infrastructure/system/backend.service';
import { AndroidPermissionsService } from '../../services/infrastructure/platform/android-permissions.service';

describe('OnboardingComponent', () => {
  let fixture: ComponentFixture<OnboardingComponent>;
  let component: OnboardingComponent;

  let installationServiceMock: {
    rcloneProgress: ReturnType<typeof signal>;
    mountPluginProgress: ReturnType<typeof signal>;
    installRclone: ReturnType<typeof vi.fn>;
    cancelRcloneInstall: ReturnType<typeof vi.fn>;
    installMountPlugin: ReturnType<typeof vi.fn>;
    cancelMountPluginInstall: ReturnType<typeof vi.fn>;
  };

  let appSettingsServiceMock: {
    getSettingValue: ReturnType<typeof vi.fn>;
    saveSetting: ReturnType<typeof vi.fn>;
  };

  let eventListenersServiceMock: {
    listenToRcloneEngineReady: ReturnType<typeof vi.fn>;
    listenToBrowse: ReturnType<typeof vi.fn>;
    listenToRemoteCacheUpdated: ReturnType<typeof vi.fn>;
    listenToRemoteSettingsChanged: ReturnType<typeof vi.fn>;
    listenToBackendSwitched: ReturnType<typeof vi.fn>;
    listenToVaultState: ReturnType<typeof vi.fn>;
    listenToServerConnection: ReturnType<typeof vi.fn>;
    listenToActivityChanged: ReturnType<typeof vi.fn>;
  };

  let rclonePasswordServiceMock: {
    validatePassword: ReturnType<typeof vi.fn>;
    setConfigPasswordEnv: ReturnType<typeof vi.fn>;
    storePassword: ReturnType<typeof vi.fn>;
  };

  let backendServiceMock: {
    updateLocalBackendConfigPath: ReturnType<typeof vi.fn>;
    readConfigFile: ReturnType<typeof vi.fn>;
    backends: ReturnType<typeof signal<{ isLocal: boolean; configPath?: string }[]>>;
    isLocalBackend: ReturnType<typeof signal<boolean>>;
  };

  const modalServiceMock = {
    openConfigEditor: vi.fn().mockReturnValue({ afterClosed: () => of(true) }),
  };

  let backupRestoreUiServiceMock: {
    launchRestoreFlow: ReturnType<typeof vi.fn>;
  };

  let uiStateServiceMock: {
    setDefaultView: ReturnType<typeof vi.fn>;
  };

  let permissionsMock: {
    allFilesAccessGranted: ReturnType<typeof signal<boolean>>;
    requestAllFilesAccess: ReturnType<typeof vi.fn>;
    batteryOptimizationIgnored: ReturnType<typeof signal<boolean>>;
    requestIgnoreBatteryOptimizations: ReturnType<typeof vi.fn>;
  };

  let systemHealthMock: {
    isInitialized: ReturnType<typeof signal<boolean>>;
    rcloneInstalled: ReturnType<typeof signal<boolean>>;
    rcloneUnusableReason: ReturnType<typeof signal<unknown>>;
    mountPluginInstalled: ReturnType<typeof signal<boolean>>;
    passwordRequired: ReturnType<typeof signal<boolean>>;
    skipMountPluginCheck: ReturnType<typeof signal<boolean>>;
    setSkipMountPluginCheck: ReturnType<typeof vi.fn>;
    runAllChecks: ReturnType<typeof vi.fn>;
    markRcloneInstalled: ReturnType<typeof vi.fn>;
    checkMountPlugin: ReturnType<typeof vi.fn>;
    checkConfigEncryption: ReturnType<typeof vi.fn>;
    markPasswordUnlocked: ReturnType<typeof vi.fn>;
  };

  beforeEach(async () => {
    installationServiceMock = {
      rcloneProgress: signal(null),
      mountPluginProgress: signal(null),
      installRclone: vi.fn().mockResolvedValue(undefined),
      cancelRcloneInstall: vi.fn().mockResolvedValue(undefined),
      installMountPlugin: vi.fn().mockResolvedValue(undefined),
      cancelMountPluginInstall: vi.fn().mockResolvedValue(undefined),
    };

    appSettingsServiceMock = {
      getSettingValue: vi.fn().mockResolvedValue('main_menu'),
      saveSetting: vi.fn().mockResolvedValue(undefined),
    };

    eventListenersServiceMock = {
      listenToRcloneEngineReady: vi.fn().mockReturnValue(of(undefined)),
      listenToBrowse: vi.fn().mockReturnValue(of('')),
      listenToRemoteCacheUpdated: vi.fn().mockReturnValue(of(undefined)),
      listenToRemoteSettingsChanged: vi.fn().mockReturnValue(of(undefined)),
      listenToBackendSwitched: vi.fn().mockReturnValue(of(undefined)),
      listenToVaultState: vi
        .fn()
        .mockReturnValue(of({ isLocked: false, isEnabled: false, event: 'unlocked' })),
      listenToServerConnection: vi.fn().mockReturnValue(of(undefined)),
      // PathSelectionService now reads mounted drives through MountManagementService.
      listenToActivityChanged: vi.fn().mockReturnValue(NEVER),
    };

    rclonePasswordServiceMock = {
      validatePassword: vi.fn().mockResolvedValue(true),
      setConfigPasswordEnv: vi.fn().mockResolvedValue(undefined),
      storePassword: vi.fn().mockResolvedValue(undefined),
    };

    backendServiceMock = {
      updateLocalBackendConfigPath: vi.fn().mockResolvedValue(undefined),
      readConfigFile: vi.fn().mockResolvedValue({
        path: '/home/me/.config/rclone/rclone.conf',
        encrypted: false,
        content: '[drive]\ntype = drive\n\n[box]\ntype = s3\n',
        revision: 'r1',
      }),
      backends: signal([{ isLocal: true }]),
      isLocalBackend: signal(true),
    };

    backupRestoreUiServiceMock = {
      launchRestoreFlow: vi.fn(),
    };

    uiStateServiceMock = {
      setDefaultView: vi.fn(),
    };

    permissionsMock = {
      allFilesAccessGranted: signal(false),
      requestAllFilesAccess: vi.fn(),
      batteryOptimizationIgnored: signal(false),
      requestIgnoreBatteryOptimizations: vi.fn(),
    };

    const skipSignal = signal(false);
    systemHealthMock = {
      isInitialized: signal(true),
      rcloneInstalled: signal(true),
      rcloneUnusableReason: signal<unknown>(null),
      mountPluginInstalled: signal(true),
      passwordRequired: signal(false),
      skipMountPluginCheck: skipSignal,
      setSkipMountPluginCheck: vi.fn((skip: boolean) => skipSignal.set(skip)),
      runAllChecks: vi.fn().mockResolvedValue(undefined),
      markRcloneInstalled: vi.fn(),
      checkMountPlugin: vi.fn().mockResolvedValue(undefined),
      checkConfigEncryption: vi.fn().mockResolvedValue(undefined),
      markPasswordUnlocked: vi.fn(),
    };

    await TestBed.configureTestingModule({
      imports: [OnboardingComponent],
      providers: [
        provideTranslateService(),
        { provide: InstallationService, useValue: installationServiceMock },
        { provide: AppSettingsService, useValue: appSettingsServiceMock },
        { provide: EventListenersService, useValue: eventListenersServiceMock },
        { provide: RclonePasswordService, useValue: rclonePasswordServiceMock },
        { provide: BackendService, useValue: backendServiceMock },
        { provide: ModalService, useValue: modalServiceMock },
        { provide: BackupRestoreUiService, useValue: backupRestoreUiServiceMock },
        { provide: UiStateService, useValue: uiStateServiceMock },
        { provide: SystemHealthService, useValue: systemHealthMock },
        { provide: AndroidPermissionsService, useValue: permissionsMock },
      ],
    }).compileComponents();

    fixture = TestBed.createComponent(OnboardingComponent);
    component = fixture.componentInstance;
    fixture.detectChanges();
  });

  it('initializes component and loads default view setting', () => {
    expect(component).toBeTruthy();
    expect(systemHealthMock.runAllChecks).toHaveBeenCalled();
    expect(component.selectedMainUi()).toBe('main_menu');
  });

  it('filters cards dynamically based on system health states', () => {
    // When rclone is installed, mount plugin installed, no password required
    const initialKeys = component.cards().map(c => c.key);
    expect(initialKeys).not.toContain('installRclone');
    expect(initialKeys).not.toContain('installPlugin');
    expect(initialKeys).not.toContain('passwordRequired');
    expect(initialKeys).not.toContain('androidAccess');

    // When rclone is missing
    systemHealthMock.rcloneInstalled.set(false);
    fixture.detectChanges();
    const withMissingRclone = component.cards().map(c => c.key);
    expect(withMissingRclone).toContain('installRclone');

    // When mount plugin is missing and not skipped
    systemHealthMock.mountPluginInstalled.set(false);
    systemHealthMock.skipMountPluginCheck.set(false);
    fixture.detectChanges();
    expect(component.cards().map(c => c.key)).toContain('installPlugin');

    // When mount plugin check is skipped
    systemHealthMock.skipMountPluginCheck.set(true);
    fixture.detectChanges();
    expect(component.cards().map(c => c.key)).not.toContain('installPlugin');
  });

  it('updates primaryButton to Next when willNotMount is toggled', () => {
    systemHealthMock.mountPluginInstalled.set(false);
    systemHealthMock.skipMountPluginCheck.set(false);
    // Find installPlugin card index
    const pluginIndex = component.cards().findIndex(c => c.key === 'installPlugin');
    component.goToCard(pluginIndex);
    fixture.detectChanges();

    expect(component.currentAction()).toBe('install-plugin');
    expect(component.willNotMount()).toBe(false);
    expect(component.primaryButton().labelKey).toBe('onboarding.actions.installPlugin');
    expect(component.primaryButton().icon).toBe('download');

    component.willNotMount.set(true);
    fixture.detectChanges();

    expect(component.primaryButton().labelKey).toBe('common.next');
    expect(component.primaryButton().icon).toBe('right-arrow');
  });

  it('skips mount plugin, saves setting, and updates health service', async () => {
    systemHealthMock.mountPluginInstalled.set(false);
    systemHealthMock.skipMountPluginCheck.set(false);
    const pluginIndex = component.cards().findIndex(c => c.key === 'installPlugin');
    component.goToCard(pluginIndex);
    fixture.detectChanges();

    expect(component.cards().map(c => c.key)).toContain('installPlugin');

    component.willNotMount.set(true);
    fixture.detectChanges();

    await component.skipMountPlugin();

    expect(appSettingsServiceMock.saveSetting).toHaveBeenCalledWith(
      'core',
      'skip_mount_plugin_check',
      true
    );
    expect(systemHealthMock.setSkipMountPluginCheck).toHaveBeenCalledWith(true);
    fixture.detectChanges();
    expect(component.cards().map(c => c.key)).not.toContain('installPlugin');
  });

  it('navigates next and previous properly within bounds', () => {
    expect(component.currentCardIndex()).toBe(0);
    component.nextCard();
    expect(component.currentCardIndex()).toBe(1);

    component.previousCard();
    expect(component.currentCardIndex()).toBe(0);

    // Bounds: previous from 0 remains 0
    component.previousCard();
    expect(component.currentCardIndex()).toBe(0);
  });

  it('checks canNavigateToCard correctly', () => {
    // Navigating backwards or to current card is always allowed
    expect(component.canNavigateToCard(0)).toBe(true);

    // Cannot navigate out of range
    expect(component.canNavigateToCard(999)).toBe(false);

    // Navigating forward when unblocked
    expect(component.canNavigateToCard(1)).toBe(true);
  });

  it('selects main UI option correctly', () => {
    component.selectMainUiOption('nautilus');
    expect(component.selectedMainUi()).toBe('nautilus');

    component.selectMainUiOption('flow');
    expect(component.selectedMainUi()).toBe('flow');
  });

  it('cancels active install or plugin tasks', async () => {
    component.installing.set(true);
    await component.cancelActiveTask();
    expect(installationServiceMock.cancelRcloneInstall).toHaveBeenCalled();
    expect(component.installing()).toBe(false);

    component.downloadingPlugin.set(true);
    await component.cancelActiveTask();
    expect(installationServiceMock.cancelMountPluginInstall).toHaveBeenCalled();
    expect(component.downloadingPlugin()).toBe(false);
  });

  it('completes onboarding, saves settings, and emits completed', async () => {
    const emitSpy = vi.spyOn(component.completed, 'emit');
    component.selectMainUiOption('flow');

    await component.completeOnboarding();

    expect(appSettingsServiceMock.saveSetting).toHaveBeenCalledWith(
      'general',
      'default_view',
      'flow'
    );
    expect(uiStateServiceMock.setDefaultView).toHaveBeenCalledWith('flow');
    expect(emitSpy).toHaveBeenCalled();
  });

  it('opens import settings backup flow', () => {
    component.importSettings();
    expect(backupRestoreUiServiceMock.launchRestoreFlow).toHaveBeenCalled();
  });

  describe('config step', () => {
    const custom = (customPath: string): void =>
      component.configData.set({
        installLocation: 'custom',
        customPath,
        existingBinaryPath: '',
        binaryTestResult: 'untested',
      });
    const text = (): string =>
      fixture.nativeElement.querySelector('.config-file')?.textContent ?? '';

    beforeEach(async () => {
      component.goToCard(component.cards().findIndex(c => c.key === 'selectConfig'));
      await fixture.whenStable();
      fixture.detectChanges();
    });

    it('shows the path and the remotes of the file in use', () => {
      expect(text()).toContain('/home/me/.config/rclone/rclone.conf');
      expect(component.configRemotes().map(r => r.name)).toEqual(['drive', 'box']);

      custom('/other.conf');
      fixture.detectChanges();
      expect(text()).toBe('');
    });

    it('shows nothing about a file that cannot be read', async () => {
      backendServiceMock.readConfigFile.mockRejectedValue('not running');
      await component.editConfigText();
      fixture.detectChanges();
      expect(text()).toBe('');
    });

    it('reads the file again after the config editor closes', async () => {
      backendServiceMock.readConfigFile.mockResolvedValue({
        path: '/c',
        encrypted: true,
        content: null,
        revision: 'r2',
      });
      await component.editConfigText();
      fixture.detectChanges();
      expect(modalServiceMock.openConfigEditor).toHaveBeenCalled();
      expect(systemHealthMock.checkConfigEncryption).toHaveBeenCalled();
      expect(text()).toContain('modals.backend.security.encrypted');
    });

    it('leaves the config alone when the choice did not change', async () => {
      const step = component.currentCardIndex();
      await component.onConfigNext();
      expect(backendServiceMock.updateLocalBackendConfigPath).not.toHaveBeenCalled();
      expect(component.currentCardIndex()).toBe(step + 1);
    });

    it('goes back to the default file', async () => {
      backendServiceMock.backends.set([{ isLocal: true, configPath: '/old.conf' }]);
      await component.onConfigNext();
      expect(backendServiceMock.updateLocalBackendConfigPath).toHaveBeenCalledWith('');
    });

    it('stays on the step and says why when the file is refused', async () => {
      vi.spyOn(console, 'error').mockImplementation(() => undefined);
      backendServiceMock.updateLocalBackendConfigPath.mockRejectedValue('refused');
      const step = component.currentCardIndex();
      custom('/broken.conf');
      await component.onConfigNext();
      expect(component.currentCardIndex()).toBe(step);
      expect(component.configError()).toContain('refused');
    });

    it('does not let the step dots skip a file that is not applied yet', () => {
      const step = component.currentCardIndex();
      expect(component.canNavigateToCard(step + 1)).toBe(true);
      custom('/other.conf');
      expect(component.canNavigateToCard(step + 1)).toBe(false);
    });
  });

  it('goes on to the step after the password, without skipping it', async () => {
    systemHealthMock.passwordRequired.set(true);
    systemHealthMock.markPasswordUnlocked.mockImplementation(() =>
      systemHealthMock.passwordRequired.set(false)
    );
    component.currentCardIndex.set(component.cards().findIndex(c => c.key === 'passwordRequired'));
    component.configPassword.set('secret');
    await component.submitConfigPassword();
    expect(component.currentCard()?.key).toBe('selectMainUi');
  });

  describe('accessibility', () => {
    const slides = (): HTMLElement[] => [...fixture.nativeElement.querySelectorAll('.slide-page')];

    it('makes only the current step reachable', () => {
      fixture.detectChanges();
      expect(slides().map(slide => slide.inert)).toEqual(slides().map((_, i) => i !== 0));
      component.nextCard();
      fixture.detectChanges();
      expect(slides().map(slide => slide.inert)).toEqual(slides().map((_, i) => i !== 1));
    });

    it('marks the current step dot instead of using a tab list', () => {
      fixture.detectChanges();
      const dots: HTMLElement[] = [...fixture.nativeElement.querySelectorAll('.indicator-btn')];
      expect(fixture.nativeElement.querySelector('[role="tablist"]')).toBeNull();
      expect(dots.map(dot => dot.getAttribute('aria-current'))).toEqual(
        dots.map((_, i) => (i === 0 ? 'step' : null))
      );
    });

    it('is a main landmark whose current step title is the page heading', () => {
      fixture.detectChanges();
      expect(fixture.nativeElement.querySelector('main.onboarding-container')).not.toBeNull();
      const headings = slides()
        .filter(slide => !slide.inert)
        .flatMap(slide => [...slide.querySelectorAll('h1')]);
      expect(headings.length).toBe(1);
    });

    describe('install steps', () => {
      beforeEach(() => {
        systemHealthMock.rcloneInstalled.set(false);
        systemHealthMock.mountPluginInstalled.set(false);
        fixture.detectChanges();
      });
      const show = (key: string): void => {
        component.currentCardIndex.set(component.cards().findIndex(c => c.key === key));
        fixture.detectChanges();
      };
      const busy = { stage: 'downloading', downloadedBytes: 10, totalBytes: 100 };

      it('names the "I won\'t use mount" switch after its title', () => {
        show('installPlugin');
        const toggle: HTMLElement = fixture.nativeElement.querySelector('[role="switch"]');
        const labelIds = (toggle.getAttribute('aria-labelledby') ?? '').split(' ');
        const label = labelIds
          .map(id => document.getElementById(id) ?? fixture.nativeElement.querySelector(`#${id}`))
          .map(el => el?.textContent?.trim())
          .join(' ');
        expect(label).toBe('onboarding.cards.installPlugin.skipMountTitle');
        const desc = fixture.nativeElement.querySelector(
          `#${toggle.getAttribute('aria-describedby')}`
        );
        expect(desc?.textContent?.trim()).toBe('onboarding.cards.installPlugin.skipMountDesc');
      });

      it('says why a system rclone cannot be used', async () => {
        show('installRclone');
        const reasonOf = (): HTMLElement | null =>
          fixture.nativeElement.querySelector('.slide-page.active .card-reason');
        expect(reasonOf()).toBeNull();

        const translate = TestBed.inject(TranslateService);
        translate.setTranslation('en-US', {
          backendErrors: {
            rclone: {
              versionTooOld:
                'Rclone version {{version}} is too old. Minimum required version is {{required}}. Please update rclone.',
            },
          },
        });
        translate.use('en-US');
        systemHealthMock.rcloneUnusableReason.set(
          JSON.stringify({
            key: 'backendErrors.rclone.versionTooOld',
            params: { version: '1.53.3-DEV', required: '1.76.0' },
          })
        );
        fixture.detectChanges();
        expect(reasonOf()?.textContent?.trim()).toBe(
          'Rclone version 1.53.3-DEV is too old. Minimum required version is 1.76.0. Please update rclone.'
        );
        expect(await axeViolations(fixture.nativeElement)).toEqual([]);
      });

      it('has no axe violations while rclone or the plugin is downloading', async () => {
        show('installRclone');
        component.installing.set(true);
        installationServiceMock.rcloneProgress.set(busy);
        fixture.detectChanges();
        expect(await axeViolations(fixture.nativeElement)).toEqual([]);

        component.installing.set(false);
        show('installPlugin');
        component.downloadingPlugin.set(true);
        installationServiceMock.mountPluginProgress.set(busy);
        fixture.detectChanges();
        expect(await axeViolations(fixture.nativeElement)).toEqual([]);
      });

      it('does not call a running install incomplete', () => {
        show('installRclone');
        component.installing.set(true);
        fixture.detectChanges();
        expect(component.primaryButton().disabled).toBe(true);
        expect(component.primaryButton().titleKey).toBeNull();
      });
    });

    it('announces the new step to screen readers only after a step change', () => {
      const live = (): HTMLElement => fixture.nativeElement.querySelector('[aria-live="polite"]');
      fixture.detectChanges();
      expect(live().textContent?.trim()).toBe('');

      component.nextCard();
      fixture.detectChanges();
      const text = live().textContent ?? '';
      expect(text).toContain('modals.wizard.stepOf');
      expect(text).toContain(component.currentCard()?.title ?? 'missing title');
    });

    it('keeps keyboard focus in the wizard when Back turns into Import', async () => {
      document.body.appendChild(fixture.nativeElement);
      component.nextCard();
      fixture.detectChanges();
      await fixture.whenStable();

      const back: HTMLButtonElement = fixture.nativeElement.querySelector(
        '.footer-navigation button.secondary'
      );
      back.focus();
      back.click();
      fixture.detectChanges();
      await fixture.whenStable();

      expect(component.currentCardIndex()).toBe(0);
      expect(back.isConnected).toBe(false);
      expect(document.activeElement).toBe(
        fixture.nativeElement.querySelector('.footer-navigation button[data-tone="primary"]')
      );
      fixture.nativeElement.remove();
    });

    it('keeps focus on Cancel while installing, then on the next step once rclone is in', async () => {
      let finishInstall = (): void => undefined;
      installationServiceMock.installRclone.mockReturnValue(
        new Promise<void>(resolve => (finishInstall = resolve))
      );
      systemHealthMock.markRcloneInstalled.mockImplementation(() =>
        systemHealthMock.rcloneInstalled.set(true)
      );
      systemHealthMock.rcloneInstalled.set(false);
      systemHealthMock.mountPluginInstalled.set(false);
      document.body.appendChild(fixture.nativeElement);
      fixture.detectChanges();
      component.currentCardIndex.set(component.cards().findIndex(c => c.key === 'installRclone'));
      fixture.detectChanges();
      await fixture.whenStable();

      const footer = (): HTMLElement => fixture.nativeElement.querySelector('.footer-navigation');
      const primary = (): HTMLButtonElement =>
        footer().querySelector('button[data-tone="primary"]') as HTMLButtonElement;
      primary().focus();
      primary().click();
      fixture.detectChanges();
      await fixture.whenStable();

      expect(primary().disabled).toBe(true);
      expect(document.activeElement?.textContent).toContain('common.cancel');

      finishInstall();
      await fixture.whenStable();
      fixture.detectChanges();
      await fixture.whenStable();

      expect(component.currentCard()?.key).toBe('installPlugin');
      expect(document.activeElement).toBe(primary());
      expect(fixture.nativeElement.querySelector('[aria-live="polite"]').textContent).toContain(
        component.currentCard()?.title ?? 'missing title'
      );
      fixture.nativeElement.remove();
    });

    it('gives focus back to Next after it was busy applying the config', async () => {
      let finishCheck = (): void => undefined;
      systemHealthMock.checkConfigEncryption.mockReturnValue(
        new Promise<void>(resolve => (finishCheck = resolve))
      );
      document.body.appendChild(fixture.nativeElement);
      component.currentCardIndex.set(component.cards().findIndex(c => c.key === 'selectConfig'));
      fixture.detectChanges();
      await fixture.whenStable();

      const next: HTMLButtonElement = fixture.nativeElement.querySelector(
        '.footer-navigation button[data-tone="primary"]'
      );
      next.focus();
      next.click();
      fixture.detectChanges();
      await fixture.whenStable();
      expect(next.disabled).toBe(true);
      expect(document.activeElement?.getAttribute('aria-current')).toBe('step');

      finishCheck();
      await fixture.whenStable();
      fixture.detectChanges();
      await fixture.whenStable();
      expect(component.currentCard()?.key).toBe('selectMainUi');
      expect(document.activeElement).toBe(next);
      fixture.nativeElement.remove();
    });

    it('has no axe violations', async () => {
      fixture.detectChanges();
      expect(await axeViolations(fixture.nativeElement)).toEqual([]);
    });
  });

  describe('on Android', () => {
    beforeEach(() => {
      vi.stubGlobal('__TAURI_INTERNALS__', {});
      vi.spyOn(window.navigator, 'userAgent', 'get').mockReturnValue(
        'Mozilla/5.0 (Linux; Android 14; Pixel 7)'
      );
      fixture = TestBed.createComponent(OnboardingComponent);
      component = fixture.componentInstance;
      fixture.detectChanges();
    });

    afterEach(() => {
      vi.unstubAllGlobals();
      vi.restoreAllMocks();
    });

    const goToAccessCard = (): void => {
      component.goToCard(component.cards().findIndex(c => c.key === 'androidAccess'));
      fixture.detectChanges();
    };

    it('asks for the optional permissions before choosing a config', () => {
      const keys = component.cards().map(c => c.key);
      expect(keys.indexOf('androidAccess')).toBe(keys.indexOf('selectConfig') - 1);
    });

    it('can be skipped until a permission is allowed', () => {
      goToAccessCard();
      expect(component.currentAction()).toBe('next');
      expect(component.primaryButton().disabled).toBe(false);
      expect(component.primaryButton().labelKey).toBe('onboarding.actions.skip');

      permissionsMock.allFilesAccessGranted.set(true);
      expect(component.primaryButton().labelKey).toBe('common.next');

      permissionsMock.allFilesAccessGranted.set(false);
      permissionsMock.batteryOptimizationIgnored.set(true);
      expect(component.primaryButton().labelKey).toBe('common.next');
    });

    it('does not block the steps after it', () => {
      goToAccessCard();
      const selectConfig = component.cards().findIndex(c => c.key === 'selectConfig');
      expect(component.canNavigateToCard(selectConfig)).toBe(true);
    });

    it('requests each permission from its own button', () => {
      goToAccessCard();
      const buttons = fixture.nativeElement.querySelectorAll('.mount-toggle-card button');
      expect(buttons.length).toBe(2);

      buttons[0].click();
      expect(permissionsMock.requestAllFilesAccess).toHaveBeenCalledTimes(1);
      expect(permissionsMock.requestIgnoreBatteryOptimizations).not.toHaveBeenCalled();

      buttons[1].click();
      expect(permissionsMock.requestIgnoreBatteryOptimizations).toHaveBeenCalledTimes(1);
    });

    it('shows allowed permissions instead of a button', () => {
      permissionsMock.allFilesAccessGranted.set(true);
      permissionsMock.batteryOptimizationIgnored.set(true);
      goToAccessCard();
      expect(fixture.nativeElement.querySelectorAll('.mount-toggle-card button').length).toBe(0);
      expect(fixture.nativeElement.querySelectorAll('.mount-toggle-card [appPill]').length).toBe(2);
    });
  });
});
