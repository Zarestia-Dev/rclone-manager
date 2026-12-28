import { TestBed } from '@angular/core/testing';
import { TranslateService } from '@ngx-translate/core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BackendTranslationService } from '../i18n/backend-translation.service';
import { ApiClientService } from '../infrastructure/platform/api-client.service';
import { NotificationService } from '../ui/notification.service';
import { VfsQueueItem, VfsService } from './vfs.service';

const item = (id: number, state: Partial<VfsQueueItem> = {}): VfsQueueItem => ({
  id,
  name: `${id}.txt`,
  size: 1,
  expiry: 5,
  tries: 0,
  delay: 5,
  uploading: false,
  ...state,
});

describe('VfsService.finishUploads', () => {
  let service: VfsService;
  const getQueue = vi.fn();
  const setQueueExpiry = vi.fn();
  const listVfs = vi.fn();

  beforeEach(() => {
    vi.useFakeTimers();
    TestBed.configureTestingModule({
      providers: [
        VfsService,
        { provide: ApiClientService, useValue: {} },
        { provide: NotificationService, useValue: {} },
        { provide: TranslateService, useValue: {} },
        { provide: BackendTranslationService, useValue: {} },
      ],
    });
    service = TestBed.inject(VfsService);
    getQueue.mockReset();
    setQueueExpiry.mockReset().mockResolvedValue(undefined);
    listVfs.mockReset().mockResolvedValue({ vfses: ['drive:'] });
    Object.assign(service, { getQueue, setQueueExpiry, listVfs });
  });

  afterEach(() => vi.useRealTimers());

  it('has nothing to wait for without uploads or without a queue', async () => {
    getQueue.mockResolvedValueOnce({ queue: [] });
    expect(await service.finishUploads('drive:')).toBe(true);
    getQueue.mockResolvedValueOnce({});
    expect(await service.finishUploads('drive:')).toBe(true);
    getQueue.mockRejectedValueOnce(new Error('no VFS found'));
    expect(await service.finishUploads('drive:')).toBe(true);
    expect(setQueueExpiry).not.toHaveBeenCalled();
  });

  it('starts what waits for its delay at once, and waits until it is uploaded', async () => {
    getQueue
      .mockResolvedValueOnce({ queue: [item(1), item(2, { uploading: true })] })
      .mockResolvedValueOnce({ queue: [item(1, { uploading: true })] })
      .mockResolvedValue({ queue: [] });
    const done = service.finishUploads('drive:');
    await vi.advanceTimersByTimeAsync(2_000);

    expect(await done).toBe(true);
    expect(setQueueExpiry.mock.calls).toEqual([['drive:', 1, -1, false]]);
  });

  it('gives up when nothing moves, but not while files still arrive', async () => {
    let left = 100;
    getQueue.mockImplementation(async () => ({
      queue: Array.from({ length: Math.max(left--, 1) }, (_, id) => item(id, { tries: 1 })),
    }));
    const settled = vi.fn();
    void service.finishUploads('drive:').then(settled);

    await vi.advanceTimersByTimeAsync(150_000);
    expect(settled).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(15_000);
    expect(settled).toHaveBeenCalledWith(false);
  });

  it('does not take an answer that stops coming for a finished upload', async () => {
    getQueue.mockResolvedValueOnce({ queue: [item(1)] }).mockRejectedValue(new Error('gone'));
    const done = service.finishUploads('drive:');
    await vi.advanceTimersByTimeAsync(1_000);

    expect(await done).toBe(false);
  });

  it('asks every mount of the folder when there are several', async () => {
    const waiting: Record<string, VfsQueueItem[]> = { 'drive:[1]': [item(1)] };
    getQueue.mockImplementation(async (vfs: string) => {
      if (vfs === 'drive:') throw new Error('more than one VFS active');
      const queue = waiting[vfs] ?? [];
      waiting[vfs] = [];
      return { queue };
    });
    listVfs.mockResolvedValue({ vfses: ['drive:[0]', 'drive:[1]', 'box:[0]'] });
    const done = service.finishUploads('drive:');
    await vi.advanceTimersByTimeAsync(1_000);

    expect(await done).toBe(true);
    expect(setQueueExpiry).toHaveBeenCalledWith('drive:[1]', 1, -1, false);
    expect(getQueue).not.toHaveBeenCalledWith('box:[0]');

    // An alias is mounted under the name of what it points to.
    getQueue.mockClear();
    listVfs.mockResolvedValue({ vfses: ['/data[0]', '/data[1]'] });
    expect(await service.finishUploads('drive:')).toBe(true);
    expect(getQueue).toHaveBeenCalledWith('/data[1]');
  });
});
