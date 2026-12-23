import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { TranslateService } from '@ngx-translate/core';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { RemoteFacadeService } from 'src/app/services/facade/remote-facade.service';
import { QuickRunService } from 'src/app/services/flow/quick-run.service';
import { WorkflowEngineService } from 'src/app/services/flow/workflow-engine.service';
import { WorkflowStorageService } from 'src/app/services/flow/workflow-storage.service';
import { AppSettingsService } from 'src/app/services/settings/app-settings.service';
import { AppCommandsService } from 'src/app/services/ui/app-commands.service';
import { AppNavigationService } from 'src/app/services/ui/app-navigation.service';
import { DownloadService } from 'src/app/services/operations/download.service';
import { PathService } from 'src/app/services/infrastructure/platform/path.service';
import { RemoteManagementService } from 'src/app/services/remote/remote-management.service';
import { FileViewerService } from 'src/app/services/ui/file-viewer.service';
import { IconService } from 'src/app/services/ui/icon.service';
import { ModalService } from 'src/app/services/ui/modal.service';
import { NautilusService } from 'src/app/services/ui/nautilus.service';
import { NavigationDispatcherService } from 'src/app/services/ui/navigation-dispatcher.service';
import { AwayRun, TiaAwayService } from 'src/app/services/ui/tia-away.service';
import { TiaProblem, TiaProblemsService } from 'src/app/services/ui/tia-problems.service';
import { TiaTipsService } from 'src/app/services/ui/tia-tips.service';
import { OPERATION_REGISTRY } from '@app/types';
import { TiaFileSearchService } from './tia-file-search.service';
import { TiaGroup, TiaResult, TiaSearchService } from './tia-search.service';

type Profiles = Record<string, { configuredProfiles: string[]; activeProfiles?: object }>;

const remote = (name: string, type: string, profiles: Profiles = {}): unknown => ({
  name,
  type,
  status: {
    ...Object.fromEntries(OPERATION_REGISTRY.map(({ key }) => [key, {}])),
    ...profiles,
  },
});

describe('TiaSearchService', () => {
  let service: TiaSearchService;

  const remotes = signal<unknown[]>([]);
  const actionInProgress = signal<Record<string, unknown[]>>({});
  const quickRuns = signal<unknown[]>([]);
  const runningIds = signal<ReadonlySet<string>>(new Set());
  const workflows = signal<unknown[]>([]);
  const options = signal<Record<string, unknown> | null>(null);

  const startJob = vi.fn();
  const stopJob = vi.fn();
  const isRemoteMissing = vi.fn();
  const quickRunStart = vi.fn();
  const quickRunStop = vi.fn();
  const isRunning = vi.fn();
  const executeWorkflow = vi.fn();
  const stopWorkflow = vi.fn();
  const navigateToRemote = vi.fn();
  const navigateToQuickRun = vi.fn();
  const navigateToWorkflow = vi.fn();
  const newNautilusWindow = vi.fn();
  const openPreferences = vi.fn();
  const openWizard = vi.fn();
  const runCommand = vi.fn();
  const openViewer = vi.fn();
  const download = vi.fn();
  const copyPublicLink = vi.fn();
  const searchedRemote = signal<string | null>(null);
  const fileSearch = signal<unknown>(null);
  const enterRemote = vi.fn();
  const startFileSearch = vi.fn();
  const features = signal<{ PublicLink?: boolean }>({});
  const openWorkspace = vi.fn();
  const mascotShown = signal(true);
  const nextTip = vi.fn();
  const problems = signal<TiaProblem[]>([]);
  const followProblem = vi.fn();
  const awayRuns = signal<AwayRun[]>([]);

  const titles = (groups: TiaGroup[]): string[] => groups.map(group => group.title);
  const only = (query: string, id: string): TiaResult => {
    const found = service
      .find(query)
      .flatMap(group => group.results)
      .find(result => result.id === id);
    if (!found) throw new Error(`${id} not found for "${query}"`);
    return found;
  };

  beforeEach(() => {
    vi.resetAllMocks();
    startJob.mockResolvedValue(undefined);
    stopJob.mockResolvedValue(undefined);
    remotes.set([
      remote('gdrive', 'drive', { sync: { configuredProfiles: ['photos-backup'] } }),
      remote('photos', 'alias'),
    ]);
    actionInProgress.set({});
    quickRuns.set([]);
    runningIds.set(new Set());
    workflows.set([]);
    options.set(null);
    problems.set([]);
    awayRuns.set([]);
    TestBed.configureTestingModule({
      providers: [
        TiaSearchService,
        { provide: TranslateService, useValue: { instant: (key: string): string => key } },
        {
          provide: RemoteFacadeService,
          useValue: {
            orderedRemotes: remotes,
            orderedVisibleRemotes: remotes,
            actionInProgress,
            isRemoteMissing,
            startJob,
            stopJob,
            copyPublicLink,
          },
        },
        {
          provide: QuickRunService,
          useValue: {
            quickRuns,
            runningIds,
            actionInProgress: signal({}),
            start: quickRunStart,
            stop: quickRunStop,
          },
        },
        { provide: WorkflowStorageService, useValue: { workflows } },
        {
          provide: WorkflowEngineService,
          useValue: { isRunning, executeWorkflow, stopWorkflow },
        },
        { provide: AppSettingsService, useValue: { options, isMascotShown: mascotShown } },
        { provide: AppNavigationService, useValue: { openWorkspace } },
        {
          provide: NavigationDispatcherService,
          useValue: { navigateToRemote, navigateToQuickRun, navigateToWorkflow },
        },
        { provide: NautilusService, useValue: { newNautilusWindow } },
        { provide: ModalService, useValue: { openPreferences, openWizard } },
        {
          provide: IconService,
          useValue: {
            getIconName: (type: string): string => type,
            getIconForEntry: (): string => 'file',
          },
        },
        {
          provide: TiaFileSearchService,
          useValue: {
            remote: searchedRemote,
            search: fileSearch,
            enter: enterRemote,
            start: startFileSearch,
          },
        },
        { provide: FileViewerService, useValue: { open: openViewer } },
        { provide: DownloadService, useValue: { download } },
        {
          provide: PathService,
          useValue: {
            getParentPath: (path: string): string => path.split('/').slice(0, -1).join('/'),
            normalizeRemoteForRclone: (name: string): string => `${name}:`,
          },
        },
        {
          provide: RemoteManagementService,
          useValue: { getFeaturesSignal: (): typeof features => features },
        },
        { provide: AppCommandsService, useValue: { run: runCommand } },
        {
          provide: TiaTipsService,
          useValue: { tips: signal([{}]), next: nextTip },
        },
        { provide: TiaProblemsService, useValue: { problems, follow: followProblem } },
        { provide: TiaAwayService, useValue: { runs: awayRuns } },
      ],
    });
    service = TestBed.inject(TiaSearchService);
  });

  it('puts the group with the best answer first', () => {
    // "photos" is the remote's whole name and only the beginning of the profile's.
    expect(titles(service.find('photos'))).toEqual([
      'sidebar.remotes',
      'backup.restore.profiles.title',
      'nautilus.titles.files',
    ]);
    expect(titles(service.find('photos-backup'))[0]).toBe('backup.restore.profiles.title');
  });

  it('shows a tip in the main view, as long as Tia is there to tell it', async () => {
    mascotShown.set(true);
    await only('modals.tia.tips.show', 'command:tip').open();
    expect(openWorkspace).toHaveBeenCalledExactlyOnceWith('main_menu');
    expect(nextTip).toHaveBeenCalledOnce();

    mascotShown.set(false);
    expect(titles(service.find('modals.tia.tips.show'))).not.toContain('modals.tia.commands');
  });

  it('offers to look in the remotes when the app has no answer', () => {
    const [offer, ...others] = service.find('zzqqx');
    expect(others).toEqual([]);
    expect(offer.offer).toBe(true);
    offer.results[1].open();
    expect(enterRemote).toHaveBeenCalledExactlyOnceWith('photos');
    expect(startFileSearch).toHaveBeenCalledExactlyOnceWith('zzqqx');

    remotes.set([]);
    expect(service.find('zzqqx')).toEqual([]);
  });

  describe('files of a remote', () => {
    const file = { ID: '1', Name: 'a.txt', Path: 'docs/a.txt', IsDir: false };
    const folder = { ID: '2', Name: 'docs', Path: 'docs', IsDir: true };
    const found = (query = 'a'): TiaResult[] =>
      service.findFiles('gdrive', query).flatMap(group => group.results);

    beforeEach(() => {
      features.set({});
      fileSearch.set({ status: 'done', query: 'a', files: [file, folder], total: 2 });
      download.mockResolvedValue(undefined);
    });

    it('starts the search only when asked to', () => {
      fileSearch.set(null);
      expect(found('')).toEqual([]);
      expect(found('a')).toHaveLength(1);
      expect(startFileSearch).not.toHaveBeenCalled();
      found('a')[0].open();
      expect(startFileSearch).toHaveBeenCalledExactlyOnceWith('a');
    });

    it('shows no rows while it runs, fails or finds nothing', () => {
      for (const status of ['running', 'failed', 'done']) {
        fileSearch.set({ status, query: 'a', files: [], total: 0 });
        expect(found()).toEqual([]);
      }
    });

    it('opens a file over the panel and a folder in the file browser', () => {
      const [text, docs] = found();
      expect(text.detail).toBe('gdrive:docs');
      expect(text.leaves).toBe(false);
      text.open();
      expect(openViewer).toHaveBeenCalledExactlyOnceWith([file], 0, 'gdrive:', false);
      expect(docs.leaves).toBe(true);
      docs.open();
      expect(newNautilusWindow).toHaveBeenLastCalledWith('gdrive', 'docs');
      docs.actions[0].run();
      expect(newNautilusWindow).toHaveBeenLastCalledWith('gdrive', null);
    });

    it('offers a link only on a remote that can make one', () => {
      expect(found()[0].actions.map(action => action.icon)).toEqual(['folder-open', 'download']);
      features.set({ PublicLink: true });
      const actions = found()[0].actions;
      expect(copyPublicLink).not.toHaveBeenCalled();
      actions[2].run();
      expect(copyPublicLink).toHaveBeenCalledExactlyOnceWith('gdrive:', 'docs/a.txt');
    });

    it('leaves a failed download to the service, which reports it', async () => {
      download.mockRejectedValue(new Error('refused'));
      await expect(found()[0].actions[1].run()).resolves.toBeUndefined();
      expect(download).toHaveBeenCalledExactlyOnceWith('gdrive:', file, false);
    });
  });

  it('cuts a long group and says how many matched', () => {
    remotes.set(Array.from({ length: 9 }, (_, i) => remote(`box-${i}`, 'alias')));
    const [group] = service.find('box');
    expect(group.results).toHaveLength(6);
    expect(group.total).toBe(9);
  });

  it('suggests where to begin, and remotes only when there are some', () => {
    expect(titles(service.suggestions())).toEqual([
      'modals.rcConsole.suggestions',
      'sidebar.remotes',
    ]);
    remotes.set([]);
    expect(titles(service.suggestions())).toEqual(['modals.rcConsole.suggestions']);
  });

  it('puts what failed first, with the button that leads to the fix', () => {
    const problem = {
      id: 'sync',
      name: 'photos',
      text: 'problem.text',
      reasonKey: 'expired',
      icon: 'key',
      action: 'problem.fix',
      leaves: true,
      details: vi.fn(),
    } as unknown as TiaProblem;
    problems.set([
      problem,
      { ...problem, id: 'other', reason: 'No connection.' },
      { ...problem, id: 'unknown', reasonKey: '' },
    ]);
    const [group] = service.suggestions();
    expect(group.title).toBe('modals.tia.problems.title');
    expect(group.results.map(({ detail }) => detail)).toEqual([
      'problem.text',
      'No connection.',
      undefined,
    ]);
    group.results[0].open();
    expect(problem.details).toHaveBeenCalledOnce();
    expect(group.results[0].actions[0]).toMatchObject({ label: 'problem.fix', leaves: true });
    group.results[0].actions[0].run();
    expect(followProblem).toHaveBeenCalledExactlyOnceWith(problem);
  });

  it('shows what runs, with the button that stops it', () => {
    remotes.set([
      remote('gdrive', 'drive', {
        sync: { configuredProfiles: ['photos', 'music'], activeProfiles: { photos: 7 } },
      }),
    ]);
    quickRuns.set([
      { id: 'a', name: 'Nightly', remoteName: 'gdrive', operationType: 'copy' },
      { id: 'b', name: 'Idle', remoteName: 'gdrive', operationType: 'copy' },
    ]);
    runningIds.set(new Set(['a']));
    workflows.set([
      { id: 'w', name: 'Weekend' },
      { id: 'x', name: 'Never' },
    ]);
    isRunning.mockImplementation((id: string) => id === 'w');
    const [group] = service.suggestions();
    expect(group.title).toBe('fileBrowser.operations.running');
    expect(group.results.map(({ title }) => title)).toEqual(['photos', 'Nightly', 'Weekend']);
    group.results[0].actions[0].run();
    expect(stopJob).toHaveBeenCalledExactlyOnceWith('gdrive', 'sync', undefined, 'photos');
  });

  it('lists what ended while the user was away, repeated runs as one', () => {
    const run: AwayRun = {
      key: 'photos',
      name: 'gdrive · photos',
      times: 24,
      at: new Date(Date.now() - 5 * 60_000).toISOString(),
      failed: false,
      details: vi.fn(),
    };
    awayRuns.set([run, { ...run, key: 'job:1', name: 'Copy · a.txt', times: 1, failed: true }]);
    const [group] = service.suggestions();
    expect(group.title).toBe('modals.tia.away.title');
    expect(group.results.map(({ icon, tone }) => [icon, tone])).toEqual([
      ['check-circle', 'primary'],
      ['circle-exclamation', 'warn'],
    ]);
    expect(group.results[0].detail).toMatch(/ · ×24$/);
    expect(group.results[1].detail).not.toContain('×');
    group.results[0].open();
    expect(run.details).toHaveBeenCalledOnce();
  });

  it('answers a wish with the wizard, once there is a remote to work with', () => {
    only('backup.description', 'goal:backup').open();
    expect(openWizard).toHaveBeenCalledExactlyOnceWith({ goal: 'backup' });
    remotes.set([]);
    expect(service.find('backup.description')).toEqual([]);
  });

  it('opens a remote, and its files with the button beside it', () => {
    const result = only('gdrive', 'remote:gdrive');
    result.open();
    expect(navigateToRemote).toHaveBeenCalledExactlyOnceWith('gdrive');
    result.actions[0].run();
    expect(newNautilusWindow).toHaveBeenCalledExactlyOnceWith('gdrive', null);
    expect(result.actions[0].leaves).toBe(true);
  });

  describe('profiles', () => {
    const profile = (): TiaResult => only('photos-backup', 'profile:gdrive:sync:photos-backup');

    it('only goes to the profile when opened', () => {
      profile().open();
      expect(navigateToRemote).toHaveBeenCalledWith('gdrive', expect.anything(), {
        operationType: 'sync',
        name: 'photos-backup',
      });
      expect(startJob).not.toHaveBeenCalled();
    });

    it('starts it with its button, and stops it while it runs', () => {
      expect(profile().actions[0].icon).toBe('play');
      profile().actions[0].run();
      expect(startJob).toHaveBeenCalledExactlyOnceWith('gdrive', 'sync', 'photos-backup');

      remotes.set([
        remote('gdrive', 'drive', {
          sync: { configuredProfiles: ['photos-backup'], activeProfiles: { 'photos-backup': 7 } },
        }),
      ]);
      expect(profile().actions[0].tone).toBe('warn');
      profile().actions[0].run();
      expect(stopJob).toHaveBeenCalledExactlyOnceWith('gdrive', 'sync', undefined, 'photos-backup');
    });

    it('is busy only while this profile starts or stops', () => {
      actionInProgress.set({ gdrive: [{ operationType: 'sync', profileName: 'other' }] });
      expect(profile().actions[0].busy).toBe(false);
      actionInProgress.set({ gdrive: [{ operationType: 'sync', profileName: 'photos-backup' }] });
      expect(profile().actions[0].busy).toBe(true);
    });

    it('does not throw when the start fails', async () => {
      const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
      startJob.mockRejectedValue(new Error('refused'));
      await expect(profile().actions[0].run()).resolves.toBeUndefined();
      log.mockRestore();
    });
  });

  it('offers no start button for a Quick Run whose remote is gone', () => {
    quickRuns.set([{ id: 'q1', name: 'Nightly', remoteName: 'old', operationType: 'copy' }]);
    quickRunStart.mockResolvedValue(undefined);
    expect(only('Nightly', 'quickRun:q1').actions).toHaveLength(1);
    isRemoteMissing.mockReturnValue(true);
    const result = only('Nightly', 'quickRun:q1');
    expect(result.actions).toEqual([]);
    result.open();
    expect(navigateToQuickRun).toHaveBeenCalledExactlyOnceWith('q1');
  });

  it('runs a workflow with its button, and stops it while it runs', () => {
    const workflow = { id: 'w1', name: 'Weekly', description: '' };
    workflows.set([workflow]);
    executeWorkflow.mockResolvedValue(undefined);
    stopWorkflow.mockResolvedValue(undefined);
    only('Weekly', 'workflow:w1').actions[0].run();
    expect(executeWorkflow).toHaveBeenCalledExactlyOnceWith(workflow);
    isRunning.mockReturnValue(true);
    only('Weekly', 'workflow:w1').actions[0].run();
    expect(stopWorkflow).toHaveBeenCalledExactlyOnceWith('w1');
  });

  describe('preferences', () => {
    beforeEach(() => {
      options.set({
        'general.tray_enabled': { metadata: { label: 'Tray icon' } },
        'nautilus.show_hidden': { metadata: { label: 'Hidden files' } },
        'nautilus.starred': { metadata: { label: 'Starred', hidden: true } },
        'runtime.theme': { metadata: { label: 'Theme' } },
      });
    });

    it('opens them searched for the setting, the file browser ones on their own', () => {
      only('tray_enabled', 'setting:general.tray_enabled').open();
      expect(openPreferences).toHaveBeenLastCalledWith(undefined, 'Tray icon');
      only('show_hidden', 'setting:nautilus.show_hidden').open();
      expect(openPreferences).toHaveBeenLastCalledWith('nautilus', 'Hidden files');
    });

    it('leaves out what the preferences do not show', () => {
      expect(service.find('starred').every(group => group.offer)).toBe(true);
      expect(service.find('runtime.theme').every(group => group.offer)).toBe(true);
    });
  });

  it('runs a command and shows its keys', () => {
    const result = only('titlebar.menu.vault', 'command:app.openVault');
    expect(result.shortcut).toBeTruthy();
    result.open();
    expect(runCommand).toHaveBeenCalledExactlyOnceWith('app.openVault');

    const phone = vi
      .spyOn(window.navigator, 'userAgent', 'get')
      .mockReturnValue('Android 14; Pixel 7');
    expect(only('titlebar.menu.vault', 'command:app.openVault').shortcut).toBeUndefined();
    phone.mockRestore();
  });
});
