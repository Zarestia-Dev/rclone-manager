import { RemoteDiskUsageService } from '../remote/remote-disk-usage.service';
import { ApiClientService } from '../infrastructure/platform/api-client.service';
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { TestBed } from '@angular/core/testing';
import { signal, computed, WritableSignal } from '@angular/core';
import { Clipboard } from '@angular/cdk/clipboard';
import { Subject, from, of } from 'rxjs';
import { provideTranslateService, TranslateService } from '@ngx-translate/core';
import { ActionState, RemoteFeatures, VaultStatePayload, JobInfo } from '@app/types';
import { VaultService } from '../security/vault.service';
import { RemoteFacadeService } from './remote-facade.service';
import { JobManagementService } from '../operations/job-management.service';
import { ActivityService } from '../operations/activity.service';
import { MountManagementService } from '../operations/mount-management.service';
import { ServeManagementService } from '../operations/serve-management.service';
import { RemoteManagementService } from '../remote/remote-management.service';
import { RemoteFileOperationsService } from '../remote/remote-file-operations.service';
import { AppSettingsService } from '../settings/app-settings.service';
import { EventListenersService } from '../infrastructure/system/event-listeners.service';
import { FileSystemService } from '../operations/file-system.service';
import { NautilusService } from '../ui/nautilus.service';
import { BackendService } from '../infrastructure/system/backend.service';
import { UiStateService } from '../ui/state/ui-state.service';
import { PathService } from '../infrastructure/platform/path.service';
import { RcloneStatusService } from '../infrastructure/maintenance/rclone-status.service';
import { FlagConfigService } from '../remote/flag-config.service';
import { NotificationService } from '../ui/notification.service';
import { BackendTranslationService } from '../i18n/backend-translation.service';
import { QuickRunService } from '../flow/quick-run.service';
import { AutomationService } from '../operations/automation.service';
import { ModalService } from '../ui/modal.service';
import { SettingsChangeEvent } from '@app/types';

describe('RemoteFacadeService', () => {
  let service: RemoteFacadeService;

  let rcloneReady$: Subject<void>;
  let remoteCacheUpdated$: Subject<string | undefined>;
  let remoteSettingsChanged$: Subject<void>;
  let backendSwitched$: Subject<void>;
  let systemSettingsChanged$: Subject<SettingsChangeEvent>;
  let vaultState$: Subject<VaultStatePayload>;
  let actionsByRemote: WritableSignal<Record<string, ActionState[]>>;
  let isStatusKnown: WritableSignal<boolean>;
  let isVaultLocked: WritableSignal<boolean>;

  let mockRemoteService: {
    getAllRemoteConfigs: ReturnType<typeof vi.fn>;
    getRemoteTypes: ReturnType<typeof vi.fn>;
    clearCache: ReturnType<typeof vi.fn>;
    getFeaturesSignal: ReturnType<typeof vi.fn>;
  };
  let mockAppSettingsService: {
    getRemoteSettings: ReturnType<typeof vi.fn>;
    options: ReturnType<typeof vi.fn>;
    saveSetting: ReturnType<typeof vi.fn>;
    saveRemoteSettings: ReturnType<typeof vi.fn>;
    resetRemoteSettings: ReturnType<typeof vi.fn>;
  };
  let mockStatusService: {
    refreshStatus: ReturnType<typeof vi.fn>;
    rcloneStatus: ReturnType<typeof signal>;
    isLoading: ReturnType<typeof signal<boolean>>;
  };

  beforeEach(() => {
    vi.clearAllMocks();

    rcloneReady$ = new Subject<void>();
    remoteCacheUpdated$ = new Subject<string | undefined>();
    remoteSettingsChanged$ = new Subject<void>();
    backendSwitched$ = new Subject<void>();
    systemSettingsChanged$ = new Subject<SettingsChangeEvent>();
    vaultState$ = new Subject<VaultStatePayload>();

    mockRemoteService = {
      getAllRemoteConfigs: vi.fn().mockResolvedValue({}),
      getRemoteTypes: vi.fn().mockResolvedValue({}),
      clearCache: vi.fn(),
      getFeaturesSignal: vi.fn().mockReturnValue(signal({})),
    };

    mockAppSettingsService = {
      getRemoteSettings: vi.fn().mockResolvedValue({}),
      options: vi.fn().mockReturnValue(null),
      saveSetting: vi.fn().mockResolvedValue(undefined),
      saveRemoteSettings: vi.fn().mockResolvedValue(undefined),
      resetRemoteSettings: vi.fn().mockResolvedValue(undefined),
    };

    mockStatusService = {
      refreshStatus: vi.fn().mockResolvedValue(undefined),
      rcloneStatus: signal('inactive'),
      isLoading: signal(true),
    };

    actionsByRemote = signal({});
    isStatusKnown = signal(true);
    isVaultLocked = signal(false);

    TestBed.configureTestingModule({
      providers: [
        provideTranslateService(),
        RemoteFacadeService,
        { provide: ApiClientService, useValue: {} },
        {
          provide: VaultService,
          useValue: {
            isStatusKnown,
            isVaultLocked,
            isAccessible: computed(() => isStatusKnown() && !isVaultLocked()),
          },
        },
        {
          provide: JobManagementService,
          useValue: {
            jobs: signal([]),
            jobsByRemote: signal({}),
            refreshJobs: vi.fn().mockResolvedValue([]),
            getActiveJobsForRemote: vi.fn().mockReturnValue([]),
            stopJobsByGroup: vi.fn().mockResolvedValue(undefined),
            trackStart: vi.fn((_key: string, start: () => Promise<unknown>) => start()),
          },
        },
        {
          provide: ActivityService,
          useValue: { actionsByRemote, refresh: vi.fn().mockResolvedValue(undefined) },
        },
        {
          provide: MountManagementService,
          useValue: {
            mountedRemotes: signal([]),
            mountsByRemote: signal({}),
            getMountsForRemoteProfile: vi.fn().mockReturnValue([]),
            unmountRemote: vi.fn().mockResolvedValue(undefined),
          },
        },
        {
          provide: ServeManagementService,
          useValue: {
            runningServes: signal([]),
            servesByRemote: signal({}),
          },
        },
        { provide: RemoteManagementService, useValue: mockRemoteService },
        {
          provide: RemoteFileOperationsService,
          useValue: {
            getDiskUsage: vi.fn().mockResolvedValue({ total: 1000, used: 200, free: 800 }),
            cleanup: vi.fn().mockResolvedValue(undefined),
            generateIndex: vi.fn().mockResolvedValue(undefined),
            getPublicLink: vi.fn(),
          },
        },
        { provide: AppSettingsService, useValue: mockAppSettingsService },
        {
          provide: EventListenersService,
          useValue: {
            listenToRcloneEngineReady: (): Subject<void> => rcloneReady$,
            listenToRemoteCacheUpdated: (): Subject<string | undefined> => remoteCacheUpdated$,
            listenToRemoteSettingsChanged: (): Subject<void> => remoteSettingsChanged$,
            listenToBackendSwitched: (): Subject<void> => backendSwitched$,
            listenToSystemSettingsChanged: (): Subject<SettingsChangeEvent> =>
              systemSettingsChanged$,
            listenToVaultState: (): Subject<VaultStatePayload> => vaultState$,
          },
        },
        {
          provide: FileSystemService,
          useValue: { openInFiles: vi.fn().mockResolvedValue(undefined) },
        },
        {
          provide: NautilusService,
          useValue: {
            isStandaloneWindow: vi.fn().mockReturnValue(false),
            newNautilusWindow: vi.fn().mockResolvedValue(undefined),
          },
        },
        {
          provide: BackendService,
          useValue: {
            activeBackend: signal('local'),
          },
        },
        {
          provide: UiStateService,
          useValue: {
            selectedRemoteName: signal(null),
          },
        },
        {
          provide: PathService,
          useValue: {
            setRemoteNames: vi.fn(),
            isLocalPath: vi.fn().mockReturnValue(true),
            getRemoteNameFromFs: (name: string): string => name.split(':')[0],
            normalizeRemoteForRclone: (name: string): string =>
              name.endsWith(':') ? name : `${name}:`,
          },
        },
        { provide: RcloneStatusService, useValue: mockStatusService },
        {
          provide: FlagConfigService,
          useValue: {
            loadAllFlagFields: vi.fn().mockResolvedValue(undefined),
          },
        },
        {
          provide: NotificationService,
          useValue: {
            showSuccess: vi.fn(),
            showError: vi.fn(),
            confirmModal: vi.fn().mockResolvedValue(true),
            showInfo: vi.fn(),
          },
        },
        {
          provide: BackendTranslationService,
          useValue: {
            translateBackendMessage: vi.fn((m: unknown) => String(m)),
            parseLocalizedError: (m: string | null): unknown =>
              m?.startsWith('{') ? JSON.parse(m) : null,
          },
        },
        {
          provide: QuickRunService,
          useValue: {
            refresh: vi.fn().mockResolvedValue(undefined),
          },
        },
        {
          provide: AutomationService,
          useValue: {
            refreshAutomations: vi.fn().mockResolvedValue(undefined),
          },
        },
        {
          provide: ModalService,
          useValue: { openIndexCreate: vi.fn(), openRemoteConfig: vi.fn() },
        },
      ],
    });

    service = TestBed.inject(RemoteFacadeService);
  });

  it('should initialize and call initial refreshAll', () => {
    TestBed.tick();
    expect(service).toBeTruthy();
    expect(mockRemoteService.getAllRemoteConfigs).toHaveBeenCalled();
  });

  it('signs in again only to a remote that is set up here and has signed in before', async () => {
    mockRemoteService.getAllRemoteConfigs.mockResolvedValue({
      drive: { type: 'drive', token: '{}' },
      disk: { type: 'local' },
      env: { type: 'drive', token: '{}', source: 'environment' },
    });
    TestBed.tick();
    await service.refreshAll();
    const error = (remote?: string, key = 'backendErrors.remote.authExpired'): string =>
      JSON.stringify({ key, params: { remote } });
    expect(service.remoteToSignIn(error('drive'))).toBe('drive');
    for (const other of [
      error('gone'),
      error('env'),
      error(),
      error('drive', 'backendErrors.remote.networkError'),
      'token expired',
      null,
    ]) {
      expect(service.remoteToSignIn(other)).toBeNull();
    }
    const canSignIn = ['drive', 'disk', 'env'].map(name => {
      const remote = service.getRemote(name);
      return remote && service.canSignInAgain(remote);
    });
    expect(canSignIn).toEqual([true, false, false]);

    const closed = new Subject<void>();
    const openRemoteConfig = vi
      .mocked(TestBed.inject(ModalService).openRemoteConfig)
      .mockReturnValue({ afterClosed: () => closed } as never);
    let done = false;
    const signIn = service.signInAgain('drive').then(() => (done = true));
    await Promise.resolve();
    expect(openRemoteConfig).toHaveBeenCalledExactlyOnceWith({
      remoteName: 'drive',
      remoteType: 'drive',
      editTarget: 'remote',
      signIn: true,
    });
    expect(done).toBe(false);
    closed.next();
    closed.complete();
    await signIn;
    expect(done).toBe(true);
  });

  it('defers startup until vault status is known and unlocked', async () => {
    mockRemoteService.getRemoteTypes.mockClear();
    mockRemoteService.getAllRemoteConfigs.mockClear();
    isStatusKnown.set(false);
    TestBed.tick();
    rcloneReady$.next();
    await service.refreshAll();
    expect(mockRemoteService.getRemoteTypes).not.toHaveBeenCalled();
    expect(mockRemoteService.getAllRemoteConfigs).not.toHaveBeenCalled();

    isVaultLocked.set(true);
    isStatusKnown.set(true);
    TestBed.tick();
    rcloneReady$.next();
    remoteCacheUpdated$.next(undefined);
    expect(mockRemoteService.getRemoteTypes).not.toHaveBeenCalled();
    expect(mockRemoteService.getAllRemoteConfigs).not.toHaveBeenCalled();

    isVaultLocked.set(false);
    TestBed.tick();
    await service.refreshAll();
    expect(mockRemoteService.getRemoteTypes).not.toHaveBeenCalled();
    expect(mockRemoteService.getAllRemoteConfigs).toHaveBeenCalled();
  });

  it('reads the jobs and activities again after an unlock, not when no lock was there', async () => {
    const jobs = vi.mocked(TestBed.inject(JobManagementService).refreshJobs);
    isStatusKnown.set(false);
    TestBed.tick();
    vi.clearAllMocks();
    isStatusKnown.set(true);
    TestBed.tick();
    expect(mockRemoteService.getAllRemoteConfigs).toHaveBeenCalled();
    expect(jobs).not.toHaveBeenCalled();

    isVaultLocked.set(true);
    TestBed.tick();
    isVaultLocked.set(false);
    TestBed.tick();
    expect(jobs).toHaveBeenCalledOnce();
  });

  it('leaves engine ready reloads to the status, activity and job services', async () => {
    TestBed.tick();
    await service.refreshAll();
    vi.clearAllMocks();
    rcloneReady$.next();
    await service.loadRemotes();
    expect(mockRemoteService.getAllRemoteConfigs).toHaveBeenCalled();
    expect(mockStatusService.refreshStatus).not.toHaveBeenCalled();
    expect(TestBed.inject(ActivityService).refresh).not.toHaveBeenCalled();
    expect(TestBed.inject(JobManagementService).refreshJobs).not.toHaveBeenCalled();
  });

  it('does not refresh again for the first status reading, but does after a reconnection', async () => {
    TestBed.tick();
    await service.refreshAll();
    vi.clearAllMocks();
    // The startup refresh reads the status for the first time.
    mockStatusService.rcloneStatus.set('active');
    mockStatusService.isLoading.set(false);
    TestBed.tick();
    expect(mockStatusService.refreshStatus).not.toHaveBeenCalled();

    mockStatusService.rcloneStatus.set('error');
    TestBed.tick();
    mockStatusService.rcloneStatus.set('active');
    TestBed.tick();
    expect(mockStatusService.refreshStatus).toHaveBeenCalledOnce();
  });

  it('handles status loading failures during background refresh', async () => {
    const error = new Error('RPC unavailable');
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    mockStatusService.refreshStatus.mockRejectedValue(error);
    try {
      await expect(service.refreshAll()).resolves.toBeUndefined();
      expect(log).toHaveBeenCalledWith(
        '[RemoteFacadeService] Failed to refresh remote data:',
        error
      );
    } finally {
      log.mockRestore();
    }
  });

  it('should coalesce concurrent calls to loadRemotes and execute a trailing run', async () => {
    await service.refreshAll();
    mockRemoteService.getAllRemoteConfigs.mockClear();
    let resolveFirst: (v: Record<string, unknown>) => void = () => undefined;
    const firstCallPromise = new Promise<Record<string, unknown>>(r => {
      resolveFirst = r;
    });

    mockRemoteService.getAllRemoteConfigs
      .mockReturnValueOnce(firstCallPromise)
      .mockResolvedValueOnce({ myremote: { type: 'drive' } });

    // Trigger first load
    const p1 = service.loadRemotes();

    // Trigger second load while first is in-flight
    const p2 = service.loadRemotes();

    // Both should be promises
    expect(p1).toBeDefined();
    expect(p2).toBeDefined();

    // Resolve first with empty
    resolveFirst({});
    await p1;

    // Await second (trailing) execution
    await p2;

    // Both configs calls should have run sequentially
    expect(mockRemoteService.getAllRemoteConfigs).toHaveBeenCalledTimes(2); // The active load and one trailing refresh
    expect(service.activeRemotes().map(r => r.name)).toContain('myremote');
  });

  it('should coalesce concurrent refreshAll calls and run trailing refresh', async () => {
    let resolveStatus: () => void = () => undefined;
    const statusDeferred = new Promise<void>(r => {
      resolveStatus = r;
    });

    mockStatusService.refreshStatus.mockReturnValueOnce(statusDeferred);

    // First refreshAll is in-flight
    const p1 = service.refreshAll();

    // Second refreshAll called while p1 is in-flight
    const p2 = service.refreshAll();

    expect(p1).toBeDefined();
    expect(p2).toBeDefined();

    // Finish first
    resolveStatus();
    await p1;
    await p2;

    // refreshStatus was called twice (initial + trailing)
    expect(mockStatusService.refreshStatus.mock.calls.length).toBeGreaterThanOrEqual(2);
  });

  it('should correctly populate activeRemotes signal when new remotes are returned', async () => {
    mockRemoteService.getAllRemoteConfigs.mockResolvedValue({
      drive1: { type: 'drive' },
      s3remote: { type: 's3' },
    });

    await service.loadRemotes();

    const remotes = service.activeRemotes();
    expect(remotes.length).toBe(2);
    expect(remotes.map(r => r.name)).toEqual(['drive1', 's3remote']);
  });

  it('should reactively reload remotes when REMOTE_CACHE_CHANGED emits', async () => {
    mockRemoteService.getAllRemoteConfigs.mockResolvedValue({
      freshRemote: { type: 's3' },
    });

    remoteCacheUpdated$.next('system_refresh');

    // Wait for async execution
    await service.loadRemotes();

    expect(service.activeRemotes().map(r => r.name)).toContain('freshRemote');
  });

  it('should reactively trigger refreshAll when SYSTEM_SETTINGS_CHANGED emits wildcard', async () => {
    const refreshAllSpy = vi.spyOn(service, 'refreshAll').mockResolvedValue();

    systemSettingsChanged$.next({ category: '*', key: '*', value: null });

    expect(refreshAllSpy).toHaveBeenCalled();
  });

  it('publishes a large catalogue without evaluating status or requesting metadata', async () => {
    const configs = Object.fromEntries(
      Array.from({ length: 500 }, (_, i) => [`remote-${i}`, { type: 'drive' }])
    );
    mockRemoteService.getAllRemoteConfigs.mockResolvedValue(configs);
    const disk = vi.spyOn(TestBed.inject(RemoteDiskUsageService), 'load').mockResolvedValue(null);
    await service.loadRemotes();
    expect(service.remoteSummaries()).toHaveLength(500);
    expect(service.remoteSummaries()[499]).toEqual({ name: 'remote-499', type: 'drive' });
    expect(mockRemoteService.getFeaturesSignal).not.toHaveBeenCalled();
    expect(disk).not.toHaveBeenCalled();
    expect(TestBed.inject(FlagConfigService).loadAllFlagFields).not.toHaveBeenCalled();
    expect(mockRemoteService.getRemoteTypes).not.toHaveBeenCalled();
    expect(service.loading()).toBe(false);
  });

  it('never reports a remote as missing while the catalogue is still loading', async () => {
    let resolveConfigs!: (value: Record<string, unknown>) => void;
    mockRemoteService.getAllRemoteConfigs.mockReturnValue(
      new Promise<Record<string, unknown>>(r => {
        resolveConfigs = r;
      })
    );
    const loading = service.loadRemotes();
    expect(service.loading()).toBe(true);
    expect(service.isRemoteMissing('late')).toBe(false);

    resolveConfigs({ other: { type: 's3' } });
    await loading;
    expect(service.isRemoteMissing('late')).toBe(true);
  });

  it('takes an empty list at its word only once the engine runs or had time to start', async () => {
    vi.useFakeTimers();
    try {
      backendSwitched$.next();
      await vi.advanceTimersByTimeAsync(1000);
      expect(service.loading()).toBe(true);
      mockStatusService.rcloneStatus.set('active');
      expect(service.loading()).toBe(false);
      mockStatusService.rcloneStatus.set('inactive');
      expect(service.loading()).toBe(true);
      await vi.advanceTimersByTimeAsync(5000);
      expect(service.loading()).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });

  it('is not loading while a list that is on screen is read again', async () => {
    mockRemoteService.getAllRemoteConfigs.mockResolvedValue({ drive: { type: 'drive' } });
    await service.loadRemotes();
    let finish!: (value: Record<string, unknown>) => void;
    mockRemoteService.getAllRemoteConfigs.mockReturnValue(
      new Promise<Record<string, unknown>>(resolve => {
        finish = resolve;
      })
    );
    const again = service.loadRemotes();
    expect(service.loading()).toBe(false);
    // What is not in the old list may be in the new one.
    expect(service.isRemoteMissing('new')).toBe(false);
    finish({ drive: { type: 'drive' } });
    await again;
    expect(service.isRemoteMissing('new')).toBe(true);
  });

  it('finishes list loading while unrelated status refresh is still pending', async () => {
    await service.refreshAll();
    let finish!: () => void;
    mockStatusService.refreshStatus.mockReturnValueOnce(
      new Promise<void>(r => {
        finish = r;
      })
    );
    mockRemoteService.getAllRemoteConfigs.mockResolvedValue({ ready: { type: 's3' } });
    const refresh = service.refreshAll();
    await vi.waitFor(() =>
      expect(service.remoteSummaries()).toEqual([{ name: 'ready', type: 's3' }])
    );
    expect(service.loading()).toBe(false);
    finish();
    await refresh;
  });

  it('does not rebuild profiles on disk or feature updates, or unchanged reloads', async () => {
    const features = signal({ loading: true } as RemoteFeatures);
    mockRemoteService.getFeaturesSignal.mockReturnValue(features);
    mockRemoteService.getAllRemoteConfigs.mockResolvedValue({ drive: { type: 'drive' } });
    await service.loadRemotes();
    const initial = service.getRemote('drive');
    await TestBed.inject(RemoteDiskUsageService).load('drive');
    const afterDisk = service.getRemote('drive');
    expect(afterDisk?.status.diskUsage.total).toBe(1000);
    expect(afterDisk?.status.mount).toBe(initial?.status.mount);
    expect(afterDisk?.status.sync).toBe(initial?.status.sync);
    features.set({ loading: false, About: true } as RemoteFeatures);
    const afterFeatures = service.getRemote('drive');
    expect(afterFeatures?.features.About).toBe(true);
    expect(afterFeatures?.status.mount).toBe(initial?.status.mount);
    await service.loadRemotes();
    expect(service.getRemote('drive')).toBe(afterFeatures);
    expect(mockRemoteService.clearCache).not.toHaveBeenCalled();
  });

  it('updates only the remote whose profile settings changed', async () => {
    mockRemoteService.getAllRemoteConfigs.mockResolvedValue({
      a: { type: 's3' },
      b: { type: 'drive' },
    });
    await service.loadRemotes();
    const [a, b] = service.activeRemotes();
    mockAppSettingsService.getRemoteSettings.mockResolvedValue({
      a: { primaryActions: ['mount'] },
    });
    await service.loadRemotes();
    const [nextA, nextB] = service.activeRemotes();
    expect(nextA.primaryActions).toEqual(['mount']);
    expect(nextA).not.toBe(a);
    expect(nextB).toBe(b);
  });

  it('keeps unrelated remote status stable when polling updates another remote', async () => {
    mockRemoteService.getAllRemoteConfigs.mockResolvedValue({
      a: { type: 'drive' },
      b: { type: 's3' },
    });
    await service.loadRemotes();
    const b = service.getRemote('b');
    const jobs = TestBed.inject(JobManagementService).jobsByRemote as WritableSignal<
      Record<string, JobInfo[]>
    >;
    jobs.set({ a: [{ jobid: 1, job_type: 'copy', status: 'Running' }] as JobInfo[] });
    expect(service.getRemote('b')).toBe(b);
    expect(service.getRemote('a')?.status.copy.active).toBe(true);
    jobs.set({ a: [{ jobid: 1, job_type: 'copy', status: 'Completed' }] as JobInfo[] });
    expect(service.getRemote('a')?.status.copy.active).toBe(false);
    expect(service.getRemote('b')).toBe(b);
  });

  it('refreshes the type and feature cache when a remote configuration changes', async () => {
    mockRemoteService.getAllRemoteConfigs.mockResolvedValue({ drive: { type: 'drive' } });
    await service.loadRemotes();
    mockRemoteService.getAllRemoteConfigs.mockResolvedValue({ drive: { type: 's3' } });
    await service.loadRemotes();
    expect(service.remoteSummaries()).toEqual([{ name: 'drive', type: 's3' }]);
    expect(service.getRemote('drive')?.type).toBe('s3');
    expect(mockRemoteService.clearCache).toHaveBeenCalledWith('drive');
  });

  it('keeps remote lookup and ordering independent of unrelated feature signals', async () => {
    mockRemoteService.getAllRemoteConfigs.mockResolvedValue({
      a: { type: 's3' },
      b: { type: 'drive' },
    });
    mockAppSettingsService.options.mockReturnValue({
      'runtime.remote_layouts': { value: { local: { order: ['missing', 'b'], hidden: ['a'] } } },
    });
    await service.loadRemotes();
    expect(service.remoteSummaries().map(r => r.name)).toEqual(['b', 'a']);
    expect(service.getRemote('b')?.name).toBe('b');
    expect(mockRemoteService.getFeaturesSignal).toHaveBeenCalledTimes(1);
    expect(service.isRemoteActive('a:')).toBe(true);
    expect(service.isRemoteMissing('a:')).toBe(false);
    expect(service.isRemoteMissing('gone')).toBe(true);
    expect(service.isRemoteMissing(null)).toBe(false);
    expect(service.getRemote(null)).toBeUndefined();
    expect(service.getRemote('missing')).toBeUndefined();
    expect(service.orderedVisibleRemotes().map(r => r.name)).toEqual(['b']);
    expect(service.orderedRemotes().map(r => r.name)).toEqual(['b', 'a']);
  });

  it('preserves configured profiles, latest jobs and scope exclusions', async () => {
    mockRemoteService.getAllRemoteConfigs.mockResolvedValue({ drive: { type: 'drive' } });
    mockAppSettingsService.getRemoteSettings.mockResolvedValue({
      drive: { syncConfigs: { photos: { source: 'drive:photos', dest: '/tmp/photos' } } },
    });
    const jobs = TestBed.inject(JobManagementService).jobsByRemote as WritableSignal<
      Record<string, JobInfo[]>
    >;
    jobs.set({
      drive: [
        {
          jobid: 3,
          job_type: 'sync',
          status: 'Completed',
          starter: { kind: 'profile', name: 'photos' },
        },
        {
          jobid: 9,
          job_type: 'sync',
          status: 'Completed',
          starter: { kind: 'profile', name: 'photos' },
        },
        {
          jobid: 20,
          job_type: 'sync',
          status: 'Running',
          starter: { kind: 'profile', name: 'photos' },
          origin: 'quickrun',
        },
      ] as JobInfo[],
    });
    await service.loadRemotes();
    const status = service.getRemote('drive')?.status.sync;
    expect(status?.active).toBe(false);
    expect(status?.configuredProfiles).toEqual(['photos']);
  });

  it('rejects an old catalogue response after a backend switch', async () => {
    await service.refreshAll();
    let finish!: (value: Record<string, unknown>) => void;
    mockRemoteService.getAllRemoteConfigs
      .mockReturnValueOnce(
        new Promise(r => {
          finish = r;
        })
      )
      .mockResolvedValue({ current: { type: 's3' } });
    const old = service.loadRemotes();
    backendSwitched$.next();
    finish({ stale: { type: 'drive' } });
    await old;
    await vi.waitFor(() => expect(service.remoteSummaries().map(r => r.name)).toEqual(['current']));
  });
  it('uses the catalogue key as identity and does not let old clone settings overwrite it', async () => {
    mockRemoteService.getAllRemoteConfigs.mockResolvedValue({
      drive: { name: 'wrong', type: 's3' },
    });
    mockAppSettingsService.getRemoteSettings.mockResolvedValue({
      drive: {
        name: 'old',
        config: { name: 'old', type: 'drive' },
        primaryActions: ['mount'],
      },
    });
    await service.loadRemotes();
    expect(service.getRemote('drive:')?.config).toEqual({ name: 'drive', type: 's3' });
    const cloned = await service.cloneRemote('drive');
    expect(cloned?.['name']).toBe('drive-clone');
    expect(cloned?.['config']).toEqual({ name: 'drive-clone', type: 's3' });
    expect(cloned?.['primaryActions']).toEqual(['mount']);
  });

  it('deduplicates saved ordering and changes visibility without evaluating remote status', async () => {
    mockRemoteService.getAllRemoteConfigs.mockResolvedValue({
      a: { type: 's3' },
      b: { type: 'drive' },
    });
    mockAppSettingsService.options.mockReturnValue({
      'runtime.remote_layouts': { value: { local: { order: ['b', 'b', 'missing'], hidden: [] } } },
    });
    await service.loadRemotes();
    expect(service.remoteSummaries().map(r => r.name)).toEqual(['b', 'a']);
    await service.toggleRemoteVisibility('local', 'a');
    expect(mockRemoteService.getFeaturesSignal).not.toHaveBeenCalled();
    expect(mockAppSettingsService.saveSetting).toHaveBeenLastCalledWith(
      'runtime',
      'remote_layouts',
      {
        local: { order: ['b', 'a'], hidden: ['a'] },
      }
    );
  });
  it('keeps identical concurrent actions separate and removes completed entries', async () => {
    let finishFirst!: () => void;
    let finishSecond!: () => void;
    const first = service.executeAction(
      'drive',
      'mount',
      () =>
        new Promise<void>(resolve => {
          finishFirst = resolve;
        }),
      'main'
    );
    const second = service.executeAction(
      'drive',
      'mount',
      () =>
        new Promise<void>(resolve => {
          finishSecond = resolve;
        }),
      'main'
    );
    expect(service.actionInProgress()['drive']).toHaveLength(2);
    finishFirst();
    await first;
    expect(service.actionInProgress()['drive']).toHaveLength(1);
    finishSecond();
    await second;
    expect(service.actionInProgress()).toEqual({});
  });

  it('is busy with what the backend starts, also when this page did not ask for it', async () => {
    const starting: ActionState = {
      type: 'mount',
      profileName: 'main',
      operationType: 'mount',
    };
    actionsByRemote.set({ drive: [starting] });
    expect(service.actionInProgress()).toEqual({ drive: [starting] });

    // A request of this page that ends leaves the work of the backend listed.
    await service.executeAction('drive', 'open', async () => {
      expect(service.actionInProgress()['drive']).toHaveLength(2);
    });
    expect(service.actionInProgress()).toEqual({ drive: [starting] });
    actionsByRemote.set({});
    expect(service.actionInProgress()).toEqual({});
  });

  it('does not let an old backend action clear a new backend action', async () => {
    let finishOld!: () => void;
    let finishNew!: () => void;
    const old = service.executeAction(
      'drive',
      'mount',
      () =>
        new Promise<void>(resolve => {
          finishOld = resolve;
        }),
      'main'
    );
    backendSwitched$.next();
    expect(service.actionInProgress()).toEqual({});
    const current = service.executeAction(
      'drive',
      'mount',
      () =>
        new Promise<void>(resolve => {
          finishNew = resolve;
        }),
      'main'
    );
    finishOld();
    await old;
    expect(service.actionInProgress()['drive']).toHaveLength(1);
    finishNew();
    await current;
    expect(service.actionInProgress()).toEqual({});
  });

  it('stops the actual execution groups for a profile without touching quick runs', async () => {
    const jobs = TestBed.inject(JobManagementService);
    vi.mocked(jobs.getActiveJobsForRemote).mockReturnValue([
      { job_type: 'sync', group: 'sync/drive/daily_first' },
      { job_type: 'sync', group: 'sync/drive/daily_second' },
      { job_type: 'sync', group: 'sync/drive/daily_second' },
      { job_type: 'sync', group: 'quick-run', origin: 'quickrun' },
      { job_type: 'copy', group: 'other-operation' },
    ] as JobInfo[]);
    await service.stopJob('drive', 'sync', undefined, 'daily');
    expect(jobs.getActiveJobsForRemote).toHaveBeenCalledWith('drive', 'daily');
    expect(jobs.stopJobsByGroup).toHaveBeenCalledTimes(2);
    expect(jobs.stopJobsByGroup).toHaveBeenCalledWith('sync/drive/daily_first');
    expect(jobs.stopJobsByGroup).toHaveBeenCalledWith('sync/drive/daily_second');
  });

  it('does not unmount another profile when the requested profile is missing', async () => {
    await expect(service.stopJob('drive', 'mount', undefined, 'missing')).rejects.toThrow(
      'Active mount not found'
    );
    const mounts = TestBed.inject(MountManagementService);
    expect(mounts.getMountsForRemoteProfile).toHaveBeenCalledWith('drive', 'missing');
    expect(mounts.unmountRemote).not.toHaveBeenCalled();
    expect(service.actionInProgress()).toEqual({});
  });

  it('unmounts a mount that no profile started when no profile is given', async () => {
    const mountService = TestBed.inject(MountManagementService);
    vi.mocked(mountService.getMountsForRemoteProfile).mockReturnValue([
      { fs: 'drive:', mount_point: 'saf://drive' },
    ]);
    await service.stopJob('drive', 'mount', undefined, undefined);
    expect(mountService.unmountRemote).toHaveBeenCalledWith('saf://drive', 'drive');
  });

  it('does not stop a job type without a profile', async () => {
    const jobs = TestBed.inject(JobManagementService);
    await expect(service.stopJob('drive', 'sync', undefined, undefined)).rejects.toThrow(
      'no profile specified'
    );
    expect(jobs.stopJobsByGroup).not.toHaveBeenCalled();
  });

  it('loads the new backend without waiting for old settings that never resolve', async () => {
    await service.refreshAll();
    mockAppSettingsService.getRemoteSettings
      .mockReturnValueOnce(new Promise(() => undefined))
      .mockResolvedValue({});
    mockRemoteService.getAllRemoteConfigs
      .mockResolvedValueOnce({ old: { type: 'drive' } })
      .mockResolvedValue({ current: { type: 's3' } });
    const old = service.loadRemotes();
    backendSwitched$.next();
    await service.loadRemotes();
    await old;
    expect(service.remoteSummaries()).toEqual([{ name: 'current', type: 's3' }]);
    expect(service.loading()).toBe(false);
  });
  it('does not clean up a different backend after confirmation was opened', async () => {
    let confirm!: (value: boolean) => void;
    vi.mocked(TestBed.inject(NotificationService).confirmModal).mockReturnValueOnce(
      new Promise(resolve => {
        confirm = resolve;
      })
    );
    const cleanup = service.emptyTrash({ name: 'drive' });
    backendSwitched$.next();
    confirm(true);
    expect(await cleanup).toBe(false);
    expect(TestBed.inject(RemoteFileOperationsService).cleanup).not.toHaveBeenCalled();
  });

  describe('emptyTrash failures', () => {
    it('names the remote and translates what the backend said', async () => {
      const instant = vi.spyOn(TestBed.inject(TranslateService), 'instant');
      const translateBackend = vi.mocked(
        TestBed.inject(BackendTranslationService).translateBackendMessage
      );
      translateBackend.mockReturnValueOnce('Access denied');
      vi.mocked(TestBed.inject(RemoteFileOperationsService).cleanup).mockRejectedValueOnce(
        '{"key":"backendErrors.request.failed","params":{"error":"403"}}'
      );

      expect(await service.emptyTrash({ name: 'drive' })).toBe(false);

      expect(instant).toHaveBeenCalledWith('nautilus.errors.emptyTrashFailed', {
        remote: 'drive',
        error: 'Access denied',
      });
      expect(TestBed.inject(NotificationService).showError).toHaveBeenCalledOnce();
    });
  });

  describe('copyPublicLink', () => {
    it('copies the link and says so, or says that it could not', async () => {
      const { showSuccess, showError } = TestBed.inject(NotificationService);
      const copy = vi.spyOn(TestBed.inject(Clipboard), 'copy').mockReturnValue(true);
      const getLink = vi.mocked(TestBed.inject(RemoteFileOperationsService).getPublicLink);
      getLink.mockResolvedValue({ url: 'https://example.com/a' });

      await service.copyPublicLink('drive:', 'docs/a.txt');
      expect(getLink).toHaveBeenCalledExactlyOnceWith('drive:', 'docs/a.txt');
      expect(copy).toHaveBeenCalledExactlyOnceWith('https://example.com/a');
      expect(showSuccess).toHaveBeenCalledOnce();

      copy.mockReturnValue(false);
      await service.copyPublicLink('drive:', 'docs/a.txt');
      expect(showError).toHaveBeenCalledOnce();
    });

    it('reports a refused or empty link', async () => {
      const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
      const { showError } = TestBed.inject(NotificationService);
      const copy = vi.spyOn(TestBed.inject(Clipboard), 'copy');
      const getLink = vi.mocked(TestBed.inject(RemoteFileOperationsService).getPublicLink);
      getLink.mockRejectedValueOnce('denied').mockResolvedValueOnce({ url: '' });
      await service.copyPublicLink('drive:', 'a');
      await service.copyPublicLink('drive:', 'a');
      expect(showError).toHaveBeenCalledTimes(2);
      expect(copy).not.toHaveBeenCalled();
      log.mockRestore();
    });
  });

  describe('generateIndex', () => {
    const options = { output: ['index.html=html'], maxDepth: 2 };
    const dialog = (result: unknown): void => {
      vi.mocked(TestBed.inject(ModalService).openIndexCreate).mockReturnValue({
        afterClosed: () => of(result),
      } as never);
    };
    const writeIndex = (): ReturnType<typeof vi.fn> =>
      vi.mocked(TestBed.inject(RemoteFileOperationsService).generateIndex) as ReturnType<
        typeof vi.fn
      >;

    it('writes the listings of the folder with what the dialog returned', async () => {
      dialog(options);

      expect(await service.generateIndex('drive:', 'site', 'filemanager')).toBe(true);

      expect(TestBed.inject(ModalService).openIndexCreate).toHaveBeenCalledWith({
        target: 'drive:/site',
      });
      expect(writeIndex()).toHaveBeenCalledExactlyOnceWith(
        'drive:',
        'site',
        options,
        'filemanager'
      );
      expect(TestBed.inject(NotificationService).showInfo).not.toHaveBeenCalled();
    });

    it('does nothing when the dialog is dismissed', async () => {
      dialog(undefined);

      expect(await service.generateIndex('drive:', 'site', 'filemanager')).toBe(false);

      expect(writeIndex()).not.toHaveBeenCalled();
    });

    it('does not write to a different backend after the dialog was opened', async () => {
      let close!: (value: unknown) => void;
      vi.mocked(TestBed.inject(ModalService).openIndexCreate).mockReturnValue({
        afterClosed: () => from(new Promise(resolve => (close = resolve))),
      } as never);

      const run = service.generateIndex('drive:', 'site', 'filemanager');
      backendSwitched$.next();
      close(options);

      expect(await run).toBe(false);
      expect(writeIndex()).not.toHaveBeenCalled();
    });

    it('reports a failed run once', async () => {
      dialog(options);
      writeIndex().mockRejectedValueOnce(new Error('denied'));

      expect(await service.generateIndex('drive:', 'site', 'filemanager')).toBe(false);

      expect(TestBed.inject(NotificationService).showError).toHaveBeenCalledExactlyOnceWith(
        'nautilus.errors.indexFailed'
      );
    });
  });

  describe('resetSettings', () => {
    const confirm = (): ReturnType<typeof vi.fn> =>
      vi.mocked(TestBed.inject(NotificationService).confirmModal) as ReturnType<typeof vi.fn>;

    it('resets the saved settings of the remote after the user confirms', async () => {
      confirm().mockResolvedValueOnce(true);

      await service.resetSettings('drive');

      expect(confirm()).toHaveBeenCalledTimes(1);
      expect(mockAppSettingsService.resetRemoteSettings).toHaveBeenCalledWith('drive');
    });

    it('keeps the settings when the user cancels', async () => {
      confirm().mockResolvedValueOnce(false);

      await service.resetSettings('drive');

      expect(mockAppSettingsService.resetRemoteSettings).not.toHaveBeenCalled();
    });

    it('does not even ask for an empty remote name', async () => {
      await service.resetSettings('');

      expect(confirm()).not.toHaveBeenCalled();
      expect(mockAppSettingsService.resetRemoteSettings).not.toHaveBeenCalled();
    });

    it('does not throw on a failed reset and does not repeat the error the settings service showed', async () => {
      const error = new Error('disk full');
      confirm().mockResolvedValueOnce(true);
      mockAppSettingsService.resetRemoteSettings.mockRejectedValueOnce(error);
      const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);

      await expect(service.resetSettings('drive')).resolves.toBeUndefined();

      expect(TestBed.inject(NotificationService).showError).not.toHaveBeenCalled();
      expect(log).toHaveBeenCalled();
      log.mockRestore();
    });
  });

  it('opens the requested profile using the canonical nested rclone fields', async () => {
    mockRemoteService.getAllRemoteConfigs.mockResolvedValue({ drive: { type: 'drive' } });
    mockAppSettingsService.getRemoteSettings.mockResolvedValue({
      drive: {
        mountConfigs: {
          first: { rclone: { mountPoint: '/tmp/first' } },
          selected: { rclone: { mountPoint: '/tmp/selected' } },
        },
      },
    });
    await service.loadRemotes();
    await service.openRemoteInFiles('drive', 'mount', 'selected');
    expect(TestBed.inject(FileSystemService).openInFiles).toHaveBeenCalledWith('/tmp/selected');
  });
});
