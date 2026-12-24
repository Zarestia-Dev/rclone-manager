import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { TranslateService } from '@ngx-translate/core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { OPERATION_REGISTRY } from '@app/types';
import { AlertService } from '../alerts/alert.service';
import { RemoteFacadeService } from '../facade/remote-facade.service';
import { QuickRunService } from '../flow/quick-run.service';
import { WorkflowStateService } from '../flow/workflow-state.service';
import { WorkflowStorageService } from '../flow/workflow-storage.service';
import { BackendService } from '../infrastructure/system/backend.service';
import { AutomationService } from '../operations/automation.service';
import { UserTemplateService } from '../remote/user-template.service';
import { VaultService } from '../security/vault.service';
import { AppSettingsService, MascotTalk } from '../settings/app-settings.service';
import { AppNavigationService } from './app-navigation.service';
import { ModalService } from './modal.service';
import { NautilusService } from './nautilus.service';
import { NavigationDispatcherService } from './navigation-dispatcher.service';
import { NotificationService } from './notification.service';
import { LocalStorageService } from './state/local-storage.service';
import { UiStateService } from './state/ui-state.service';
import { TiaGuideService } from './tia-guide.service';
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
  const currentWorkflow = signal<unknown>(null);
  const automations = signal<unknown[]>([]);
  const actions = signal<{ kind: string }[]>([]);
  const isTiaOpen = signal(false);
  const userTemplates = signal<unknown[]>([]);
  const isVaultEnabled = signal(false);
  const backends = signal<unknown[]>([]);
  const remoteHere = signal<string | null>(null);
  const activeWorkspace = signal('main_menu');
  const flowSubMode = signal('quick_run');
  const currentTab = signal('general');
  const mascotShown = signal(true);
  const options = signal<Record<string, { value: unknown; metadata?: { label: string } }>>({});

  const saveSetting = vi.fn();
  const showError = vi.fn();
  const showInfo = vi.fn();
  const mascotTalk = signal<MascotTalk>('all');
  const openWizard = vi.fn();
  const newNautilusWindow = vi.fn();
  const navigateToRemote = vi.fn();
  const openTia = vi.fn();
  const openRemoteConfig = vi.fn();
  const openAlerts = vi.fn();
  const openPreferences = vi.fn();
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
        { provide: WorkflowStateService, useValue: { currentWorkflow } },
        { provide: AutomationService, useValue: { automations } },
        { provide: AlertService, useValue: { actions } },
        { provide: UserTemplateService, useValue: { userTemplates } },
        { provide: VaultService, useValue: { isVaultEnabled } },
        { provide: BackendService, useValue: { backends } },
        {
          provide: AppSettingsService,
          useValue: { options, saveSetting, isMascotShown: mascotShown, mascotTalk },
        },
        { provide: AppNavigationService, useValue: { remoteHere } },
        {
          provide: ModalService,
          useValue: {
            isTiaOpen,
            openTia,
            openWizard,
            openRemoteConfig,
            openAlerts,
            openPreferences,
          },
        },
        { provide: NavigationDispatcherService, useValue: { navigateToRemote } },
        { provide: NautilusService, useValue: { newNautilusWindow } },
        { provide: NotificationService, useValue: { showError, showInfo } },
        { provide: UiStateService, useValue: { activeWorkspace, currentTab, flowSubMode } },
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
    currentWorkflow.set(null);
    automations.set([]);
    actions.set([{ kind: 'os_toast' }]);
    userTemplates.set([]);
    isVaultEnabled.set(true);
    backends.set([{}, {}]);
    isTiaOpen.set(false);
    remoteHere.set(null);
    activeWorkspace.set('main_menu');
    flowSubMode.set('quick_run');
    currentTab.set('general');
    mascotShown.set(true);
    mascotTalk.set('all');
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
    expect(ids(service)).toEqual(['search', 'setUp', 'write', 'alerts', 'backup']);

    remotes.set([remote('gdrive', { sync: ['photos'] }, { PublicLink: true }, 'crypt')]);
    expect(ids(service)).toEqual([
      'search',
      'write',
      'link',
      'automation',
      'dryRun',
      'alerts',
      'compare',
      'devices',
      'tv',
      'backup',
    ]);

    automations.set([{}]);
    workflows.set([{}]);
    actions.set([{ kind: 'os_toast' }, { kind: 'telegram' }]);
    quickRuns.set(['check', 'bisync', 'serve'].map(operationType => ({ operationType })));
    expect(ids(service)).toEqual(['search', 'write', 'link', 'dryRun', 'backup']);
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
    const expected = ['search', 'write', 'alerts', 'devices', 'tv', 'backup'];
    remotes.set([remote('gdrive', { mount: ['drive'] }, {}, 'crypt')]);
    const service = start();
    expect(ids(service)).toEqual(expected);
    remotes.set([remote('gdrive', {}, {}, 'crypt')]);
    quickRuns.set([{ operationType: 'mount' }]);
    expect(ids(service)).toEqual(expected);
  });

  it('says that a sentence is enough, with one that names the remote', () => {
    const service = start();
    expect(service.tips().find(({ id }) => id === 'write')?.params).toEqual({
      example: 'modals.tia.plan.examples.backup',
    });
    open(service, 'write');
    expect(openTia).toHaveBeenCalledOnce();
  });

  it('leads to the dry run of a job that can delete files, not of a copy', () => {
    remotes.set([remote('gdrive', { copy: ['docs'] })]);
    const service = start();
    expect(ids(service)).not.toContain('dryRun');
    remotes.set([remote('gdrive', { copy: ['docs'], sync: ['photos'] })]);
    open(service, 'dryRun');
    expect(navigateToRemote).toHaveBeenCalledExactlyOnceWith('gdrive', 'operations', {
      operationType: 'sync',
      name: 'photos',
    });
  });

  it('tells about the speed limit while there are jobs and no limit', () => {
    const limit = (value: string): void =>
      options.set({ 'core.bandwidth_limit': { value, metadata: { label: 'limit.label' } } });
    limit('');
    const service = start();
    expect(ids(service)).not.toContain('speed');
    remotes.set([remote('gdrive', { copy: ['docs'] })]);
    open(service, 'speed');
    expect(openPreferences).toHaveBeenCalledExactlyOnceWith(undefined, 'limit.label');
    limit('10M');
    expect(ids(service)).not.toContain('speed');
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
    stored.set('tia.seenTips', ['search', 'setUp', 'write', 'alerts', 'backup']);
    const service = start();
    service.offer();
    expect(service.current()).toBeNull();
    service.next();
    expect(service.current()?.id).toBe('search');
    service.next();
    expect(service.current()?.id).toBe('setUp');
  });

  it('goes to a tip that is new before one that was told', () => {
    stored.set('tia.seenTips', ['search', 'setUp', 'write']);
    const service = start();
    service.next();
    expect(service.current()?.id).toBe('alerts');
    service.next();
    expect(service.current()?.id).toBe('backup');
    service.next();
    expect(service.current()?.id).toBe('search');
  });

  it('is silent with tips turned off', () => {
    mascotTalk.set('problems');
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

  it('opens the settings of the profile, the alert actions and the file browser', () => {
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
  });

  it('knows of workflows once there are two jobs to put in one', () => {
    remotes.set([remote('gdrive', { sync: ['photos'], mount: ['drive'] })]);
    quickRuns.set([{ operationType: 'serve' }]);
    const service = start();
    expect(ids(service)).not.toContain('flow');
    quickRuns.set([{ operationType: 'copy' }]);
    open(service, 'flow');
    expect(openWizard).toHaveBeenCalledExactlyOnceWith({ goal: 'chain', remoteName: 'gdrive' });
    workflows.set([{}]);
    expect(ids(service)).not.toContain('flow');
  });

  it('is about the remote and the job the user is looking at', () => {
    remotes.set([
      remote('gdrive', { sync: ['photos'] }),
      remote('nas', { copy: ['music'] }, { PublicLink: true }),
    ]);
    const params = (id: string): unknown => service.tips().find(tip => tip.id === id)?.params;
    const service = start();
    expect(params('automation')).toEqual({ profile: 'photos' });
    remoteHere.set('nas');
    expect(params('automation')).toEqual({ profile: 'music' });
    expect(params('link')).toMatchObject({ remote: 'nas' });
  });

  describe('where the user is', () => {
    /** A setup with something to tell about serving, and nothing left that fits everywhere. */
    const served = (): void => {
      stored.set('tia.seenTips', ['search', 'setUp', 'write']);
      remotes.set([remote('gdrive', { sync: ['photos'] }, {}, 'crypt')]);
      automations.set([{}]);
    };

    it('offers a tip about the place, and none where nothing fits', () => {
      served();
      currentTab.set('mount');
      const service = start();
      service.offer();
      expect(service.current()).toBeNull();
      // The day is not used up by a tab with nothing to tell.
      currentTab.set('serve');
      service.offer();
      expect(service.current()?.id).toBe('tv');
    });

    it('waits with an offered tip while the user is somewhere else', () => {
      served();
      currentTab.set('serve');
      const service = start();
      service.offer();
      currentTab.set('general');
      expect(service.current()).toBeNull();
      currentTab.set('serve');
      expect(service.current()?.id).toBe('tv');
    });

    it('keeps a tip that was asked for, and starts with one that fits', () => {
      served();
      currentTab.set('serve');
      const service = start();
      service.next();
      expect(service.current()?.id).toBe('tv');
      currentTab.set('general');
      expect(service.current()?.id).toBe('tv');
    });

    it('knows the Quick Runs from the tab behind them', () => {
      currentTab.set('serve');
      activeWorkspace.set('flow');
      expect(start().place()).toBe('quick_run');
    });

    it.each(['builder', 'nautilus'])('offers nothing where Tia has no corner: %s', where => {
      const service = start();
      flowSubMode.set('builder');
      activeWorkspace.set(where === 'nautilus' ? where : 'flow');
      service.offer();
      expect(service.current()).toBeNull();
      activeWorkspace.set('main_menu');
      service.offer();
      expect(service.current()?.id).toBe('search');
    });
  });

  describe('in the settings', () => {
    it('tells one tip about them a day, besides the one in the corner', () => {
      isVaultEnabled.set(false);
      const service = start();
      service.offer();
      expect(service.current()?.id).toBe('search');
      const tip = service.offerInSettings();
      expect(tip?.id).toBe('vault');
      if (tip) service.markSeen(tip.id);
      expect(service.offerInSettings()).toBeNull();
      vi.setSystemTime(new Date(2026, 11, 23, 9));
      expect(service.offerInSettings()?.id).toBe('backup');
    });

    it('names the setting that a tip is about', () => {
      inApp('linux');
      options.update(all => ({
        ...all,
        'general.start_on_startup': { value: false, metadata: { label: 'start.label' } },
      }));
      automations.set([{}]);
      expect(start().offerInSettings()).toMatchObject({ id: 'startup', setting: 'start.label' });
    });

    it('is silent when Tia is hidden', () => {
      mascotShown.set(false);
      const service = start();
      expect(service.offerInSettings()).toBeNull();
      service.offer();
      expect(service.current()).toBeNull();
    });
  });

  it('comes along to where a tip leads, and points at what it is about', () => {
    remotes.set([remote('gdrive', { copy: ['docs'] })]);
    const service = start();
    const guide = TestBed.inject(TiaGuideService);
    const follow = (id: string): void => {
      const tip = service.tips().find(entry => entry.id === id);
      if (!tip) throw new Error(`no tip ${id}`);
      service.follow(tip);
    };
    follow('compare');
    expect(guide.steps()).toEqual([]);
    follow('automation');
    expect(guide.steps()).toEqual([
      { target: '[data-tia="schedule"]', text: 'modals.tia.guide.schedule' },
    ]);
  });

  describe('the first look at a workspace', () => {
    /** The first words of the tour that is on. */
    const touring = (): string | undefined => {
      TestBed.tick();
      return TestBed.inject(TiaGuideService).steps()[0]?.text.split('.').at(-2);
    };

    it('shows the file browser and the canvas around, each once', () => {
      start();
      expect(touring()).toBeUndefined();
      activeWorkspace.set('nautilus');
      expect(touring()).toBe('files');
      TestBed.inject(TiaGuideService).close();
      expect(touring()).toBeUndefined();

      start();
      expect(touring()).toBeUndefined();
      activeWorkspace.set('flow');
      flowSubMode.set('builder');
      expect(touring()).toBeUndefined();
      currentWorkflow.set({});
      expect(touring()).toBe('flow');
    });

    it('leaves alone who knows the place, turned tips off or follows Tia already', () => {
      remotes.set([remote('gdrive'), remote('nas')]);
      activeWorkspace.set('nautilus');
      start();
      expect(touring()).toBeUndefined();

      remotes.set([]);
      loading.set(true);
      expect(touring()).toBeUndefined();

      mascotTalk.set('problems');
      loading.set(false);
      expect(touring()).toBeUndefined();

      activeWorkspace.set('main_menu');
      mascotTalk.set('all');
      start();
      TestBed.inject(TiaGuideService).show({ target: 'a', text: 'some.tip.text' });
      activeWorkspace.set('nautilus');
      expect(touring()).toBe('tip');
    });

    it('is there to ask for where there is something to show', () => {
      const service = start();
      expect(service.tourPlace()).toBe('main_menu');
      remotes.set([]);
      expect(service.tourPlace()).toBeNull();
      activeWorkspace.set('flow');
      expect(service.tourPlace()).toBeNull();
    });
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

  it('tells less or hides in the settings, and says when that fails', async () => {
    const service = start();
    service.offer();
    service.quieten('problems');
    expect(service.current()).toBeNull();
    expect(saveSetting).toHaveBeenLastCalledWith('general', 'mascot_talk', 'problems');

    const error = new Error('read-only');
    saveSetting.mockRejectedValueOnce(error);
    await service.hideMascot();
    expect(saveSetting).toHaveBeenLastCalledWith('general', 'show_mascot', false);
    expect(showError).toHaveBeenCalledExactlyOnceWith(error);
    expect(showInfo).not.toHaveBeenCalled();

    // Gone from the screen, it cannot tell where to find it again.
    await service.hideMascot();
    expect(showInfo.mock.calls[0][0]).toBe('modals.tia.tips.hidden');
  });
});
