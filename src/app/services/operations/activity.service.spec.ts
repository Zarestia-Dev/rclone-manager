import { TestBed } from '@angular/core/testing';
import { provideTranslateService } from '@ngx-translate/core';
import { Subject } from 'rxjs';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { Activity, ActivityChange, ActivitySnapshot } from '@app/types';
import { ApiClientService } from '../infrastructure/platform/api-client.service';
import { PathService } from '../infrastructure/platform/path.service';
import { EventListenersService } from '../infrastructure/system/event-listeners.service';
import { ActivityService } from './activity.service';
import { MountManagementService } from './mount-management.service';
import { ServeManagementService } from './serve-management.service';

describe('ActivityService', () => {
  const invoke = vi.fn();
  let changed: Subject<ActivityChange>;
  let ready: Subject<void>;
  let switched: Subject<string>;

  const flush = (): Promise<void> => new Promise(resolve => setTimeout(resolve));
  const snapshot = (...activities: Activity[]): ActivitySnapshot => ({
    backendName: 'Local',
    activities,
  });
  const change = (activity: Activity, backendName = 'Local'): ActivityChange => ({
    backendName,
    id: activity.id,
    activity,
  });
  const starting = (over: Partial<Activity> = {}): Activity => ({
    id: 'a',
    operation: 'mount',
    state: 'starting',
    remoteName: 'drive',
    fs: 'drive:',
    starter: { kind: 'profile', name: 'Daily' },
    resource: { kind: 'mount', mountPoint: '/mnt', mountedOn: null, mountType: null },
    ...over,
  });

  beforeEach(() => {
    changed = new Subject();
    ready = new Subject();
    switched = new Subject();
    invoke.mockReset().mockResolvedValue(snapshot());
    TestBed.configureTestingModule({
      providers: [
        provideTranslateService(),
        { provide: ApiClientService, useValue: { invoke } },
        {
          provide: PathService,
          useValue: { getRemoteNameFromFs: (fs: string): string => fs.split(':')[0] },
        },
        {
          provide: EventListenersService,
          useValue: {
            listenToActivityChanged: (): Subject<ActivityChange> => changed,
            listenToRcloneEngineReady: (): Subject<void> => ready,
            listenToBackendSwitched: (): Subject<string> => switched,
          },
        },
      ],
    });
  });

  it('shows a mount that was already starting when the page loaded, until it runs', async () => {
    invoke.mockResolvedValue(snapshot(starting()));
    const service = TestBed.inject(ActivityService);
    const mounts = TestBed.inject(MountManagementService);
    await flush();

    expect(service.actionsByRemote()).toEqual({
      drive: [{ type: 'mount', profileName: 'Daily', operationType: 'mount' }],
    });
    expect(mounts.mountedRemotes()).toEqual([]);

    changed.next(change(starting({ state: 'running' })));
    expect(service.actionsByRemote()).toEqual({});
    expect(mounts.mountedRemotes()[0].mount_point).toBe('/mnt');
    expect(mounts.getMountsForRemoteProfile('drive', 'Daily')).toHaveLength(1);
    expect(mounts.getMountsForRemoteProfile('drive', 'Other')).toEqual([]);
    // The change carried the mount: the list was not asked for again.
    expect(invoke).toHaveBeenCalledTimes(1);
  });

  it('lists a transfer under the remote of its profile, not the one it reads from', async () => {
    invoke.mockResolvedValue(
      snapshot(starting({ operation: 'sync', fs: '/home/photos', resource: null }))
    );
    const service = TestBed.inject(ActivityService);
    await flush();
    expect(Object.keys(service.actionsByRemote())).toEqual(['drive']);
  });

  it('keeps a stopping serve listed and drops it once it is gone', async () => {
    const serve = starting({
      operation: 'serve',
      state: 'stopping',
      starter: { kind: 'quick_run', id: 'qr', name: 'Share' },
      resource: {
        kind: 'serve',
        id: 'http-1',
        addr: ':80',
        params: { fs: 'drive:', type: 'http' },
      },
    });
    invoke.mockResolvedValue(snapshot(serve));
    const service = TestBed.inject(ActivityService);
    const serves = TestBed.inject(ServeManagementService);
    await flush();

    expect(serves.runningServes().map(s => s.id)).toEqual(['http-1']);
    expect(service.actionsByQuickRun()).toEqual({ qr: 'stop' });
    // A Quick Run is not the work of a profile of the remote.
    expect(service.actionsByRemote()).toEqual({});

    changed.next({ backendName: 'Local', id: 'a', activity: null });
    expect(serves.runningServes()).toEqual([]);
    expect(service.actionsByQuickRun()).toEqual({});
  });

  it('asks again when a change arrives while the list loads', async () => {
    let answer!: (value: ActivitySnapshot) => void;
    invoke.mockReturnValueOnce(new Promise(resolve => (answer = resolve)));
    invoke.mockResolvedValue(snapshot(starting({ state: 'running' })));
    const service = TestBed.inject(ActivityService);

    changed.next(change(starting({ state: 'running' })));
    answer(snapshot(starting()));
    await flush();

    expect(invoke).toHaveBeenCalledTimes(2);
    expect(service.activities()[0].state).toBe('running');
  });

  it('loads again when the engine is ready or the connection is back', async () => {
    const service = TestBed.inject(ActivityService);
    await flush();
    invoke.mockResolvedValue(snapshot(starting()));
    ready.next();
    await flush();
    expect(service.activities()).toHaveLength(1);
  });

  it('shows only the selected backend', async () => {
    const service = TestBed.inject(ActivityService);
    await flush();
    changed.next(change(starting(), 'NAS'));
    expect(service.activities()).toEqual([]);

    invoke.mockResolvedValue({ backendName: 'NAS', activities: [starting()] });
    switched.next('NAS');
    await flush();
    expect(service.activities()).toHaveLength(1);
    changed.next({ backendName: 'Local', id: 'a', activity: null });
    expect(service.activities()).toHaveLength(1);
  });

  it('works on after a load that failed', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    invoke.mockRejectedValueOnce(new Error('offline')).mockResolvedValue(snapshot(starting()));
    const service = TestBed.inject(ActivityService);
    await flush();
    expect(service.activities()).toEqual([]);
    changed.next(change(starting()));
    await flush();
    expect(service.activities()).toHaveLength(1);
    error.mockRestore();
  });

  it('has the backend list its mounts again and follows the rename of a profile', async () => {
    const service = TestBed.inject(ActivityService);
    await flush();
    await service.recheck('mount');
    expect(invoke.mock.calls.slice(-2).map(call => call[0])).toEqual([
      'refresh_activities',
      'get_activities',
    ]);
    await service.renameProfile('serve', 'drive', 'Old', 'New');
    expect(invoke).toHaveBeenLastCalledWith('rename_activity_profile', {
      operation: 'serve',
      remoteName: 'drive',
      oldName: 'Old',
      newName: 'New',
    });
  });
});
