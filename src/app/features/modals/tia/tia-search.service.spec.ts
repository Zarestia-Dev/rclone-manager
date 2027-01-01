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
import { BackendService } from 'src/app/services/infrastructure/system/backend.service';
import { AppNavigationService } from 'src/app/services/ui/app-navigation.service';
import { JobManagementService } from 'src/app/services/operations/job-management.service';
import { DownloadService } from 'src/app/services/operations/download.service';
import { AutomationService } from 'src/app/services/operations/automation.service';
import { FormatEtaPipe } from 'src/app/shared/pipes/format-eta.pipe';
import { FormatFileSizePipe } from 'src/app/shared/pipes/format-file-size.pipe';
import { PathService } from 'src/app/services/infrastructure/platform/path.service';
import { RemoteManagementService } from 'src/app/services/remote/remote-management.service';
import { FileViewerService } from 'src/app/services/ui/file-viewer.service';
import { IconService } from 'src/app/services/ui/icon.service';
import { ModalService } from 'src/app/services/ui/modal.service';
import { NautilusService } from 'src/app/services/ui/nautilus.service';
import { NavigationDispatcherService } from 'src/app/services/ui/navigation-dispatcher.service';
import { AwayRun, TiaAwayService } from 'src/app/services/ui/tia-away.service';
import { TiaGuideService } from 'src/app/services/ui/tia-guide.service';
import { TiaProblem, TiaProblemsService } from 'src/app/services/ui/tia-problems.service';
import { WindowService } from 'src/app/services/ui/window.service';
import { TiaTip, TiaTipsService } from 'src/app/services/ui/tia-tips.service';
import { UiStateService } from 'src/app/services/ui/state/ui-state.service';
import { OPERATION_REGISTRY } from '@app/types';
import { CandidateGroup, TiaDialogSearchService } from './tia-dialog-search.service';
import { ExistingSetup } from 'src/app/shared/utils/wizard.util';
import { TiaDisksService } from './tia-disks.service';
import { TiaFileSearchService } from './tia-file-search.service';
import { TiaPlanService } from './tia-plan.service';
import { BackendTranslationService } from 'src/app/services/i18n/backend-translation.service';
import { TiaCommandsService } from './tia-commands.service';
import { TiaGroup, TiaSearchService } from './tia-search.service';
import { TiaResult, TiaResultsService } from './tia-results.service';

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
  const setup = { set: vi.fn() };
  const flagsByText = vi.fn();
  const connectionOptionsOf = vi.fn();
  const profileOptionsOf = vi.fn();
  const runCommand = vi.fn();
  const setTheme = vi.fn();
  const openViewer = vi.fn();
  const download = vi.fn();
  const copyPublicLink = vi.fn();
  const searchedRemote = signal<string | null>(null);
  const fileSearch = signal<unknown>(null);
  const enterRemote = vi.fn();
  const startFileSearch = vi.fn();
  const features = signal<{ PublicLink?: boolean; loading?: boolean }>({});
  const canEmptyTrash = vi.fn();
  const emptyTrash = vi.fn();
  const openLogs = vi.fn();
  const showGuide = vi.fn();
  const canRestartEngine = signal(true);
  const isLocalBackend = signal(true);
  const activeBackend = signal('Local');
  const readDisks = vi.fn();
  const openWorkspace = vi.fn();
  const mascotShown = signal(true);
  const nextTip = vi.fn();
  const tips = signal<Partial<TiaTip>[]>([{}]);
  const followTip = vi.fn();
  const job = signal<unknown>(null);
  const tourPlace = signal<string | null>(null);
  const tour = vi.fn();
  const problems = signal<TiaProblem[]>([]);
  const followProblem = vi.fn();
  const awayRuns = signal<AwayRun[]>([]);
  const lastRuns = vi.fn((): AwayRun[] => []);
  const automations = signal<unknown[]>([]);
  const openQuickRunEditor = vi.fn();
  const remoteHere = signal<string | null>(null);
  const shownRemote = signal<string | null>(null);
  const activeWorkspace = signal('main_menu');
  const openBuilder = vi.fn();
  const createAndOpenWorkflow = vi.fn();
  const openEditor = vi.fn();
  const openRemoteConfig = vi.fn();
  const providers = signal<{ name: string; description: string }[]>([]);
  const dialogGroups = vi.fn();
  const connectionPage = vi.fn();
  const examples = signal<string[]>([]);
  const sentence = signal('');
  /** Texts of the app; a key without one stands for itself. */
  let texts: Record<string, unknown> = {};

  const titles = (groups: TiaGroup[]): string[] => groups.map(group => group.title);
  const ids = (groups: TiaGroup[], title: string): string[] =>
    groups.find(group => group.title === title)?.results.map(({ id }) => id) ?? [];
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
    lastRuns.mockReturnValue([]);
    automations.set([]);
    remoteHere.set(null);
    shownRemote.set(null);
    activeWorkspace.set('main_menu');
    tourPlace.set(null);
    providers.set([]);
    dialogGroups.mockReturnValue([]);
    for (const list of [flagsByText, connectionOptionsOf, profileOptionsOf])
      list.mockReturnValue([]);
    connectionPage.mockReturnValue(null);
    examples.set([]);
    tips.set([{}]);
    job.set(null);
    texts = {};
    features.set({});
    canRestartEngine.set(true);
    isLocalBackend.set(true);
    activeBackend.set('Local');
    sentence.set('');
    TestBed.configureTestingModule({
      providers: [
        TiaSearchService,
        TiaResultsService,
        TiaCommandsService,
        {
          provide: TranslateService,
          useValue: {
            instant: (key: string): unknown =>
              key === 'modals.tia.words' ? { place: { at: 'in {}' } } : (texts[key] ?? key),
            currentLang: (): string => 'en-US',
          },
        },
        {
          provide: RemoteFacadeService,
          useValue: {
            orderedRemotes: remotes,
            orderedVisibleRemotes: remotes,
            getRemote: (name: string | null): unknown =>
              remotes().find(entry => (entry as { name: string }).name === name),
            actionInProgress,
            isRemoteMissing,
            startJob,
            stopJob,
            copyPublicLink,
            canEmptyTrash,
            emptyTrash,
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
            openEditor,
          },
        },
        { provide: WorkflowStorageService, useValue: { workflows, createAndOpenWorkflow } },
        {
          provide: WorkflowEngineService,
          useValue: { isRunning, executeWorkflow, stopWorkflow },
        },
        { provide: AppSettingsService, useValue: { options, isMascotShown: mascotShown } },
        {
          provide: AppNavigationService,
          useValue: { openWorkspace, remoteHere, wizardContext: (): object => ({}) },
        },
        {
          provide: NavigationDispatcherService,
          useValue: { navigateToRemote, navigateToQuickRun, navigateToWorkflow, openBuilder },
        },
        { provide: NautilusService, useValue: { newNautilusWindow, shownRemote } },
        {
          provide: ModalService,
          useValue: { openPreferences, openRemoteConfig, openQuickRunEditor, openLogs },
        },
        { provide: UiStateService, useValue: { activeWorkspace } },
        {
          provide: TiaDialogSearchService,
          useValue: {
            groups: dialogGroups,
            connectionPage,
            providers,
            flagsByText,
            connectionOptionsOf,
            profileOptionsOf,
          },
        },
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
            splitLocalPath: (path: string): object => ({ remote: '/', remainder: path.slice(1) }),
            normalizeRemoteForRclone: (name: string): string => `${name}:`,
          },
        },
        {
          provide: RemoteManagementService,
          useValue: { getFeaturesSignal: (): typeof features => features },
        },
        {
          provide: BackendTranslationService,
          useValue: { translateBackendMessage: (text: string): string => text },
        },
        { provide: AppCommandsService, useValue: { run: runCommand } },
        {
          provide: TiaTipsService,
          useValue: { tips, next: nextTip, follow: followTip, tourPlace },
        },
        { provide: TiaGuideService, useValue: { tour, show: showGuide } },
        { provide: TiaProblemsService, useValue: { problems, follow: followProblem } },
        { provide: TiaAwayService, useValue: { runs: awayRuns, lastRuns } },
        {
          provide: TiaPlanService,
          useValue: {
            setup,
            examples,
            query: sentence,
            relative: (time: string | null): string | null => time && `at ${time}`,
          },
        },
        { provide: AutomationService, useValue: { automations } },
        {
          provide: JobManagementService,
          useValue: {
            getLatestJobForRemote: (): unknown => job(),
            getLatestJobForQuickRun: (): unknown => job(),
          },
        },
        { provide: FormatEtaPipe, useValue: { transform: (n: number): string => `${n}s` } },
        { provide: FormatFileSizePipe, useValue: { transform: (n: number): string => `${n} B` } },
        { provide: WindowService, useValue: { setTheme } },
        { provide: BackendService, useValue: { canRestartEngine, isLocalBackend, activeBackend } },
        { provide: TiaDisksService, useValue: { read: readDisks } },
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

  it('takes a config file only while there are no remotes, and the engine is on this machine', () => {
    const offered = (): string[] =>
      ids(service.find('home.emptyState.configFile'), 'modals.tia.commands');
    expect(offered()).not.toContain('command:app.chooseConfigFile');
    remotes.set([]);
    expect(offered()).toContain('command:app.chooseConfigFile');
    isLocalBackend.set(false);
    expect(offered()).not.toContain('command:app.chooseConfigFile');
  });

  it('offers to look in the remotes when the app has no answer', () => {
    const [offer, ...others] = service.find('zzqqx');
    expect(others).toEqual([]);
    expect(offer.offer).toBe(true);
    // One line, and the remotes only once it is asked for.
    expect(offer.results.map(({ id }) => id)).toEqual(['files']);
    offer.results[0].open();
    service.find('zzqqx')[0].results[1].open();
    expect(enterRemote).toHaveBeenCalledExactlyOnceWith('photos');
    expect(startFileSearch).toHaveBeenCalledExactlyOnceWith('zzqqx');

    remotes.set([]);
    expect(service.find('zzqqx')).toEqual([]);
  });

  describe('a question', () => {
    const ask = (words: Record<string, string>): void => {
      for (const [key, text] of Object.entries(words)) texts[`modals.tia.ask.${key}`] = text;
    };

    it('is looked for by the words that carry its meaning', () => {
      ask({ skip: 'how do i, open, the' });
      const [group] = service.find('how do I open the photos-backup');
      expect(group.title).toBe('backup.restore.profiles.title');
      expect(group.searched).toBe('photos-backup');
      // Words that find something as they are written are left alone.
      expect(service.find('photos')[0].searched).toBeUndefined();
    });

    it('leaves out an option that only holds its small words by chance', () => {
      ask({ skip: 'how do i, start' });
      texts['modals.tia.called'] = { about: 'how do i start' };
      options.set({
        'general.hidden': {
          metadata: { label: 'Hidden files', description: 'Show what does start with a dot, i.e.' },
        },
      });
      const settings = (query: string): string[] =>
        ids(service.find(query), 'titlebar.menu.preferences');
      expect(service.find('how do i start')[0].results[0].id).toBe('command:about');
      expect(settings('how do i start')).toEqual([]);
      expect(settings('start')).not.toEqual([]);
    });

    it('is looked for without the endings of the words when they find nothing', () => {
      ask({ skip: 'nasıl açarım' });
      remotes.set([remote('Belge', 'alias')]);
      expect(ids(service.find('belgeyi nasıl açarım'), 'sidebar.remotes')).toEqual([
        'remote:Belge',
      ]);
    });

    it('goes by the word without its ending when that fits better', () => {
      // "dili" is also a part of the first name, which has nothing to do with it.
      ask({ skip: 'değiştir' });
      remotes.set([remote('kendiliğinden', 'alias'), remote('Dil', 'alias')]);
      expect(ids(service.find('dili değiştir'), 'sidebar.remotes')[0]).toBe('remote:Dil');
    });

    it('about the theme is answered by the themes', () => {
      ask({ skip: 'use the' });
      texts['titlebar.menu.dark'] = 'Dark theme';
      const [group] = service.find('use the dark theme');
      expect(group.results.map(({ id }) => id)).toEqual(['command:theme:dark']);
      group.results[0].open();
      expect(setTheme).toHaveBeenCalledExactlyOnceWith('dark');
    });

    it('about jobs is also answered when there are none', () => {
      ask({ failed: 'why', running: 'stop' });
      const answer = (query: string): string | null => service.reply(query, service.find(query));
      expect(answer('why did it end')).toBe('modals.tia.ask.noneFailed');
      expect(answer('stop everything')).toBe('modals.tia.ask.noneRunning');
      expect(answer('zzqqx')).toBeNull();
      // Something with that name is what the user looks for.
      remotes.set([remote('stop', 'alias')]);
      expect(answer('stop')).toBeNull();
    });

    it('to start something finds it by its name', () => {
      ask({ skip: 'start, my' });
      // The word also stands somewhere in the help of a setting.
      options.set({
        'general.tray': { metadata: { label: 'Tray', description: 'start my photos-backup' } },
      });
      const [group] = service.find('start my photos-backup');
      expect(group.results[0].id).toBe('profile:gdrive:sync:photos-backup');
      expect(group.named).toBe(true);
      expect(startJob).not.toHaveBeenCalled();
    });

    it('keeps what holds the very words that were typed', () => {
      ask({ skip: 'start' });
      options.set({ 'general.tray': { metadata: { label: 'Start photos-backup later' } } });
      expect(titles(service.find('start photos-backup'))[0]).toBe('titlebar.menu.preferences');
    });

    it('is answered by the other names of a command or a setting', () => {
      texts['modals.tia.called'] = { about: 'update, new version', bandwidth_limit: 'speed' };
      options.set({
        'core.bandwidth_limit': { metadata: { label: 'Bandwidth Limit' } },
        'general.look': { metadata: { label: 'Look for an update' } },
      });
      const [first, second] = service.find('update');
      expect(first.results.map(({ id }) => id)).toEqual(['command:about']);
      expect(second.results.map(({ id }) => id)).toEqual(['setting:general.look']);
      expect(service.find('limit the speed to 2 MB')[0].results[0].id).toBe(
        'setting:core.bandwidth_limit'
      );
    });

    it('finds a command by some of its words before a flag that begins like one', () => {
      texts['modals.remoteConfig.title.add'] = 'Add New Remote';
      const build = (): TiaResult => ({
        id: 'flag',
        icon: '',
        title: '',
        leaves: true,
        open: vi.fn(),
      });
      dialogGroups.mockReturnValue([
        { title: 'flags', candidates: [{ target: { title: 'Remote Control Address' }, build }] },
      ]);
      expect(service.find('add remote')[0].results[0].id).toBe('command:app.createNewRemote');
    });

    it('opens the preferences for the other word people have for them', () => {
      texts['flow.workflow.inspector.tabSettings'] = 'Settings';
      options.set({ 'general.look': { metadata: { label: 'Settings of the look' } } });
      expect(service.find('settings')[0].results[0].id).toBe('command:app.openPreferences');
    });

    it('is thanked for thanks, without looking for files', () => {
      ask({ thanks: 'thank' });
      expect(service.find('thanks')).toEqual([]);
      expect(service.reply('thanks', [])).toBe('modals.tia.ask.welcome');
    });

    it('about when lists what runs by itself, the next one first', () => {
      ask({ next: 'when does' });
      const automation = (name: string, more: object): unknown => ({
        id: `id-${name}`,
        profileName: name,
        remoteName: 'gdrive',
        automationType: 'sync',
        args: { source: 'automation' },
        status: 'enabled',
        nextRun: null,
        lastRun: null,
        ...more,
      });
      quickRuns.set([
        { id: 'id-Nightly', name: 'Nightly', remoteName: 'gdrive', operationType: 'copy' },
      ]);
      workflows.set([{ id: 'id-Flow', name: 'Flow' }]);
      automations.set([
        automation('watched', { watchEnabled: true, lastRun: '2026-12-22T10:00:00Z' }),
        automation('Paused', { status: 'disabled', nextRun: '2026-12-01T10:00:00Z' }),
        automation('Nightly', {
          args: { source: 'quickrun' },
          nextRun: '2026-12-25T10:00:00Z',
        }),
        automation('Flow', {
          args: { source: 'workflow' },
          automationType: null,
          nextRun: '2026-12-24T10:00:00Z',
        }),
        // Its Quick Run was deleted a moment ago.
        automation('gone', { args: { source: 'quickrun' } }),
      ]);
      const [group] = service.find('when does my backup run');
      expect(group.title).toBe('generalOverview.panels.automations');
      expect(group.results.map(({ title, detail }) => [title, detail])).toEqual([
        ['Flow', 'automation.card.nextRun'],
        ['Nightly', 'automation.card.nextRun'],
        ['watched', 'automation.card.onChange · automation.card.lastRun'],
        ['Paused', 'automation.status.disabled'],
      ]);
      // Only the one that is named.
      expect(service.find('when does nightly run')[0].results.map(({ title }) => title)).toEqual([
        'Nightly',
      ]);

      automations.set([]);
      expect(service.reply('when does it run', service.find('when does it run'))).toBe(
        'generalOverview.automations.noScheduled'
      );
    });

    it('about the last run lists what ended', () => {
      ask({ last: 'last backup' });
      expect(service.reply('last backup', service.find('last backup'))).toBe(
        'modals.tia.ask.noneLast'
      );
      lastRuns.mockReturnValue([
        { key: 'a', name: 'photos', times: 1, at: '', failed: true, details: vi.fn() },
      ]);
      const [group] = service.find('last backup');
      expect(group.results[0]).toMatchObject({ title: 'photos', tone: 'warn' });
    });

    it('that is answered needs nothing beside the answer', () => {
      ask({ last: 'last' });
      lastRuns.mockReturnValue([
        { key: 'a', name: 'photos', times: 1, at: '', failed: false, details: vi.fn() },
      ]);
      const found = service.find('last photos');
      expect(found.length).toBeGreaterThan(1);
      expect(titles([...service.onlyAnswers(found)])).toEqual(['generalOverview.jobs.recentJobs']);
      // A search that is no question keeps its offers.
      const search = service.find('zzqqx');
      expect(service.onlyAnswers(search)).toBe(search);
    });

    it('about space tells how full the clouds are', () => {
      ask({ space: 'space left, how full' });
      const withUsage = (name: string, diskUsage: object): unknown => {
        const entry = remote(name, 'alias') as { status: object };
        return { ...entry, status: { ...entry.status, diskUsage } };
      };
      remotes.set([
        withUsage('free', { free: 4, total: 10 }),
        withUsage('endless', { used: 6 }),
        withUsage('silent', { notSupported: true }),
        withUsage('broken', { error: true }),
        withUsage('asked', { loading: true }),
      ]);
      const [group] = service.find('how much space left');
      expect(group.results.map(({ detail }) => detail)).toEqual([
        'modals.tia.ask.free',
        'modals.tia.ask.used',
        'detailShared.diskUsage.notSupported',
        'detailShared.diskUsage.errorLoading',
        'fileBrowser.properties.checking',
      ]);
      expect(service.find('how full is endless')[0].results.map(({ title }) => title)).toEqual([
        'endless',
      ]);
    });

    describe('about a full disk', () => {
      const clouds = 'detailShared.diskUsage.title';
      const device = 'modals.wizard.places.server';
      const asking = (query: string): TiaGroup[] => {
        sentence.set(query);
        TestBed.tick();
        return service.find(query);
      };
      const settled = async (query: string): Promise<TiaGroup[]> => {
        asking(query);
        await vi.waitFor(() => expect(readDisks).toHaveBeenCalled());
        await new Promise(resolve => setTimeout(resolve));
        return asking(query);
      };

      beforeEach(() => {
        ask({
          space: 'space left, no space',
          disk: 'disk is full, no space',
          machine: 'disk, laptop',
        });
        texts['modals.tia.words.cloud'] = 'my cloud';
        const photos = remote('photos', 'alias') as { status: object };
        const diskUsage = { free: 4, total: 10 };
        remotes.set([{ ...photos, status: { ...photos.status, diskUsage } }]);
        readDisks.mockResolvedValue([{ path: '/mnt/usb', label: 'usb', free: 1, total: 9 }]);
      });

      it('tells how full the disks are, and opens one', async () => {
        const [first] = asking('my disk is full');
        expect(first.results[0].detail).toBe('fileBrowser.properties.checking');
        const [group, ...others] = await settled('my disk is full');
        expect(others.filter(({ asked }) => asked)).toEqual([]);
        expect(group.title).toBe(device);
        expect(group.results.map(({ title, detail }) => [title, detail])).toEqual([
          ['usb', 'modals.tia.ask.free'],
        ]);
        group.results[0].open();
        expect(newNautilusWindow).toHaveBeenCalledExactlyOnceWith('/', 'mnt/usb');
        expect(readDisks).toHaveBeenCalledOnce();
      });

      it('or the clouds, or both when the sentence does not say', () => {
        const about = (query: string): string[] =>
          titles(asking(query).filter(({ asked }) => asked));
        expect(about('no space')).toEqual([device, clouds]);
        expect(about('space left on my laptop')).toEqual([device]);
        expect(about('space left')).toEqual([clouds]);
        expect(about('no space in my cloud')).toEqual([clouds]);
        expect(about('the photos disk is full')).toEqual([clouds]);
      });

      it('reads nothing before it is asked', () => {
        asking('no such thing');
        asking('space left');
        expect(readDisks).not.toHaveBeenCalled();
      });

      it('names the machine of a remote rclone, and reads again when it takes over', async () => {
        await settled('my disk is full');
        readDisks.mockResolvedValue([{ path: '/', label: 'root', free: 2, total: 3 }]);
        isLocalBackend.set(false);
        activeBackend.set('NAS');
        // The disks of the other machine are gone at once.
        expect(asking('my disk is full')[0]).toMatchObject({
          name: 'NAS',
          results: [{ detail: 'fileBrowser.properties.checking' }],
        });
        await vi.waitFor(() => expect(asking('my disk is full')[0].results[0].title).toBe('root'));
        expect(titles(asking('space left on nas'))).toContain(device);
      });

      it('says so when they cannot be read, and tries again', async () => {
        readDisks.mockRejectedValue(new Error('offline'));
        const [{ results }] = await settled('my disk is full');
        expect(results[0].detail).toBe('detailShared.diskUsage.errorLoading');
        results[0].open();
        await vi.waitFor(() => expect(readDisks).toHaveBeenCalledTimes(2));
      });
    });

    it('about the logs opens those of the remote that is asked for', () => {
      ask({ logs: 'logs' });
      remoteHere.set('photos');
      const [all] = service.find('show me the logs');
      expect(all.title).toBe('home.options.viewLogs');
      // The remote the user looks at comes first.
      expect(all.results.map(({ title }) => title)).toEqual(['photos', 'gdrive']);

      const [named] = service.find('gdrive logs');
      expect(named.results.map(({ title }) => title)).toEqual(['gdrive']);
      named.results[0].open();
      expect(openLogs).toHaveBeenCalledExactlyOnceWith('gdrive');
    });

    it('about the trash lists the remotes that have one', () => {
      ask({ trash: 'empty the trash' });
      canEmptyTrash.mockImplementation(({ name }: { name: string }) => name === 'gdrive');
      const [group] = service.find('empty the trash');
      expect(group.title).toBe('home.options.emptyTrash');
      expect(group.results.map(({ title }) => title)).toEqual(['gdrive']);
      expect(emptyTrash).not.toHaveBeenCalled();
      group.results[0].open();
      expect(emptyTrash).toHaveBeenCalledExactlyOnceWith(remotes()[0]);
    });

    it('about the trash does not say there is none before it knows', () => {
      ask({ trash: 'empty the trash' });
      const reply = (): string | null =>
        service.reply('empty the trash', service.find('empty the trash'));
      features.set({ loading: true });
      expect(reply()).toBe('modals.about.checking');
      features.set({});
      expect(reply()).toBe('modals.tia.ask.noTrash');
    });

    it('is understood half typed and mistyped, and still looks for the file that was typed', () => {
      ask({ running: 'stop, unmount' });
      remotes.set([
        remote('nas', 'alias', {
          mount: { configuredProfiles: ['films'], activeProfiles: { films: 1 } },
        }),
      ]);
      for (const query of ['unmou', 'unmuont']) {
        const found = service.find(query);
        expect(found[0], query).toMatchObject({ asked: true, searched: 'unmount' });
        expect(found[0].results.map(({ title }) => title)).toEqual(['films']);
        expect(found.filter(({ offer }) => offer)).toHaveLength(1);
      }
      remotes.set([]);
      expect(service.reply('unmou', service.find('unmou'))).toBe('modals.tia.ask.noneRunning');
    });

    it('about what runs shows only the remote it names, if anything runs there', () => {
      ask({ running: 'stop, unmount' });
      const running = (name: string, profile: string): unknown =>
        remote(name, 'alias', {
          mount: { configuredProfiles: [profile], activeProfiles: { [profile]: 1 } },
        });
      remotes.set([running('gdrive', 'drive'), running('nas', 'films'), remote('idle', 'alias')]);
      quickRuns.set([{ id: 'q', name: 'Nightly', remoteName: 'nas', operationType: 'copy' }]);
      runningIds.set(new Set(['q']));
      const shown = (query: string): string[] =>
        service.find(query)[0].results.map(({ title }) => title);
      expect(shown('unmount nas')).toEqual(['films', 'Nightly']);
      expect(shown('stop')).toEqual(['drive', 'films', 'Nightly']);
      expect(shown('unmount idle')).toEqual(['drive', 'films', 'Nightly']);
    });

    it('about changing a remote opens its connection, when one is named', () => {
      ask({ edit: 'edit, sign in again' });
      const open = vi.fn();
      connectionPage.mockReturnValue({ id: 'page', title: 'Connection', open, actions: [] });
      const [group] = service.find('sign in again to gdrive');
      expect(group).toMatchObject({ title: 'dashboard.generalDetail.remoteConfiguration' });
      group.results[0].open();
      expect(open).toHaveBeenCalledOnce();
      expect(titles(service.find('edit my workflow'))).not.toContain(group.title);

      // A remote from the environment has no page.
      connectionPage.mockReturnValue(null);
      expect(titles(service.find('edit gdrive'))).not.toContain(group.title);
    });

    it('about how something is done is answered by the tip about it, while there is one', () => {
      const link = {
        id: 'link',
        text: 'modals.tia.tips.link',
        icon: 'folder-open',
        action: 'open',
      };
      texts['modals.tia.called'] = { 'tip:link': 'share a link' };
      expect(ids(service.find('share a link'), 'modals.tia.tips.label')).toEqual([]);
      tips.set([link, { id: 'crypt' }]);
      only('how can I share a link to a file', 'tip:link').open();
      expect(followTip).toHaveBeenCalledExactlyOnceWith(link);
      expect(service.find('share a link').filter(({ asked }) => asked)).toEqual([]);
    });

    it('about how long it takes is answered by how far the job is', () => {
      ask({ running: 'how long' });
      remotes.set([
        remote('gdrive', 'drive', {
          sync: { configuredProfiles: ['photos'], activeProfiles: { photos: 7 } },
        }),
      ]);
      const [group] = service.find('how long will it take');
      const progress = (stats: object, status = 'Running'): string | undefined => {
        job.set({ status, stats });
        return group.results[0].progress?.();
      };
      expect(progress({ bytes: 2, totalBytes: 8, eta: 30 })).toBe(
        '2 B / 8 B · fileBrowser.operations.timeLeft'
      );
      expect(progress({ bytes: 2, totalBytes: 8, eta: 0 })).toBe('2 B / 8 B');
      // Nothing is known at its beginning, and the last job of a mount or a share is an old one.
      expect(progress({ bytes: 0, totalBytes: 0, eta: 0 })).toBe('');
      expect(progress({ bytes: 8, totalBytes: 8, eta: 0 }, 'Completed')).toBe('');

      remotes.set([remote('gdrive', 'drive', { sync: { configuredProfiles: ['photos'] } })]);
      expect(only('photos', 'profile:gdrive:sync:photos').progress).toBeUndefined();
    });

    it('about a job by its name tells how its last run went', () => {
      ask({ failed: 'why, fail, status', running: 'stop' });
      const [holiday, ...others] = service.find('why did photos-backup fail');
      expect(others.filter(({ offer }) => !offer)).toEqual([]);
      expect(holiday).toMatchObject({ title: 'backup.restore.profiles.title', asked: true });
      const [result] = holiday.results;
      expect(result.id).toBe('profile:gdrive:sync:photos-backup');
      expect(result.progress?.()).toBe('modals.tia.ask.noneLast');
      job.set({ status: 'Failed', start_time: '', end_time: 'noon' });
      expect(result.progress?.()).toBe('fileBrowser.operations.failed · at noon');
      job.set({ status: 'Running', stats: { bytes: 1, totalBytes: 4, eta: 0 } });
      expect(result.progress?.()).toBe('1 B / 4 B');

      // What went wrong is told by the list of what failed.
      problems.set([{ id: 'p1', name: 'gdrive · photos-backup' } as TiaProblem]);
      const failed = service.find('why did photos-backup fail').filter(({ asked }) => asked);
      expect(titles(failed)).toEqual(['modals.tia.problems.title']);

      quickRuns.set([{ id: 'q1', name: 'Movies', operationType: 'mount', remoteName: 'gdrive' }]);
      job.set(null);
      const [movies] = service.find('stop movies');
      expect(movies.results[0].id).toBe('quickRun:q1');
      // A mount runs until it is stopped, so there is no last run to tell about.
      expect(movies.results[0].progress?.()).toBe('');
      problems.set([]);
      expect(service.find('status').filter(({ asked }) => asked)).toEqual([]);
    });

    it('to restart the engine leads to its button, where the app can', () => {
      texts['modals.tia.called'] = { restartEngine: 'restart rclone' };
      only('restart rclone', 'command:restartEngine').open();
      expect(runCommand).toHaveBeenCalledExactlyOnceWith('app.openRcConsole');
      expect(showGuide).toHaveBeenCalledExactlyOnceWith({
        target: '[data-tia="restart-engine"]',
        text: 'modals.rcConsole.engine.restartHint',
      });

      canRestartEngine.set(false);
      expect(ids(service.find('restart rclone'), 'modals.tia.commands')).toEqual([]);
    });

    it('that is an rclone command opens the Quick Run editor with it', () => {
      const [group, ...others] = service.find(' sudo rclone copy /home gdrive:x --dry-run ');
      expect(others).toEqual([]);
      expect(group.named).toBe(true);
      group.results[0].open();
      expect(openQuickRunEditor).toHaveBeenCalledExactlyOnceWith({
        cliCommand: 'sudo rclone copy /home gdrive:x --dry-run',
        initialOpType: 'copy',
        initialRemoteName: 'gdrive',
      });
      for (const search of ['rclone copy', 'rclone photos', 'copy /home gdrive:x', 'rclone']) {
        const found = service.find(search).flatMap(({ results }) => results);
        expect(found.map(({ id }) => id)).not.toContain('pastedCommand');
      }
    });

    it('offers to look for the name of the file only', () => {
      ask({ skip: 'where is, my' });
      const [offer, ...others] = service.find('where is my zzqqx.pdf');
      expect(others).toEqual([]);
      offer.results[0].open();
      service.find('where is my zzqqx.pdf')[0].results[0].open();
      expect(startFileSearch).toHaveBeenCalledExactlyOnceWith('zzqqx.pdf');
    });

    it('for a file is looked for in the remote it names', () => {
      ask({ find: 'find', skip: 'my' });
      const group = service.find('find my zzqqx.pdf in photos').at(-1);
      expect(group?.results).toHaveLength(1);
      group?.results[0].open();
      expect(enterRemote).toHaveBeenCalledExactlyOnceWith('photos');
      expect(startFileSearch).toHaveBeenCalledExactlyOnceWith('zzqqx.pdf');
    });

    it('about what failed or runs is answered by that, if there is any', () => {
      ask({ failed: 'why', running: 'stop' });
      const failed = 'modals.tia.problems.title';
      expect(titles(service.find('why did it end'))).not.toContain(failed);
      problems.set([{ id: 'p', title: 'photos-backup' } as unknown as TiaProblem]);
      expect(titles(service.find('why did it end'))[0]).toBe(failed);
      expect(titles(service.find('did it end'))).not.toContain(failed);

      quickRuns.set([{ id: 'q', name: 'Movies', operationType: 'copy', remoteName: 'gdrive' }]);
      runningIds.set(new Set(['q']));
      expect(titles(service.find('stop everything'))[0]).toBe('fileBrowser.operations.running');
    });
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
      docs.actions?.[0].run();
      expect(newNautilusWindow).toHaveBeenLastCalledWith('gdrive', null);
    });

    it('offers a link only on a remote that can make one', () => {
      expect(found()[0].actions?.map(action => action.icon)).toEqual(['folder-open', 'download']);
      features.set({ PublicLink: true });
      const actions = found()[0].actions ?? [];
      expect(copyPublicLink).not.toHaveBeenCalled();
      actions[2].run();
      expect(copyPublicLink).toHaveBeenCalledExactlyOnceWith('gdrive:', 'docs/a.txt');
    });

    it('leaves a failed download to the service, which reports it', async () => {
      download.mockRejectedValue(new Error('refused'));
      await expect(found()[0].actions?.[1].run()).resolves.toBeUndefined();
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
    expect(group.results[0].actions?.[0]).toMatchObject({ label: 'problem.fix', leaves: true });
    group.results[0].actions?.[0].run();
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
    group.results[0].actions?.[0].run();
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

  it('counts a cloud that cannot be reached as something that is wrong', () => {
    const [gdrive, ...others] = remotes() as { status: object }[];
    const status = { ...gdrive.status, diskUsage: { error: true, errorMessage: 'no route' } };
    remotes.set([{ ...gdrive, status }, ...others]);
    problems.set([]);
    texts = { 'modals.tia.ask.failed': 'why' };
    const [found] = service.find('why does it not work');
    expect(found.results).toMatchObject([{ id: 'unreachable:gdrive', detail: 'no route' }]);
    found.results[0].open();
    expect(openRemoteConfig).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ remoteName: 'gdrive', editTarget: 'remote' })
    );
  });

  describe('an option for a remote', () => {
    const option = (id: string, title: string): object => ({
      target: { title },
      build: (): TiaResult => ({ id, icon: 'tune', title, leaves: true, open: vi.fn() }),
    });

    it('is listed by what it counts for, the widest first', () => {
      flagsByText.mockReturnValue([option('all', 'Speed limit')]);
      connectionOptionsOf.mockReturnValue([
        option('remote', 'Speed of the connection'),
        { ...option('weak', 'Permissions'), target: { title: 'Permissions', others: ['speed'] } },
      ]);
      profileOptionsOf.mockReturnValue([option('profile', 'Speed of a copy')]);
      const groups = service.find('gdrive speed');
      expect(
        groups.slice(0, 3).map(({ title, results }) => [title, ...results.map(({ id }) => id)])
      ).toEqual([
        ['modals.tia.scopes.all', 'all'],
        ['modals.tia.scopes.remote', 'remote'],
        ['modals.tia.scopes.profile', 'profile'],
      ]);
      expect(connectionOptionsOf).toHaveBeenLastCalledWith(
        expect.objectContaining({ name: 'gdrive' })
      );
    });

    it('is not told apart without a remote, or when it has none of its own', () => {
      flagsByText.mockReturnValue([option('all', 'Speed limit')]);
      const isScoped = (query: string): boolean =>
        service.find(query).some(({ title }) => title.startsWith('modals.tia.scopes'));
      expect(isScoped('speed')).toBe(false);
      expect(isScoped('gdrive speed')).toBe(false);
      expect(isScoped('gdrive')).toBe(false);
    });
  });

  describe('a wish in the words of the user', () => {
    beforeEach(() => {
      texts = {
        'modals.tia.wishes.access': 'app, like a drive, open files',
        'modals.tia.wishes.backup': 'backup, back up, safe copy',
        'modals.tia.wishes.chain': 'one after, then, in a row',
      };
      providers.set([
        { name: 'drive', description: 'Google Drive' },
        { name: 'dropbox', description: 'Dropbox' },
      ]);
    });

    it('finds what the wizard calls it', () => {
      only('devices.description', 'goal:devices').open();
      expect(setup.set).toHaveBeenCalledExactlyOnceWith({
        goal: 'devices',
        remoteName: undefined,
      });
      // Its own words are marked in it, those of a wish are not.
      expect(only('devices.description', 'goal:devices').wish).toBe(false);
      expect(only('back up', 'goal:backup').wish).toBe(true);
    });

    it('reads what is wanted and the cloud it is for', () => {
      const [wizard] = service.find('something like the Google Drive app');
      expect(wizard.title).toBe('modals.wizard.title');
      expect(wizard.results.map(({ id }) => id)).toEqual(['goal:access']);
      wizard.results[0].open();
      expect(setup.set).toHaveBeenCalledExactlyOnceWith({ goal: 'access', remoteName: 'gdrive' });
    });

    it('puts the goal with more words for it first', () => {
      const [wizard] = service.find('back up my photos and then make a safe copy');
      expect(wizard.results.map(({ id }) => id)).toEqual(['goal:backup', 'goal:chain']);
    });

    it('is about the remote on the screen when it names none', () => {
      remoteHere.set('photos');
      only('back up', 'goal:backup').open();
      expect(setup.set).toHaveBeenLastCalledWith({ goal: 'backup', remoteName: 'photos' });
      only('back up gdrive', 'goal:backup').open();
      expect(setup.set).toHaveBeenLastCalledWith({ goal: 'backup', remoteName: 'gdrive' });
    });

    it('adds a cloud that is not there first, and goes on with the wish', () => {
      const [wizard] = service.find('open files from Dropbox like a drive');
      expect(wizard.results.map(({ id }) => id)).toEqual(['goal:add', 'goal:access']);
      wizard.results[0].open();
      expect(openRemoteConfig).toHaveBeenCalledExactlyOnceWith({
        remoteType: 'dropbox',
        wizardResume: { goal: 'access' },
      });
    });

    it('lists below a plan what else can be meant, without the goal of the plan', () => {
      const groups = service.find('back up my photos and then make a safe copy');
      expect(titles(service.besidePlan(groups, ['backup']))).toEqual(['modals.tia.plan.meant']);
      expect(ids(service.besidePlan(groups, ['backup']), 'modals.tia.plan.meant')).toEqual([
        'goal:chain',
      ]);
      expect(titles(service.besidePlan(groups, ['backup', 'backup']))).toEqual([]);
    });

    it('can list everything the wizard does', () => {
      const { results, total } = service.allGoals();
      expect(results).toHaveLength(total);
      results[0].open();
      expect(setup.set).toHaveBeenCalledExactlyOnceWith({
        goal: 'access',
        remoteName: undefined,
      });
    });

    it('begins with a remote when there is none', () => {
      remotes.set([]);
      expect(ids(service.find('back up'), 'modals.wizard.title')).toEqual(['goal:add']);
      expect(service.find('devices.description')).toEqual([]);
    });
  });

  it('puts a sentence to try into the box', () => {
    expect(titles(service.suggestions())).not.toContain('modals.tia.plan.examples.title');
    examples.set(['back up my photos']);
    // Below everything else.
    const last = service.suggestions().at(-1);
    expect(last?.title).toBe('modals.tia.plan.examples.title');
    const [example] = last?.results ?? [];
    example.open();
    expect(example.leaves).toBe(false);
    expect(sentence()).toBe('back up my photos');
  });

  it('knows whether something has the name that was typed', () => {
    const named = (query: string): boolean => service.find(query).some(group => group.named);
    expect(named('photos')).toBe(true);
    expect(named('sync')).toBe(false);
  });

  it('shows a setup as the Quick Run or the profile it is, until it is gone', () => {
    const setup = { name: 'photos-backup', remoteName: 'gdrive', operationType: 'sync' };
    expect(
      TestBed.inject(TiaResultsService).setupResult({ ...setup, kind: 'profile' } as ExistingSetup)
        ?.id
    ).toBe('profile:gdrive:sync:photos-backup');
    expect(
      TestBed.inject(TiaResultsService).setupResult({
        ...setup,
        kind: 'profile',
        remoteName: 'x',
      } as ExistingSetup)
    ).toBeNull();
    expect(
      TestBed.inject(TiaResultsService).setupResult({
        ...setup,
        kind: 'quick_run',
        id: 'q',
      } as ExistingSetup)
    ).toBeNull();
  });

  it('puts what the dialogs hold among the rest, by how well it answers', () => {
    const target: CandidateGroup = {
      title: 'alerts.title',
      candidates: [
        { target: { names: ['photos'] }, build: () => only('gdrive', 'remote:gdrive') },
        { target: { names: ['zzz'] }, build: () => only('gdrive', 'remote:gdrive') },
      ],
    };
    dialogGroups.mockImplementation((query: string) => (query === 'photos' ? [target] : []));
    const found = service.find('photos').find(({ title }) => title === 'alerts.title');
    expect(found?.total).toBe(1);
  });

  it('puts a recipe after what the wizard does for the same words', () => {
    const recipe = only('gdrive', 'remote:gdrive');
    const recipes: CandidateGroup = {
      title: 'flow.workflow.toolbar.presets',
      candidates: [{ target: { title: 'backup' }, build: () => recipe }],
    };
    dialogGroups.mockImplementation(() => [recipes]);
    const order = service.find('backup').map(({ title }) => title);
    expect(order).toContain(recipes.title);
    expect(order.indexOf('modals.wizard.title')).toBeGreaterThanOrEqual(0);
    expect(order.indexOf('modals.wizard.title')).toBeLessThan(order.indexOf(recipes.title));
  });

  it('takes "moun" for a wish before a word in the name of a command', () => {
    texts = {
      'modals.tia.wishes.access': 'mount',
      'shortcuts.actions.forceCheck': 'Force Check Mounts',
    };
    remotes.set([remote('gdrive', 'drive')]);
    for (const query of ['moun', 'mount']) {
      const order = service.find(query).map(({ title }) => title);
      expect(order[0], query).toBe('modals.wizard.title');
      expect(order, query).toContain('modals.tia.commands');
    }
  });

  it('says nothing about a trash before there is a cloud', () => {
    texts = { 'modals.tia.ask.trash': 'free up' };
    remotes.set([]);
    expect(service.reply('free up space', service.find('free up space'))).toBeNull();
  });

  describe('where the user is', () => {
    const begin = (): string[] => ids(service.suggestions(), 'modals.rcConsole.suggestions');

    it('never offers the workspace that is open', () => {
      expect(begin()).toContain('command:app.toggleFileBrowser');
      activeWorkspace.set('nautilus');
      expect(begin()).toContain('command:mainMenu');
      expect(begin()).not.toContain('command:app.toggleFileBrowser');
      expect(ids(service.find('titlebar.menu.fileBrowser'), 'modals.tia.commands')).toEqual([]);
      activeWorkspace.set('flow');
      expect(begin()).toEqual([
        'command:newWorkflow',
        'command:newQuickRun',
        'command:wizard',
        'command:mainMenu',
        'command:app.toggleFileBrowser',
      ]);
    });

    it('offers to show the workspace around when there is something to show', () => {
      activeWorkspace.set('nautilus');
      expect(begin()).not.toContain('command:tour');
      tourPlace.set('nautilus');
      expect(begin()[0]).toBe('command:tour');
      void only('modals.tia.guide.show', 'command:tour').open();
      expect(tour).toHaveBeenCalledExactlyOnceWith('nautilus');
    });

    it('goes to the workspace, whatever is open', () => {
      only('titlebar.menu.fileBrowser', 'command:app.toggleFileBrowser').open();
      expect(openWorkspace).toHaveBeenCalledExactlyOnceWith('nautilus');
    });

    it('makes a new workflow in the builder', async () => {
      await only('flow.workflow.toolbar.newWorkflow', 'command:newWorkflow').open();
      expect(openBuilder).toHaveBeenCalledBefore(createAndOpenWorkflow);
    });

    it('begins with the remote on the screen, and lists the others below', () => {
      const connection = { ...only('gdrive', 'remote:gdrive'), id: 'page:gdrive:remote' };
      connectionPage.mockReturnValue(connection);
      remoteHere.set('gdrive');
      expect(begin().slice(0, 2)).toEqual(['enter:gdrive', 'page:gdrive:remote']);
      expect(ids(service.suggestions(), 'sidebar.remotes')).toEqual(['remote:photos']);
      expect(ids(service.find('zzqqx'), 'nautilus.titles.files')[0]).toBe('files:gdrive');
      remoteHere.set('photos');
      expect(ids(service.find('zzqqx'), 'nautilus.titles.files')[0]).toBe('files:photos');
    });

    it('does not offer to browse the remote that the file browser shows', () => {
      const icons = (): string[] =>
        (only('gdrive', 'remote:gdrive').actions ?? []).map(({ icon }) => icon);
      expect(icons()).toEqual(['folder-open', 'search']);
      shownRemote.set('gdrive');
      expect(icons()).toEqual(['search']);
    });
  });

  it('opens a remote, and its files with the button beside it', () => {
    const result = only('gdrive', 'remote:gdrive');
    result.open();
    expect(navigateToRemote).toHaveBeenCalledExactlyOnceWith('gdrive');
    result.actions?.[0].run();
    expect(newNautilusWindow).toHaveBeenCalledExactlyOnceWith('gdrive', null);
    expect(result.actions?.[0].leaves).toBe(true);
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
      expect(profile().actions?.[0].icon).toBe('play');
      profile().actions?.[0].run();
      expect(startJob).toHaveBeenCalledExactlyOnceWith('gdrive', 'sync', 'photos-backup');

      remotes.set([
        remote('gdrive', 'drive', {
          sync: { configuredProfiles: ['photos-backup'], activeProfiles: { 'photos-backup': 7 } },
        }),
      ]);
      expect(profile().actions?.[0].tone).toBe('warn');
      profile().actions?.[0].run();
      expect(stopJob).toHaveBeenCalledExactlyOnceWith('gdrive', 'sync', undefined, 'photos-backup');
    });

    it('is busy only while this profile starts or stops', () => {
      actionInProgress.set({ gdrive: [{ operationType: 'sync', profileName: 'other' }] });
      expect(profile().actions?.[0].busy).toBe(false);
      actionInProgress.set({ gdrive: [{ operationType: 'sync', profileName: 'photos-backup' }] });
      expect(profile().actions?.[0].busy).toBe(true);
    });

    it('does not throw when the start fails', async () => {
      const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
      startJob.mockRejectedValue(new Error('refused'));
      await expect(profile().actions?.[0].run()).resolves.toBeUndefined();
      log.mockRestore();
    });
  });

  it('offers no start button for a Quick Run whose remote is gone', () => {
    quickRuns.set([{ id: 'q1', name: 'Nightly', remoteName: 'old', operationType: 'copy' }]);
    quickRunStart.mockResolvedValue(undefined);
    expect(only('Nightly', 'quickRun:q1').actions).toHaveLength(1);
    isRemoteMissing.mockReturnValue(true);
    const result = only('Nightly', 'quickRun:q1');
    expect(result.actions).toBeUndefined();
    result.open();
    expect(navigateToQuickRun).toHaveBeenCalledExactlyOnceWith('q1');
  });

  it('runs a workflow with its button, and stops it while it runs', () => {
    const workflow = { id: 'w1', name: 'Weekly', description: '' };
    workflows.set([workflow]);
    executeWorkflow.mockResolvedValue(undefined);
    stopWorkflow.mockResolvedValue(undefined);
    only('Weekly', 'workflow:w1').actions?.[0].run();
    expect(executeWorkflow).toHaveBeenCalledExactlyOnceWith(workflow);
    isRunning.mockReturnValue(true);
    only('Weekly', 'workflow:w1').actions?.[0].run();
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
