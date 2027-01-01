import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { TranslateService } from '@ngx-translate/core';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { OPERATION_REGISTRY } from '@app/types';
import { RemoteFacadeService } from '../facade/remote-facade.service';
import { QuickRunService } from '../flow/quick-run.service';
import { WorkflowEngineService } from '../flow/workflow-engine.service';
import { WorkflowStorageService } from '../flow/workflow-storage.service';
import { AndroidPermissionsService } from '../infrastructure/platform/android-permissions.service';
import { SystemHealthService } from '../infrastructure/maintenance/system-health.service';
import { BackendService } from '../infrastructure/system/backend.service';
import { AutomationService } from '../operations/automation.service';
import {
  JobManagementService,
  profileKey,
  RefusedStart,
} from '../operations/job-management.service';
import { AppSettingsService, MascotTalk } from '../settings/app-settings.service';
import { ModalService } from './modal.service';
import { NavigationDispatcherService } from './navigation-dispatcher.service';
import { LocalStorageService } from './state/local-storage.service';
import { UiStateService } from './state/ui-state.service';
import { TiaGuideService } from './tia-guide.service';
import { TiaProblem, TiaProblemsService } from './tia-problems.service';

const diskUsage = signal<{ errorMessage?: string }>({});
type Profiles = Record<string, { configuredProfiles?: string[]; activeProfiles?: object }>;
const remote = (name: string, profiles: Profiles = {}): unknown => ({
  name,
  type: 'drive',
  status: {
    diskUsage: diskUsage(),
    ...Object.fromEntries(OPERATION_REGISTRY.map(({ key }) => [key, profiles[key] ?? {}])),
  },
});
const at = (minute: number): string => new Date(Date.UTC(2026, 11, 23, 10, minute)).toISOString();
const localized = (key: string, params: object): string => JSON.stringify({ key, params });

const SIGN_IN = 'backendErrors.remote.authExpired';
const NETWORK = 'backendErrors.remote.networkError';

describe('TiaProblemsService', () => {
  const jobs = signal<unknown[]>([]);
  const refusedStarts = signal<ReadonlyMap<string, RefusedStart>>(new Map());
  const automations = signal<unknown[]>([]);
  const remotes = signal<unknown[]>([]);
  const quickRuns = signal<unknown[]>([]);
  const runningIds = signal<ReadonlySet<string>>(new Set());
  const workflows = signal<unknown[]>([]);
  const runs = signal<Record<string, unknown>>({});
  const activeBackend = signal('Local');

  const allFilesAccessGranted = signal(true);
  const requestAllFilesAccess = vi.fn();
  const openJobDetail = vi.fn();
  const openRemoteConfig = vi.fn();
  const signInAgain = vi.fn();
  /** As in the facade: only a remote that is set up here. */
  const remoteToSignIn = (error?: string | null): string | null => {
    const name = error?.includes(SIGN_IN) && /"remote":"(\w+)"/.exec(error)?.[1];
    return name && remotes().some(r => (r as { name: string }).name === name) ? name : null;
  };
  const selectedRemoteName = signal<string | null>(null);
  const selectedMainView = signal('main_menu');
  const currentTab = signal('general');
  const startJob = vi.fn();
  const runAutomation = vi.fn();
  const startQuickRun = vi.fn();
  const openEditor = vi.fn();
  const executeWorkflow = vi.fn();
  const navigateToAutomation = vi.fn();
  const navigateToWorkflow = vi.fn();
  const navigateToRemote = vi.fn();
  const navigateToQuickRun = vi.fn();
  const mascotTalk = signal<MascotTalk>('all');
  let stored: Map<string, unknown>;
  let service: TiaProblemsService;

  /** A new page: the service starts again from what is stored. */
  const canInstallFor = vi.fn();
  const showRepairSheet = vi.fn();
  const start = (): void => {
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      providers: [
        {
          provide: TranslateService,
          useValue: {
            instant: (key: string, params?: { time?: string }): string =>
              `t:${key}${params?.time ? ` ${params.time}` : ''}`,
            getCurrentLang: (): string => 'en-US',
          },
        },
        { provide: BackendService, useValue: { activeBackend } },
        { provide: JobManagementService, useValue: { jobs, refusedStarts } },
        { provide: AutomationService, useValue: { automations, runAutomation } },
        {
          provide: RemoteFacadeService,
          useValue: { orderedRemotes: remotes, startJob, remoteToSignIn, signInAgain },
        },
        { provide: UiStateService, useValue: { selectedRemoteName, selectedMainView, currentTab } },
        {
          provide: QuickRunService,
          useValue: { quickRuns, runningIds, start: startQuickRun, openEditor },
        },
        { provide: WorkflowStorageService, useValue: { workflows } },
        {
          provide: WorkflowEngineService,
          useValue: { runView: (id: string): unknown => runs()[id], executeWorkflow },
        },
        {
          provide: AndroidPermissionsService,
          useValue: { allFilesAccessGranted, requestAllFilesAccess },
        },
        { provide: ModalService, useValue: { openJobDetail, openRemoteConfig } },
        { provide: AppSettingsService, useValue: { mascotTalk } },
        { provide: SystemHealthService, useValue: { canInstallFor, showRepairSheet } },
        {
          provide: NavigationDispatcherService,
          useValue: {
            navigateToAutomation,
            navigateToWorkflow,
            navigateToRemote,
            navigateToQuickRun,
          },
        },
        {
          provide: LocalStorageService,
          useValue: {
            get: (key: string, fallback: unknown): unknown => stored.get(key) ?? fallback,
            set: (key: string, value: unknown): unknown => stored.set(key, value),
          },
        },
      ],
    });
    service = TestBed.inject(TiaProblemsService);
    TestBed.tick();
  };
  const job = (minute: number, status: string, error?: string, more: object = {}): unknown => ({
    jobid: minute,
    backend_name: 'Local',
    remote_name: 'gdrive',
    job_type: 'sync',
    starter: { kind: 'profile', name: 'photos' },
    start_time: at(minute),
    status,
    error,
    ...more,
  });
  const automation = (minute: number, status: string, more: object = {}): unknown => ({
    id: 'auto',
    automationType: 'mount',
    remoteName: 'gdrive',
    profileName: 'drive',
    backendName: 'Local',
    status,
    lastRun: at(minute),
    lastError: NETWORK,
    args: { source: 'dashboard' },
    ...more,
  });
  const show = (...list: unknown[]): void => {
    jobs.set(list);
    TestBed.tick();
  };
  const current = (): TiaProblem => {
    const problem = service.current();
    if (!problem) throw new Error('nothing to tell');
    return problem;
  };
  const names = (): string[] => service.problems().map(({ name }) => name);

  beforeEach(() => {
    vi.resetAllMocks();
    mascotTalk.set('all');
    stored = new Map();
    remotes.set([
      remote('gdrive', {
        sync: { configuredProfiles: ['photos', 'Default'] },
        mount: { configuredProfiles: ['drive'] },
      }),
      remote('dropbox'),
    ]);
    jobs.set([]);
    refusedStarts.set(new Map());
    automations.set([]);
    quickRuns.set([]);
    runningIds.set(new Set());
    workflows.set([]);
    runs.set({});
    activeBackend.set('Local');
    selectedRemoteName.set(null);
    selectedMainView.set('main_menu');
    currentTab.set('general');
    diskUsage.set({});
    allFilesAccessGranted.set(true);
    start();
  });

  it('has nothing to tell while the last run of everything worked', () => {
    show(job(2, 'Completed'), job(1, 'Failed', NETWORK));
    expect(service.problems()).toEqual([]);
    expect(service.current()).toBeNull();
  });

  it('tells what failed and why, with a button to run it again', async () => {
    show(job(1, 'Failed', NETWORK));
    expect(current()).toMatchObject({
      name: 'gdrive · photos',
      text: 'modals.tia.problems.failed',
      reason: `t:${NETWORK}`,
      action: 'common.retry',
      leaves: false,
    });
    startJob.mockRejectedValue(new Error('offline'));
    const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    service.follow(current());
    await vi.waitFor(() => expect(logged).toHaveBeenCalledOnce());
    expect(startJob).toHaveBeenCalledExactlyOnceWith('gdrive', 'sync', 'photos');
    current().details();
    expect(openJobDetail).toHaveBeenCalledExactlyOnceWith(jobs()[0]);
  });

  it('keeps a problem to its panel when Tia is to say nothing', () => {
    show(job(1, 'Failed', NETWORK));
    mascotTalk.set('problems');
    expect(service.current()).not.toBeNull();
    mascotTalk.set('nothing');
    expect(service.current()).toBeNull();
    expect(names()).toEqual(['gdrive · photos']);
  });

  it('asks for the access to files, and to run again once it is there', () => {
    allFilesAccessGranted.set(false);
    show(job(1, 'Failed', localized('backendErrors.file.noStorageAccess', { path: '/sdcard' })));
    expect(current()).toMatchObject({ action: 'banners.storage.allow', leaves: true });
    service.follow(current());
    expect(requestAllFilesAccess).toHaveBeenCalledOnce();

    // Also when it was given somewhere else.
    start();
    allFilesAccessGranted.set(true);
    expect(current()).toMatchObject({
      text: 'modals.tia.problems.tryAgain',
      action: 'common.retry',
    });
  });

  it('leaves words the app does not have to the details', () => {
    show(job(1, 'Failed', 'googleapi: Error 418: file.name is a teapot'));
    expect(current().reason).toBeUndefined();
    show(job(1, 'Failed'));
    expect(current().reason).toBeUndefined();
  });

  it('names the operation when the profile has only the default name', () => {
    show(job(1, 'Failed', NETWORK, { starter: { kind: 'profile', name: 'Default' } }));
    expect(current().name).toBe('gdrive · t:notification.jobTypes.sync');
  });

  it('leads to the sign-in of the remote the error names, then offers to run it again', () => {
    show(job(1, 'Failed', localized(SIGN_IN, { remote: 'dropbox' })));
    expect(current()).toMatchObject({
      text: 'modals.tia.problems.signIn',
      params: { remote: 'dropbox', name: 'gdrive · photos' },
      action: 'modals.tia.problems.signInAgain',
      leaves: true,
    });
    expect(current().reason).toBeUndefined();
    service.follow(current());
    expect(signInAgain).toHaveBeenCalledExactlyOnceWith('dropbox');
    expect(current()).toMatchObject({
      text: 'modals.tia.problems.tryAgain',
      action: 'common.retry',
    });
    // The sign-in did not help: the next run failed the same way.
    show(
      job(2, 'Failed', localized(SIGN_IN, { remote: 'dropbox' })),
      job(1, 'Failed', localized(SIGN_IN, { remote: 'dropbox' }))
    );
    expect(current().text).toBe('modals.tia.problems.signIn');
  });

  it('tells of one sign-in for all that waits for it', () => {
    const error = localized(SIGN_IN, { remote: 'dropbox' });
    const other = { starter: { kind: 'profile', name: 'Default' } };
    show(job(3, 'Failed', error), job(2, 'Failed', error, other));
    expect(service.problems()).toHaveLength(1);
    expect(current().name).toContain('gdrive · photos, gdrive · ');
    // The sign-in was for both, so both can run again.
    service.follow(current());
    expect(service.problems().map(({ text }) => text)).toEqual([
      'modals.tia.problems.tryAgain',
      'modals.tia.problems.tryAgain',
    ]);
  });

  it('keeps failures with another cause apart, and closes a shared one as a whole', () => {
    const error = localized(SIGN_IN, { remote: 'dropbox' });
    const other = { starter: { kind: 'profile', name: 'Default' } };
    show(job(3, 'Failed', error), job(2, 'Failed', NETWORK, other));
    expect(service.problems()).toHaveLength(2);
    show(job(3, 'Failed', error), job(2, 'Failed', error, other));
    service.dismiss();
    expect(service.current()).toBeNull();
  });

  describe('while the page of the remote is open', () => {
    beforeEach(() => selectedRemoteName.set('gdrive'));

    it('does not repeat a failure that the page lists', () => {
      show(job(1, 'Failed', NETWORK));
      expect(service.current()).toBeNull();
      expect(names()).toEqual(['gdrive · photos']);
      currentTab.set('sync');
      expect(current().name).toBe('gdrive · photos');
      selectedMainView.set('flow');
      expect(service.current()).toBeNull();
      selectedRemoteName.set('dropbox');
      expect(current().name).toBe('gdrive · photos');
    });

    it('tells what the page does not say: where to fix it, or a start that was refused', () => {
      show(job(1, 'Failed', 'backendErrors.mount.directoryNotEmpty'));
      expect(current().action).toBe('detailShared.settings.edit');
      show();
      refusedStarts.set(
        new Map([[profileKey('gdrive', 'sync', 'photos'), { at: at(2), error: NETWORK }]])
      );
      expect(current().reason).toBe(`t:${NETWORK}`);
    });

    it('leaves the sign-in to Disk Usage once that offers the same one', () => {
      const error = localized(SIGN_IN, { remote: 'gdrive' });
      show(job(1, 'Failed', error));
      expect(current().text).toBe('modals.tia.problems.signIn');
      diskUsage.set({ errorMessage: error });
      remotes.set([remote('gdrive', { sync: { configuredProfiles: ['photos'] } })]);
      expect(service.current()).toBeNull();
    });
  });

  it('opens the settings of the own remote when the error names no known one', () => {
    for (const error of [SIGN_IN, localized(SIGN_IN, { remote: 'gone' })]) {
      openRemoteConfig.mockClear();
      show(job(1, 'Failed', error));
      expect(current()).toMatchObject({ reason: `t:${SIGN_IN}`, text: expect.any(String) });
      void current().open();
      expect(openRemoteConfig).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({ remoteName: 'gdrive', editTarget: 'remote' })
      );
    }
  });

  it.each([
    ['backendErrors.operations.overlappingRemotes', true],
    ['backendErrors.remote.notFound', true],
    ['backendErrors.mount.directoryNotEmpty', true],
    ['backendErrors.mount.fuseMissing', false],
    ['backendErrors.mount.deviceBusy', false],
    ['backendErrors.file.diskFull', false],
  ])('%s is fixed in the settings: %s', (error, inSettings) => {
    show(job(1, 'Failed', error));
    expect(current().action).toBe(inSettings ? 'detailShared.settings.edit' : 'common.retry');
    if (!inSettings) return;
    void current().open();
    expect(openRemoteConfig).toHaveBeenCalledExactlyOnceWith({
      remoteName: 'gdrive',
      remoteType: 'drive',
      editTarget: 'sync',
      targetProfile: 'photos',
    });
  });

  it('offers to install what a mount needs, where the app can', () => {
    canInstallFor.mockReturnValue(true);
    show(job(1, 'Failed', 'backendErrors.mount.macfuseMissing'));
    expect(current().action).toBe('modals.wizard.review.mountPlugin.install');
    service.follow(current());
    expect(showRepairSheet).toHaveBeenCalledExactlyOnceWith({ type: 'mount_plugin' });
    // Once it was opened, what is left is to try again.
    expect(current().action).toBe('common.retry');
    canInstallFor.mockReset();
  });

  it.each([
    [localized('backendErrors.file.notFound', { path: '/gone' }), '[data-tia="source"]', '/gone'],
    ['backendErrors.operations.overlappingRemotes', '[data-tia="dest"]'],
    ['backendErrors.mount.directoryNotEmpty', '[data-tia="dest"]'],
    ['backendErrors.operations.backupDirOverlaps', '[data-option="backup_dir"]'],
    ['backendErrors.operations.bisyncAborted', '[data-option="resync"]'],
    ['backendErrors.serve.privilegedPort', '[data-option="addr"]'],
  ])('points at the field that %s is about', (error, target, path?: string) => {
    show(job(1, 'Failed', error));
    const { reason } = current();
    service.follow(current());
    expect(TestBed.inject(TiaGuideService).steps()).toEqual([{ target, text: reason, path }]);
  });

  it('points at nothing when no single field is to blame', () => {
    show(job(1, 'Failed', 'backendErrors.serve.unknownType'));
    expect(current().action).toBe('detailShared.settings.edit');
    service.follow(current());
    expect(TestBed.inject(TiaGuideService).steps()).toEqual([]);
  });

  it('leaves out what is running, deleted, simulated or done in the file browser', () => {
    show(job(2, 'Running'), job(1, 'Failed', NETWORK));
    expect(names()).toEqual([]);
    show(
      job(5, 'Failed', NETWORK, { starter: { kind: 'profile', name: 'deleted' } }),
      job(4, 'Failed', NETWORK, { dry_run: true }),
      job(3, 'Failed', NETWORK, { origin: 'filemanager' }),
      job(2, 'Failed', NETWORK, { parent_job_id: 1 }),
      job(1, 'Failed', NETWORK, { starter: undefined })
    );
    expect(names()).toEqual([]);

    remotes.set([
      remote('gdrive', {
        mount: { configuredProfiles: ['drive'], activeProfiles: { drive: '/mnt' } },
      }),
    ]);
    automations.set([automation(1, 'failed')]);
    expect(names()).toEqual([]);
  });

  it('tells about an automation that failed before it had a job', () => {
    automations.set([automation(1, 'failed')]);
    expect(names()).toEqual(['gdrive · drive']);
    current().details();
    expect(navigateToAutomation).toHaveBeenCalledExactlyOnceWith(automations()[0]);

    // It ran by hand since.
    show(job(2, 'Completed', undefined, { job_type: 'mount', starter: profile('drive') }));
    expect(names()).toEqual([]);
    // The automation failed after that.
    automations.set([automation(3, 'failed')]);
    expect(names()).toEqual(['gdrive · drive']);
    // The job of the run knows more than the automation.
    show(job(2, 'Failed', SIGN_IN, { job_type: 'mount', starter: profile('drive') }));
    expect(current().reasonKey).toBe(SIGN_IN);

    show();
    automations.set([
      automation(1, 'enabled'),
      automation(1, 'failed', { backendName: 'NAS' }),
      automation(1, 'failed', { lastRun: null }),
    ]);
    expect(names()).toEqual([]);
  });

  it('tells why a start was refused, in any words, as no job can', () => {
    const photos = profileKey('gdrive', 'sync', 'photos');
    quickRuns.set([{ id: 'qr', name: 'Nightly', remoteName: 'gdrive', operationType: 'copy' }]);
    show(job(1, 'Completed'));
    refusedStarts.set(
      new Map([
        [photos, { at: at(2), error: new Error(localized(SIGN_IN, { remote: 'gdrive' })) }],
        ['qr', { at: at(3), error: 'engine is down' }],
        ['deleted', { at: at(4), error: NETWORK }],
      ])
    );
    expect(names()).toEqual(['Nightly', 'gdrive · photos']);
    const [quickRun, profileStart] = service.problems();
    expect(quickRun.reason).toBe('engine is down');
    quickRun.details();
    expect(navigateToQuickRun).toHaveBeenCalledExactlyOnceWith('qr');
    expect(profileStart.text).toBe('modals.tia.problems.signIn');
    profileStart.details();
    expect(navigateToRemote).toHaveBeenCalledExactlyOnceWith('gdrive', 'operations', {
      operationType: 'sync',
      name: 'photos',
    });

    // The schedule got it going since.
    show(job(5, 'Running'));
    expect(names()).toEqual(['Nightly']);
    show(job(5, 'Completed'));
    expect(names()).toEqual(['Nightly']);
  });

  it('tells a planned run that the closed app missed, until it runs', () => {
    const missed = automation(1, 'enabled', { lastRun: null, missedRun: at(1) });
    automations.set([missed]);
    TestBed.tick();
    expect(current()).toMatchObject({
      name: 'gdrive · drive',
      text: 'modals.tia.problems.missed',
      reason: expect.stringMatching(/^t:modals\.tia\.problems\.missedAt .*2026/),
      action: 'automation.actions.run',
      leaves: false,
    });
    void current().open();
    expect(runAutomation).toHaveBeenCalledExactlyOnceWith('auto');
    current().details();
    expect(navigateToAutomation).toHaveBeenCalledExactlyOnceWith(missed);

    // Closing it is about this time only.
    service.dismiss();
    expect(service.current()).toBeNull();
    automations.set([automation(1, 'enabled', { missedRun: at(9) })]);
    TestBed.tick();
    expect(current().text).toBe('modals.tia.problems.missed');
    // The user started the profile without its schedule.
    show(
      job(10, 'Completed', undefined, {
        job_type: 'mount',
        starter: { kind: 'profile', name: 'drive' },
      })
    );
    expect(service.problems()).toEqual([]);
  });

  it('tells a missed run of a workflow, which has no run to tell of it', () => {
    workflows.set([{ id: 'auto', name: 'Weekly' }]);
    automations.set([
      automation(1, 'enabled', {
        missedRun: at(5),
        args: { source: 'workflow' },
        automationType: null,
      }),
    ]);
    TestBed.tick();
    expect(current()).toMatchObject({ name: 'Weekly', text: 'modals.tia.problems.missed' });
    runs.set({ auto: { state: 'completed', startedAt: at(6) } });
    TestBed.tick();
    expect(service.problems()).toEqual([]);
  });

  it('counts a mount as working as soon as it is mounted', () => {
    automations.set([automation(1, 'failed')]);
    TestBed.tick();
    service.dismiss();
    remotes.set([
      remote('gdrive', {
        mount: { configuredProfiles: ['drive'], activeProfiles: { drive: '/mnt' } },
      }),
    ]);
    TestBed.tick();
    expect(service.solved()).toBe(true);
    remotes.set([remote('gdrive', { mount: { configuredProfiles: ['drive'] } })]);
    automations.set([automation(2, 'failed')]);
    TestBed.tick();
    expect(service.current()).not.toBeNull();
  });

  it('knows Quick Runs, and leaves the steps of a workflow to the workflow', () => {
    const quickRun = { id: 'qr', name: 'Nightly', remoteName: 'gdrive', operationType: 'copy' };
    const workflow = { id: 'wf', name: 'Weekend' };
    const step = { workflowId: 'wf', workflowName: 'Weekend', nodeId: 'n', ancestors: [] };
    const ofQuickRun = { kind: 'quick_run', id: 'qr', name: 'Nightly' };
    quickRuns.set([quickRun]);
    workflows.set([workflow]);
    show(
      job(3, 'Failed', NETWORK, { starter: { ...ofQuickRun, workflow: step } }),
      job(2, 'Failed', NETWORK, { starter: { kind: 'workflow', ...step } })
    );
    expect(names()).toEqual([]);

    show(job(2, 'Failed', 'backendErrors.serve.tlsError', { starter: ofQuickRun }));
    expect(names()).toEqual(['Nightly']);
    void current().open();
    expect(openEditor).toHaveBeenCalledExactlyOnceWith(quickRun);

    runs.set({ wf: { state: 'failed', dryRun: false, startedAt: at(4), message: SIGN_IN } });
    expect(names()).toEqual(['Weekend', 'Nightly']);
    void current().open();
    expect(executeWorkflow).toHaveBeenCalledExactlyOnceWith(workflow);
    current().details();
    expect(navigateToWorkflow).toHaveBeenCalledExactlyOnceWith('wf');

    runs.set({ wf: { state: 'failed', dryRun: true, startedAt: at(4) } });
    runningIds.set(new Set(['qr']));
    expect(names()).toEqual([]);
    runningIds.set(new Set());
    quickRuns.set([{ ...quickRun, remoteName: 'deleted' }]);
    expect(names()).toEqual([]);
  });

  it('is told once: closing it covers everything that has failed by then', () => {
    const second = job(1, 'Failed', NETWORK, { starter: profile('Default') });
    show(job(2, 'Failed', NETWORK), second);
    service.dismiss();
    expect(service.current()).toBeNull();
    expect(names()).toHaveLength(2);

    // The schedule runs it again and it fails the same way, also after the app was restarted.
    show(job(3, 'Failed', NETWORK), second);
    expect(service.current()).toBeNull();
    start();
    expect(service.current()).toBeNull();

    // Another reason is news.
    show(job(4, 'Failed', SIGN_IN), second);
    expect(current().reasonKey).toBe(SIGN_IN);
  });

  it('tells it again after it had worked in between', () => {
    show(job(1, 'Failed', NETWORK));
    service.dismiss();
    show(job(2, 'Completed'));
    show(job(3, 'Failed', NETWORK));
    expect(service.current()).not.toBeNull();
  });

  it('is pleased once a problem is solved, and not by a run that never failed', () => {
    show(job(1, 'Completed'));
    expect(service.solved()).toBe(false);
    show(job(2, 'Failed', NETWORK));
    show(job(3, 'Running'));
    expect(service.solved()).toBe(false);
    show(job(3, 'Completed'));
    expect(service.solved()).toBe(true);
    show(job(4, 'Failed', NETWORK));
    expect(service.solved()).toBe(false);
  });

  it('keeps the backends apart', () => {
    show(job(1, 'Failed', NETWORK));
    service.dismiss();
    activeBackend.set('NAS');
    show(job(1, 'Failed', NETWORK, { backend_name: 'NAS' }));
    expect(service.current()).not.toBeNull();
    activeBackend.set('Local');
    show(job(1, 'Failed', NETWORK));
    expect(service.current()).toBeNull();
  });
});

function profile(name: string): object {
  return { kind: 'profile', name };
}
