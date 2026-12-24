import { TestBed } from '@angular/core/testing';
import { TranslateService } from '@ngx-translate/core';
import { describe, it, expect, beforeEach, vi, afterEach } from 'vitest';
import { createMinimalEntry } from '@app/types';
import { DownloadService } from './download.service';
import { ApiClientService } from '../infrastructure/platform/api-client.service';
import { NotificationService } from '../ui/notification.service';
import { FileViewerService } from '../ui/file-viewer.service';
import { EventListenersService } from '../infrastructure/system/event-listeners.service';
import { Observable, Subject } from 'rxjs';
import { JobChangeEvent, JobInfo } from '@app/types';

describe('DownloadService', () => {
  let service: DownloadService;
  let apiClientMock: {
    invoke: ReturnType<typeof vi.fn>;
    getApiBase: ReturnType<typeof vi.fn>;
  };
  let notificationServiceMock: {
    showInfo: ReturnType<typeof vi.fn>;
    showSuccess: ReturnType<typeof vi.fn>;
    showWarning: ReturnType<typeof vi.fn>;
    showError: ReturnType<typeof vi.fn>;
  };
  let fileViewerServiceMock: {
    generateUrl: ReturnType<typeof vi.fn>;
  };
  let jobChanges: Subject<JobChangeEvent>;

  beforeEach(() => {
    apiClientMock = {
      invoke: vi.fn(),
      getApiBase: vi.fn().mockReturnValue('/api'),
    };
    notificationServiceMock = {
      showInfo: vi.fn(),
      showSuccess: vi.fn(),
      showWarning: vi.fn(),
      showError: vi.fn(),
    };
    fileViewerServiceMock = {
      generateUrl: vi.fn().mockReturnValue('https://example.com/file.txt'),
    };

    jobChanges = new Subject<JobChangeEvent>();
    TestBed.configureTestingModule({
      providers: [
        DownloadService,
        {
          provide: EventListenersService,
          useValue: {
            listenToJobCacheChanged: (): Observable<JobChangeEvent> => jobChanges.asObservable(),
          },
        },
        { provide: ApiClientService, useValue: apiClientMock },
        { provide: NotificationService, useValue: notificationServiceMock },
        { provide: FileViewerService, useValue: fileViewerServiceMock },
        { provide: TranslateService, useValue: { instant: (k: string): string => k } },
      ],
    });

    service = TestBed.inject(DownloadService);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('should be created', () => {
    expect(service).toBeTruthy();
  });

  describe('download in Tauri mode', () => {
    beforeEach(() => {
      Object.defineProperty(service, 'isTauri', { value: true, configurable: true });
    });

    it('should do nothing if save location prompt is cancelled', async () => {
      apiClientMock.invoke.mockResolvedValueOnce(null);

      await service.download('my-remote', createMinimalEntry('folder/file.txt'), false);

      expect(apiClientMock.invoke).toHaveBeenCalledWith('get_save_file_location', {
        defaultName: 'file.txt',
      });
      expect(apiClientMock.invoke).not.toHaveBeenCalledWith('download_file', expect.anything());
      expect(notificationServiceMock.showSuccess).not.toHaveBeenCalled();
    });

    it('should download file when save location is chosen', async () => {
      apiClientMock.invoke
        .mockResolvedValueOnce('/home/user/Downloads/file.txt')
        .mockResolvedValueOnce(undefined);

      await service.download('my-remote', createMinimalEntry('folder/file.txt'), false);

      expect(apiClientMock.invoke).toHaveBeenCalledWith('get_save_file_location', {
        defaultName: 'file.txt',
      });
      expect(apiClientMock.invoke).toHaveBeenCalledWith('download_file', {
        remote: 'my-remote',
        path: 'folder/file.txt',
        destination: '/home/user/Downloads/file.txt',
        origin: 'filemanager',
      });
      expect(notificationServiceMock.showInfo).toHaveBeenCalled();
      expect(notificationServiceMock.showSuccess).toHaveBeenCalled();
    });

    it('should show error notification and throw if download_file fails', async () => {
      apiClientMock.invoke
        .mockResolvedValueOnce('/home/user/Downloads/file.txt')
        .mockRejectedValueOnce(new Error('Disk full'));

      await expect(
        service.download('my-remote', createMinimalEntry('folder/file.txt'), false)
      ).rejects.toThrow('Disk full');

      expect(notificationServiceMock.showError).toHaveBeenCalled();
    });
  });

  describe('ZIP downloads in Tauri mode', () => {
    beforeEach(() => {
      Object.defineProperty(service, 'isTauri', { value: true, configurable: true });
    });

    it('writes a folder where the user chose, named after it', async () => {
      apiClientMock.invoke.mockResolvedValueOnce('/home/user/My Docs.zip');
      await service.download('drive:', { ...createMinimalEntry('a/My Docs'), IsDir: true }, false);

      expect(apiClientMock.invoke).toHaveBeenCalledWith('get_save_file_location', {
        defaultName: 'My Docs.zip',
      });
      expect(apiClientMock.invoke).toHaveBeenCalledWith('download_zip', {
        remote: 'drive:',
        items: [{ path: 'a/My Docs', isDir: true }],
        destination: '/home/user/My Docs.zip',
      });
      expect(notificationServiceMock.showSuccess).toHaveBeenCalledOnce();
    });

    it('warns instead of reporting success when files were left out of the ZIP', async () => {
      apiClientMock.invoke
        .mockResolvedValueOnce('/home/user/My Docs.zip')
        .mockResolvedValueOnce('{"key":"backendErrors.file.archiveFilesFailed"}');
      await service.download('drive:', { ...createMinimalEntry('a/My Docs'), IsDir: true }, false);

      expect(notificationServiceMock.showWarning).toHaveBeenCalledOnce();
      expect(notificationServiceMock.showSuccess).not.toHaveBeenCalled();
    });

    it('names several items after their folder and sends local items as full paths', async () => {
      apiClientMock.invoke.mockResolvedValueOnce(null);
      const entries = [createMinimalEntry('photos/a.jpg'), createMinimalEntry('photos/b.jpg')];
      await service.downloadZip('/home/user', entries, true);

      expect(apiClientMock.invoke).toHaveBeenCalledWith('get_save_file_location', {
        defaultName: 'photos.zip',
      });
      expect(apiClientMock.invoke).not.toHaveBeenCalledWith('download_zip', expect.anything());

      apiClientMock.invoke.mockResolvedValueOnce('/tmp/photos.zip');
      await service.downloadZip('/home/user', entries, true);
      expect(apiClientMock.invoke).toHaveBeenLastCalledWith('download_zip', {
        remote: '',
        items: [
          { path: '/home/user/photos/a.jpg', isDir: false },
          { path: '/home/user/photos/b.jpg', isDir: false },
        ],
        destination: '/tmp/photos.zip',
      });
    });
  });

  describe('download in server mode', () => {
    beforeEach(() => {
      Object.defineProperty(service, 'isTauri', { value: false, configurable: true });
    });

    it('should trigger browser download via link element', async () => {
      const clickSpy = vi
        .spyOn(HTMLAnchorElement.prototype, 'click')
        .mockImplementation((): void => undefined);

      await service.download('remote', createMinimalEntry('path/doc.pdf'), false);

      const link = clickSpy.mock.instances[0] as HTMLAnchorElement;
      expect(link.download).toBe('doc.pdf');
      expect(new URL(link.href).searchParams.get('download')).toBe('true');
      expect(notificationServiceMock.showInfo).not.toHaveBeenCalled();
    });

    it.each([
      [
        '/data/',
        true,
        [
          ['name', 'data.zip'],
          ['dir', '/data/My Docs'],
          ['file', '/data/a+b.txt'],
        ],
      ],
      [
        'drive:',
        false,
        [
          ['name', 'drive.zip'],
          ['remote', 'drive:'],
          ['dir', 'My Docs'],
          ['file', 'a+b.txt'],
        ],
      ],
    ] as const)('asks the server for one ZIP of %s items', async (remote, isLocal, params) => {
      const submit = vi
        .spyOn(HTMLFormElement.prototype, 'submit')
        .mockImplementation(() => undefined);
      await service.downloadZip(
        remote,
        [{ ...createMinimalEntry('My Docs'), IsDir: true }, createMinimalEntry('a+b.txt')],
        isLocal
      );

      const form = submit.mock.instances[0] as HTMLFormElement;
      expect(form.method).toBe('post');
      expect(new URL(form.action).pathname).toBe('/api/stream/archive');
      const fields = [...form.elements].map(input => {
        const field = input as HTMLInputElement;
        return [field.name, field.value];
      });
      expect(fields).toEqual(params);
      // The answer goes to a frame nobody sees, so a failure leaves the page where it is.
      expect(document.querySelector(`iframe[name="${form.target}"]`)).not.toBeNull();
    });

    it('downloads a single folder as a ZIP', async () => {
      const submit = vi
        .spyOn(HTMLFormElement.prototype, 'submit')
        .mockImplementation(() => undefined);
      await service.download('drive:', { ...createMinimalEntry('My Docs'), IsDir: true }, false);
      const form = submit.mock.instances[0] as HTMLFormElement;
      const dirs = [...form.elements]
        .map(input => input as HTMLInputElement)
        .filter(input => input.name === 'dir')
        .map(input => input.value);
      expect(dirs).toEqual(['My Docs']);
      expect(fileViewerServiceMock.generateUrl).not.toHaveBeenCalled();
    });

    describe('the end of a ZIP the browser saves', () => {
      const end = (job: Partial<JobInfo>): void =>
        jobChanges.next({
          jobId: 1,
          backendName: 'Local',
          ended: true,
          job: {
            jobid: 1,
            job_type: 'download',
            destination: 'My Docs.zip',
            status: 'Completed',
            origin: 'filemanager',
            ...job,
          } as JobInfo,
        });

      beforeEach(async () => {
        vi.spyOn(HTMLFormElement.prototype, 'submit').mockImplementation(() => undefined);
        await service.download('drive:', { ...createMinimalEntry('My Docs'), IsDir: true }, false);
      });

      // A browser may keep a ZIP whose answer broke off as if it were whole.
      it('says the saved file is incomplete when the job was stopped', () => {
        end({ status: 'Stopped' });
        expect(notificationServiceMock.showError).toHaveBeenCalledWith(
          'fileBrowser.fileViewer.zipStopped'
        );
      });

      it('says why, and that the saved file is incomplete, when the job failed', () => {
        end({ status: 'Failed', error: 'disk full' });
        expect(notificationServiceMock.showError).toHaveBeenCalledWith(
          'fileBrowser.fileViewer.zipFailed'
        );
      });

      it('says nothing when the download was cancelled in the browser', () => {
        end({ status: 'Stopped', error: 'backendErrors.job.interrupted' });
        expect(notificationServiceMock.showError).not.toHaveBeenCalled();
      });

      it('does not call a whole ZIP incomplete that lacks unreadable files', () => {
        end({
          status: 'Failed',
          error: '{"key":"backendErrors.file.archiveFilesFailed","params":{"count":2}}',
        });
        expect(notificationServiceMock.showError).not.toHaveBeenCalled();
        expect(notificationServiceMock.showWarning).toHaveBeenCalledWith(
          expect.stringContaining('archiveFilesFailed')
        );
      });

      it('says nothing when the ZIP was written in full', () => {
        end({ status: 'Completed' });
        end({ status: 'Stopped' });
        expect(notificationServiceMock.showError).not.toHaveBeenCalled();
      });

      it('leaves other jobs alone', () => {
        end({ status: 'Stopped', destination: 'Other.zip' });
        end({ status: 'Stopped', job_type: 'copy' });
        jobChanges.next({ jobId: 1, backendName: 'Local', job: null });
        jobChanges.next({
          jobId: 1,
          backendName: 'Local',
          job: { job_type: 'download', destination: 'My Docs.zip', status: 'Stopped' } as JobInfo,
        });
        expect(notificationServiceMock.showError).not.toHaveBeenCalled();
      });
    });
  });

  describe('native file actions', () => {
    it('shows a localized backend error as readable text, not as raw JSON', async () => {
      const blocked = JSON.stringify({
        key: 'backendErrors.file.notFound',
        params: { path: '/data/report.pdf' },
      });
      apiClientMock.invoke.mockRejectedValueOnce(blocked);
      vi.spyOn(TestBed.inject(TranslateService), 'instant').mockImplementation(
        (key: string | string[], params?: object): string =>
          key === 'backendErrors.file.notFound'
            ? `missing ${(params as { path: string }).path}`
            : String(key)
      );

      await expect(
        service.openFileNatively('remote', 'path/report.pdf', 'report.pdf', true)
      ).rejects.toBe(blocked);

      expect(notificationServiceMock.showError).toHaveBeenCalledWith(
        expect.stringContaining('missing /data/report.pdf')
      );
      expect(notificationServiceMock.showError).not.toHaveBeenCalledWith(
        expect.stringContaining('"key"')
      );
    });

    it('openFileNatively calls open_file_natively with action open', async () => {
      apiClientMock.invoke.mockResolvedValueOnce('/tmp/cached_file.txt');

      await service.openFileNatively('remote', 'path/file.txt', 'file.txt', false);

      expect(apiClientMock.invoke).toHaveBeenCalledWith('open_file_natively', {
        remote: 'remote',
        path: 'path/file.txt',
        origin: 'filemanager',
      });
      expect(notificationServiceMock.showInfo).toHaveBeenCalled();
    });

    it('shareFileNatively calls open_file_natively with action share', async () => {
      apiClientMock.invoke.mockResolvedValueOnce('/tmp/cached_file.txt');

      await service.shareFileNatively('/home/user/', 'path/file.txt', 'file.txt', true);

      // A local file goes by its full path, without a remote.
      expect(apiClientMock.invoke).toHaveBeenCalledWith('open_file_natively', {
        remote: '',
        path: '/home/user/path/file.txt',
        origin: 'filemanager',
      });
      expect(notificationServiceMock.showInfo).toHaveBeenCalled();
    });
  });
});
