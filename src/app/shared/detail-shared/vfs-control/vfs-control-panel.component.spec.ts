import { signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideTranslateService } from '@ngx-translate/core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { HasStarter } from '@app/types';
import { RcloneStatusService } from 'src/app/services/infrastructure/maintenance/rclone-status.service';
import { FileSystemService } from 'src/app/services/operations/file-system.service';
import { MountManagementService } from 'src/app/services/operations/mount-management.service';
import { ServeManagementService } from 'src/app/services/operations/serve-management.service';
import { VfsQueueItem, VfsService } from 'src/app/services/operations/vfs.service';
import { FlagConfigService } from 'src/app/services/remote/flag-config.service';
import { IconService } from 'src/app/services/ui/icon.service';
import { NotificationService } from 'src/app/services/ui/notification.service';
import { HOLD_EXPIRY, UPLOAD_NOW_EXPIRY } from '../../utils/vfs.util';
import { VfsControlPanelComponent } from './vfs-control-panel.component';

const waiting: VfsQueueItem = {
  id: 7,
  name: 'film.mp4',
  size: 100,
  expiry: 5,
  tries: 0,
  delay: 5,
  uploading: false,
};

describe('VfsControlPanelComponent', () => {
  let fixture: ComponentFixture<VfsControlPanelComponent>;
  const mounts = signal<Record<string, ({ fs: string } & HasStarter)[]>>({});
  const notifications = { showSuccess: vi.fn(), showError: vi.fn() };
  const vfs = {
    listVfs: vi.fn(),
    getStats: vi.fn(),
    getQueue: vi.fn(),
    getPollInterval: vi.fn(),
    setQueueExpiry: vi.fn(),
    refresh: vi.fn(),
    forget: vi.fn(),
  };

  const el = (): HTMLElement => fixture.nativeElement as HTMLElement;
  const settle = async (): Promise<void> => {
    for (let i = 0; i < 4; i++) {
      await vi.advanceTimersByTimeAsync(1);
      fixture.detectChanges();
    }
  };
  const show = async (operation = 'mount'): Promise<void> => {
    fixture = TestBed.createComponent(VfsControlPanelComponent);
    fixture.componentRef.setInput('remoteName', 'drive');
    fixture.componentRef.setInput('operation', operation);
    fixture.componentRef.setInput('profile', 'Default');
    fixture.detectChanges();
    await settle();
  };

  beforeEach(() => {
    vi.resetAllMocks();
    vi.useFakeTimers();
    vi.stubGlobal(
      'matchMedia',
      vi.fn().mockReturnValue({
        matches: false,
        addListener: vi.fn(),
        removeListener: vi.fn(),
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
      })
    );
    mounts.set({ drive: [{ fs: 'drive:' }] });
    vfs.listVfs.mockResolvedValue({ vfses: ['drive:'] });
    vfs.getStats.mockResolvedValue({
      fs: 'drive:',
      inUse: 1,
      metadataCache: { dirs: 1, files: 1 },
      opt: { CacheMode: 3 },
      diskCache: { path: '/c', pathMeta: '/m', bytesUsed: 1, files: 1, erroredFiles: 0 },
    });
    vfs.getQueue.mockResolvedValue({ queue: [waiting] });
    vfs.getPollInterval.mockRejectedValue(new Error('poll-interval is not supported'));
    // rclone answers an empty object, not nothing.
    vfs.setQueueExpiry.mockResolvedValue({});
    TestBed.configureTestingModule({
      imports: [VfsControlPanelComponent],
      providers: [
        provideTranslateService(),
        { provide: VfsService, useValue: vfs },
        { provide: MountManagementService, useValue: { mountsByRemote: mounts } },
        { provide: ServeManagementService, useValue: { servesByRemote: signal({}) } },
        { provide: RcloneStatusService, useValue: { jobStats: signal({ transferring: [] }) } },
        {
          provide: FlagConfigService,
          useValue: { loadConfigFields: async (): Promise<object> => ({ vfs: [] }) },
        },
        {
          provide: FileSystemService,
          useValue: { openAction: (): object => ({ icon: 'folder', titleKey: 'open' }) },
        },
        { provide: NotificationService, useValue: notifications },
        { provide: IconService, useValue: {} },
      ],
    });
  });

  afterEach(() => {
    fixture.destroy();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('says there is no activity and asks rclone nothing without a mount or serve', async () => {
    mounts.set({});
    await show();
    expect(el().querySelector('.empty-state')?.textContent).toContain('shared.vfsControl.empty');
    expect(el().querySelector('app-tab-strip')).toBeNull();
    expect(vfs.listVfs).not.toHaveBeenCalled();
  });

  it('leaves the VFS of a mount out of the serve view', async () => {
    await show('serve');
    expect(vfs.listVfs).not.toHaveBeenCalled();
  });

  it("shows a profile's own mount, and one that has no profile", async () => {
    const other = { fs: 'drive:other', starter: { kind: 'profile' as const, name: 'Other' } };
    mounts.set({ drive: [other] });
    await show();
    expect(vfs.listVfs).not.toHaveBeenCalled();

    mounts.set({ drive: [other, { fs: 'drive:' }] });
    fixture.detectChanges();
    await settle();
    expect(vfs.getStats).toHaveBeenLastCalledWith('drive:');

    fixture.componentRef.setInput('profile', 'Other');
    fixture.detectChanges();
    await settle();
    expect(fixture.componentInstance['names']()).toEqual(['drive:other', 'drive:']);
  });

  it('shows only the mount of a Quick Run', async () => {
    mounts.set({
      drive: [
        { fs: 'drive:' },
        { fs: 'drive:quick', starter: { kind: 'quick_run', id: 'qr', name: 'Q' } },
      ],
    });
    await show();
    fixture.componentRef.setInput('quickRunId', 'qr');
    fixture.detectChanges();
    await settle();
    expect(fixture.componentInstance['names']()).toEqual(['drive:quick']);
  });

  it('uploads every waiting file at once and leaves the running ones alone', async () => {
    vfs.getQueue.mockResolvedValue({
      queue: [waiting, { ...waiting, id: 8 }, { ...waiting, id: 9, uploading: true }],
    });
    await show();
    el().querySelector<HTMLButtonElement>('.monitor-toolbar .action-button')?.click();
    await settle();
    expect(vfs.setQueueExpiry.mock.calls.map(call => call[1])).toEqual([7, 8]);
  });

  it('uploads or holds a waiting file without a message of its own', async () => {
    await show();
    el().querySelectorAll<HTMLButtonElement>('.upload-actions button')[0].click();
    await settle();
    expect(vfs.setQueueExpiry).toHaveBeenLastCalledWith('drive:', 7, UPLOAD_NOW_EXPIRY, false);

    el().querySelectorAll<HTMLButtonElement>('.upload-actions button')[1].click();
    fixture.detectChanges();
    document.querySelectorAll<HTMLButtonElement>('.menu-item')[2].click();
    await settle();
    expect(vfs.setQueueExpiry).toHaveBeenLastCalledWith('drive:', 7, HOLD_EXPIRY, false);
    expect(notifications.showSuccess).not.toHaveBeenCalled();
    expect(notifications.showError).not.toHaveBeenCalled();
  });

  it('says when a folder could not be read again', async () => {
    await show();
    vfs.refresh.mockResolvedValue({ result: { '': 'no such folder' } });
    await fixture.componentInstance['refreshListings']();
    expect(notifications.showError).toHaveBeenCalledOnce();
    vfs.refresh.mockResolvedValue({ result: { '': 'OK' } });
    await fixture.componentInstance['refreshListings']();
    expect(notifications.showSuccess).toHaveBeenCalledOnce();
  });

  it('does not ask about VFSes rclone cannot tell apart', async () => {
    vfs.listVfs.mockResolvedValue({ vfses: ['drive:[0]', 'drive:[1]'] });
    await show();
    expect(el().querySelector('app-alert-banner')).not.toBeNull();
    expect(vfs.getStats).not.toHaveBeenCalled();
  });

  it('works for a VFS without a cache, and keeps reading until it is gone', async () => {
    vfs.getStats.mockResolvedValue({ fs: 'drive:', opt: {} });
    vfs.getQueue.mockResolvedValue({});
    await show();
    expect(el().textContent).toContain('shared.vfsControl.queue.noCache');
    await vi.advanceTimersByTimeAsync(3000);
    expect(vfs.getStats).toHaveBeenCalledTimes(2);
    mounts.set({});
    fixture.detectChanges();
    await settle();
    await vi.advanceTimersByTimeAsync(9000);
    expect(vfs.getStats).toHaveBeenCalledTimes(2);
  });

  it('shows why the VFS could not be read', async () => {
    vfs.getStats.mockRejectedValue(new Error('connection refused'));
    await show();
    expect(el().querySelector('app-alert-banner')).not.toBeNull();
    expect(el().querySelector('app-tab-strip')).toBeNull();
  });
  it('retries discovery after a failed list request', async () => {
    vfs.listVfs.mockRejectedValueOnce(new Error('offline'));
    await show();
    expect(el().querySelector('app-alert-banner')).not.toBeNull();
    el().querySelector<HTMLButtonElement>('.list-error button')?.click();
    await settle();
    expect(el().textContent).toContain('film.mp4');
  });

  it('ignores duplicate actions and a late poll from before the change', async () => {
    await show();
    let finish!: () => void;
    vfs.getQueue.mockImplementationOnce(
      () =>
        new Promise(resolve => {
          finish = (): void => resolve({ queue: [waiting] });
        })
    );
    await vi.advanceTimersByTimeAsync(3000);
    vfs.getQueue.mockResolvedValue({ queue: [] });
    const panel = fixture.componentInstance;
    await Promise.all([panel['clearListings'](), panel['clearListings']()]);
    finish();
    await settle();
    expect(vfs.forget).toHaveBeenCalledOnce();
    expect(el().textContent).not.toContain('film.mp4');
  });

  it('offers no "upload now" for a file that only waits for a free slot', async () => {
    vfs.getQueue.mockResolvedValue({ queue: [{ ...waiting, expiry: -3 }] });
    await show();
    expect(el().querySelectorAll('.upload-actions button')).toHaveLength(1);
    expect(el().querySelector('.monitor-toolbar .action-button')).toBeNull();
  });

  it('lists the running uploads first and keeps a long queue short until asked', async () => {
    const queue = [1, 2, 3, 4, 5, 6, 7].map(id => ({ ...waiting, id, name: `f${id}` }));
    vfs.getQueue.mockResolvedValue({ queue: [...queue, { ...waiting, id: 8, uploading: true }] });
    await show();
    const rows = (): NodeListOf<Element> => el().querySelectorAll('.upload');
    expect(rows()).toHaveLength(5);
    expect(rows()[0].querySelector('mat-progress-bar')).not.toBeNull();
    el().querySelector<HTMLButtonElement>('.show-more')?.click();
    fixture.detectChanges();
    expect(rows()).toHaveLength(8);
  });
});
