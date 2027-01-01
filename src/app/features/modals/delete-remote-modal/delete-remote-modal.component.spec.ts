import { MountManagementService } from 'src/app/services/operations/mount-management.service';
import { ServeManagementService } from 'src/app/services/operations/serve-management.service';
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { MatDialogRef, MAT_DIALOG_DATA } from '@angular/material/dialog';
import { provideTranslateService } from '@ngx-translate/core';
import { signal } from '@angular/core';

import { DeleteRemoteModalComponent, DeleteRemoteModalData } from './delete-remote-modal.component';
import { RemoteFacadeService } from 'src/app/services/facade/remote-facade.service';
import { JobManagementService } from 'src/app/services/operations/job-management.service';
import { QuickRunService } from 'src/app/services/flow/quick-run.service';
import { AutomationService } from 'src/app/services/operations/automation.service';
import { WorkflowStorageService } from 'src/app/services/flow/workflow-storage.service';
import { IconService } from 'src/app/services/ui/icon.service';
import { PathService } from 'src/app/services/infrastructure/platform/path.service';
import { Automation, JobInfo, MountedRemote, QuickRun, Remote, ServeListItem } from '@app/types';
import { WorkflowRef } from 'src/app/flow/workflow/types/workflow.types';

describe('DeleteRemoteModalComponent', () => {
  let fixture: ComponentFixture<DeleteRemoteModalComponent>;
  let component: DeleteRemoteModalComponent;
  let dialogRefSpy: { close: ReturnType<typeof vi.fn> };
  let remoteFacadeSpy: {
    getRemote: ReturnType<typeof vi.fn>;
    mountedRemotes: ReturnType<typeof signal<MountedRemote[]>>;
    runningServes: ReturnType<typeof signal<ServeListItem[]>>;
    getRemoteSettings: ReturnType<typeof vi.fn>;
  };
  let jobServiceSpy: {
    jobs: ReturnType<typeof signal<JobInfo[]>>;
  };
  let quickRunServiceSpy: {
    quickRuns: ReturnType<typeof signal<QuickRun[]>>;
  };
  let automationServiceSpy: {
    automations: ReturnType<typeof signal<Automation[]>>;
  };
  let workflowStorageSpy: {
    listWorkflowsUsingRemote: ReturnType<typeof vi.fn>;
  };
  let pathServiceSpy: {
    getRemoteNameFromFs: ReturnType<typeof vi.fn>;
  };
  let iconServiceSpy: {
    getIconName: ReturnType<typeof vi.fn>;
  };

  const mockData: DeleteRemoteModalData = {
    remoteName: 'test-remote',
  };

  beforeEach(async () => {
    dialogRefSpy = { close: vi.fn() };
    remoteFacadeSpy = {
      getRemote: vi.fn((name: string) =>
        name === 'test-remote' ? ({ name, type: 'drive' } as Remote) : undefined
      ),
      mountedRemotes: signal<MountedRemote[]>([]),
      runningServes: signal<ServeListItem[]>([]),
      getRemoteSettings: vi.fn().mockReturnValue({
        syncConfigs: {
          'default-profile': { source: 'a', destination: 'b' },
        },
        mountConfigs: {
          'mount-profile': { mountPoint: '/mnt' },
        },
      }),
    };
    jobServiceSpy = {
      jobs: signal<JobInfo[]>([]),
    };
    quickRunServiceSpy = {
      quickRuns: signal<QuickRun[]>([]),
    };
    automationServiceSpy = {
      automations: signal<Automation[]>([]),
    };
    workflowStorageSpy = {
      listWorkflowsUsingRemote: vi.fn().mockResolvedValue([]),
    };
    pathServiceSpy = {
      getRemoteNameFromFs: vi.fn((fs: string) => (fs ? fs.split(':')[0] : '')),
    };
    iconServiceSpy = {
      getIconName: vi.fn((type: string) => `icon-${type}`),
    };

    await TestBed.configureTestingModule({
      imports: [DeleteRemoteModalComponent],
      providers: [
        provideTranslateService(),
        { provide: MatDialogRef, useValue: dialogRefSpy },
        { provide: MAT_DIALOG_DATA, useValue: mockData },
        {
          provide: MountManagementService,
          useValue: {
            getMountsForRemoteProfile: (remote: string): MountedRemote[] =>
              remoteFacadeSpy.mountedRemotes().filter(m => m.fs.startsWith(`${remote}:`)),
          },
        },
        {
          provide: ServeManagementService,
          useValue: {
            getServesForRemoteProfile: (remote: string): ServeListItem[] =>
              remoteFacadeSpy.runningServes().filter(s => s.params.fs.startsWith(`${remote}:`)),
          },
        },
        { provide: RemoteFacadeService, useValue: remoteFacadeSpy },
        { provide: JobManagementService, useValue: jobServiceSpy },
        { provide: QuickRunService, useValue: quickRunServiceSpy },
        { provide: AutomationService, useValue: automationServiceSpy },
        { provide: WorkflowStorageService, useValue: workflowStorageSpy },
        { provide: PathService, useValue: pathServiceSpy },
        { provide: IconService, useValue: iconServiceSpy },
      ],
    }).compileComponents();

    fixture = TestBed.createComponent(DeleteRemoteModalComponent);
    component = fixture.componentInstance;
    fixture.detectChanges();
  });

  it('should create the component with initial data', () => {
    expect(component).toBeTruthy();
    expect(component.remoteName).toBe('test-remote');
    expect(component.remoteType()).toBe('drive');
    expect(component.lists().map(({ title }) => title)).toEqual(['home.deleteRemote.deletedTitle']);
  });

  it('should detect active mounts, serves, and jobs', () => {
    remoteFacadeSpy.mountedRemotes.set([
      { fs: 'test-remote:folder', mount_point: '/mnt/test' } as unknown as MountedRemote,
      { fs: 'other:folder', mount_point: '/mnt/other' } as unknown as MountedRemote,
    ]);
    remoteFacadeSpy.runningServes.set([
      {
        id: 'serve-1',
        addr: '127.0.0.1:8080',
        params: { fs: 'test-remote:serve', type: 'webdav' },
      } as unknown as ServeListItem,
      {
        id: 'serve-2',
        addr: '127.0.0.1:8081',
        params: { fs: 'other:serve', type: 'http' },
      } as unknown as ServeListItem,
    ]);
    jobServiceSpy.jobs.set([
      {
        jobid: 1,
        remote_name: 'test-remote',
        job_type: 'sync',
        status: 'Running',
      } as unknown as JobInfo,
      {
        jobid: 2,
        remote_name: 'test-remote',
        job_type: 'copy',
        status: 'Finished',
      } as unknown as JobInfo,
      {
        jobid: 3,
        remote_name: 'other',
        job_type: 'sync',
        status: 'Running',
      } as unknown as JobInfo,
      // The file browser names the remote as rclone writes it.
      {
        jobid: 4,
        remote_name: 'test-remote:',
        job_type: 'copy',
        status: 'Running',
      } as unknown as JobInfo,
    ]);

    const [stops] = component.lists();
    expect(stops.title).toBe('home.deleteRemote.activeOperationsTitle');
    expect(stops.rows.map(({ detail }) => detail)).toEqual([
      '/mnt/test',
      '127.0.0.1:8080',
      '#1',
      '#4',
    ]);
    fixture.detectChanges();
    expect((fixture.nativeElement as HTMLElement).querySelectorAll('li').length).toBe(5);
  });

  it('should correctly list saved profiles from remote settings', () => {
    const [{ rows }] = component.lists();
    expect(rows).toHaveLength(1);
    expect(rows[0].detail).toContain(': default-profile');
    expect(rows[0].detail).toContain(': mount-profile');
  });

  it('should filter associated quick runs and automations by remoteName', () => {
    quickRunServiceSpy.quickRuns.set([
      {
        id: 'qr-1',
        name: 'QR 1',
        remoteName: 'test-remote',
        operationType: 'sync',
      } as unknown as QuickRun,
      {
        id: 'qr-2',
        name: 'QR 2',
        remoteName: 'other',
        operationType: 'copy',
      } as unknown as QuickRun,
    ]);
    automationServiceSpy.automations.set([
      {
        id: 'auto-1',
        profileName: 'Auto 1',
        remoteName: 'test-remote',
      } as unknown as Automation,
      {
        id: 'auto-2',
        profileName: 'Auto 2',
        remoteName: 'other',
      } as unknown as Automation,
    ]);

    const [{ rows }] = component.lists();
    expect(rows.slice(1).map(({ detail }) => detail)).toEqual(['QR 1', 'Auto 1']);
  });

  describe('workflows that use the remote', () => {
    const used: WorkflowRef[] = [
      { id: 'wf-1', name: 'Nightly backup', description: 'Copies the photos' },
      { id: 'wf-2', name: 'Cleanup' },
    ];

    async function openWith(list: Promise<WorkflowRef[]>): Promise<void> {
      workflowStorageSpy.listWorkflowsUsingRemote.mockReturnValue(list);
      fixture = TestBed.createComponent(DeleteRemoteModalComponent);
      component = fixture.componentInstance;
      fixture.detectChanges();
      await fixture.whenStable();
    }

    it('asks the backend, which reads nodes the way the engine does, instead of guessing from node settings', async () => {
      await openWith(Promise.resolve(used));
      expect(workflowStorageSpy.listWorkflowsUsingRemote).toHaveBeenLastCalledWith('test-remote');
    });

    it('lists what the backend answers', async () => {
      await openWith(Promise.resolve(used));
      expect(component.workflowsList()).toEqual(used);
    });

    it('lists nothing before the answer arrives and when nothing uses the remote', async () => {
      let answer!: (list: WorkflowRef[]) => void;
      await openWith(new Promise<WorkflowRef[]>(resolve => (answer = resolve)));
      expect(component.workflowsList()).toEqual([]);
      answer([]);
      await fixture.whenStable();
      expect(component.workflowsList()).toEqual([]);
    });

    it('still opens when the lookup fails', async () => {
      const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
      await openWith(Promise.reject(new Error('locked')));
      expect(component.workflowsList()).toEqual([]);
      expect(error).toHaveBeenCalled();
    });
  });

  it('should close dialog with true on confirm', () => {
    component.onConfirm();
    expect(dialogRefSpy.close).toHaveBeenCalledWith(true);
  });

  it('should close dialog with false on cancel', () => {
    component.onCancel();
    expect(dialogRefSpy.close).toHaveBeenCalledWith(false);
  });

  it('closes without deleting on Escape, through the shared modal directive', () => {
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    expect(dialogRefSpy.close).toHaveBeenCalledOnce();
    expect(dialogRefSpy.close).not.toHaveBeenCalledWith(true);
  });
});
