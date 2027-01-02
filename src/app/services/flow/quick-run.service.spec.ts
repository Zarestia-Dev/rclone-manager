import { TestBed } from '@angular/core/testing';
import { computed, signal, WritableSignal } from '@angular/core';
import { of, Subject, Observable, filter } from 'rxjs';
import { vi, describe, it, expect, beforeEach } from 'vitest';
import { QuickRunService } from './quick-run.service';
import { JobInfo, QuickRun, QuickRunInput, SettingsChangeEvent } from '@app/types';
import { NotificationService } from '../ui/notification.service';
import { ModalService } from '../ui/modal.service';
import { JobManagementService } from '../operations/job-management.service';
import { ActivityService } from '../operations/activity.service';
import { MountManagementService } from '../operations/mount-management.service';
import { ServeManagementService } from '../operations/serve-management.service';
import { EventListenersService } from '../infrastructure/system/event-listeners.service';
import { TranslateService } from '@ngx-translate/core';
import { BackendTranslationService } from '../i18n/backend-translation.service';
import { ApiClientService } from '../infrastructure/platform/api-client.service';
import { SseClientService } from '../infrastructure/platform/sse-client.service';

describe('QuickRunService', () => {
  let service: QuickRunService;
  let invokeSpy: ReturnType<typeof vi.fn>;
  let systemSettingsChanged$: Subject<SettingsChangeEvent>;
  let backendSwitched$: Subject<string>;
  let actionsByQuickRun: WritableSignal<Record<string, 'start' | 'stop'>>;
  let notificationSpy: {
    showSuccess: ReturnType<typeof vi.fn>;
    showError: ReturnType<typeof vi.fn>;
    showInfo: ReturnType<typeof vi.fn>;
  };
  let modalSpy: { openQuickRunEditor: ReturnType<typeof vi.fn> };

  const mockQuickRun: QuickRun = {
    id: 'qr-1',
    name: 'Backup Drive',
    description: 'Backs up local drive',
    operationType: 'sync',
    remoteName: 'drive:',
    config: {
      app: { autoStart: false },
      rclone: { srcFs: '/home/user/docs', dstFs: 'drive:backup' },
    },
  };

  beforeEach(() => {
    systemSettingsChanged$ = new Subject<SettingsChangeEvent>();
    backendSwitched$ = new Subject<string>();
    actionsByQuickRun = signal({});
    notificationSpy = {
      showSuccess: vi.fn(),
      showError: vi.fn(),
      showInfo: vi.fn(),
    };
    modalSpy = {
      openQuickRunEditor: vi.fn(),
    };

    TestBed.configureTestingModule({
      providers: [
        QuickRunService,
        { provide: NotificationService, useValue: notificationSpy },
        { provide: ModalService, useValue: modalSpy },
        {
          provide: EventListenersService,
          useValue: {
            listenToSystemSettingsChanged: (): Observable<SettingsChangeEvent> =>
              systemSettingsChanged$.asObservable(),
            listenToSettingsCategory: (cat: string): Observable<SettingsChangeEvent> =>
              systemSettingsChanged$.pipe(filter(e => e.category === '*' || e.category === cat)),
            listenToBackendSwitched: (): Observable<string> => backendSwitched$.asObservable(),
          },
        },
        {
          provide: JobManagementService,
          useFactory: (): object => {
            const jobs = signal<JobInfo[]>([]);
            return {
              jobs,
              runningJobs: computed(() =>
                jobs().filter(job => job.status === 'Running' && !job.parent_job_id)
              ),
              refreshJobs: vi.fn(),
              trackStart: vi.fn((_id: string, start: () => Promise<unknown>) => start()),
            };
          },
        },
        {
          provide: ActivityService,
          useValue: { actionsByQuickRun, refresh: vi.fn() },
        },
        {
          provide: MountManagementService,
          useValue: { mountedRemotes: signal([]) },
        },
        {
          provide: ServeManagementService,
          useValue: { runningServes: signal([]) },
        },
        {
          provide: TranslateService,
          useValue: { instant: vi.fn((k: string) => k), get: vi.fn(() => of('')) },
        },
        {
          provide: BackendTranslationService,
          useValue: {
            translateError: vi.fn((k: string) => k),
            translateBackendMessage: vi.fn((k: unknown) => String(k)),
          },
        },
        {
          provide: ApiClientService,
          useValue: { invoke: vi.fn(), get: vi.fn(), post: vi.fn() },
        },
        {
          provide: SseClientService,
          useValue: { listen: vi.fn(() => of()) },
        },
      ],
    });

    service = TestBed.inject(QuickRunService);
    invokeSpy = vi.spyOn(
      service as unknown as { invokeCommand: (...args: unknown[]) => Promise<unknown> },
      'invokeCommand'
    ) as unknown as ReturnType<typeof vi.fn>;
  });

  it('should be created and start with default state', () => {
    expect(service).toBeTruthy();
    expect(service.quickRuns()).toEqual([]);
    expect(service.selectedId()).toBeNull();
  });

  it('should refresh quick runs when SYSTEM_SETTINGS_CHANGED emits wildcard', () => {
    const refreshSpy = vi.spyOn(service, 'refresh');
    systemSettingsChanged$.next({ category: '*', key: '*', value: null });
    expect(refreshSpy).toHaveBeenCalled();
  });

  it('should refresh quick runs when SYSTEM_SETTINGS_CHANGED emits quick_runs category', () => {
    const refreshSpy = vi.spyOn(service, 'refresh');
    systemSettingsChanged$.next({ category: 'quick_runs', key: 'qr-1', value: null });
    expect(refreshSpy).toHaveBeenCalled();
  });

  it('should refresh quick runs when the active backend changes', () => {
    const refreshSpy = vi.spyOn(service, 'refresh');
    backendSwitched$.next('NAS');
    expect(refreshSpy).toHaveBeenCalledTimes(1);
  });

  it('should coalesce concurrent refresh calls and execute a trailing refresh', async () => {
    let resolveFirst!: (v: QuickRun[]) => void;
    let callCount = 0;

    invokeSpy.mockImplementation(() => {
      callCount++;
      if (callCount === 1) {
        return new Promise<QuickRun[]>(res => {
          resolveFirst = res;
        });
      }
      return Promise.resolve([mockQuickRun]);
    });

    const p1 = service.refresh();
    const p2 = service.refresh();
    const p3 = service.refresh();

    expect(callCount).toBe(1);

    resolveFirst([mockQuickRun]);
    await Promise.all([p1, p2, p3]);

    expect(callCount).toBe(2);
  });

  describe('selection', () => {
    it('should update selectedId and selected computed signal', async () => {
      invokeSpy.mockResolvedValue([mockQuickRun]);
      await service.refresh();

      service.select('qr-1');
      expect(service.selectedId()).toBe('qr-1');
      expect(service.isSelected('qr-1')).toBe(true);
      expect(service.selected()).toEqual(mockQuickRun);

      service.select(null);
      expect(service.selectedId()).toBeNull();
      expect(service.selected()).toBeNull();
    });
  });

  describe('editor lifecycle', () => {
    it('should open editor via modal service when no id provided', () => {
      service.openEditor();
      expect(modalSpy.openQuickRunEditor).toHaveBeenCalledWith({
        initialOpType: undefined,
        initialRemoteName: undefined,
      });
    });

    it('should open editor via modal service when a QuickRun is provided', () => {
      service.openEditor(mockQuickRun);
      expect(modalSpy.openQuickRunEditor).toHaveBeenCalledWith({
        quickRun: mockQuickRun,
        initialOpType: undefined,
        initialRemoteName: undefined,
      });
    });
  });

  describe('CRUD operations', () => {
    it('refresh should load quick runs from backend', async () => {
      invokeSpy.mockResolvedValue([mockQuickRun]);

      await service.refresh();

      expect(invokeSpy).toHaveBeenCalledWith('list_quick_runs');
      expect(service.quickRuns()).toEqual([mockQuickRun]);
    });

    it('refresh keeps the previous list and clears the loading flag when the backend fails', async () => {
      invokeSpy.mockResolvedValueOnce([mockQuickRun]);
      await service.refresh();
      invokeSpy.mockRejectedValueOnce(new Error('offline'));
      const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);

      await service.refresh();

      expect(service.quickRuns()).toEqual([mockQuickRun]);
      expect(service.isLoading()).toBe(false);
      error.mockRestore();
    });

    it('save should handle create and update via backend', async () => {
      const input: QuickRunInput = {
        name: 'New Quick Run',
        operationType: 'copy',
        remoteName: 'drive:',
        config: { app: { autoStart: false }, rclone: {} },
      };

      invokeSpy.mockResolvedValue({
        ...input,
        id: 'qr-new',
      });

      const result = await service.save(input);

      expect(invokeSpy).toHaveBeenCalledWith('create_quick_run', { quickRun: input });
      expect(result?.id).toBe('qr-new');
      expect(service.quickRuns().some(q => q.id === 'qr-new')).toBe(true);
    });

    it('save should return null and show error notification on backend failure', async () => {
      const input: QuickRunInput = {
        name: 'Failing Quick Run',
        operationType: 'copy',
        remoteName: 'drive:',
        config: { app: { autoStart: false }, rclone: {} },
      };

      invokeSpy.mockRejectedValue(new Error('Disk write failed'));

      const result = await service.save(input);

      expect(result).toBeNull();
      expect(service.quickRuns().some(q => q.name === 'Failing Quick Run')).toBe(false);
      expect(notificationSpy.showError).toHaveBeenCalled();
    });

    it('remove should delete quick run from backend and store', async () => {
      invokeSpy.mockResolvedValue([mockQuickRun]);
      await service.refresh();

      invokeSpy.mockResolvedValue(undefined);
      await service.remove('qr-1');

      expect(invokeSpy).toHaveBeenCalledWith('delete_quick_run', { quickRunId: 'qr-1' });
      expect(service.quickRuns()).toEqual([]);
    });

    it('duplicate should open editor modal with unique -1 name and cloned config', async () => {
      invokeSpy.mockResolvedValue([mockQuickRun]);
      await service.refresh();

      service.duplicate('qr-1');

      expect(modalSpy.openQuickRunEditor).toHaveBeenCalledWith({
        cloneData: {
          name: 'Backup Drive-1',
          description: mockQuickRun.description,
          operationType: mockQuickRun.operationType,
          remoteName: mockQuickRun.remoteName,
          config: mockQuickRun.config,
        },
        initialOpType: 'sync',
        initialRemoteName: 'drive:',
      });
    });

    it('duplicate should increment number suffix for existing numbered names', async () => {
      const numberedQr: QuickRun = {
        ...mockQuickRun,
        id: 'qr-2',
        name: 'Backup Drive-1',
      };
      invokeSpy.mockResolvedValue([mockQuickRun, numberedQr]);
      await service.refresh();

      service.duplicate('qr-2');

      expect(modalSpy.openQuickRunEditor).toHaveBeenCalledWith({
        cloneData: {
          name: 'Backup Drive-2',
          description: mockQuickRun.description,
          operationType: mockQuickRun.operationType,
          remoteName: mockQuickRun.remoteName,
          config: mockQuickRun.config,
        },
        initialOpType: 'sync',
        initialRemoteName: 'drive:',
      });
    });
  });

  describe('execution', () => {
    it('start should invoke backend command start_quick_run', async () => {
      invokeSpy.mockResolvedValue([mockQuickRun]);
      await service.refresh();

      const mockResult = {
        executeId: 'exec-1',
        origin: 'quickrun' as const,
        operationType: 'sync' as const,
        remoteName: 'drive:',
        quickRunId: 'qr-1',
        success: true,
        status: 'running' as const,
        startTime: '2026-08-16T18:00:00Z',
        jobId: 42,
      };
      invokeSpy.mockResolvedValue(mockResult);

      const res = await service.start('qr-1');

      expect(invokeSpy).toHaveBeenCalledWith('start_quick_run', { quickRunId: 'qr-1' });
      expect(res?.jobId).toBe(42);
      expect(res?.executeId).toBe('exec-1');
      expect(service.actionInProgress()['qr-1']).toBeUndefined();
    });

    it('start should track actionInProgress during execution', async () => {
      invokeSpy.mockResolvedValue([mockQuickRun]);
      await service.refresh();

      let inFlightStateDuringExecution: 'start' | 'stop' | undefined;
      invokeSpy.mockImplementation(async () => {
        inFlightStateDuringExecution = service.actionInProgress()['qr-1'];
        return {
          executeId: 'exec-1',
          origin: 'quickrun',
          operationType: 'sync',
          remoteName: 'drive:',
          quickRunId: 'qr-1',
          success: true,
          status: 'running',
          startTime: '2026-08-16T18:00:00Z',
          jobId: 42,
        };
      });

      await service.start('qr-1');

      expect(inFlightStateDuringExecution).toBe('start');
      expect(service.actionInProgress()['qr-1']).toBeUndefined();
    });

    it('stop should invoke backend command stop_quick_run and track actionInProgress', async () => {
      invokeSpy.mockResolvedValue([mockQuickRun]);
      await service.refresh();

      let inFlightStateDuringExecution: 'start' | 'stop' | undefined;
      invokeSpy.mockImplementation(async () => {
        inFlightStateDuringExecution = service.actionInProgress()['qr-1'];
        return undefined;
      });

      await service.stop('qr-1');

      expect(invokeSpy).toHaveBeenCalledWith('stop_quick_run', {
        quickRunId: 'qr-1',
      });
      expect(inFlightStateDuringExecution).toBe('stop');
      expect(service.actionInProgress()['qr-1']).toBeUndefined();
    });

    it('start asks for nothing but the start: what runs arrives as an event', async () => {
      invokeSpy.mockResolvedValue([mockQuickRun]);
      await service.refresh();
      invokeSpy.mockClear().mockResolvedValue({ status: 'running', jobId: 42 });

      expect((await service.start('qr-1'))?.jobId).toBe(42);

      expect(invokeSpy).toHaveBeenCalledOnce();
      expect(TestBed.inject(JobManagementService).refreshJobs).not.toHaveBeenCalled();
      expect(TestBed.inject(ActivityService).refresh).not.toHaveBeenCalled();
    });

    it('is busy with a quick run the backend starts without this page asking', () => {
      actionsByQuickRun.set({ 'qr-1': 'start' });
      expect(service.actionInProgress()['qr-1']).toBe('start');
      actionsByQuickRun.set({});
      expect(service.actionInProgress()['qr-1']).toBeUndefined();
    });

    it('start returns null for an unknown quick run without calling the backend', async () => {
      expect(await service.start('missing')).toBeNull();
      expect(invokeSpy).not.toHaveBeenCalled();
    });

    it('stop should notify error and keep the run listed as running when the backend command fails', async () => {
      invokeSpy.mockResolvedValue([mockQuickRun]);
      await service.refresh();
      (TestBed.inject(JobManagementService).jobs as ReturnType<typeof signal>).set([
        {
          jobid: 7,
          status: 'Running',
          starter: { kind: 'quick_run', id: 'qr-1', name: 'qr-1' },
        },
      ]);
      TestBed.tick();
      expect(service.runningIds().has('qr-1')).toBe(true);

      invokeSpy.mockRejectedValue(new Error('fusermount3: Device or resource busy'));

      await service.stop('qr-1');

      expect(notificationSpy.showError).toHaveBeenCalled();
      expect(service.runningIds().has('qr-1')).toBe(true);
      expect(service.actionInProgress()['qr-1']).toBeUndefined();
    });

    it('runningIds keeps its identity while the set of running quick runs is unchanged', async () => {
      invokeSpy.mockResolvedValue([mockQuickRun]);
      await service.refresh();
      const jobs = TestBed.inject(JobManagementService).jobs as ReturnType<typeof signal>;
      const running = (extra: number): unknown[] => [
        { jobid: 7, status: 'Running', starter: { kind: 'quick_run', id: 'qr-1', name: 'qr-1' } },
        { jobid: extra, status: 'Completed', starter: { kind: 'profile', name: 'other' } },
      ];
      jobs.set(running(8));
      TestBed.tick();
      const first = service.runningIds();

      jobs.set(running(9));
      TestBed.tick();

      expect(service.runningIds()).toBe(first);
    });

    it('a finished or stopped job is no longer running', async () => {
      invokeSpy.mockResolvedValue([mockQuickRun]);
      await service.refresh();
      const jobs = TestBed.inject(JobManagementService).jobs as ReturnType<typeof signal>;
      jobs.set([
        { jobid: 7, status: 'Running', starter: { kind: 'quick_run', id: 'qr-1', name: 'qr-1' } },
      ]);
      TestBed.tick();
      expect(service.runningIds().has('qr-1')).toBe(true);

      jobs.set([
        { jobid: 7, status: 'Stopped', starter: { kind: 'quick_run', id: 'qr-1', name: 'qr-1' } },
      ]);
      TestBed.tick();
      expect(service.runningIds().has('qr-1')).toBe(false);
    });

    it('should isolate mount status by Quick Run id and not falsely mark other quick runs as mounted', async () => {
      const mountQr1: QuickRun = {
        ...mockQuickRun,
        id: 'qr-mount-1',
        name: 'Mount 1',
        operationType: 'mount',
        config: { app: { autoStart: false }, rclone: { mountPoint: '/mnt/test' } },
      };
      const mountQr2: QuickRun = {
        ...mockQuickRun,
        id: 'qr-mount-2',
        name: 'Mount 2',
        operationType: 'mount',
        config: { app: { autoStart: false }, rclone: { mountPoint: '/mnt/test' } },
      };

      invokeSpy.mockResolvedValue([mountQr1, mountQr2]);
      await service.refresh();

      const mountService = TestBed.inject(MountManagementService);
      // Simulate only qr-mount-1 is active in mountedRemotes
      (mountService.mountedRemotes as ReturnType<typeof signal>).set([
        {
          fs: 'drive:',
          mount_point: '/mnt/test',
          starter: { kind: 'quick_run', id: 'qr-mount-1', name: 'qr-mount-1' },
          origin: 'quickrun',
        },
      ]);

      TestBed.tick();

      expect(service.runningIds().has('qr-mount-1')).toBe(true);
      expect(service.runningIds().has('qr-mount-2')).toBe(false);
    });

    it('should isolate serve status by Quick Run id and not activate on remote profile serves', async () => {
      const serveQr1: QuickRun = {
        ...mockQuickRun,
        id: 'qr-serve-1',
        name: 'Serve 1',
        operationType: 'serve',
      };
      const serveQr2: QuickRun = {
        ...mockQuickRun,
        id: 'qr-serve-2',
        name: 'Serve 2',
        operationType: 'serve',
      };

      invokeSpy.mockResolvedValue([serveQr1, serveQr2]);
      await service.refresh();

      const serveService = TestBed.inject(ServeManagementService);
      // Simulate qr-serve-1 is active, and also a dashboard profile serve is active
      (serveService.runningServes as ReturnType<typeof signal>).set([
        {
          id: 'srv-1',
          addr: '127.0.0.1:8080',
          params: { fs: 'drive:' },
          starter: { kind: 'quick_run', id: 'qr-serve-1', name: 'qr-serve-1' },
          origin: 'quickrun',
        },
        {
          id: 'srv-dashboard',
          addr: '127.0.0.1:8081',
          params: { fs: 'drive:' },
          starter: { kind: 'profile', name: 'Serve 2' }, // Same name as qr-serve-2, but it's a dashboard profile!
          origin: 'dashboard',
        },
      ]);

      TestBed.tick();

      expect(service.runningIds().has('qr-serve-1')).toBe(true);
      expect(service.runningIds().has('qr-serve-2')).toBe(false);
    });

    it('keeps the latest running master execution independent of child jobs and reused IDs', async () => {
      invokeSpy.mockResolvedValue([{ ...mockQuickRun, id: 'qr-master', operationType: 'sync' }]);
      await service.refresh();
      const jobs = TestBed.inject(JobManagementService).jobs as ReturnType<typeof signal>;
      jobs.set([
        {
          jobid: 500,
          status: 'Completed',
          starter: { kind: 'quick_run', id: 'qr-master', name: 'qr-master' },
          start_time: '2026-10-01T00:00:00Z',
        },
        {
          jobid: 1,
          status: 'Running',
          starter: { kind: 'quick_run', id: 'qr-master', name: 'qr-master' },
          start_time: '2026-10-02T00:00:00Z',
        },
        {
          jobid: 2,
          parent_job_id: 1,
          status: 'Completed',
          starter: { kind: 'quick_run', id: 'qr-master', name: 'qr-master' },
          start_time: '2026-10-03T00:00:00Z',
        },
      ]);
      TestBed.tick();
      expect(service.runningIds().has('qr-master')).toBe(true);
    });

    it('should isolate sync job status by Quick Run id and ignore remote profile jobs', async () => {
      const syncQr1: QuickRun = {
        ...mockQuickRun,
        id: 'qr-sync-1',
        name: 'Sync 1',
        operationType: 'sync',
      };
      const syncQr2: QuickRun = {
        ...mockQuickRun,
        id: 'qr-sync-2',
        name: 'Sync 2',
        operationType: 'sync',
      };

      invokeSpy.mockResolvedValue([syncQr1, syncQr2]);
      await service.refresh();

      const jobService = TestBed.inject(JobManagementService);
      // Simulate qr-sync-1 is running, and a dashboard job with same remote and name 'Sync 2' is running
      (jobService.jobs as ReturnType<typeof signal>).set([
        {
          jobid: 101,
          job_type: 'sync',
          remote_name: 'drive:',
          source: 'drive:path1',
          destination: '/local/dest1',
          status: 'Running',
          execute_id: 'exec-qr-1',
          starter: { kind: 'quick_run', id: 'qr-sync-1', name: 'qr-sync-1' },
          origin: 'quickrun',
        },
        {
          jobid: 102,
          job_type: 'sync',
          remote_name: 'drive:',
          source: 'drive:path2',
          destination: '/local/dest2',
          starter: { kind: 'profile', name: 'Sync 2' },
          status: 'Running',
          execute_id: 'exec-dash-2',
          origin: 'dashboard',
        },
      ]);

      TestBed.tick();

      expect(service.runningIds().has('qr-sync-1')).toBe(true);
      expect(service.runningIds().has('qr-sync-2')).toBe(false);
    });
  });
});
