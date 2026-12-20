import { describe, it, expect, beforeEach, vi, afterEach, type Mock } from 'vitest';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideHttpClient, HttpErrorResponse } from '@angular/common/http';
import {
  HttpTestingController,
  provideHttpClientTesting,
  TestRequest,
} from '@angular/common/http/testing';
import { provideTranslateService, TranslateService } from '@ngx-translate/core';
import { signal } from '@angular/core';
import { ArchiveListItem, Entry } from '@app/types';
import { virtual } from '@guidepup/virtual-screen-reader';
import { firstValueFrom } from 'rxjs';

import { FileViewerModalComponent } from './file-viewer-modal.component';
import { FileViewerService } from 'src/app/services/ui/file-viewer.service';
import { DownloadService } from 'src/app/services/operations/download.service';
import { OpenerService } from 'src/app/services/infrastructure/platform/opener.service';
import { BackendService } from 'src/app/services/infrastructure/system/backend.service';
import { IconService } from 'src/app/services/ui/icon.service';
import { RemoteFileOperationsService } from 'src/app/services/remote/remote-file-operations.service';
import { NautilusService } from 'src/app/services/ui/nautilus.service';
import { NotificationService } from 'src/app/services/ui/notification.service';
import { PathService } from 'src/app/services/infrastructure/platform/path.service';
import { JobManagementService } from 'src/app/services/operations/job-management.service';
import { FileSystemService } from 'src/app/services/operations/file-system.service';

interface ComponentPrivateAccess {
  updateData: () => Promise<void>;
}

describe('FileViewerModalComponent', () => {
  let fixture: ComponentFixture<FileViewerModalComponent>;
  let component: FileViewerModalComponent;

  let fileViewerServiceMock: Pick<
    FileViewerService,
    'setActiveFileName' | 'generateUrl' | 'resolveRelativePath' | 'getAudioCover'
  >;
  let downloadServiceMock: Partial<DownloadService>;
  let openerServiceMock: Partial<OpenerService>;
  let backendServiceMock: Partial<BackendService>;
  let iconServiceMock: Partial<IconService>;
  let remoteOpsMock: Partial<RemoteFileOperationsService>;
  let nautilusServiceMock: Partial<NautilusService>;
  let notificationServiceMock: Partial<NotificationService>;
  let pathServiceMock: Partial<PathService>;
  let fileSystemServiceMock: Pick<FileSystemService, 'openInFiles'>;
  let jobManagementServiceMock: Pick<JobManagementService, 'stopJobsByGroup'>;

  const mockItems: Entry[] = [
    {
      ID: '1',
      Name: 'document.txt',
      Path: 'docs/document.txt',
      IsDir: false,
      Size: 1024,
      ModTime: '2026-09-01T12:00:00Z',
      MimeType: 'text/plain',
    },
    {
      ID: '2',
      Name: 'photo.jpg',
      Path: 'photos/photo.jpg',
      IsDir: false,
      Size: 2048576,
      ModTime: '2026-09-02T15:30:00Z',
      MimeType: 'image/jpeg',
    },
    {
      ID: '3',
      Name: 'notes.md',
      Path: 'docs/notes.md',
      IsDir: false,
      Size: 512,
      ModTime: '2026-09-03T09:15:00Z',
      MimeType: 'text/markdown',
    },
  ];

  beforeEach(async () => {
    fileViewerServiceMock = {
      setActiveFileName: vi.fn(),
      generateUrl: vi.fn().mockResolvedValue('http://localhost/resolved-url'),
      resolveRelativePath: vi.fn().mockResolvedValue('http://localhost/resolved-path'),
      getAudioCover: vi.fn().mockResolvedValue(null),
    };

    downloadServiceMock = {
      download: vi.fn(),
      openFileNatively: vi.fn().mockResolvedValue(undefined),
    };

    openerServiceMock = {
      openUrl: vi.fn().mockResolvedValue(undefined),
    };

    backendServiceMock = {
      activeBackend: signal('Local'),
    };

    iconServiceMock = {
      getFileTypeCategory: vi.fn().mockImplementation((item: Entry) => {
        if (item.Name.endsWith('.jpg') || item.Name.endsWith('.svg')) return 'image';
        if (item.Name.endsWith('.mp4')) return 'video';
        if (item.Name.endsWith('.md')) return 'text';
        return 'text';
      }),
      getIconForEntry: vi.fn().mockReturnValue('text-x-generic'),
    };

    remoteOpsMock = {
      getSize: vi.fn().mockResolvedValue({ count: 1, bytes: 1024 }),
      archiveList: vi.fn().mockResolvedValue({ success: true, items: [] }),
    };

    nautilusServiceMock = {
      newNautilusWindow: vi.fn(),
    };

    notificationServiceMock = {
      showError: vi.fn(),
      showSuccess: vi.fn(),
      confirmModal: vi.fn().mockResolvedValue(false),
    };

    pathServiceMock = {
      normalizeRemoteForRclone: vi.fn().mockImplementation((r: string) => r),
    };

    jobManagementServiceMock = {
      stopJobsByGroup: vi.fn().mockResolvedValue(undefined),
    };

    fileSystemServiceMock = {
      openInFiles: vi.fn().mockResolvedValue(undefined),
    };

    await TestBed.configureTestingModule({
      imports: [FileViewerModalComponent],
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        provideTranslateService(),
        { provide: FileViewerService, useValue: fileViewerServiceMock },
        { provide: DownloadService, useValue: downloadServiceMock },
        { provide: OpenerService, useValue: openerServiceMock },
        { provide: BackendService, useValue: backendServiceMock },
        { provide: IconService, useValue: iconServiceMock },
        { provide: RemoteFileOperationsService, useValue: remoteOpsMock },
        { provide: NautilusService, useValue: nautilusServiceMock },
        { provide: NotificationService, useValue: notificationServiceMock },
        { provide: PathService, useValue: pathServiceMock },
        { provide: JobManagementService, useValue: jobManagementServiceMock },
        { provide: FileSystemService, useValue: fileSystemServiceMock },
      ],
    }).compileComponents();

    fixture = TestBed.createComponent(FileViewerModalComponent);
    component = fixture.componentInstance;
    component.data = {
      items: [...mockItems],
      currentIndex: 0,
      url: 'http://localhost/view/document.txt',
      isLocal: true,
      remoteName: 'local',
    };
  });

  afterEach(() => {
    fixture.destroy();
  });

  describe('Component Initialization & Computed Properties', () => {
    it('ignores a late URL from the previous file', async () => {
      component.data.items = [
        mockItems[1],
        { ...mockItems[1], Path: 'second.jpg', Name: 'second.jpg' },
      ];
      let resolveOld!: (url: string) => void;
      let started!: () => void;
      const start = new Promise<void>(resolve => {
        started = resolve;
      });
      vi.mocked(fileViewerServiceMock.generateUrl)
        .mockImplementationOnce(() => {
          started();
          return new Promise(resolve => {
            resolveOld = resolve;
          });
        })
        .mockResolvedValue('http://localhost/second.jpg');
      const first = component.updateData();
      await start;
      component.currentIndex.set(1);
      await component.updateData();
      resolveOld('http://localhost/old.jpg');
      await first;
      expect(component.currentUrl()).toBe('http://localhost/second.jpg');
    });

    it('shows an error when the URL of the file cannot be made', async () => {
      vi.mocked(fileViewerServiceMock.generateUrl).mockRejectedValueOnce(new Error('no server'));

      await component.updateData();

      expect(component.currentFileType()).toBe('error');
      expect(component.errorMessage()).toBe('no server');
      expect(component.isLoading()).toBe(false);
    });

    describe('a text file', () => {
      const LARGE = 20 * 1024 * 1024;

      function bytesOf(content: string | number[]): ArrayBuffer {
        const codes =
          typeof content === 'string' ? Array.from(content, c => c.charCodeAt(0)) : content;
        const bytes = new ArrayBuffer(codes.length);
        new Uint8Array(bytes).set(codes);
        return bytes;
      }

      /** Opens it, and answers like a server: a part of a large file is 206. */
      async function open(
        size: number,
        content: string | number[] = 'hello world\n'
      ): Promise<TestRequest> {
        component.data.items = [{ ...mockItems[0], Size: size }];
        await component.updateData();
        const request = TestBed.inject(HttpTestingController).expectOne(
          'http://localhost/resolved-url'
        );
        request.flush(
          bytesOf(content),
          size > 8 * 1024 * 1024 ? { status: 206, statusText: 'Partial Content' } : {}
        );
        return request;
      }

      /** A stand-in for the editor, which the test does not build. */
      function fakeEditor(): { dispatch: Mock } {
        const editor = { dispatch: vi.fn(), destroy: vi.fn(), state: { doc: { length: 7 } } };
        (component as unknown as { editorView: unknown }).editorView = editor;
        return editor;
      }

      it('is read whole while the editor can take it', async () => {
        const request = await open(1024);

        expect(request.request.headers.has('Range')).toBe(false);
        expect(component.currentFileType()).toBe('text');
        expect(component.isPaged()).toBe(false);
        expect(component.textContent()).toBe('hello world\n');
      });

      it('is read in pages, not editable, when it is too large', async () => {
        const request = await open(LARGE);

        expect(request.request.headers.get('Range')).toBe('bytes=0-1048575');
        expect(component.currentFileType()).toBe('text');
        expect(component.isPaged()).toBe(true);
        expect(component.textContent()).toBe('hello world\n');
      });

      it('appends the next page where the last one ended', async () => {
        await open(LARGE);
        const editor = fakeEditor();

        const next = component.loadNextPage();
        const request = TestBed.inject(HttpTestingController).expectOne(
          'http://localhost/resolved-url'
        );
        expect(request.request.headers.get('Range')).toBe('bytes=12-1048587');
        request.flush(bytesOf('more\n'), { status: 206, statusText: 'Partial Content' });
        await next;

        expect(editor.dispatch).toHaveBeenCalledWith({ changes: { from: 7, insert: 'more\n' } });
      });

      it('keeps a character that a page boundary cuts in two', async () => {
        await open(LARGE, [0x61, 0xc3]);
        const editor = fakeEditor();

        expect(component.textContent()).toBe('a');
        const next = component.loadNextPage();
        TestBed.inject(HttpTestingController)
          .expectOne('http://localhost/resolved-url')
          .flush(bytesOf([0xa9]), { status: 206, statusText: 'Partial Content' });
        await next;

        expect(editor.dispatch).toHaveBeenCalledWith({ changes: { from: 7, insert: 'é' } });
      });

      it('reads one page at a time', async () => {
        await open(LARGE);
        const http = TestBed.inject(HttpTestingController);

        const first = component.loadNextPage();
        void component.loadNextPage();
        http
          .expectOne('http://localhost/resolved-url')
          .flush(bytesOf('x'), { status: 206, statusText: 'Partial Content' });
        await first;
      });

      it('reads no page of a file that was read whole', async () => {
        await open(1024);

        await component.loadNextPage();

        TestBed.inject(HttpTestingController).expectNone('http://localhost/resolved-url');
      });

      it('gets a hex preview when its first bytes are binary, however large it is', async () => {
        await open(LARGE, 'MZ\0\0\u0001\u0002\0\0');

        expect(component.currentFileType()).toBe('binary');
        expect(component.isPaged()).toBe(false);
        expect(component.hexDumpRows().length).toBeGreaterThan(0);
        expect(component.textContent()).toBe('');
      });
    });

    it('clears the previous archive listing while the next archive is being listed', async () => {
      (iconServiceMock.getFileTypeCategory as Mock).mockReturnValue('archive');
      component.data.items = [
        { ...mockItems[0], Name: 'a.zip', Path: 'a.zip', MimeType: 'application/zip' },
        { ...mockItems[0], Name: 'b.zip', Path: 'b.zip', MimeType: 'application/zip' },
      ];
      (remoteOpsMock.archiveList as Mock).mockResolvedValueOnce({
        success: true,
        items: [{ path: 'from-a.txt', isDir: false }],
      });
      await component.updateData();
      expect(component.parsedArchiveItems().map(item => item.path)).toEqual(['from-a.txt']);
      // The listing belongs to the viewer's job group, so moving on or closing cancels it.
      expect(remoteOpsMock.archiveList).toHaveBeenCalledWith(
        expect.any(String),
        expect.objectContaining({ long: true, group: expect.stringMatching(/^ui\/file-viewer\//) })
      );

      let finish!: (listing: { success: boolean; items: ArchiveListItem[] }) => void;
      (remoteOpsMock.archiveList as Mock).mockReturnValueOnce(
        new Promise(resolve => {
          finish = resolve;
        })
      );
      component.currentIndex.set(1);
      const switching = component.updateData();
      // The old rows must be gone as soon as the next archive starts loading.
      expect(component.parsedArchiveItems()).toEqual([]);

      finish({ success: true, items: [{ path: 'from-b.txt', isDir: false }] });
      await switching;
      expect(component.parsedArchiveItems().map(item => item.path)).toEqual(['from-b.txt']);
    });

    it('does not restart media after destruction while job cancellation is pending', async () => {
      let finishStop!: () => void;
      vi.mocked(jobManagementServiceMock.stopJobsByGroup).mockReturnValueOnce(
        new Promise(resolve => {
          finishStop = (): void => resolve(undefined);
        })
      );
      const pending = component.updateData();
      component.ngOnDestroy();
      finishStop();
      await pending;
      expect(fileViewerServiceMock.generateUrl).not.toHaveBeenCalled();
      expect(component.currentUrl()).toBe('');
    });

    it('should create and compute currentItem, fileName, and fileSize', () => {
      expect(component).toBeTruthy();
      expect(component.currentItem()).toEqual(mockItems[0]);
      expect(component.fileName()).toBe('document.txt');
      expect(component.fileSize()).toBe(1024);
    });

    it('should return null currentItem when items is empty', () => {
      component.data = {
        items: [],
        currentIndex: 0,
        url: '',
        isLocal: true,
        remoteName: 'local',
      };
      expect(component.currentItem()).toBeNull();
      expect(component.fileName()).toBe('');
      expect(component.fileSize()).toBeNull();
    });

    it('should correctly determine markdown files', () => {
      expect(component.isMarkdownFile()).toBe(false); // document.txt

      component.currentIndex.set(2); // notes.md
      expect(component.isMarkdownFile()).toBe(true);
    });

    it('hides native open for remote directories', () => {
      component.currentFileType.set('directory');
      component.data.isLocal = false;
      expect(component.isNativeOpenVisible()).toBe(false);
    });
  });

  describe('Navigation', () => {
    it('does not navigate files when arrow keys are used in an input', () => {
      const field = document.createElement('input');
      const event = new KeyboardEvent('keydown', { key: 'ArrowRight' });
      Object.defineProperty(event, 'target', { value: field });
      const next = vi.spyOn(component, 'next');
      component.handleKeyboardEvent(event);
      expect(next).not.toHaveBeenCalled();
    });

    it('does not close the viewer for an Escape already handled by the editor', () => {
      const close = vi.spyOn(component.closeViewer, 'emit');
      const event = new KeyboardEvent('keydown', { key: 'Escape', cancelable: true });
      event.preventDefault();
      component.handleKeyboardEvent(event);
      expect(close).not.toHaveBeenCalled();
    });

    it('should navigate forward with next()', async () => {
      expect(component.currentIndex()).toBe(0);
      const priv = component as unknown as ComponentPrivateAccess;
      const updateDataSpy = vi.spyOn(priv, 'updateData').mockResolvedValue(undefined);

      await component.next();
      expect(component.currentIndex()).toBe(1);
      expect(component.currentItem()).toEqual(mockItems[1]);
      expect(updateDataSpy).toHaveBeenCalled();
    });

    it('should not navigate past the last item with next()', async () => {
      component.currentIndex.set(2); // last item
      const priv = component as unknown as ComponentPrivateAccess;
      const updateDataSpy = vi.spyOn(priv, 'updateData').mockResolvedValue(undefined);

      await component.next();
      expect(component.currentIndex()).toBe(2);
      expect(updateDataSpy).not.toHaveBeenCalled();
    });

    it('should navigate backward with back()', async () => {
      component.currentIndex.set(1);
      const priv = component as unknown as ComponentPrivateAccess;
      const updateDataSpy = vi.spyOn(priv, 'updateData').mockResolvedValue(undefined);

      await component.back();
      expect(component.currentIndex()).toBe(0);
      expect(component.currentItem()).toEqual(mockItems[0]);
      expect(updateDataSpy).toHaveBeenCalled();
    });

    it('should not navigate before the first item with back()', async () => {
      component.currentIndex.set(0);
      const priv = component as unknown as ComponentPrivateAccess;
      const updateDataSpy = vi.spyOn(priv, 'updateData').mockResolvedValue(undefined);

      await component.back();
      expect(component.currentIndex()).toBe(0);
      expect(updateDataSpy).not.toHaveBeenCalled();
    });
  });

  describe('Unsaved edits', () => {
    function edit(text: string): void {
      component.textContent.set('original');
      component.startEditing();
      component.editContent.set(text);
    }

    it('counts an edit as unsaved only when the text changed', () => {
      expect(component.hasUnsavedEdits()).toBe(false);
      edit('original');
      expect(component.hasUnsavedEdits()).toBe(false);
      component.editContent.set('changed');
      expect(component.hasUnsavedEdits()).toBe(true);
    });

    it('stays on the file when the user keeps the edit', async () => {
      const update = vi
        .spyOn(component as unknown as ComponentPrivateAccess, 'updateData')
        .mockResolvedValue(undefined);
      edit('changed');
      await component.next();
      expect(notificationServiceMock.confirmModal).toHaveBeenCalledOnce();
      expect(component.currentIndex()).toBe(0);
      expect(update).not.toHaveBeenCalled();
    });

    it('moves on when the user discards the edit', async () => {
      const update = vi
        .spyOn(component as unknown as ComponentPrivateAccess, 'updateData')
        .mockResolvedValue(undefined);
      (notificationServiceMock.confirmModal as Mock).mockResolvedValue(true);
      edit('changed');
      await component.next();
      expect(component.currentIndex()).toBe(1);
      expect(update).toHaveBeenCalled();
    });

    it('does not ask when nothing was changed', async () => {
      vi.spyOn(component as unknown as ComponentPrivateAccess, 'updateData').mockResolvedValue(
        undefined
      );
      edit('original');
      await component.next();
      expect(notificationServiceMock.confirmModal).not.toHaveBeenCalled();
      expect(component.currentIndex()).toBe(1);
    });
  });

  describe('Zoom and Pan Controls', () => {
    it('does not treat a drag on a video as a swipe to the next file', async () => {
      const next = vi.spyOn(component, 'next').mockResolvedValue(undefined);
      const video = document.createElement('video');
      const down = new PointerEvent('pointerdown', {
        pointerId: 1,
        pointerType: 'touch',
        clientX: 200,
        clientY: 100,
      });
      Object.defineProperty(down, 'target', { value: video });
      component.onMediaPointerDown(down);
      component.onMediaPointerMove(
        new PointerEvent('pointermove', {
          pointerId: 1,
          pointerType: 'touch',
          clientX: 120,
          clientY: 100,
        })
      );
      await component.onMediaPointerUp(
        new PointerEvent('pointerup', {
          pointerId: 1,
          pointerType: 'touch',
          clientX: 120,
          clientY: 100,
        })
      );
      expect(next).not.toHaveBeenCalled();
    });

    it('navigates between media items with a horizontal touch swipe', async () => {
      const next = vi.spyOn(component, 'next').mockResolvedValue(undefined);
      component.currentFileType.set('image');
      component.onMediaPointerDown(
        new PointerEvent('pointerdown', {
          pointerId: 1,
          pointerType: 'touch',
          clientX: 200,
          clientY: 100,
        })
      );
      component.onMediaPointerMove(
        new PointerEvent('pointermove', {
          pointerId: 1,
          pointerType: 'touch',
          clientX: 120,
          clientY: 105,
        })
      );
      await component.onMediaPointerUp(
        new PointerEvent('pointerup', {
          pointerId: 1,
          pointerType: 'touch',
          clientX: 120,
          clientY: 105,
        })
      );
      expect(next).toHaveBeenCalledOnce();
    });

    it('supports touch navigation while a directory preview is shown', async () => {
      const next = vi.spyOn(component, 'next').mockResolvedValue(undefined);
      component.currentFileType.set('directory');
      component.onMediaPointerDown(
        new PointerEvent('pointerdown', {
          pointerId: 1,
          pointerType: 'touch',
          clientX: 200,
          clientY: 100,
        })
      );
      component.onMediaPointerMove(
        new PointerEvent('pointermove', {
          pointerId: 1,
          pointerType: 'touch',
          clientX: 120,
          clientY: 105,
        })
      );
      await component.onMediaPointerUp(
        new PointerEvent('pointerup', {
          pointerId: 1,
          pointerType: 'touch',
          clientX: 120,
          clientY: 105,
        })
      );
      expect(next).toHaveBeenCalledOnce();
    });

    it('zooms media with a two-finger pinch without navigating', () => {
      component.onMediaPointerDown(
        new PointerEvent('pointerdown', {
          pointerId: 1,
          pointerType: 'touch',
          clientX: 100,
          clientY: 100,
        })
      );
      component.onMediaPointerDown(
        new PointerEvent('pointerdown', {
          pointerId: 2,
          pointerType: 'touch',
          clientX: 200,
          clientY: 100,
        })
      );
      component.onMediaPointerMove(
        new PointerEvent('pointermove', {
          pointerId: 2,
          pointerType: 'touch',
          clientX: 250,
          clientY: 100,
        })
      );
      expect(component.zoomLevel()).toBe(1.5);
    });

    it('toggles media zoom with a mobile double tap', async () => {
      const tap = (clientX: number): Promise<void> => {
        component.onMediaPointerDown(
          new PointerEvent('pointerdown', {
            pointerId: 1,
            pointerType: 'touch',
            clientX,
            clientY: 100,
          })
        );
        return component.onMediaPointerUp(
          new PointerEvent('pointerup', {
            pointerId: 1,
            pointerType: 'touch',
            clientX,
            clientY: 100,
          })
        );
      };

      await tap(150);
      await tap(150);
      expect(component.zoomLevel()).toBe(1.25);

      await tap(150);
      await tap(150);
      expect(component.zoomLevel()).toBe(1);
    });

    it('should zoom in up to a maximum of 5x', () => {
      expect(component.zoomLevel()).toBe(1);
      component.zoomIn();
      expect(component.zoomLevel()).toBe(1.25);
      expect(component.zoomPercentage()).toBe('125%');

      // Attempt to zoom beyond 5
      component.zoomLevel.set(4.9);
      component.zoomIn();
      expect(component.zoomLevel()).toBe(5);
      component.zoomIn();
      expect(component.zoomLevel()).toBe(5);
    });

    it('should zoom out down to a minimum of 0.25x and reset pan when <= 1', () => {
      component.zoomLevel.set(1.25);
      component.panX.set(20);
      component.panY.set(30);

      component.zoomOut();
      expect(component.zoomLevel()).toBe(1);
      expect(component.panX()).toBe(0);
      expect(component.panY()).toBe(0);

      // Attempt to zoom out below 0.25
      component.zoomLevel.set(0.3);
      component.zoomOut();
      expect(component.zoomLevel()).toBe(0.25);
      component.zoomOut();
      expect(component.zoomLevel()).toBe(0.25);
    });

    it('should reset zoom and pan with resetZoom()', () => {
      component.zoomLevel.set(3);
      component.panX.set(50);
      component.panY.set(-20);
      component.isDragging.set(true);

      component.resetZoom();
      expect(component.zoomLevel()).toBe(1);
      expect(component.panX()).toBe(0);
      expect(component.panY()).toBe(0);
      expect(component.isDragging()).toBe(false);
      expect(component.zoomPercentage()).toBe('100%');
    });
  });

  describe('Editing Lifecycle', () => {
    it('should start and cancel editing', () => {
      component.textContent.set('Original content');
      expect(component.isEditing()).toBe(false);

      component.startEditing();
      expect(component.isEditing()).toBe(true);
      expect(component.editContent()).toBe('Original content');
      expect(component.showMarkdownPreview()).toBe(false);

      component.cancelEditing();
      expect(component.isEditing()).toBe(false);
      expect(component.editContent()).toBe('');
    });
  });

  describe('HTML preview', () => {
    function openHtml(name = 'page.html'): void {
      component.data.items = [{ ...mockItems[0], Name: name, Path: `docs/${name}` }];
      component.currentFileType.set('text');
      component.textContent.set('<h1>Merhaba</h1>');
    }

    it('offers previews for HTML variants and keeps ordinary text in source mode', () => {
      const names = ['page.html', 'PAGE.HTM', 'page.xhtml', 'page.xht', 'page.shtml', 'notes.txt'];
      component.data.items = names.map(name => ({
        ...mockItems[0],
        Name: name,
        Path: `docs/${name}`,
      }));
      for (let index = 0; index < names.length - 1; index++) {
        component.currentIndex.set(index);
        expect(component.isHtmlFile()).toBe(true);
        expect(component.canPreviewText()).toBe(true);
      }
      component.currentIndex.set(names.length - 1);
      expect(component.canPreviewText()).toBe(false);
    });

    it('opens HTML preview and toggles back to source', async () => {
      openHtml();
      await component.togglePreview();
      expect(component.showHtmlPreview()).toBe(true);
      expect(component.isPreviewing()).toBe(true);
      expect(component.renderedHtml()).toBeTruthy();
      await component.togglePreview();
      expect(component.showHtmlPreview()).toBe(false);
    });

    it('preserves unsaved content while switching between source and preview', async () => {
      openHtml();
      component.startEditing();
      component.editContent.set('<h1>Draft</h1>');
      await component.togglePreview();
      await component.togglePreview();
      expect(component.isEditing()).toBe(true);
      expect(component.editContent()).toBe('<h1>Draft</h1>');
      expect(component.textContent()).toBe('<h1>Merhaba</h1>');
    });

    it('ignores an HTML preview that finishes after cancellation', async () => {
      openHtml();
      component.textContent.set('<img src="slow.png">');
      let finish!: (url: string) => void;
      vi.mocked(fileViewerServiceMock.resolveRelativePath).mockReturnValueOnce(
        new Promise(resolve => {
          finish = resolve;
        })
      );
      const pending = component.togglePreview();
      component.cancelEditing();
      finish('https://example.test/slow.png');
      await pending;
      expect(component.showHtmlPreview()).toBe(false);
      expect(component.isPreparingPreview()).toBe(false);
    });
  });

  describe('Download Action', () => {
    it('offers folder downloads only in the browser', () => {
      component.data.items = [{ ...mockItems[0], IsDir: true }];
      component.data.isLocal = false;
      const server = signal(false);
      component.isServer = server;
      expect(component.isDownloadVisible()).toBe(false);
      server.set(true);
      expect(component.isDownloadVisible()).toBe(true);
    });

    it('should open direct URL with OpenerService when isDirectUrl is true', async () => {
      component.data.isDirectUrl = true;
      component.data.url = 'https://example.com/download/file.zip';

      await component.download();
      expect(openerServiceMock.openUrl).toHaveBeenCalledWith(
        'https://example.com/download/file.zip'
      );
      expect(downloadServiceMock.download).not.toHaveBeenCalled();
    });

    it('should delegate to downloadService when not a direct url', async () => {
      component.data.isDirectUrl = false;

      await component.download();
      expect(downloadServiceMock.download).toHaveBeenCalledWith('local', mockItems[0], true);
      expect(component.isDownloading()).toBe(false);
    });
  });

  describe('Binary and Content Inspection State', () => {
    it('should initialize binary state signals as empty', () => {
      expect(component.detectedSignature()).toBeNull();
      expect(component.hexDumpRows()).toEqual([]);
    });

    it('should store detected signature and hex dump rows when viewing binary', () => {
      component.detectedSignature.set({
        format: 'sqlite',
        label: 'SQLite 3 Database',
        mimeType: 'application/vnd.sqlite3',
      });
      component.hexDumpRows.set([
        { offset: '00000000', hex: '53 51 4C 69 74 65 20 66', ascii: 'SQLite f' },
      ]);
      expect(component.detectedSignature()?.format).toBe('sqlite');
      expect(component.hexDumpRows().length).toBe(1);
    });
  });

  describe('Error Message Extraction', () => {
    it('should decode ArrayBuffer error responses with textual content', () => {
      const priv = component as unknown as { extractErrorMessage: (err: unknown) => string };
      const encoder = new TextEncoder();
      const buffer = encoder.encode('Permission denied: /etc/libaudit.conf').buffer;
      const httpError = new HttpErrorResponse({
        error: buffer,
        status: 403,
        statusText: 'Forbidden',
      });
      expect(priv.extractErrorMessage(httpError)).toBe('Permission denied: /etc/libaudit.conf');
    });

    it('should fall back to status and statusText if ArrayBuffer contains HTML or is empty', () => {
      const priv = component as unknown as { extractErrorMessage: (err: unknown) => string };
      const encoder = new TextEncoder();
      const buffer = encoder.encode('<html><body>403 Forbidden</body></html>').buffer;
      const httpError = new HttpErrorResponse({
        error: buffer,
        status: 403,
        statusText: 'Forbidden',
      });
      expect(priv.extractErrorMessage(httpError)).toBe('403 Forbidden');
    });

    it('should never return [object ArrayBuffer]', () => {
      const priv = component as unknown as { extractErrorMessage: (err: unknown) => string };
      const httpError = new HttpErrorResponse({
        error: new ArrayBuffer(188),
        status: 403,
        statusText: 'Forbidden',
      });
      const result = priv.extractErrorMessage(httpError);
      expect(result).not.toContain('[object ArrayBuffer]');
      expect(result).toBe('403 Forbidden');
    });
  });

  describe('SVG Image Handling', () => {
    it('should categorize and preview SVG files as standard image with currentUrl', async () => {
      const svgItem: Entry = {
        ID: 'svg1',
        Name: 'vector-graphic.svg',
        Path: 'images/vector-graphic.svg',
        IsDir: false,
        Size: 1024,
        ModTime: '2026-09-01T12:00:00Z',
        MimeType: 'image/svg+xml',
      };
      component.data = {
        items: [svgItem],
        currentIndex: 0,
        url: 'http://localhost/view/vector-graphic.svg',
        isLocal: true,
        remoteName: 'local',
        isDirectUrl: true,
      };

      await component.updateData();

      expect(component.currentFileType()).toBe('image');
      expect(component.currentUrl()).toBe('http://localhost/view/vector-graphic.svg');
      expect(component.isLoading()).toBe(true);

      component.onLoadComplete();
      expect(component.isLoading()).toBe(false);
    });
  });

  describe('Native Opening and Video Handling', () => {
    it('opens a local directory in the file manager', async () => {
      component.data.items = [
        {
          ...mockItems[0],
          Name: 'Music',
          Path: 'Music',
          IsDir: true,
        },
      ];
      component.currentFileType.set('directory');

      await component.openNativeFile();

      expect(fileSystemServiceMock.openInFiles).toHaveBeenCalledWith('local/Music');
      expect(downloadServiceMock.openFileNatively).not.toHaveBeenCalled();
    });

    it('should invoke downloadService.openFileNatively when openNativeFile is called', async () => {
      await component.openNativeFile();

      expect(downloadServiceMock.openFileNatively).toHaveBeenCalledWith(
        'local',
        'docs/document.txt',
        'document.txt',
        true
      );
    });

    it('should keep loading mobile video until the media load completes', async () => {
      vi.spyOn(component, 'isMobile').mockReturnValue(true);
      const videoItem: Entry = {
        ID: 'vid1',
        Name: 'recording.mp4',
        Path: 'media/recording.mp4',
        IsDir: false,
        Size: 10485760,
        ModTime: '2026-09-01T12:00:00Z',
        MimeType: 'video/mp4',
      };
      component.data = {
        items: [videoItem],
        currentIndex: 0,
        url: 'http://local-asset.localhost/media/recording.mp4',
        isLocal: true,
        remoteName: 'local',
        isDirectUrl: false,
      };

      await component.updateData();

      expect(component.currentFileType()).toBe('video');
      expect(component.isLoading()).toBe(true);

      component.onLoadComplete();
      expect(component.isLoading()).toBe(false);
    });
  });

  describe('onLoadError and Lifecycle Handling', () => {
    it('should ignore error events if currentUrl is empty', () => {
      component.currentUrl.set('');
      component.currentFileType.set('video');

      component.onLoadError();

      expect(component.currentFileType()).toBe('video');
    });

    it('should ignore error events if currentFileType is loading', () => {
      component.currentUrl.set('http://localhost/sample.mp4');
      component.currentFileType.set('loading');

      component.onLoadError();

      expect(component.currentFileType()).toBe('loading');
    });

    it('should ignore error events when media error code is MEDIA_ERR_ABORTED (1)', () => {
      component.currentUrl.set('http://localhost/sample.mp4');
      component.currentFileType.set('video');

      const abortEvent = {
        target: {
          error: { code: 1, message: 'aborted' },
        },
      } as unknown as Event;

      component.onLoadError(abortEvent);

      expect(component.currentFileType()).toBe('video');
    });

    it('should transition to error state when a legitimate media error occurs', () => {
      component.currentUrl.set('http://localhost/sample.mp4');
      component.currentFileType.set('video');

      const mediaErrorEvent = {
        target: {
          error: { code: 4, message: 'format not supported' },
        },
      } as unknown as Event;

      component.onLoadError(mediaErrorEvent);

      expect(component.currentFileType()).toBe('error');
      expect(component.isLoading()).toBe(false);
      expect(component.errorMessage()).toBeTruthy();
    });

    it('should destroy editorView on updateData if one exists', async () => {
      const mockDestroy = vi.fn();
      (component as unknown as { editorView: { destroy: () => void } | null }).editorView = {
        destroy: mockDestroy,
      };

      await component.updateData();

      expect(mockDestroy).toHaveBeenCalled();
      expect((component as unknown as { editorView: unknown }).editorView).toBeNull();
    });
  });

  describe('as heard by a screen reader', () => {
    beforeEach(() => virtual.start({ container: document.body }));
    afterEach(() => virtual.stop());

    const settle = async (): Promise<void> => {
      fixture.detectChanges();
      await fixture.whenStable();
      await new Promise(resolve => setTimeout(resolve, 50));
    };

    it('announces the selected file and leaves the preview outside the live region', async () => {
      const translate = TestBed.inject(TranslateService);
      translate.setTranslation('en-US', {
        fileBrowser: { fileViewer: { position: '{{index}} of {{total}}' } },
      });
      await firstValueFrom(translate.use('en-US'));
      fixture.detectChanges();
      await fixture.whenStable();
      await virtual.clearSpokenPhraseLog();

      await component.next();
      await settle();

      const root: HTMLElement = fixture.nativeElement;
      const status = root.querySelector('.file-viewer-header [role="status"]');
      expect(status?.textContent).toContain(mockItems[1].Name);
      expect(status?.textContent).toContain('2 of 3');
      const announcement = (await virtual.spokenPhraseLog()).join(' ');
      expect(announcement).toMatch(/photo\.jpg,\s*2 of 3/);
      expect(root.querySelector('main')?.closest('[aria-live], [role="status"]')).toBeNull();

      component.currentFileType.set('binary');
      component.hexDumpRows.set([
        { offset: '00000000', hex: '53 51 4C 69 74 65 20 66', ascii: 'SQLite f' },
      ]);
      await settle();
      const hexDump = root.querySelector('.hex-dump-content');
      expect(hexDump?.textContent).toContain('SQLite f');
      expect(hexDump?.closest('[aria-live], [role="status"], [role="alert"]')).toBeNull();
      expect((await virtual.spokenPhraseLog()).join(' ')).not.toContain('SQLite f');
    });
  });
});
