import { TestBed } from '@angular/core/testing';
import { MatDialog } from '@angular/material/dialog';
import { TranslateService } from '@ngx-translate/core';
import { EMPTY, Subject } from 'rxjs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppSettingsService } from '../settings/app-settings.service';
import { VaultService } from '../security/vault.service';
import { NavigationHistoryService } from './navigation-history.service';
import { WizardResume, ModalService } from './modal.service';

describe('ModalService dialogs', () => {
  const resume: WizardResume = {
    remoteName: 'drive',
    goal: 'migrate',
    answers: { keepOld: 'keep' },
  };
  let service: ModalService;
  let openModal: ReturnType<typeof vi.fn>;

  const dialogData = (): unknown => (openModal.mock.calls.at(-1)?.[1] as { data: unknown }).data;

  beforeEach(() => {
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      providers: [
        { provide: MatDialog, useValue: { afterOpened: new Subject() } },
        { provide: NavigationHistoryService, useValue: {} },
        { provide: VaultService, useValue: {} },
        { provide: AppSettingsService, useValue: {} },
        { provide: TranslateService, useValue: { instant: (key: string): string => key } },
      ],
    });
    service = TestBed.inject(ModalService);
    openModal = vi.fn().mockReturnValue({ afterClosed: () => EMPTY });
    (service as unknown as { openModal: unknown }).openModal = openModal;
  });

  it('passes the choices to the remote config dialog, including its standalone data', () => {
    service.openRemoteConfig({ wizardResume: resume });
    expect(openModal).toHaveBeenCalledExactlyOnceWith(
      'remote-config',
      expect.objectContaining({ data: expect.objectContaining({ wizardResume: resume }) }),
      expect.objectContaining({ suffix: 'wizard' })
    );
  });

  it('opens the window of a new remote at the size of the type picker, others at full size', () => {
    const windowSize = (): unknown => openModal.mock.calls.at(-1)?.[2];
    service.openRemoteConfig();
    expect(windowSize()).toEqual(expect.objectContaining({ width: 608, height: 464 }));
    service.openRemoteConfig({ remoteType: 'drive' });
    expect(windowSize()).toEqual(expect.objectContaining({ width: 1024, height: 768 }));
    service.openRemoteConfig({ remoteName: 'drive' });
    expect(windowSize()).toEqual(expect.objectContaining({ width: 1024, height: 768 }));
  });

  it('carries on with the choices when the added remote opens the wizard', () => {
    service.openWizard({ remoteName: 'onedrive', resume });
    expect(dialogData()).toEqual({ setup: { remoteName: 'onedrive', resume } });
  });

  it('starts fresh when the wizard opens without a new remote', () => {
    service.openWizard({ resume });
    expect(dialogData()).toEqual({ setup: {} });
  });

  it('does not carry on with a remote that was already in use', () => {
    service.openWizard({ remoteName: 'drive', resume });
    expect(dialogData()).toEqual({ setup: { remoteName: 'drive' } });
  });

  it('starts an independent wizard without choices from a remote config dialog', () => {
    service.openRemoteConfig({ wizardResume: resume });
    service.openWizard({ remoteName: 'onedrive' });
    expect(dialogData()).toEqual({ setup: { remoteName: 'onedrive' } });
  });

  it('sets something up in the panel of the window that opened a dialog of its own', () => {
    const closed = new Subject<unknown>();
    openModal.mockReturnValue({ afterClosed: () => closed });
    service.openRemoteConfig({ wizardResume: 'start' });
    closed.next({ openWizard: { remoteName: 'onedrive', created: true } });
    expect(openModal).toHaveBeenLastCalledWith('tia', expect.anything());
    expect(dialogData()).toEqual({ setup: { remoteName: 'onedrive', created: true } });
  });

  it('keeps Tia away from the main window when one panel follows another', () => {
    const [first, second] = [new Subject<void>(), new Subject<void>()];
    openModal.mockReturnValueOnce({ afterClosed: () => first });
    openModal.mockReturnValueOnce({ afterClosed: () => second });
    service.openTia();
    service.openWizard();
    first.complete();
    expect(service.isTiaOpen()).toBe(true);
    second.complete();
    expect(service.isTiaOpen()).toBe(false);
  });

  it('knows whether Tia is in its panel', () => {
    const closed = new Subject<void>();
    openModal.mockReturnValue({ afterClosed: () => closed });
    service.openTia();
    expect(service.isTiaOpen()).toBe(true);
    closed.complete();
    expect(service.isTiaOpen()).toBe(false);
    service.openTia({ remote: 'gdrive', query: 'report' });
    expect(dialogData()).toEqual({ remote: 'gdrive', query: 'report' });
  });

  it('opens the preferences on what was searched for', () => {
    service.openPreferences(undefined, 'Tray icon');
    expect(dialogData()).toEqual({ search: 'Tray icon' });
    service.openPreferences('nautilus', 'Hidden files');
    expect(dialogData()).toEqual(
      expect.objectContaining({ category: 'nautilus', search: 'Hidden files' })
    );
  });
});

describe('ModalService dialog resizing', () => {
  const opened = new Subject<unknown>();
  let resized: () => void;
  let pane: HTMLElement;
  let size: { width: number; height: number };
  let animate: ReturnType<typeof vi.fn>;
  let animation: { onfinish: (() => void) | null };

  beforeEach(() => {
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      providers: [
        { provide: MatDialog, useValue: { afterOpened: opened } },
        { provide: NavigationHistoryService, useValue: { openLayer: (): (() => void) => vi.fn() } },
        { provide: VaultService, useValue: {} },
        { provide: AppSettingsService, useValue: {} },
        { provide: TranslateService, useValue: { instant: (key: string): string => key } },
      ],
    });
    vi.stubGlobal(
      'ResizeObserver',
      class {
        constructor(callback: () => void) {
          resized = callback;
        }
        observe = vi.fn();
        disconnect = vi.fn();
      }
    );
    pane = document.createElement('div');
    pane.className = 'cdk-overlay-pane';
    pane.innerHTML = '<div id="dialog-1"></div>';
    document.body.append(pane);
    size = { width: 600, height: 400 };
    pane.getBoundingClientRect = (): DOMRect => size as DOMRect;
    animation = { onfinish: null };
    animate = vi.fn().mockReturnValue(animation);
    pane.animate = animate as unknown as HTMLElement['animate'];
    TestBed.inject(ModalService);
    opened.next({
      componentRef: { location: { nativeElement: pane.firstElementChild } },
      beforeClosed: () => new Subject(),
      afterClosed: () => new Subject(),
      close: vi.fn(),
    });
  });

  afterEach(() => {
    pane.remove();
    vi.unstubAllGlobals();
  });

  it('eases from the old size to the new one, one change after the other', () => {
    size = { width: 600, height: 700 };
    resized();
    expect(animate).toHaveBeenCalledExactlyOnceWith(
      [
        { width: '600px', height: '400px' },
        { width: '600px', height: '700px' },
      ],
      expect.objectContaining({ duration: 250 })
    );
    size = { width: 900, height: 700 };
    resized();
    expect(animate).toHaveBeenCalledOnce();
    animation.onfinish?.();
    resized();
    expect(animate).toHaveBeenLastCalledWith(
      [
        { width: '600px', height: '700px' },
        { width: '900px', height: '700px' },
      ],
      expect.objectContaining({ duration: 250 })
    );
    animation.onfinish?.();
    resized();
    expect(animate).toHaveBeenCalledTimes(2);
  });

  it('follows a window resize at once', () => {
    vi.stubGlobal('innerWidth', window.innerWidth + 100);
    size = { width: 700, height: 400 };
    resized();
    expect(animate).not.toHaveBeenCalled();
  });
});
