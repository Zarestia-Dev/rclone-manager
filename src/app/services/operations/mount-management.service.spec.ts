import { TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { provideTranslateService } from '@ngx-translate/core';
import { describe, expect, it, vi } from 'vitest';
import { Activity } from '@app/types';
import { ApiClientService } from '../infrastructure/platform/api-client.service';
import { PathService } from '../infrastructure/platform/path.service';
import { ActivityService } from './activity.service';
import { MountManagementService } from './mount-management.service';

describe('MountManagementService', () => {
  const invoke = vi.fn().mockResolvedValue(undefined);

  function create(activities: Activity[]): MountManagementService {
    TestBed.configureTestingModule({
      providers: [
        provideTranslateService(),
        { provide: ApiClientService, useValue: { invoke } },
        {
          provide: PathService,
          useValue: { getRemoteNameFromFs: (fs: string): string => fs.split(':')[0] },
        },
        { provide: ActivityService, useValue: { activities: signal(activities) } },
      ],
    });
    return TestBed.inject(MountManagementService);
  }

  it('describes a running mount with what started it and leaves other work out', () => {
    const service = create([
      {
        id: 'a',
        operation: 'mount',
        state: 'running',
        remoteName: 'drive',
        fs: 'drive:photos',
        starter: { kind: 'profile', name: 'Daily' },
        origin: 'dashboard',
        executeId: 'run-1',
        resource: { kind: 'mount', mountPoint: '/mnt', mountedOn: null, mountType: 'mount2' },
      },
      {
        id: 'b',
        operation: 'copy',
        state: 'starting',
        remoteName: 'drive',
        fs: 'drive:',
        resource: null,
      },
    ]);
    expect(service.mountedRemotes()).toEqual([
      {
        fs: 'drive:photos',
        mount_point: '/mnt',
        starter: { kind: 'profile', name: 'Daily' },
        origin: 'dashboard',
        execute_id: 'run-1',
        mounted_on: undefined,
        mount_type: 'mount2',
      },
    ]);
    expect(Object.keys(service.mountsByRemote())).toEqual(['drive']);
  });

  it('sends the unmount command with the mount point and remote', async () => {
    await create([]).unmountRemote('saf://drive', 'drive');
    expect(invoke).toHaveBeenCalledWith('unmount_remote', {
      mountPoint: 'saf://drive',
      remoteName: 'drive',
    });
  });
});
