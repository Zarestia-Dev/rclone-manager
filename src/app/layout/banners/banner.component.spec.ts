import { CUSTOM_ELEMENTS_SCHEMA, signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideTranslateService, TranslatePipe } from '@ngx-translate/core';
import { EMPTY } from 'rxjs';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { EngineFailure } from '@app/types';
import { BannerComponent } from './banner.component';
import { EventListenersService } from 'src/app/services/infrastructure/system/event-listeners.service';
import { AppSettingsService } from 'src/app/services/settings/app-settings.service';
import { SystemInfoService } from 'src/app/services/infrastructure/system/system-info.service';
import { AppUpdaterService } from 'src/app/services/infrastructure/maintenance/app-updater.service';
import { SystemHealthService } from 'src/app/services/infrastructure/maintenance/system-health.service';
import { AndroidPermissionsService } from 'src/app/services/infrastructure/platform/android-permissions.service';

describe('BannerComponent collapsed content', () => {
  let fixture: ComponentFixture<BannerComponent>;
  const engineFailure = signal<EngineFailure | null>(null);
  const buildType = signal('flatpak');
  const isNetworkMetered = vi.fn();
  const permissions = {
    showBatteryPrompt: signal(false),
    showStoragePrompt: signal(false),
    requestIgnoreBatteryOptimizations: vi.fn(),
    requestAllFilesAccess: vi.fn(),
    dismissBatteryPrompt: vi.fn(),
    dismissStoragePrompt: vi.fn(),
  };

  beforeEach(() => {
    buildType.set('flatpak');
    vi.clearAllMocks();
    isNetworkMetered.mockResolvedValue(false);
    permissions.showBatteryPrompt.set(false);
    permissions.showStoragePrompt.set(false);
    TestBed.configureTestingModule({
      imports: [BannerComponent],
      providers: [
        provideTranslateService(),
        {
          provide: EventListenersService,
          useValue: {
            listenToNetworkStatusChanged: (): typeof EMPTY => EMPTY,
          },
        },
        {
          provide: AppSettingsService,
          useValue: {
            options: signal({ 'runtime.flatpak_warn': { value: true } }),
            saveSetting: vi.fn().mockResolvedValue(undefined),
          },
        },
        {
          provide: SystemInfoService,
          useValue: {
            minRcloneVersion: signal('1.70'),
            isNetworkMetered,
          },
        },
        { provide: SystemHealthService, useValue: { engineFailure } },
        { provide: AppUpdaterService, useValue: { buildType } },
        { provide: AndroidPermissionsService, useValue: permissions },
      ],
    }).overrideComponent(BannerComponent, {
      set: { imports: [TranslatePipe], schemas: [CUSTOM_ELEMENTS_SCHEMA] },
    });
    fixture = TestBed.createComponent(BannerComponent);
    fixture.componentInstance.showDevelopmentBanner.set(false);
    fixture.detectChanges();
  });

  it('says why the engine cannot run for as long as it cannot', () => {
    const banner: HTMLElement = fixture.nativeElement.querySelector('.engine-error-banner');
    expect(banner.classList.contains('visible')).toBe(false);

    engineFailure.set({ status: 'passwordError' });
    fixture.detectChanges();
    expect(banner.classList.contains('visible')).toBe(true);
    expect(banner.textContent).toContain('banners.engine.password.title');

    engineFailure.set(null);
    fixture.detectChanges();
    expect(banner.classList.contains('visible')).toBe(false);
  });

  it('keeps a visible warning and its link interactive', () => {
    const banner: HTMLElement = fixture.nativeElement.querySelector('.flatpak-warning-banner');
    expect(banner.inert).toBe(false);
    expect(banner.getAttribute('aria-hidden')).toBe('false');
    expect(banner.querySelector('a[href]')).not.toBeNull();
  });

  it('makes dismissed warning actions inert and hides them from assistive technology', async () => {
    await fixture.componentInstance.dismissFlatpakWarning();
    fixture.detectChanges();
    const banner: HTMLElement = fixture.nativeElement.querySelector('.flatpak-warning-banner');
    expect(banner.inert).toBe(true);
    expect(banner.getAttribute('aria-hidden')).toBe('true');
  });

  it('hides the metered notice from assistive technology while the connection is not metered', () => {
    const banner: HTMLElement = fixture.nativeElement.querySelector('.metered-banner');
    expect(banner.inert).toBe(true);
    expect(banner.getAttribute('aria-hidden')).toBe('true');

    fixture.componentInstance.isMeteredConnection.set(true);
    fixture.detectChanges();
    expect(banner.inert).toBe(false);
    expect(banner.getAttribute('aria-hidden')).toBe('false');
  });

  it.each([
    [
      'battery',
      0,
      'showBatteryPrompt',
      'requestIgnoreBatteryOptimizations',
      'dismissBatteryPrompt',
    ],
    ['storage', 1, 'showStoragePrompt', 'requestAllFilesAccess', 'dismissStoragePrompt'],
  ] as const)('shows the %s prompt only while needed, with its own actions', (...args) => {
    const [key, index, show, request, dismiss] = args;
    const banner: HTMLElement = fixture.nativeElement.querySelectorAll('.permission-banner')[index];
    expect(banner.inert).toBe(true);
    expect(banner.getAttribute('aria-hidden')).toBe('true');

    permissions[show].set(true);
    fixture.detectChanges();
    expect(banner.inert).toBe(false);
    expect(banner.classList.contains('visible')).toBe(true);
    expect(banner.textContent).toContain(`banners.${key}.title`);

    banner.querySelector<HTMLButtonElement>('button[matButton]')?.click();
    expect(permissions[request]).toHaveBeenCalledOnce();
    expect(permissions[dismiss]).not.toHaveBeenCalled();

    banner.querySelector<HTMLButtonElement>('button.action-button')?.click();
    expect(permissions[dismiss]).toHaveBeenCalledOnce();
  });
});
