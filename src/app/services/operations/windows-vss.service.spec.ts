import { TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { TranslateService } from '@ngx-translate/core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiClientService } from '../infrastructure/platform/api-client.service';
import { BackendService } from '../infrastructure/system/backend.service';
import { NotificationService } from '../ui/notification.service';
import { BackendTranslationService } from '../i18n/backend-translation.service';
import { WindowsVssService, VssHelperStatus } from './windows-vss.service';

describe('Windows VSS service', () => {
  const readyHelper = { ready: true, busy: false };
  let originalTauri: PropertyDescriptor | undefined;
  let invoke: ReturnType<typeof vi.fn>;
  let activeBackend: ReturnType<typeof signal<string>>;
  let notifications: { showSuccess: ReturnType<typeof vi.fn>; showError: ReturnType<typeof vi.fn> };

  beforeEach(() => {
    originalTauri = Object.getOwnPropertyDescriptor(window, '__TAURI_INTERNALS__');
    Object.defineProperty(window, '__TAURI_INTERNALS__', { value: {}, configurable: true });
    invoke = vi
      .fn()
      .mockResolvedValue({ supported: true, setupAllowed: true, helper: readyHelper });
    activeBackend = signal('Local');
    notifications = { showSuccess: vi.fn(), showError: vi.fn() };
    TestBed.configureTestingModule({
      providers: [
        { provide: ApiClientService, useValue: { invoke } },
        { provide: BackendService, useValue: { activeBackend } },
        { provide: NotificationService, useValue: notifications },
        { provide: TranslateService, useValue: { instant: (key: string): string => key } },
        {
          provide: BackendTranslationService,
          useValue: { translateBackendMessage: (error: unknown): string => String(error) },
        },
      ],
    });
  });

  afterEach(() => {
    if (originalTauri) Object.defineProperty(window, '__TAURI_INTERNALS__', originalTauri);
    else Reflect.deleteProperty(window, '__TAURI_INTERNALS__');
  });

  it('keeps approval separate from status and discards results for another backend', async () => {
    const service = TestBed.inject(WindowsVssService);
    const profile = { remote: 'store', profile: 'nightly', operation: 'sync' as const };
    expect(await service.review(profile)).toBeNull();
    await service.refresh();
    invoke.mockResolvedValueOnce({ id: 'selected', approved: false });
    expect(await service.review(profile)).toEqual({ id: 'selected', approved: false });
    expect(invoke).toHaveBeenLastCalledWith('review_vss_destination', {
      ...profile,
      backendName: 'Local',
      approval: undefined,
    });
    const result = service.review(profile, 'selected');
    expect(service.pending()).toBe(true);
    const duplicate = service.review(profile, 'selected');
    activeBackend.set('another');
    expect(await duplicate).toBeNull();
    expect(await result).toBeNull();
    expect(service.pending()).toBe(false);
    expect(invoke).toHaveBeenCalledTimes(3);
  });

  it('only reads availability when refreshing and never enables anything implicitly', async () => {
    const service = TestBed.inject(WindowsVssService);
    await service.refresh();
    expect(invoke).toHaveBeenCalledExactlyOnceWith('get_vss_availability', {
      backendName: 'Local',
    });
    expect(service.supported()).toBe(true);
    expect(service.status()).toEqual(readyHelper);
    expect(notifications.showSuccess).not.toHaveBeenCalled();
  });

  it('uses the host response to hide VSS and block setup', async () => {
    invoke.mockResolvedValueOnce({ supported: false, setupAllowed: false, helper: null });
    const service = TestBed.inject(WindowsVssService);
    await service.refresh();
    await service.enable();
    expect(invoke).toHaveBeenCalledExactlyOnceWith('get_vss_availability', {
      backendName: 'Local',
    });
    expect(service.supported()).toBe(false);
    expect(service.status()).toBeNull();
  });

  it('keeps VSS support available while blocking setup from an unprotected install', async () => {
    invoke.mockResolvedValueOnce({ supported: true, setupAllowed: false, helper: null });
    const service = TestBed.inject(WindowsVssService);
    await service.refresh();
    await service.enable();

    expect(service.supported()).toBe(true);
    expect(service.canEnableFromUi()).toBe(false);
    expect(invoke).toHaveBeenCalledExactlyOnceWith('get_vss_availability', {
      backendName: 'Local',
    });
  });

  it('shows support in web mode when the host confirms it and leaves setup to the server admin', async () => {
    Reflect.deleteProperty(window, '__TAURI_INTERNALS__');
    const service = TestBed.inject(WindowsVssService);
    await service.refresh();
    await service.enable();
    expect(invoke).toHaveBeenCalledExactlyOnceWith('get_vss_availability', {
      backendName: 'Local',
    });
    expect(service.supported()).toBe(true);
    expect(service.status()).toEqual(readyHelper);
    expect(service.canEnableFromUi()).toBe(false);
  });

  it('hides the old status and discards a late response after the backend changes', async () => {
    const service = TestBed.inject(WindowsVssService);
    await service.refresh();
    let resolve!: (value: {
      supported: boolean;
      setupAllowed: boolean;
      helper: VssHelperStatus;
    }) => void;
    invoke.mockReturnValueOnce(
      new Promise<{ supported: boolean; setupAllowed: boolean; helper: VssHelperStatus }>(done => {
        resolve = done;
      })
    );
    const first = service.refresh();
    activeBackend.set('Remote');
    expect(service.supported()).toBe(false);
    expect(service.status()).toBeNull();
    invoke.mockResolvedValueOnce({ supported: false, setupAllowed: false, helper: null });
    await service.refresh();
    resolve({ supported: true, setupAllowed: true, helper: readyHelper });
    await first;
    expect(service.supported()).toBe(false);
    expect(service.status()).toBeNull();
  });

  it('hides VSS after failing to read the current availability', async () => {
    const service = TestBed.inject(WindowsVssService);
    await service.refresh();
    invoke.mockRejectedValueOnce(new Error('offline'));
    await service.refresh();
    expect(service.supported()).toBe(false);
    expect(service.status()).toBeNull();
  });

  it('enables only on an explicit request and blocks duplicate setup requests', async () => {
    const service = TestBed.inject(WindowsVssService);
    invoke.mockResolvedValueOnce({
      supported: true,
      setupAllowed: true,
      helper: { ready: false, busy: false },
    });
    await service.refresh();
    let resolve!: (value: VssHelperStatus) => void;
    invoke.mockReturnValueOnce(
      new Promise<VssHelperStatus>(done => {
        resolve = done;
      })
    );
    const first = service.enable();
    expect(service.pending()).toBe(true);
    await service.enable();
    expect(invoke).toHaveBeenCalledTimes(2);
    expect(invoke).toHaveBeenLastCalledWith('enable_vss_helper', { backendName: 'Local' });
    resolve(readyHelper);
    await first;
    expect(service.pending()).toBe(false);
    expect(service.status()?.ready).toBe(true);
    expect(notifications.showSuccess).toHaveBeenCalledOnce();
  });

  it('reports setup failures without claiming readiness and releases the busy state', async () => {
    const service = TestBed.inject(WindowsVssService);
    invoke.mockResolvedValueOnce({ supported: true, setupAllowed: true, helper: null });
    await service.refresh();
    const error = new Error('cancelled');
    invoke.mockRejectedValueOnce(error);
    await expect(service.enable()).rejects.toBe(error);
    expect(service.pending()).toBe(false);
    expect(service.status()).toBeNull();
    expect(notifications.showError).toHaveBeenCalledOnce();
    expect(notifications.showSuccess).not.toHaveBeenCalled();
  });
});
