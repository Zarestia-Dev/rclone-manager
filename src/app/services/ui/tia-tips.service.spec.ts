import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { TranslateService } from '@ngx-translate/core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { OPERATION_REGISTRY } from '@app/types';
import { AlertService } from '../alerts/alert.service';
import { RemoteFacadeService } from '../facade/remote-facade.service';
import { QuickRunService } from '../flow/quick-run.service';
import { WorkflowStorageService } from '../flow/workflow-storage.service';
import { BackendService } from '../infrastructure/system/backend.service';
import { AutomationService } from '../operations/automation.service';
import { UserTemplateService } from '../remote/user-template.service';
import { VaultService } from '../security/vault.service';
import { AppSettingsService } from '../settings/app-settings.service';
import { AppNavigationService } from './app-navigation.service';
import { ModalService } from './modal.service';
import { NautilusService } from './nautilus.service';
import { NotificationService } from './notification.service';
import { LocalStorageService } from './state/local-storage.service';
import { UiStateService } from './state/ui-state.service';
import { TiaTipsService } from './tia-tips.service';

const remote = (
  name: string,
  profiles: Record<string, string[]> = {},
  features = {},
  type?: string
): unknown => ({
  name,
  type,
  features,
  status: Object.fromEntries(
    OPERATION_REGISTRY.map(({ key }) => [key, { configuredProfiles: profiles[key] ?? [] }])
  ),
});

describe('TiaTipsService', () => {
  const remotes = signal<unknown[]>([]);
  const loading = signal(false);
  const quickRuns = signal<unknown[]>([]);
  const workflows = signal<unknown[]>([]);
  const automations = signal<unknown[]>([]);
  const actions = signal<{ kind: string }[]>([]);
  const isTiaOpen = signal(false);
  const userTemplates = signal<unknown[]>([]);
  const isVaultEnabled = signal(false);
  const backends = signal<unknown[]>([]);
  const options = signal<Record<string, { value: unknown; metadata?: { label: string } }>>({});

  const saveSetting = vi.fn();
  const showError = vi.fn();
  const openWizard = vi.fn();
  const newNautilusWindow = vi.fn();
  const openRemoteConfig = vi.fn();
  const openAlerts = vi.fn();
  const openPreferences = vi.fn();
  const openWorkspace = vi.fn();
  const setFlowSubMode = vi.fn();
  let stored: Map<string, unknown>;

  /** A new page: the service starts again from what is stored. */
  const start = (): TiaTipsService => {
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      providers: [
        { provide: TranslateService, useValue: { instant: (key: string): string => key } },
        {
          provide: RemoteFacadeService,
          useValue: { orderedRemotes: remotes, orderedVisibleRemotes: remotes, loading },
        },
        { provide: QuickRunService, useValue: { quickRuns } },
        { provide: WorkflowStorageService, useValue: { workflows } },
        { provide: AutomationService, useValue: { automations } },
        { provide: AlertService, useValue: { actions } },
        { provide: UserTemplateService, useValue: { userTemplates } },
        { provide: VaultService, useValue: { isVaultEnabled } },
        { provide: BackendService, useValue: { backends } },
        { provide: AppSettingsService, useValue: { options, saveSetting } },
        { provide: AppNavigationService, useValue: { openWorkspace } },
        {
          provide: ModalService,
          useValue: { isTiaOpen, openWizard, openRemoteConfig, openAlerts, openPreferences },
        },
        { provide: NautilusService, useValue: { newNautilusWindow } },
        { provide: NotificationService, useValue: { showError } },
        { provide: UiStateService, useValue: { setFlowSubMode } },
        {
          provide: LocalStorageService,
          useValue: {
            get: (key: string, fallback: unknown): unknown => stored.get(key) ?? fallback,
            set: (key: string, value: unknown): unknown => stored.set(key, value),
          },
        },
      ],
    });
    const service = TestBed.inject(TiaTipsService);
    TestBed.tick();
    return service;
  };
  const ids = (service: TiaTipsService): string[] => service.tips().map(({ id }) => id);
  const open = (service: TiaTipsService, id: string): unknown =>
    service
      .tips()
      .find(tip => tip.id === id)
      ?.open();
  /** The app itself instead of a browser on a server. */
  const inApp = (platform: 'linux' | 'android'): void => {
    vi.stubGlobal('__TAURI_INTERNALS__', {});
    vi.stubGlobal('__TAURI_OS_PLUGIN_INTERNALS__', { platform });
  };

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(2026, 11, 22, 10));
    vi.resetAllMocks();
    saveSetting.mockResolvedValue(undefined);
    stored = new Map();
    remotes.set([remote('gdrive', {}, {}, 'crypt')]);
    loading.set(false);
    quickRuns.set([]);
    workflows.set([]);
    automations.set([]);
    actions.set([{ kind: 'os_toast' }]);
    userTemplates.set([]);
    isVaultEnabled.set(true);
    backends.set([{}, {}]);
    isTiaOpen.set(false);
    options.set({ 'general.show_mascot_tips': { value: true } });
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('has nothing to tell without a remote', () => {
    remotes.set([]);
    const service = start();
    expect(service.tips()).toEqual([]);
    service.offer();
    service.next();
    expect(service.current()).toBeNull();
  });

  it('tells what this setup has not used yet', () => {
    const service = start();
    expect(ids(service)).toEqual(['search', 'setUp', 'alerts', 'backup']);

    remotes.set([remote('gdrive', { sync: ['photos'] }, { PublicLink: true }, 'crypt')]);
    expect(ids(service)).toEqual([
      'search',
      'link',
      'automation',
      'alerts',
      'compare',
      'devices',
      'tv',
      'flow',
      'backup',
    ]);

    automations.set([{}]);
    workflows.set([{}]);
    actions.set([{ kind: 'os_toast' }, { kind: 'telegram' }]);
    quickRuns.set(['check', 'bisync', 'serve'].map(operationType => ({ operationType })));
    expect(ids(service)).toEqual(['search', 'link', 'backup']);
  });

  it('knows of encryption, the vault, templates, split view and other backends', () => {
    remotes.set([remote('gdrive', { mount: ['a', 'b'] }), remote('nas')]);
    isVaultEnabled.set(false);
    backends.set([{}]);
    const service = start();
    const known = ['split', 'templates', 'crypt', 'vault', 'backends'];
    expect(ids(service).filter(id => known.includes(id))).toEqual(known);
    // An automation cannot start while the vault is locked.
    automations.set([{}]);
    userTemplates.set([{}]);
    expect(ids(service).filter(id => known.includes(id))).toEqual(['split', 'crypt', 'backends']);
  });

  it('tells about the drive and the file manager only in the app', () => {
    remotes.set([remote('gdrive', { copy: ['docs'] })]);
    const own = ['drive', 'filesApp', 'share', 'sendTo'];
    const ownIds = (): string[] => ids(start()).filter(id => own.includes(id));
    expect(ownIds()).toEqual([]);
    inApp('linux');
    expect(ownIds()).toEqual(['drive', 'sendTo']);
    inApp('android');
    expect(ownIds()).toEqual(['filesApp', 'share']);
  });

  it.each([
    ['linux', 'general.start_on_startup'],
    ['android', 'general.start_on_boot'],
  ] as const)('leads to the setting that starts the app with %s for automations', (os, key) => {
    inApp(os);
    options.set({ [key]: { value: false, metadata: { label: 'start.label' } } });
    const service = start();
    expect(ids(service)).not.toContain('startup');
    automations.set([{}]);
    open(service, 'startup');
    expect(openPreferences).toHaveBeenCalledExactlyOnceWith(undefined, 'start.label');
    options.set({ [key]: { value: true } });
    expect(ids(service)).not.toContain('startup');
  });

  it('opens the wizard at what the tip is about', () => {
    remotes.set([remote('gdrive', { copy: ['docs'] })]);
    const service = start();
    open(service, 'tv');
    expect(openWizard).toHaveBeenLastCalledWith({ goal: 'share', remoteName: 'gdrive' });
    open(service, 'compare');
    expect(openWizard).toHaveBeenLastCalledWith({ goal: 'explore', remoteName: 'gdrive' });
  });

  it('counts a mount or a Quick Run as a setup, which cannot run by itself like a sync', () => {
    const expected = ['search', 'alerts', 'devices', 'tv', 'flow', 'backup'];
    remotes.set([remote('gdrive', { mount: ['drive'] }, {}, 'crypt')]);
    const service = start();
    expect(ids(service)).toEqual(expected);
    remotes.set([remote('gdrive', {}, {}, 'crypt')]);
    quickRuns.set([{ operationType: 'mount' }]);
    expect(ids(service)).toEqual(expected);
  });

  it('names the keys for the search, but not on a phone', () => {
    expect(start().tips()[0].reason).toBe('modals.tia.tips.keys');
    vi.spyOn(window.navigator, 'userAgent', 'get').mockReturnValue('Android 14; Pixel 7');
    expect(start().tips()[0].reason).toBeUndefined();
  });

  it('tells one new tip a day', () => {
    let service = start();
    service.offer();
    expect(service.current()?.id).toBe('search');
    service.dismiss();
    service.offer();
    expect(service.current()).toBeNull();

    service = start();
    service.offer();
    expect(service.current()).toBeNull();

    vi.setSystemTime(new Date(2026, 11, 23, 9));
    service.offer();
    expect(service.current()?.id).toBe('setUp');
  });

  it('stops when every tip was told, but still tells them when asked', () => {
    stored.set('tia.seenTips', ['search', 'setUp', 'alerts', 'backup']);
    const service = start();
    service.offer();
    expect(service.current()).toBeNull();
    service.next();
    expect(service.current()?.id).toBe('search');
    service.next();
    expect(service.current()?.id).toBe('setUp');
  });

  it('goes to a tip that is new before one that was told', () => {
    stored.set('tia.seenTips', ['search', 'setUp']);
    const service = start();
    service.next();
    expect(service.current()?.id).toBe('alerts');
    service.next();
    expect(service.current()?.id).toBe('backup');
    service.next();
    expect(service.current()?.id).toBe('search');
  });

  it('is silent with tips turned off', () => {
    options.set({ 'general.show_mascot_tips': { value: false } });
    const service = start();
    service.offer();
    expect(service.current()).toBeNull();
  });

  it('takes the tip away once what it is about is done', () => {
    stored.set('tia.seenTips', ['search']);
    const service = start();
    service.offer();
    expect(service.current()?.id).toBe('setUp');
    quickRuns.set([{ operationType: 'copy' }]);
    expect(service.current()).toBeNull();
  });

  it('needs no tip about the search once it was opened', () => {
    const service = start();
    isTiaOpen.set(true);
    TestBed.tick();
    service.offer();
    expect(service.current()?.id).toBe('setUp');
  });

  it('leads to the place and is pleased until it tells something again', () => {
    stored.set('tia.seenTips', ['search']);
    const service = start();
    service.offer();
    const tip = service.current();
    if (!tip) throw new Error('no tip');
    service.follow(tip);
    expect(openWizard).toHaveBeenCalledExactlyOnceWith({ remoteName: 'gdrive' });
    expect(service.current()).toBeNull();
    expect(service.pleased()).toBe(true);
    service.next();
    expect(service.pleased()).toBe(false);
  });

  it('opens the settings of the profile, the alert actions, the file browser and Flow', () => {
    remotes.set([remote('nas'), remote('gdrive', { copy: ['docs'] }, { PublicLink: true })]);
    const service = start();
    open(service, 'automation');
    expect(openRemoteConfig).toHaveBeenCalledExactlyOnceWith({
      remoteName: 'gdrive',
      remoteType: undefined,
      editTarget: 'copy',
      targetProfile: 'docs',
    });
    open(service, 'alerts');
    expect(openAlerts).toHaveBeenCalledExactlyOnceWith({ tab: 'actions' });
    open(service, 'link');
    expect(newNautilusWindow).toHaveBeenCalledExactlyOnceWith('gdrive', null);
    open(service, 'flow');
    expect(setFlowSubMode).toHaveBeenCalledExactlyOnceWith('builder');
    expect(openWorkspace).toHaveBeenCalledExactlyOnceWith('flow');
  });

  it('is pleased about the first remote, not about the ones that were there', () => {
    remotes.set([]);
    loading.set(true);
    let service = start();
    remotes.set([remote('gdrive')]);
    loading.set(false);
    TestBed.tick();
    expect(service.pleased()).toBe(false);

    remotes.set([]);
    service = start();
    remotes.set([remote('gdrive')]);
    TestBed.tick();
    expect(service.pleased()).toBe(true);
  });

  it('turns tips off or hides Tia in the settings, and says when that fails', async () => {
    const service = start();
    service.offer();
    service.turnOff();
    expect(service.current()).toBeNull();
    expect(saveSetting).toHaveBeenLastCalledWith('general', 'show_mascot_tips', false);

    const error = new Error('read-only');
    saveSetting.mockRejectedValueOnce(error);
    service.hideMascot();
    expect(saveSetting).toHaveBeenLastCalledWith('general', 'show_mascot', false);
    await vi.waitFor(() => expect(showError).toHaveBeenCalledExactlyOnceWith(error));
  });
});
