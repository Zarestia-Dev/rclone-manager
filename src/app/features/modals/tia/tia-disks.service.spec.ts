import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PathService } from 'src/app/services/infrastructure/platform/path.service';
import { BackendService } from 'src/app/services/infrastructure/system/backend.service';
import { WizardService } from 'src/app/services/flow/wizard.service';
import { MountManagementService } from 'src/app/services/operations/mount-management.service';
import { RemoteManagementService } from 'src/app/services/remote/remote-management.service';
import { TiaDisksService } from './tia-disks.service';

describe('TiaDisksService', () => {
  const getLocalDrives = vi.fn();
  const localUsage = vi.fn();
  const mountedRemotes = signal<{ mount_point: string }[]>([]);
  const isAndroid = signal(false);
  const style = signal('posix');

  const disks = (usages: Record<string, { free: number; total: number } | undefined>): void => {
    getLocalDrives.mockResolvedValue(
      Object.keys(usages).map(name => ({ name, label: `label ${name}`, file_system: '' }))
    );
    localUsage.mockImplementation(async (path: string) => usages[path]);
  };
  const read = async (): Promise<string[]> =>
    (await TestBed.inject(TiaDisksService).read()).map(({ path }) => path);

  beforeEach(() => {
    vi.resetAllMocks();
    mountedRemotes.set([]);
    isAndroid.set(false);
    style.set('posix');
    TestBed.configureTestingModule({
      providers: [
        TiaDisksService,
        { provide: RemoteManagementService, useValue: { getLocalDrives } },
        { provide: WizardService, useValue: { localUsage } },
        { provide: MountManagementService, useValue: { mountedRemotes } },
        { provide: BackendService, useValue: { isAndroid } },
        { provide: PathService, useValue: { enginePathStyle: style } },
      ],
    });
  });
  afterEach(() => vi.useRealTimers());

  it('lists a disk once, whatever folders on it are listed too', async () => {
    disks({
      '/home/me': { free: 401, total: 1000 },
      '/': { free: 400, total: 1000 },
      '/mnt/a': { free: 90, total: 100 },
      '/mnt/b': { free: 90, total: 100 },
      '/home/me/Desktop': undefined,
    });
    expect(await read()).toEqual(['/', '/mnt/a', '/mnt/b']);
  });

  it('keeps a home folder that is on a disk of its own', async () => {
    disks({
      '/home/me': { free: 5, total: 2000 },
      '/': { free: 400, total: 1000 },
      '/home/me/Music': { free: 5, total: 2000 },
    });
    expect(await read()).toEqual(['/', '/home/me']);
  });

  it('knows the folders on a Windows drive', async () => {
    style.set('windows');
    disks({
      'C:\\Users\\me': { free: 4, total: 1000 },
      'C:\\': { free: 4, total: 1000 },
      'D:\\': { free: 4, total: 1000 },
    });
    expect(await read()).toEqual(['C:\\', 'D:\\']);
  });

  it('does not count mounted clouds', async () => {
    style.set('windows');
    mountedRemotes.set([{ mount_point: 'x:' }]);
    disks({
      'C:\\': { free: 4, total: 1000 },
      'X:\\': { free: 9, total: 15 },
      // Mounted by another rclone, from a cloud that does not tell its size.
      'Y:\\': { free: 2 ** 50, total: 2 ** 50 + 7 },
    });
    getLocalDrives.mockResolvedValue([
      ...(await getLocalDrives()),
      { name: 'Z:\\', label: '', file_system: 'fuse.rclone' },
    ]);
    expect(await read()).toEqual(['C:\\']);
    expect(localUsage).not.toHaveBeenCalledWith('X:\\');
    expect(localUsage).not.toHaveBeenCalledWith('Z:\\');
  });

  it('leaves out the system partition of Android', async () => {
    isAndroid.set(true);
    disks({ '/storage/emulated/0': { free: 4, total: 9 }, '/': { free: 0, total: 3 } });
    expect(await read()).toEqual(['/storage/emulated/0']);
  });

  it('calls a disk without a name by its place', async () => {
    localUsage.mockResolvedValue({ free: 1, total: 2 });
    getLocalDrives.mockResolvedValue([
      { name: '/mnt/usb', label: '/dev/sdb1', file_system: 'ext4' },
    ]);
    expect(await TestBed.inject(TiaDisksService).read()).toEqual([
      { path: '/mnt/usb', label: '/mnt/usb', free: 1, total: 2 },
    ]);
  });

  it('does not wait for a disk that gives no answer', async () => {
    vi.useFakeTimers();
    disks({ '/': { free: 400, total: 1000 }, '/mnt/gone': { free: 1, total: 2 } });
    localUsage.mockImplementation((path: string) =>
      path === '/' ? Promise.resolve({ free: 400, total: 1000 }) : new Promise(() => undefined)
    );
    const found = read();
    await vi.advanceTimersByTimeAsync(10_000);
    expect(await found).toEqual(['/']);
  });
});
