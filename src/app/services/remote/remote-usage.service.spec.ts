import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { beforeEach, describe, expect, it } from 'vitest';
import { Automation, JobInfo, MountedRemote, QuickRun, ServeListItem } from '@app/types';
import { RemoteFacadeService } from '../facade/remote-facade.service';
import { JobManagementService } from '../operations/job-management.service';
import { QuickRunService } from '../flow/quick-run.service';
import { AutomationService } from '../operations/automation.service';
import { MountManagementService } from '../operations/mount-management.service';
import { ServeManagementService } from '../operations/serve-management.service';
import { RemoteUsageService } from './remote-usage.service';

describe('RemoteUsageService', () => {
  const mounts = signal<MountedRemote[]>([]);
  const serves = signal<ServeListItem[]>([]);
  const jobs = signal<JobInfo[]>([]);
  const quickRuns = signal<QuickRun[]>([]);
  const automations = signal<Automation[]>([]);
  const settings: Record<string, object | undefined> = {};
  let service: RemoteUsageService;

  beforeEach(() => {
    mounts.set([]);
    serves.set([]);
    jobs.set([]);
    quickRuns.set([]);
    automations.set([]);
    for (const name of Object.keys(settings)) delete settings[name];
    TestBed.configureTestingModule({
      providers: [
        {
          provide: RemoteFacadeService,
          useValue: {
            getRemoteSettings: (name: string): object | undefined => settings[name],
          },
        },
        { provide: JobManagementService, useValue: { jobs } },
        { provide: QuickRunService, useValue: { quickRuns } },
        { provide: AutomationService, useValue: { automations } },
        {
          provide: MountManagementService,
          useValue: {
            getMountsForRemoteProfile: (remote: string): MountedRemote[] =>
              mounts().filter(m => m.fs.startsWith(`${remote}:`)),
          },
        },
        {
          provide: ServeManagementService,
          useValue: {
            getServesForRemoteProfile: (remote: string): ServeListItem[] =>
              serves().filter(s => s.params.fs.startsWith(`${remote}:`)),
          },
        },
      ],
    });
    service = TestBed.inject(RemoteUsageService);
  });

  it('finds what runs and what is saved for one remote and leaves the others out', () => {
    mounts.set([
      { fs: 'drive:', mount_point: '/mnt/a' },
      { fs: 'nas:', mount_point: '/mnt/b' },
    ] as MountedRemote[]);
    serves.set([
      { id: 's1', addr: ':8080', params: { fs: 'drive:', type: 'http' } },
      { id: 's2', addr: ':8081', params: { fs: 'nas:', type: 'http' } },
    ] as ServeListItem[]);
    quickRuns.set([
      { id: 'q1', remoteName: 'drive' },
      { id: 'q2', remoteName: 'nas' },
    ] as QuickRun[]);
    automations.set([{ id: 'a1', remoteName: 'nas' }] as Automation[]);
    settings['drive'] = { syncConfigs: { daily: {} } };

    const usage = service.usage('drive');
    expect(usage.mounts.map(m => m.mount_point)).toEqual(['/mnt/a']);
    expect(usage.serves.map(s => s.id)).toEqual(['s1']);
    expect(usage.quickRuns.map(q => q.id)).toEqual(['q1']);
    expect(usage.automations).toEqual([]);
    expect(usage.profiles.map(p => [p.type, p.name])).toEqual([['sync', 'daily']]);
    expect(service.usage('missing')).toEqual({
      mounts: [],
      serves: [],
      jobs: [],
      profiles: [],
      quickRuns: [],
      automations: [],
    });
  });

  it('counts a job only while it runs, and matches the remote with or without its colon', () => {
    jobs.set([
      { jobid: 1, status: 'Running', remote_name: 'drive:' },
      { jobid: 2, status: 'Running', remote_name: 'drive' },
      { jobid: 3, status: 'Completed', remote_name: 'drive' },
      { jobid: 4, status: 'Running', remote_name: 'drive2:' },
    ] as JobInfo[]);
    expect(service.usage('drive').jobs.map(j => j.jobid)).toEqual([1, 2]);
  });
});
