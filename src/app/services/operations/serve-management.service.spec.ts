import { signal, WritableSignal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { TranslateService } from '@ngx-translate/core';
import { describe, it, expect, beforeEach, vi, afterEach } from 'vitest';
import { ServeManagementService } from './serve-management.service';
import { ApiClientService } from '../infrastructure/platform/api-client.service';
import { NotificationService } from '../ui/notification.service';
import { PathService } from '../infrastructure/platform/path.service';
import { Activity, ServeStartResponse } from '@app/types';
import { ActivityService } from './activity.service';

describe('ServeManagementService', () => {
  let service: ServeManagementService;
  let apiClientMock: {
    invoke: ReturnType<typeof vi.fn>;
  };
  let notificationServiceMock: {
    showInfo: ReturnType<typeof vi.fn>;
    showSuccess: ReturnType<typeof vi.fn>;
    showError: ReturnType<typeof vi.fn>;
  };
  let activities: WritableSignal<Activity[]>;

  const serve = (id: string, fs: string, profile: string): Activity => ({
    id: `activity-${id}`,
    operation: 'serve',
    state: 'running',
    remoteName: fs.split(':')[0],
    fs,
    starter: { kind: 'profile', name: profile },
    resource: { kind: 'serve', id, addr: '127.0.0.1:8080', params: { fs, type: 'http' } },
  });

  beforeEach(() => {
    activities = signal([
      serve('http-1', 'Dropbox:/photos', 'Default'),
      serve('webdav-1', 'Drive:/backup', 'Backup'),
      serve('http-2', 'Dropbox:/media', 'Media'),
    ]);

    apiClientMock = {
      invoke: vi.fn().mockResolvedValue([]),
    };

    notificationServiceMock = {
      showInfo: vi.fn(),
      showSuccess: vi.fn(),
      showError: vi.fn(),
    };

    TestBed.configureTestingModule({
      providers: [
        ServeManagementService,
        { provide: ApiClientService, useValue: apiClientMock },
        { provide: NotificationService, useValue: notificationServiceMock },
        {
          provide: TranslateService,
          useValue: {
            instant: (k: string, p?: Record<string, unknown>): string =>
              `${k}:${p ? JSON.stringify(p) : ''}`,
          },
        },
        { provide: ActivityService, useValue: { activities } },
        {
          provide: PathService,
          useValue: {
            normalizeFs: (fs?: string): string => fs ?? '',
            getRemoteNameFromFs: (fs?: string): string => (fs ? fs.split(':')[0] : ''),
          },
        },
      ],
    });

    service = TestBed.inject(ServeManagementService);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('lists a serve once rclone runs it', () => {
    activities.update(([first]) => [{ ...first, state: 'starting', resource: null }]);
    expect(service.runningServes()).toEqual([]);
    activities.set([serve('http-1', 'Dropbox:/photos', 'Default')]);
    expect(service.runningServes()[0].id).toBe('http-1');
  });

  describe('stopServe', () => {
    it('invokes stop_serve with serverId and remoteName, and shows success notification', async () => {
      apiClientMock.invoke.mockResolvedValueOnce('success');

      await service.stopServe('http-9cc91a83', 'Dropbox');

      expect(apiClientMock.invoke).toHaveBeenCalledWith('stop_serve', {
        serverId: 'http-9cc91a83',
        remoteName: 'Dropbox',
      });
      expect(notificationServiceMock.showSuccess).toHaveBeenCalled();
    });

    it('shows error notification when stop_serve fails', async () => {
      apiClientMock.invoke.mockRejectedValueOnce(new Error('rpc error'));

      await expect(service.stopServe('http-9cc91a83', 'Dropbox')).rejects.toThrow('rpc error');
      expect(notificationServiceMock.showError).toHaveBeenCalled();
    });
  });

  describe('stopAllServes', () => {
    it('invokes stop_all_serves with normal context and notifies', async () => {
      apiClientMock.invoke.mockResolvedValueOnce('success');

      await service.stopAllServes('normal');

      expect(apiClientMock.invoke).toHaveBeenCalledWith('stop_all_serves', {
        context: 'normal',
      });
      expect(notificationServiceMock.showSuccess).toHaveBeenCalled();
    });

    it('shows error notification when stop_all_serves fails', async () => {
      apiClientMock.invoke.mockRejectedValueOnce(new Error('stop all failed'));

      await expect(service.stopAllServes('normal')).rejects.toThrow('stop all failed');
      expect(notificationServiceMock.showError).toHaveBeenCalled();
    });
  });

  describe('startServeProfile', () => {
    it('invokes start_serve_profile and shows success message', async () => {
      const startResp: ServeStartResponse = { id: 'http-1', addr: '127.0.0.1:8080' };
      apiClientMock.invoke.mockResolvedValueOnce(startResp);

      const res = await service.startServeProfile('Dropbox', 'Default');

      expect(res).toEqual(startResp);
      expect(apiClientMock.invoke).toHaveBeenCalledWith('start_serve_profile', {
        params: { remoteName: 'Dropbox', profileName: 'Default' },
      });
      expect(notificationServiceMock.showSuccess).toHaveBeenCalled();
    });
  });

  describe('servesByRemote computed & getServesForRemoteProfile', () => {
    it('groups serves by remote name correctly', () => {
      const grouped = service.servesByRemote();
      expect(grouped['Dropbox']).toHaveLength(2);
      expect(grouped['Drive']).toHaveLength(1);
    });

    it('filters serves by remote and profile in getServesForRemoteProfile', () => {
      const allDropbox = service.getServesForRemoteProfile('Dropbox');
      expect(allDropbox).toHaveLength(2);

      const defaultDropbox = service.getServesForRemoteProfile('Dropbox', 'Default');
      expect(defaultDropbox).toHaveLength(1);
      expect(defaultDropbox[0].id).toBe('http-1');

      const nonExistent = service.getServesForRemoteProfile('Dropbox', 'NonExistent');
      expect(nonExistent).toHaveLength(0);
    });
  });

  describe('Other methods', () => {
    it('getServeTypes invokes get_serve_types', async () => {
      apiClientMock.invoke.mockResolvedValueOnce(['http', 'webdav', 'ftp']);
      const types = await service.getServeTypes();
      expect(types).toEqual(['http', 'webdav', 'ftp']);
      expect(apiClientMock.invoke).toHaveBeenCalledWith('get_serve_types', undefined);
    });
  });
});
