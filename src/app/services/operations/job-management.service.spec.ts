import { describe, it, expect, beforeEach, vi } from 'vitest';
import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Observable, Subject } from 'rxjs';
import { JobManagementService, areJobGroupsEqual } from './job-management.service';
import { ApiClientService } from '../infrastructure/platform/api-client.service';
import { EventListenersService } from '../infrastructure/system/event-listeners.service';
import {
  CompletedTransfer,
  DEFAULT_JOB_STATS,
  JobInfo,
  JobChangeEvent,
  JobStatsUpdatedEvent,
} from '@app/types';

import { provideTranslateService, TranslateService } from '@ngx-translate/core';
import { NotificationService } from '../ui/notification.service';

describe('JobManagementService', () => {
  let service: JobManagementService;
  let mockApiClient: { invoke: ReturnType<typeof vi.fn> };
  let jobCacheChanged$: Subject<JobChangeEvent>;
  let jobStatsUpdated$: Subject<JobStatsUpdatedEvent>;
  let rcloneReady$: Subject<void>;
  let backendSwitched$: Subject<string>;

  const createMockJob = (overrides: Partial<JobInfo>): JobInfo => ({
    jobid: 1,
    backend_name: 'Local',
    execute_id: 'exec-1',
    job_type: 'sync',
    source: '/local/path',
    destination: 'remote:dest',
    start_time: '2026-09-10T10:00:00Z',
    status: 'Completed',
    remote_name: 'remote',
    stats: { ...DEFAULT_JOB_STATS },
    group: 'job/1',
    ...overrides,
  });

  beforeEach(() => {
    jobCacheChanged$ = new Subject<JobChangeEvent>();
    jobStatsUpdated$ = new Subject<JobStatsUpdatedEvent>();
    rcloneReady$ = new Subject<void>();
    backendSwitched$ = new Subject<string>();
    mockApiClient = {
      invoke: vi.fn().mockResolvedValue([]),
    };

    TestBed.configureTestingModule({
      providers: [
        provideTranslateService(),
        JobManagementService,
        {
          provide: ApiClientService,
          useValue: mockApiClient,
        },
        {
          provide: EventListenersService,
          useValue: {
            listenToJobCacheChanged: (): Observable<JobChangeEvent> => jobCacheChanged$,
            listenToJobStatsUpdated: (): Observable<JobStatsUpdatedEvent> => jobStatsUpdated$,
            listenToBackendSwitched: (): Observable<string> => backendSwitched$,
            listenToRcloneEngineReady: (): Observable<void> => rcloneReady$,
          },
        },
      ],
    });

    service = TestBed.inject(JobManagementService);
  });

  it('initializes and calls refreshJobs', () => {
    expect(mockApiClient.invoke).toHaveBeenCalledWith('get_jobs', undefined);
  });

  it('leaves finished jobs and the repairs of another job out of the running ones', async () => {
    mockApiClient.invoke.mockResolvedValue([
      createMockJob({ jobid: 1, status: 'Running' }),
      createMockJob({ jobid: 2, status: 'Running', parent_job_id: 1 }),
      createMockJob({ jobid: 3, status: 'Completed' }),
    ]);
    await service.refreshJobs();
    expect(service.runningJobs().map(job => job.jobid)).toEqual([1]);
    expect(service.activeJobs()).toHaveLength(2);
  });

  describe('Workflow Node Job Lookups', () => {
    beforeEach(() => {
      const jobs: JobInfo[] = [
        createMockJob({
          jobid: 101,
          starter: {
            kind: 'workflow',
            workflowId: 'wf-1',
            workflowName: 'Workflow',
            nodeId: 'node-sync-1',
            ancestors: [],
          },
          start_time: '2026-09-10T10:00:00Z',
          status: 'Completed',
        }),
        createMockJob({
          jobid: 102,
          starter: {
            kind: 'workflow',
            workflowId: 'wf-1',
            workflowName: 'Workflow',
            nodeId: 'node-sync-1',
            ancestors: [],
          },
          start_time: '2026-09-10T10:30:00Z',
          status: 'Running',
        }),
        createMockJob({
          jobid: 103,
          starter: {
            kind: 'workflow',
            workflowId: 'wf-1',
            workflowName: 'Workflow',
            nodeId: 'node-copy-2',
            ancestors: [],
          },
          start_time: '2026-09-10T09:00:00Z',
          status: 'Completed',
        }),
        createMockJob({
          jobid: 104,
          starter: { kind: 'quick_run', id: 'qr-special', name: 'qr-special' },
          start_time: '2026-09-10T11:00:00Z',
          status: 'Completed',
        }),
        createMockJob({
          jobid: 105,
          starter: {
            kind: 'workflow',
            workflowId: 'wf-1',
            workflowName: 'Workflow',
            nodeId: 'node-sync-1',
            ancestors: [],
          },
          parent_job_id: 102, // Sub-job should be ignored
          start_time: '2026-09-10T10:31:00Z',
          status: 'Running',
        }),
      ];

      (service as unknown as { _jobs: { set: (j: JobInfo[]) => void } })._jobs.set(jobs);
    });

    it('returns null when no job matches the workflow and node ID', () => {
      const result = service.getLatestJobForWorkflowNode('wf-1', 'non-existent-node');
      expect(result).toBeNull();
    });

    it('prioritizes running job over older completed jobs for the same node', () => {
      const result = service.getLatestJobForWorkflowNode('wf-1', 'node-sync-1');
      expect(result).not.toBeNull();
      expect(result?.jobid).toBe(102);
      expect(result?.status).toBe('Running');
    });

    it('returns the latest completed job when no job is running', () => {
      const result = service.getLatestJobForWorkflowNode('wf-1', 'node-copy-2');
      expect(result).not.toBeNull();
      expect(result?.jobid).toBe(103);
    });

    it('finds job by quickRunId when workflow_id/node_id are not present', () => {
      const result = service.getLatestJobForWorkflowNode('wf-unknown', 'node-qr', 'qr-special');
      expect(result).not.toBeNull();
      expect(result?.jobid).toBe(104);
    });

    it('does not use a different workflow or a child job for the same node ID', () => {
      expect(service.getLatestJobForWorkflowNode('other-workflow', 'node-sync-1')).toBeNull();
      expect(service.getLatestJobForWorkflowNode('wf-1', 'node-sync-1')?.jobid).toBe(102);
    });
  });

  describe('getJob', () => {
    beforeEach(() => {
      const jobs: JobInfo[] = [
        createMockJob({
          jobid: 1,
          execute_id: 'exec-old-session',
          job_type: 'sync',
          status: 'Completed',
        }),
        createMockJob({
          jobid: 1,
          execute_id: 'exec-new-session',
          job_type: 'copy',
          status: 'Running',
        }),
        createMockJob({
          jobid: 2,
          execute_id: 'exec-unique',
          job_type: 'move',
          status: 'Completed',
        }),
      ];

      (service as unknown as { _jobs: { set: (j: JobInfo[]) => void } })._jobs.set(jobs);
    });

    it('prioritizes execute_id over jobid when jobid collides across sessions', () => {
      const oldJob = service.getJob('exec-old-session', 1);
      expect(oldJob).toBeDefined();
      expect(oldJob?.execute_id).toBe('exec-old-session');
      expect(oldJob?.job_type).toBe('sync');

      const newJob = service.getJob('exec-new-session', 1);
      expect(newJob).toBeDefined();
      expect(newJob?.execute_id).toBe('exec-new-session');
      expect(newJob?.job_type).toBe('copy');
    });

    it('finds job directly by execute_id without jobid', () => {
      const job = service.getJob('exec-unique');
      expect(job).toBeDefined();
      expect(job?.jobid).toBe(2);
      expect(job?.execute_id).toBe('exec-unique');
    });

    it('uses the numeric ID only when no execution identity was supplied', () => {
      const job = service.getJob('', 2);
      expect(job).toBeDefined();
      expect(job?.jobid).toBe(2);
    });

    it('does not retarget another execution when the requested identity disappeared', () => {
      expect(service.getJob('removed-execution', 2)).toBeUndefined();
      expect(service.getJob('', 2, 'Other')).toBeUndefined();
    });

    it('returns undefined when neither matches', () => {
      const job = service.getJob('unknown-exec', 999);
      expect(job).toBeUndefined();
    });
  });

  describe('Job Stats Updates', () => {
    it('ignores reused job IDs and out-of-order events within an execution', async () => {
      mockApiClient.invoke.mockResolvedValue([
        createMockJob({ jobid: 42, status: 'Running', stats_revision: 3 }),
      ]);
      await service.refreshJobs();
      const emit = (executeId: string, statsRevision: number, bytes: number): void =>
        jobStatsUpdated$.next({
          backendName: 'Local',
          jobId: 42,
          executeId,
          statsRevision,
          stats: { ...DEFAULT_JOB_STATS, bytes },
        });
      emit('previous-session', 100, 1000);
      expect(service.jobs()[0].stats.bytes).toBe(0);
      emit('exec-1', 5, 500);
      emit('exec-1', 4, 400);
      expect(service.jobs()[0].stats.bytes).toBe(500);
      expect(service.jobs()[0].stats_revision).toBe(5);
    });

    it('ignores stats from another backend with the same job ID', async () => {
      const initialJob = createMockJob({ jobid: 42, stats: { ...DEFAULT_JOB_STATS, bytes: 100 } });
      mockApiClient.invoke.mockResolvedValueOnce([initialJob]);
      await service.refreshJobs();
      const jobs = service.jobs();

      jobStatsUpdated$.next({
        executeId: 'exec-1',
        statsRevision: 1,
        backendName: 'Other',
        jobId: 42,
        stats: { ...DEFAULT_JOB_STATS, bytes: 900 },
      });

      expect(service.jobs()).toBe(jobs);
      expect(service.jobs()[0].stats.bytes).toBe(100);
    });

    it('updates job stats directly without invoking get_jobs', async () => {
      const initialJob = createMockJob({ jobid: 42, stats: { ...DEFAULT_JOB_STATS, bytes: 100 } });
      mockApiClient.invoke.mockResolvedValueOnce([initialJob]);
      await service.refreshJobs();

      expect(service.jobs()[0].stats.bytes).toBe(100);
      mockApiClient.invoke.mockClear();

      const newStats = { ...DEFAULT_JOB_STATS, bytes: 500, speed: 50 };
      jobStatsUpdated$.next({
        backendName: 'Local',
        jobId: 42,
        executeId: 'exec-1',
        statsRevision: 1,
        stats: newStats,
      });

      expect(service.jobs()[0].stats.bytes).toBe(500);
      expect(service.jobs()[0].stats.speed).toBe(50);
      expect(mockApiClient.invoke).not.toHaveBeenCalled();
    });
  });

  describe('Job Changes', () => {
    const change = (job: JobInfo | null, jobId = job?.jobid ?? 1, backendName = 'Local'): void =>
      jobCacheChanged$.next({ jobId, backendName, job });

    beforeEach(async () => {
      mockApiClient.invoke.mockResolvedValue([
        createMockJob({ jobid: 1, start_time: '2026-09-10T09:00:00Z' }),
      ]);
      await service.refreshJobs();
      mockApiClient.invoke.mockClear();
    });

    it('adds, updates and removes the job an event carries without loading the list', () => {
      const started = createMockJob({ jobid: 2, status: 'Running', execute_id: 'exec-2' });
      change(started);
      expect(service.jobs().map(job => job.jobid)).toEqual([2, 1]);

      change({ ...started, status: 'Completed', stats_revision: 4 });
      expect(service.jobs()[0].status).toBe('Completed');
      expect(service.jobs()[0].stats.transferring).toEqual([]);

      change(null, 2);
      expect(service.jobs().map(job => job.jobid)).toEqual([1]);
      expect(mockApiClient.invoke).not.toHaveBeenCalled();
    });

    it('ignores a late change of the same run and changes of another backend', () => {
      const job = createMockJob({ jobid: 1, start_time: '2026-09-10T09:00:00Z' });
      change({ ...job, status: 'Failed', stats_revision: 5 });
      change({ ...job, status: 'Running', stats_revision: 3 });
      expect(service.jobs()[0].status).toBe('Failed');

      change({ ...job, jobid: 7 }, 7, 'Other');
      change(null, 1, 'Other');
      expect(service.jobs().map(j => j.jobid)).toEqual([1]);
    });

    it('takes a new run under a reused id in its place by start time', () => {
      change(createMockJob({ jobid: 3, start_time: '2026-09-10T08:00:00Z' }));
      change(
        createMockJob({ jobid: 3, execute_id: 'exec-new', start_time: '2026-09-10T10:00:00Z' })
      );
      expect(service.jobs().map(job => `${job.jobid}/${job.execute_id}`)).toEqual([
        '3/exec-new',
        '1/exec-1',
      ]);
    });

    it('loads the list again for a change that arrives while it loads', async () => {
      let finish!: (jobs: JobInfo[]) => void;
      mockApiClient.invoke
        .mockReturnValueOnce(
          new Promise<JobInfo[]>(resolve => {
            finish = resolve;
          })
        )
        .mockResolvedValueOnce([createMockJob({ jobid: 1 }), createMockJob({ jobid: 2 })]);
      const refresh = service.refreshJobs();
      change(createMockJob({ jobid: 2 }));
      finish([createMockJob({ jobid: 1 })]);
      await refresh;
      expect(mockApiClient.invoke).toHaveBeenCalledTimes(2);
      expect(service.jobs()).toHaveLength(2);
    });
  });

  describe('Finished work', () => {
    let showSuccess: ReturnType<typeof vi.spyOn>;
    let instant: ReturnType<typeof vi.spyOn>;

    beforeEach(() => {
      showSuccess = vi.spyOn(TestBed.inject(NotificationService), 'showSuccess');
      instant = vi.spyOn(TestBed.inject(TranslateService), 'instant');
    });

    const end = (overrides: Partial<JobInfo>, ended = true): void =>
      jobCacheChanged$.next({
        jobId: 1,
        backendName: 'Local',
        job: createMockJob({ origin: 'filemanager', job_type: 'copy', ...overrides }),
        ended,
      });

    it('tells the user that a job they started has finished, by the name of its file', () => {
      end({ source: 'drive:docs/report.pdf' });

      expect(showSuccess).toHaveBeenCalledOnce();
      expect(instant).toHaveBeenCalledWith('fileBrowser.operations.finishedToast', {
        type: 'notification.jobTypes.copy',
        what: 'report.pdf',
        status: 'fileBrowser.operations.completed',
      });
    });

    it('tells a dry run from work that changed files', () => {
      end({ source: 'drive:docs', dry_run: true });

      expect(instant).toHaveBeenCalledWith(
        'fileBrowser.operations.finishedToast',
        expect.objectContaining({ type: 'detailShared.jobs.dryRun' })
      );
    });

    it('lets others know that it finished well', () => {
      const finished = vi.fn();
      service.finished$.subscribe(finished);
      end({ status: 'Failed' });
      expect(finished).not.toHaveBeenCalled();
      end({});
      expect(finished).toHaveBeenCalledOnce();
    });

    it('counts the items of a job with several sources', () => {
      end({ source: ['drive:a', 'drive:b', 'drive:c'] });

      expect(instant).toHaveBeenCalledWith('fileBrowser.operations.itemsCount', { count: 3 });
      expect(showSuccess).toHaveBeenCalledOnce();
    });

    it('names the destination of a job that has no source', () => {
      end({ job_type: 'index', source: '', destination: 'drive:site' });

      expect(instant).toHaveBeenCalledWith(
        'fileBrowser.operations.finishedToast',
        expect.objectContaining({ what: 'site' })
      );
    });

    it.each<[string, Partial<JobInfo>, boolean?]>([
      ['a change that did not end the job', {}, false],
      ['a job that failed', { status: 'Failed' }],
      ['a job that was stopped', { status: 'Stopped' }],
      ['a job of an automation', { origin: 'automation' }],
      [
        'a job of a workflow',
        {
          origin: 'dashboard',
          starter: {
            kind: 'workflow',
            workflowId: 'wf',
            workflowName: 'Workflow',
            nodeId: 'n',
            ancestors: [],
          },
        },
      ],
      ['an upload, which says so itself', { job_type: 'upload' }],
      ['a download, which says so itself', { job_type: 'download' }],
      ['a listing', { job_type: 'list' }],
      ['a part of another job', { parent_job_id: 7 }],
    ])('says nothing about %s', (_name, overrides, ended = true) => {
      end(overrides, ended);

      expect(showSuccess).not.toHaveBeenCalled();
    });
  });

  describe('refused starts', () => {
    const refuse = (key: string): Promise<unknown> =>
      service.trackStart(key, () => Promise.reject(new Error('no sign-in')));

    it('remembers a refused start until the same thing starts', async () => {
      await expect(refuse('photos')).rejects.toThrow('no sign-in');
      await expect(refuse('music')).rejects.toThrow();
      expect(service.refusedStarts().get('photos')?.error).toEqual(new Error('no sign-in'));

      await expect(service.trackStart('photos', async () => 7)).resolves.toBe(7);
      expect([...service.refusedStarts().keys()]).toEqual(['music']);
    });

    it('forgets them with the backend they belong to', async () => {
      await expect(refuse('photos')).rejects.toThrow();
      backendSwitched$.next('NAS');
      expect(service.refusedStarts().size).toBe(0);
    });
  });

  describe('getJobReport', () => {
    it('asks the backend for the report of one job', async () => {
      const report = { combined: ['+ a.txt'], error: [] };
      mockApiClient.invoke.mockClear();
      mockApiClient.invoke.mockResolvedValueOnce(report);

      await expect(service.getJobReport(7)).resolves.toEqual(report);
      expect(mockApiClient.invoke).toHaveBeenCalledWith('get_job_report', { jobid: 7 });
    });

    it('returns null for a job that kept no report', async () => {
      mockApiClient.invoke.mockResolvedValueOnce(null);
      await expect(service.getJobReport(8)).resolves.toBeNull();
    });
  });

  describe('areJobGroupsEqual & jobsByRemote reference stability', () => {
    it('returns true for same reference or structurally identical groups', () => {
      const jobA = createMockJob({ jobid: 1, remote_name: 'r1', status: 'Running' });
      const groupA = { r1: [jobA] };
      expect(areJobGroupsEqual(groupA, groupA)).toBe(true);

      const jobB = createMockJob({ jobid: 1, remote_name: 'r1', status: 'Running' });
      const groupB = { r1: [jobB] };
      expect(areJobGroupsEqual(groupA, groupB)).toBe(true);
    });

    it('returns true when only stats differ between job groups', () => {
      const jobA = createMockJob({
        jobid: 1,
        remote_name: 'r1',
        stats: { ...DEFAULT_JOB_STATS, bytes: 100, speed: 10 },
      });
      const jobB = createMockJob({
        jobid: 1,
        remote_name: 'r1',
        stats: { ...DEFAULT_JOB_STATS, bytes: 9000, speed: 500 },
      });
      expect(areJobGroupsEqual({ r1: [jobA] }, { r1: [jobB] })).toBe(true);
    });

    it('returns false when status, jobid, profile, or error differs', () => {
      const jobA = createMockJob({ jobid: 1, remote_name: 'r1', status: 'Running' });
      const jobDifferentStatus = createMockJob({
        jobid: 1,
        remote_name: 'r1',
        status: 'Completed',
      });
      const jobDifferentId = createMockJob({ jobid: 2, remote_name: 'r1', status: 'Running' });
      const jobDifferentProfile = createMockJob({
        jobid: 1,
        remote_name: 'r1',
        status: 'Running',
        starter: { kind: 'profile', name: 'prof-a' },
      });
      const jobDifferentError = createMockJob({
        jobid: 1,
        remote_name: 'r1',
        status: 'Running',
        error: 'disk full',
      });

      expect(areJobGroupsEqual({ r1: [jobA] }, { r1: [jobDifferentStatus] })).toBe(false);
      expect(areJobGroupsEqual({ r1: [jobA] }, { r1: [jobDifferentId] })).toBe(false);
      expect(areJobGroupsEqual({ r1: [jobA] }, { r1: [jobDifferentProfile] })).toBe(false);
      expect(areJobGroupsEqual({ r1: [jobA] }, { r1: [jobDifferentError] })).toBe(false);
    });

    it.each<Partial<JobInfo>>([
      { origin: 'quickrun' },
      { starter: { kind: 'quick_run', id: 'qr', name: 'qr' } },
      {
        starter: {
          kind: 'workflow',
          workflowId: 'workflow',
          workflowName: 'Workflow',
          nodeId: 'node',
          ancestors: [],
        },
      },
      {
        starter: {
          kind: 'workflow',
          workflowId: 'wf',
          workflowName: 'Workflow',
          nodeId: 'node',
          ancestors: [],
        },
      },
      { execute_id: 'replacement' },
      { backend_name: 'Other' },
      { start_time: '2026-10-17T00:00:00Z' },
    ])('invalidates groups when execution ownership or identity changes: %j', changes => {
      const job = createMockJob({ remote_name: 'drive' });
      expect(areJobGroupsEqual({ drive: [job] }, { drive: [{ ...job, ...changes }] })).toBe(false);
    });

    it('tells a profile from a Quick Run of the same name, and ignores an equal starter', () => {
      const profileJob = createMockJob({
        remote_name: 'drive',
        starter: { kind: 'profile', name: 'daily' },
      });
      const quickRunJob = createMockJob({
        remote_name: 'drive',
        starter: { kind: 'quick_run', id: 'qr', name: 'daily' },
      });
      const copyOfProfileJob = {
        ...profileJob,
        starter: { kind: 'profile', name: 'daily' },
      } as JobInfo;

      expect(areJobGroupsEqual({ drive: [profileJob] }, { drive: [quickRunJob] })).toBe(false);
      expect(areJobGroupsEqual({ drive: [profileJob] }, { drive: [copyOfProfileJob] })).toBe(true);
    });

    it('returns false when remotes count, keys, or array lengths differ', () => {
      const job1 = createMockJob({ jobid: 1, remote_name: 'r1' });
      const job2 = createMockJob({ jobid: 2, remote_name: 'r2' });

      expect(areJobGroupsEqual({ r1: [job1] }, { r1: [job1], r2: [job2] })).toBe(false);
      expect(areJobGroupsEqual({ r1: [job1] }, { r2: [job2] })).toBe(false);
      expect(areJobGroupsEqual({ r1: [job1] }, { r1: [job1, job2] })).toBe(false);
    });

    it('preserves jobsByRemote signal reference when jobStatsUpdated arrives', async () => {
      const initialJob = createMockJob({
        jobid: 77,
        remote_name: 'my-remote',
        status: 'Running',
        stats: { ...DEFAULT_JOB_STATS, bytes: 100 },
      });
      mockApiClient.invoke.mockResolvedValueOnce([initialJob]);
      await service.refreshJobs();

      const initialGroupRef = service.jobsByRemote();
      expect(initialGroupRef['my-remote']).toHaveLength(1);

      // Emit high-frequency transfer telemetry
      jobStatsUpdated$.next({
        executeId: 'exec-1',
        statsRevision: 2,
        jobId: 77,
        backendName: 'Local',
        stats: { ...DEFAULT_JOB_STATS, bytes: 200, speed: 50 },
      });

      const updatedGroupRef = service.jobsByRemote();
      // Reference should be preserved to stop downstream remote-card re-evaluation
      expect(updatedGroupRef).toBe(initialGroupRef);
    });
  });

  describe('snapshot refreshes', () => {
    it.each([
      { executeId: 'exec-1', eventRevision: 5, snapshotRevision: 6, expectedBytes: 100 },
      { executeId: 'exec-1', eventRevision: 7, snapshotRevision: 6, expectedBytes: 900 },
      { executeId: 'old-execution', eventRevision: 100, snapshotRevision: 6, expectedBytes: 100 },
    ])('merges in-flight telemetry by execution and revision: %j', async scenario => {
      await service.refreshJobs();
      let finish!: (jobs: JobInfo[]) => void;
      mockApiClient.invoke.mockReturnValueOnce(
        new Promise<JobInfo[]>(resolve => {
          finish = resolve;
        })
      );
      const refresh = service.refreshJobs();
      jobStatsUpdated$.next({
        backendName: 'Local',
        jobId: 42,
        executeId: scenario.executeId,
        statsRevision: scenario.eventRevision,
        stats: { ...DEFAULT_JOB_STATS, bytes: 900 },
      });
      jobStatsUpdated$.next({
        backendName: 'Local',
        jobId: 42,
        executeId: scenario.executeId,
        statsRevision: scenario.eventRevision - 1,
        stats: { ...DEFAULT_JOB_STATS, bytes: 800 },
      });
      finish([
        createMockJob({
          jobid: 42,
          status: 'Running',
          stats_revision: scenario.snapshotRevision,
          stats: { ...DEFAULT_JOB_STATS, bytes: 100 },
        }),
      ]);
      await refresh;
      expect(service.jobs()[0].stats.bytes).toBe(scenario.expectedBytes);
    });

    it('serializes overlapping requests into one trailing refresh', async () => {
      await service.refreshJobs();
      mockApiClient.invoke.mockClear();
      let finish!: (jobs: JobInfo[]) => void;
      mockApiClient.invoke
        .mockReturnValueOnce(
          new Promise<JobInfo[]>(resolve => {
            finish = resolve;
          })
        )
        .mockResolvedValueOnce([createMockJob({ jobid: 2 })]);
      const first = service.refreshJobs();
      const second = service.refreshJobs();
      const third = service.refreshJobs();
      expect(mockApiClient.invoke).toHaveBeenCalledTimes(1);
      finish([createMockJob({ jobid: 1 })]);
      await Promise.all([first, second, third]);
      expect(mockApiClient.invoke).toHaveBeenCalledTimes(2);
      expect(service.jobs()[0].jobid).toBe(2);
    });

    it('preserves running telemetry received while a snapshot is loading', async () => {
      await service.refreshJobs();
      let finish!: (jobs: JobInfo[]) => void;
      mockApiClient.invoke.mockReturnValueOnce(
        new Promise<JobInfo[]>(resolve => {
          finish = resolve;
        })
      );
      const refresh = service.refreshJobs();
      jobStatsUpdated$.next({
        executeId: 'exec-1',
        statsRevision: 3,
        backendName: 'Local',
        jobId: 42,
        stats: { ...DEFAULT_JOB_STATS, bytes: 900 },
      });
      jobStatsUpdated$.next({
        executeId: 'exec-1',
        statsRevision: 4,
        backendName: 'Local',
        jobId: 42,
        stats: { ...DEFAULT_JOB_STATS, bytes: 950 },
      });
      finish([
        createMockJob({
          jobid: 42,
          status: 'Running',
          stats: { ...DEFAULT_JOB_STATS, bytes: 100 },
        }),
      ]);
      await refresh;
      expect(service.jobs()[0].stats.bytes).toBe(950);
    });

    it('discards the previous backend snapshot and refreshes the new selection', async () => {
      await service.refreshJobs();
      let finish!: (jobs: JobInfo[]) => void;
      mockApiClient.invoke
        .mockReturnValueOnce(
          new Promise<JobInfo[]>(resolve => {
            finish = resolve;
          })
        )
        .mockResolvedValueOnce([createMockJob({ backend_name: 'Other' })]);
      const refresh = service.refreshJobs();
      backendSwitched$.next('Other');
      expect(service.jobs()).toEqual([]);
      finish([createMockJob({ backend_name: 'Local' })]);
      await refresh;
      expect(service.jobs()[0].backend_name).toBe('Other');
      jobStatsUpdated$.next({
        executeId: 'exec-1',
        statsRevision: 5,
        backendName: 'Local',
        jobId: 1,
        stats: { ...DEFAULT_JOB_STATS, bytes: 999 },
      });
      expect(service.jobs()[0].stats.bytes).toBe(0);
    });

    it('sorts snapshots once and isolates dashboard profiles from workflow and quick-run jobs', async () => {
      await service.refreshJobs();
      mockApiClient.invoke.mockResolvedValueOnce([
        createMockJob({
          jobid: 50,
          starter: { kind: 'profile', name: 'daily' },
          start_time: '2026-10-01T10:00:00Z',
        }),
        createMockJob({
          jobid: 1,
          starter: { kind: 'profile', name: 'daily' },
          status: 'Running',
          start_time: '2026-10-02T10:00:00Z',
        }),
        createMockJob({
          jobid: 60,
          starter: { kind: 'quick_run', id: 'qr', name: 'qr' },
          start_time: '2026-10-03T10:00:00Z',
        }),
        createMockJob({
          jobid: 61,
          starter: {
            kind: 'workflow',
            workflowId: 'flow',
            workflowName: 'Workflow',
            nodeId: 'node',
            ancestors: [],
          },
          start_time: '2026-10-04T10:00:00Z',
        }),
        createMockJob({
          jobid: 62,
          starter: { kind: 'quick_run', id: 'qr', name: 'qr' },
          parent_job_id: 60,
          start_time: '2026-10-05T10:00:00Z',
        }),
      ]);
      await service.refreshJobs();
      expect(service.jobs().map(job => job.jobid)).toEqual([62, 61, 60, 1, 50]);
      expect(service.getLatestJobForRemote('remote', 'daily', 'sync')?.jobid).toBe(1);
      expect(service.getLatestJobForQuickRun('qr')?.jobid).toBe(60);
    });

    it('prefers the selected workflow node over an unrelated execution of the same quick run', async () => {
      await service.refreshJobs();
      mockApiClient.invoke.mockResolvedValueOnce([
        createMockJob({
          jobid: 1,
          starter: {
            kind: 'quick_run',
            id: 'qr',
            name: 'qr',
            workflow: {
              workflowId: 'selected',
              workflowName: 'Workflow',
              nodeId: 'node',
              ancestors: [],
            },
          },
        }),
        createMockJob({
          jobid: 2,
          starter: {
            kind: 'quick_run',
            id: 'qr',
            name: 'qr',
            workflow: {
              workflowId: 'other',
              workflowName: 'Workflow',
              nodeId: 'node',
              ancestors: [],
            },
          },
        }),
      ]);
      await service.refreshJobs();
      expect(service.getLatestJobForWorkflowNode('selected', 'node', 'qr')?.jobid).toBe(1);
      expect(service.getLatestJobForWorkflowNode('missing', 'node', 'qr')).toBeNull();
    });
  });
  describe('file rows of a finished job', () => {
    const row = (name: string): CompletedTransfer => ({
      name,
      size: 1,
      bytes: 1,
      checked: false,
      error: '',
      jobid: 1,
      status: 'completed',
    });

    it('keeps a finished job in the list without its rows, as the backend sends it', async () => {
      mockApiClient.invoke.mockResolvedValue([createMockJob({ jobid: 7, status: 'Failed' })]);
      await service.refreshJobs();
      jobStatsUpdated$.next({
        backendName: 'Local',
        jobId: 7,
        executeId: 'exec-1',
        statsRevision: 3,
        stats: { ...DEFAULT_JOB_STATS, bytes: 5, completed: [row('a')] },
      });
      const listed = service.jobs()[0];
      expect(listed.stats.bytes).toBe(5);
      expect(listed.stats.completed).toEqual([]);
    });

    it('fetches the rows of the run it shows, again when it changes, and keeps them meanwhile', async () => {
      const job = signal<JobInfo | null>(
        createMockJob({ jobid: 7, stats_revision: 1, stats: { ...DEFAULT_JOB_STATS, bytes: 9 } })
      );
      let answer: (stats: unknown) => void = () => undefined;
      mockApiClient.invoke.mockImplementation(
        (command: string) =>
          new Promise(resolve => (command === 'get_job_stats' ? (answer = resolve) : resolve([])))
      );
      const stats = TestBed.runInInjectionContext(() => service.detailedStats(job));
      TestBed.tick();
      // Until the answer comes, the figures the list has.
      expect(stats()?.bytes).toBe(9);
      expect(stats()?.completed).toEqual([]);
      answer({ bytes: 1, completed: [row('a')] });
      await vi.waitFor(() => expect(stats()?.completed).toEqual([row('a')]));
      expect(mockApiClient.invoke).toHaveBeenCalledWith('get_job_stats', {
        jobid: 7,
        executeId: 'exec-1',
      });
      // The list's figures are newer than the fetched ones.
      expect(stats()?.bytes).toBe(9);

      job.update(current => current && { ...current, stats_revision: 2 });
      TestBed.tick();
      expect(stats()?.completed).toEqual([row('a')]);
      answer({ completed: [row('a'), row('b')] });
      await vi.waitFor(() => expect(stats()?.completed).toHaveLength(2));

      // Another run under the same id shows none of them.
      job.set(createMockJob({ jobid: 7, execute_id: 'exec-2', stats_revision: 1 }));
      TestBed.tick();
      expect(stats()?.completed).toEqual([]);
    });

    it("uses a running job's own rows without fetching", () => {
      const job = signal<JobInfo | null>(
        createMockJob({
          status: 'Running',
          stats: { ...DEFAULT_JOB_STATS, completed: [row('live')] },
        })
      );
      const stats = TestBed.runInInjectionContext(() => service.detailedStats(job));
      TestBed.tick();
      expect(stats()?.completed).toEqual([row('live')]);
      expect(mockApiClient.invoke).not.toHaveBeenCalledWith('get_job_stats', expect.anything());
    });
  });
});
