import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { vi, describe, it, expect, beforeEach, afterEach } from 'vitest';
import { AndroidShareService } from './android-share.service';
import { AppNavigationService } from './app-navigation.service';
import { VaultService } from '../security/vault.service';

describe('AndroidShareService', () => {
  let service: AndroidShareService;
  const ready = signal(true);
  const accessible = signal(true);
  const openWorkspace = vi.fn();
  let mockBridge: {
    getPendingSharedFiles: ReturnType<typeof vi.fn>;
    getPendingRoute: ReturnType<typeof vi.fn>;
    clearSharedFiles: ReturnType<typeof vi.fn>;
  };

  beforeEach(() => {
    ready.set(true);
    accessible.set(true);
    openWorkspace.mockReset().mockResolvedValue(undefined);

    mockBridge = {
      getPendingSharedFiles: vi.fn().mockReturnValue('[]'),
      getPendingRoute: vi.fn().mockReturnValue(''),
      clearSharedFiles: vi.fn(),
    };

    (window as Window & { __rclone__?: unknown }).__rclone__ = mockBridge;

    vi.spyOn(window.navigator, 'userAgent', 'get').mockReturnValue(
      'Mozilla/5.0 (Linux; Android 14; Pixel 7)'
    );

    TestBed.configureTestingModule({
      providers: [
        AndroidShareService,
        { provide: AppNavigationService, useValue: { ready, openWorkspace } },
        { provide: VaultService, useValue: { isAccessible: accessible } },
      ],
    });

    service = TestBed.inject(AndroidShareService);
  });

  afterEach(() => {
    delete (window as Window & { __rclone__?: unknown }).__rclone__;
    vi.restoreAllMocks();
  });

  it('should initialize and retrieve cold start pending files when present', () => {
    mockBridge.getPendingSharedFiles.mockReturnValue(
      JSON.stringify(['/cache/shared_files/photo1.jpg', '/cache/shared_files/photo2.jpg'])
    );

    service.initialize();

    expect(mockBridge.getPendingSharedFiles).toHaveBeenCalled();
    expect(service.pendingSharedPaths()).toEqual([
      '/cache/shared_files/photo1.jpg',
      '/cache/shared_files/photo2.jpg',
    ]);
    TestBed.tick();
    expect(openWorkspace).toHaveBeenCalledExactlyOnceWith('nautilus');
  });

  it('should initialize and open Nautilus when cold start route is nautilus', () => {
    mockBridge.getPendingRoute.mockReturnValue('nautilus');

    service.initialize();

    expect(mockBridge.getPendingRoute).toHaveBeenCalled();
    TestBed.tick();
    expect(openWorkspace).toHaveBeenCalledExactlyOnceWith('nautilus');
  });

  it.each(['share', 'shortcut'])(
    'keeps a cold start %s until the app is unlocked and has started',
    source => {
      ready.set(false);
      accessible.set(false);
      if (source === 'share') mockBridge.getPendingSharedFiles.mockReturnValue('["photo.jpg"]');
      else mockBridge.getPendingRoute.mockReturnValue('nautilus');
      service.initialize();
      TestBed.tick();
      expect(openWorkspace).not.toHaveBeenCalled();

      accessible.set(true);
      TestBed.tick();
      expect(openWorkspace).not.toHaveBeenCalled();

      ready.set(true);
      TestBed.tick();
      expect(openWorkspace).toHaveBeenCalledExactlyOnceWith('nautilus');

      // Locking and unlocking later does not open it again.
      accessible.set(false);
      TestBed.tick();
      accessible.set(true);
      TestBed.tick();
      expect(openWorkspace).toHaveBeenCalledTimes(1);
    }
  );

  it('takes the queued route of a warm start so a reload does not open it again', () => {
    service.initialize();
    mockBridge.getPendingRoute.mockClear();
    window.dispatchEvent(new CustomEvent('android-navigate-route', { detail: { route: 'other' } }));
    TestBed.tick();
    expect(mockBridge.getPendingRoute).toHaveBeenCalledOnce();
    expect(openWorkspace).not.toHaveBeenCalled();
  });

  it('should handle runtime android-share-files CustomEvent during warm start', () => {
    service.initialize();
    expect(service.pendingSharedPaths()).toEqual([]);

    window.dispatchEvent(
      new CustomEvent('android-share-files', {
        detail: { paths: ['/cache/shared_files/incoming.pdf'] },
      })
    );

    expect(service.pendingSharedPaths()).toEqual(['/cache/shared_files/incoming.pdf']);
    TestBed.tick();
    expect(openWorkspace).toHaveBeenCalledExactlyOnceWith('nautilus');
  });

  it('should ignore android-share-files event with empty paths', () => {
    service.initialize();

    window.dispatchEvent(
      new CustomEvent('android-share-files', {
        detail: { paths: [] },
      })
    );

    expect(service.pendingSharedPaths()).toEqual([]);
  });

  it('should handle runtime android-navigate-route CustomEvent', () => {
    service.initialize();

    window.dispatchEvent(
      new CustomEvent('android-navigate-route', {
        detail: { route: 'nautilus' },
      })
    );

    TestBed.tick();
    expect(openWorkspace).toHaveBeenCalledExactlyOnceWith('nautilus');
  });

  it('cleans only successfully uploaded paths', async () => {
    service.pendingSharedPaths.set(['/cache/shared_files/doc.txt']);
    expect(await service.uploadPending(async () => true)).toBe(true);
    expect(service.pendingSharedPaths()).toEqual([]);
    expect(mockBridge.clearSharedFiles).toHaveBeenCalledWith('["/cache/shared_files/doc.txt"]');
    expect(service.uploading()).toBe(false);
  });

  it.each([false, 'throw'])('preserves files for retry on failure: %s', async outcome => {
    service.pendingSharedPaths.set(['/cache/shared_files/doc.txt']);
    const upload = service.uploadPending(async () => {
      if (outcome === 'throw') throw new Error('offline');
      return false;
    });
    if (outcome === 'throw') await expect(upload).rejects.toThrow('offline');
    else expect(await upload).toBe(false);
    expect(service.pendingSharedPaths()).toEqual(['/cache/shared_files/doc.txt']);
    expect(mockBridge.clearSharedFiles).not.toHaveBeenCalled();
    expect(service.uploading()).toBe(false);
  });

  it('merges consecutive shares and rejects malformed payloads', () => {
    service.initialize();
    for (const paths of [['one'], ['two', 'one'], null, 'invalid', [null, 42, '']]) {
      window.dispatchEvent(new CustomEvent('android-share-files', { detail: { paths } }));
    }
    expect(service.pendingSharedPaths()).toEqual(['one', 'two']);
  });

  it('prevents duplicate uploads and keeps new shares separate from active files', async () => {
    service.initialize();
    service.pendingSharedPaths.set(['active']);
    let resolve!: (success: boolean) => void;
    const result = service.uploadPending(
      () =>
        new Promise<boolean>(done => {
          resolve = done;
        })
    );
    window.dispatchEvent(new CustomEvent('android-share-files', { detail: { paths: ['new'] } }));
    const duplicate = vi.fn();
    expect(await service.uploadPending(duplicate)).toBe(false);
    expect(duplicate).not.toHaveBeenCalled();
    service.cancelPendingShare();
    expect(mockBridge.clearSharedFiles).toHaveBeenCalledWith('["new"]');
    resolve(false);
    expect(await result).toBe(false);
    expect(service.pendingSharedPaths()).toEqual(['active']);
  });

  it('ignores duplicate share events for files already being uploaded', async () => {
    service.initialize();
    service.pendingSharedPaths.set(['active']);
    let resolve!: (success: boolean) => void;
    const result = service.uploadPending(
      () =>
        new Promise<boolean>(done => {
          resolve = done;
        })
    );
    mockBridge.getPendingSharedFiles.mockReturnValueOnce('["active"]');
    window.dispatchEvent(new CustomEvent('android-share-files', { detail: { paths: ['active'] } }));
    expect(mockBridge.getPendingSharedFiles).toHaveBeenCalledTimes(2);
    expect(service.pendingSharedPaths()).toEqual([]);
    service.cancelPendingShare();
    expect(mockBridge.clearSharedFiles).not.toHaveBeenCalled();
    resolve(false);
    await result;
    expect(service.pendingSharedPaths()).toEqual(['active']);
  });

  it('removes window listeners when the service is destroyed', () => {
    service.initialize();
    TestBed.resetTestingModule();
    window.dispatchEvent(new CustomEvent('android-share-files', { detail: { paths: ['late'] } }));
    expect(openWorkspace).not.toHaveBeenCalled();
  });

  it('should clear pending paths and call native clearSharedFiles on cancel', () => {
    mockBridge.getPendingSharedFiles.mockReturnValue(
      JSON.stringify(['/cache/shared_files/doc.txt'])
    );
    service.initialize();

    service.cancelPendingShare();

    expect(service.pendingSharedPaths()).toEqual([]);
    expect(mockBridge.clearSharedFiles).toHaveBeenCalled();
  });

  it('should not initialize if isMobile returns false', () => {
    vi.spyOn(window.navigator, 'userAgent', 'get').mockReturnValue(
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64)'
    );

    service.initialize();

    expect(mockBridge.getPendingSharedFiles).not.toHaveBeenCalled();
  });
});
