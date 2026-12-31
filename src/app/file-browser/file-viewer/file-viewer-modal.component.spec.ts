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
    'setActiveFileName' | 'generateUrl' | 'resolveLinkedFile' | 'getAudioCover'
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
      generateUrl: vi.fn().mockReturnValue('http://localhost/resolved-url'),
      resolveLinkedFile: vi.fn().mockReturnValue('http://localhost/resolved-path'),
      getAudioCover: vi.fn().mockReturnValue(''),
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
      uploadFileSimple: vi.fn().mockResolvedValue(undefined),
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
    it('shows an error when the URL of the file cannot be made', async () => {
      vi.mocked(fileViewerServiceMock.generateUrl).mockImplementationOnce(() => {
        throw new Error('no server');
      });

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
      function fakeEditor(): { dispatch: Mock; scrollDOM: object } {
        const editor = {
          dispatch: vi.fn(),
          destroy: vi.fn(),
          state: { doc: { length: 7 } },
          scrollDOM: { getBoundingClientRect: (): object => ({ left: 0, width: 100, top: 0 }) },
          // The first line in view is the one at 3 characters.
          posAtCoords: (): number => 3,
        };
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

      /** Opens a small file, changes its text in the editor and saves; returns the bytes that were saved. */
      async function editAndSave(content: string | number[], edited: string): Promise<number[]> {
        await open(1024, content);
        await component.startEditing();
        component.editContent.set(edited);
        await component.saveChanges();
        const saved = (remoteOpsMock.uploadFileSimple as Mock).mock.lastCall?.[3] as Uint8Array;
        return Array.from(saved);
      }
      const codes = (text: string): number[] => Array.from(text, c => c.charCodeAt(0));

      it('saves a file of \\r\\n line breaks with \\r\\n again', async () => {
        await open(1024, 'a\r\nb\r\n');
        expect(component.textContent()).toBe('a\nb\n');
        expect(await editAndSave('a\r\nb\r\n', 'a\nB\n')).toEqual(codes('a\r\nB\r\n'));
      });

      it('saves a file of \\n line breaks as the editor holds it, without asking', async () => {
        expect(await editAndSave('a\nb\n', 'a\nB\n')).toEqual(codes('a\nB\n'));
        expect(notificationServiceMock.confirmModal).not.toHaveBeenCalled();
      });

      describe('in another encoding', () => {
        const latin = [0x61, 0xf0, 0xfe, 0x0a];
        const savedBytes = (): number[] =>
          Array.from((remoteOpsMock.uploadFileSimple as Mock).mock.lastCall?.[3] as Uint8Array);

        it('is read again in the encoding the user picks, and saved in it', async () => {
          await open(1024, latin);
          expect(component.encodingName()).toBe('utf-8');
          expect(component.textContent()).toContain('\uFFFD');

          await component.changeEncoding('windows-1254');

          expect(component.encodingName()).toBe('windows-1254');
          expect(component.textContent()).toBe('ağş\n');
          await component.startEditing();
          expect(component.isEditing()).toBe(true);
          expect(notificationServiceMock.confirmModal).not.toHaveBeenCalled();
          component.editContent.set('ağşı\n');
          await component.saveChanges();
          expect(savedBytes()).toEqual([0x61, 0xf0, 0xfe, 0xfd, 0x0a]);
        });

        it('reads what was saved, not the bytes the file had before, when the encoding changes again', async () => {
          await open(1024, latin);
          await component.changeEncoding('windows-1254');
          await component.startEditing();
          component.editContent.set('ağşı\n');
          await component.saveChanges();

          await component.changeEncoding('windows-1252');

          expect(component.textContent()).toBe('aðþý\n');
        });

        it('does not save a character that the encoding does not have', async () => {
          await open(1024, latin);
          await component.changeEncoding('windows-1252');
          await component.startEditing();
          component.editContent.set('ş');

          await component.saveChanges();

          expect(remoteOpsMock.uploadFileSimple).not.toHaveBeenCalled();
          expect(notificationServiceMock.showError).toHaveBeenCalledWith(
            'fileBrowser.fileViewer.saveError',
            expect.stringContaining('unencodableCharacter')
          );
        });

        it('is edited without a question when it comes back as it was', async () => {
          await open(1024, [0x82, 0xb1, 0x0a]);
          await component.changeEncoding('shift_jis');
          expect(component.textContent()).toBe('こ\n');

          await component.startEditing();

          expect(notificationServiceMock.confirmModal).not.toHaveBeenCalled();
          expect(component.isEditing()).toBe(true);
        });

        it('asks when two byte sequences stand for one character, as in Shift_JIS', async () => {
          // 0xFA4A and 0x8754 are both the Roman numeral one; saving writes the second.
          await open(1024, [0xfa, 0x4a, 0x0a]);
          await component.changeEncoding('shift_jis');

          await component.startEditing();

          expect(notificationServiceMock.confirmModal).toHaveBeenCalledWith(
            'fileBrowser.fileViewer.saveChangeTitle',
            expect.stringContaining('saveChangeEncoding'),
            'common.continue',
            'common.cancel',
            expect.anything()
          );
          expect(component.isEditing()).toBe(false);
        });

        it('cannot be changed while the file is being edited', async () => {
          await open(1024);
          await component.startEditing();

          await component.changeEncoding('windows-1254');

          expect(component.encodingName()).toBe('utf-8');
        });

        it('is read in pages again when each character is one byte', async () => {
          await open(LARGE);
          fakeEditor();

          const changed = component.changeEncoding('windows-1254');
          const request = http().expectOne('http://localhost/resolved-url');
          expect(request.request.headers.get('Range')).toBe(`bytes=0-${MIB - 1}`);
          request.flush(bytesOf([0xf0, 0x0a]), PARTIAL);
          await changed;

          expect(component.isPaged()).toBe(true);
          expect(component.encodingName()).toBe('windows-1254');
          expect(component.windowEnd()).toBe(2);
        });

        it('reads a large file whole when a character takes several bytes', async () => {
          await open(LARGE);
          fakeEditor();

          const changed = component.changeEncoding('shift_jis');
          const request = http().expectOne('http://localhost/resolved-url');
          expect(request.request.headers.has('Range')).toBe(false);
          request.flush(bytesOf([0x82, 0xb1]));
          await changed;

          expect(component.isPaged()).toBe(false);
          expect(component.textContent()).toBe('こ');
        });

        it('stays as it was when the whole file cannot be read', async () => {
          await open(LARGE);

          const changed = component.changeEncoding('shift_jis');
          http().expectOne('http://localhost/resolved-url').error(new ProgressEvent('error'));
          await changed;

          expect(component.isPaged()).toBe(true);
          expect(component.encodingName()).toBe('utf-8');
        });
      });

      describe('a file that saving cannot write back as it was read', () => {
        const asked = (key: string): void =>
          expect(notificationServiceMock.confirmModal).toHaveBeenCalledWith(
            'fileBrowser.fileViewer.saveChangeTitle',
            expect.stringContaining(key),
            'common.continue',
            'common.cancel',
            expect.anything()
          );

        it('asks about mixed line breaks, and saves them as \\n once the user agrees', async () => {
          (notificationServiceMock.confirmModal as Mock).mockResolvedValue(true);
          expect(await editAndSave('a\r\nb\n', 'a\nB\n')).toEqual(codes('a\nB\n'));
          asked('saveChangeLineBreaks');
        });

        it('asks about a lone \\r, and stays read only when declined', async () => {
          await open(1024, 'a\rb\r');

          await component.startEditing();

          asked('saveChangeLineBreaks');
          expect(component.isEditing()).toBe(false);
        });

        it('asks about bytes that are not valid text', async () => {
          await open(1024, [0x61, 0xe9, 0x62]);

          await component.startEditing();

          asked('saveChangeCharacters');
          expect(component.isEditing()).toBe(false);
        });

        it('asks after a large file is read whole, and then stays paged when declined', async () => {
          await open(LARGE);

          const started = component.startEditing();
          http().expectOne('http://localhost/resolved-url').flush(bytesOf('a\r\nb\n'));
          await started;

          asked('saveChangeLineBreaks');
          expect(component.isEditing()).toBe(false);
          expect(component.isPaged()).toBe(true);
        });
      });

      it('saves a UTF-16 file in UTF-16, with its BOM', async () => {
        const saved = await editAndSave([0xff, 0xfe, 0x61, 0x00, 0x0a, 0x00], 'b\n');
        expect(saved).toEqual([0xff, 0xfe, 0x62, 0x00, 0x0a, 0x00]);
      });

      it('reads a large UTF-16 file in pages that start and end on a character', async () => {
        await open(LARGE, [0xff, 0xfe, 0x61, 0x00, 0x3d]);
        const editor = fakeEditor();

        expect(component.windowEnd()).toBe(4);
        const next = component.loadPage(true);
        const request = http().expectOne('http://localhost/resolved-url');
        expect(request.request.headers.get('Range')).toBe('bytes=4-1048579');
        request.flush(bytesOf([0x62, 0x00]), PARTIAL);
        await next;

        expect(editor.dispatch).toHaveBeenCalledWith(
          expect.objectContaining({ changes: [{ from: 7, insert: 'b' }] })
        );
      });

      const PARTIAL = { status: 206, statusText: 'Partial Content' };
      const MIB = 1024 * 1024;
      const http = (): HttpTestingController => TestBed.inject(HttpTestingController);

      it('is read in pages when it is too large', async () => {
        const request = await open(LARGE);

        expect(request.request.headers.get('Range')).toBe('bytes=0-1048575');
        expect(component.currentFileType()).toBe('text');
        expect(component.isPaged()).toBe(true);
        expect(component.windowStart()).toBe(0);
        expect(component.windowEnd()).toBe(12);
      });

      it('appends the next page where the last one ended', async () => {
        await open(LARGE);
        const editor = fakeEditor();

        const next = component.loadPage(true);
        const request = http().expectOne('http://localhost/resolved-url');
        expect(request.request.headers.get('Range')).toBe('bytes=12-1048587');
        request.flush(bytesOf('more\n'), PARTIAL);
        await next;

        expect(editor.dispatch).toHaveBeenCalledWith(
          expect.objectContaining({ changes: [{ from: 7, insert: 'more\n' }] })
        );
        expect(component.windowEnd()).toBe(17);
      });

      it('inserts the line breaks of a page the way the editor counts them', async () => {
        await open(LARGE);
        const editor = fakeEditor();

        const next = component.loadPage(true);
        http().expectOne('http://localhost/resolved-url').flush(bytesOf('a\r\nb\r\n'), PARTIAL);
        await next;

        // The editor holds one character for each \r\n, and so does the window.
        expect(editor.dispatch).toHaveBeenCalledWith(
          expect.objectContaining({ changes: [{ from: 7, insert: 'a\nb\n' }] })
        );
        expect(component.windowEnd()).toBe(12 + 6);
      });

      it('keeps a character that a page boundary cuts in two', async () => {
        await open(LARGE, [0x61, 0xc3]);
        const editor = fakeEditor();

        expect(component.windowEnd()).toBe(1);
        const next = component.loadPage(true);
        const request = http().expectOne('http://localhost/resolved-url');
        expect(request.request.headers.get('Range')).toBe('bytes=1-1048576');
        request.flush(bytesOf([0xc3, 0xa9]), PARTIAL);
        await next;

        expect(editor.dispatch).toHaveBeenCalledWith(
          expect.objectContaining({ changes: [{ from: 7, insert: 'é' }] })
        );
      });

      it('reads one page at a time', async () => {
        await open(LARGE);
        fakeEditor();

        const first = component.loadPage(true);
        void component.loadPage(true);
        http().expectOne('http://localhost/resolved-url').flush(bytesOf('x'), PARTIAL);
        await first;
      });

      it('does not ask again for a page that failed until the reader has left the edge', async () => {
        await open(LARGE);
        const editor = fakeEditor();
        const dom = editor.scrollDOM as Record<string, number>;
        const scrolled = (top: number): void => {
          Object.assign(dom, { clientHeight: 100, scrollHeight: 1000, scrollTop: top });
          (component as unknown as { loadPagesAroundViewport(): void }).loadPagesAroundViewport();
        };

        const failed = component.loadPage(true);
        http().expectOne('http://localhost/resolved-url').error(new ProgressEvent('error'));
        await failed;
        expect(notificationServiceMock.showError).toHaveBeenCalledOnce();

        scrolled(890);
        http().expectNone('http://localhost/resolved-url');

        scrolled(0);
        scrolled(900);
        http().expectOne('http://localhost/resolved-url').flush(bytesOf('x'), PARTIAL);
      });

      it('reads no page of a file that was read whole', async () => {
        await open(1024);

        await component.loadPage(true);

        http().expectNone('http://localhost/resolved-url');
      });

      it('jumps to a place in the file, and goes on from there in both directions', async () => {
        await open(LARGE);
        const editor = fakeEditor();

        const jump = component.jumpTo(5 * MIB);
        const request = http().expectOne('http://localhost/resolved-url');
        expect(request.request.headers.get('Range')).toBe(`bytes=${5 * MIB}-${6 * MIB - 1}`);
        request.flush(bytesOf('middle\n'), PARTIAL);
        await jump;

        expect(editor.dispatch).toHaveBeenLastCalledWith(
          expect.objectContaining({
            changes: { from: 0, to: 7, insert: 'middle\n' },
            selection: { anchor: 0 },
          })
        );
        expect(component.windowStart()).toBe(5 * MIB);

        const before = component.loadPage(false);
        const earlier = http().expectOne('http://localhost/resolved-url');
        expect(earlier.request.headers.get('Range')).toBe(`bytes=${4 * MIB}-${5 * MIB - 1}`);
        earlier.flush(bytesOf('before\n'), PARTIAL);
        await before;

        expect(editor.dispatch).toHaveBeenLastCalledWith(
          expect.objectContaining({ changes: [{ from: 0, insert: 'before\n' }] })
        );
        // The line the reader was on stays in view: 3 characters into the old text, after the new.
        expect(editor.dispatch.mock.lastCall?.[0].effects).toHaveLength(2);
        expect(component.windowStart()).toBe(4 * MIB);
      });

      it('jumps to the end with the cursor on the last line', async () => {
        await open(LARGE);
        const editor = fakeEditor();

        const jump = component.jumpTo(LARGE);
        const request = http().expectOne('http://localhost/resolved-url');
        expect(request.request.headers.get('Range')).toBe(`bytes=${LARGE - MIB}-${LARGE - 1}`);
        request.flush(bytesOf('last\n'), PARTIAL);
        await jump;

        expect(editor.dispatch).toHaveBeenLastCalledWith(
          expect.objectContaining({ selection: { anchor: 5 } })
        );
        expect(component.windowEnd()).toBe(LARGE - MIB + 5);
      });

      it('is read whole when it is edited, and then behaves like any text file', async () => {
        await open(LARGE);

        const started = component.startEditing();
        const request = http().expectOne('http://localhost/resolved-url');
        expect(request.request.headers.has('Range')).toBe(false);
        expect(component.isPreparingEdit()).toBe(true);
        request.flush(bytesOf('the whole file\n'));
        await started;

        expect(notificationServiceMock.confirmModal).not.toHaveBeenCalled();
        expect(component.isPaged()).toBe(false);
        expect(component.isEditing()).toBe(true);
        expect(component.isPreparingEdit()).toBe(false);
        expect(component.editContent()).toBe('the whole file\n');
      });

      it('asks before it reads a very large file for editing, and stays as it was when declined', async () => {
        await open(40 * MIB);

        await component.startEditing();

        expect(notificationServiceMock.confirmModal).toHaveBeenCalledOnce();
        http().expectNone('http://localhost/resolved-url');
        expect(component.isEditing()).toBe(false);
        expect(component.isPaged()).toBe(true);
      });

      it('reads a very large file for editing once the user agrees', async () => {
        (notificationServiceMock.confirmModal as Mock).mockResolvedValueOnce(true);
        await open(40 * MIB);
        // The first change detection runs ngOnInit, which reads the first page once more.
        fixture.detectChanges();
        await new Promise(resolve => setTimeout(resolve));
        http()
          .expectOne(r => r.headers.get('Range') === 'bytes=0-1048575')
          .flush(bytesOf('hello\n'), PARTIAL);
        await new Promise(resolve => setTimeout(resolve));

        const started = component.startEditing();
        // The question is answered first; the read follows.
        await new Promise(resolve => setTimeout(resolve));
        const request = http().expectOne(
          r => r.url === 'http://localhost/resolved-url' && !r.headers.has('Range')
        );
        request.flush(bytesOf('big\n'));
        await started;

        expect(component.isEditing()).toBe(true);
        expect(component.editContent()).toBe('big\n');
      });

      it('stays paged and shows an error when the whole file cannot be read', async () => {
        await open(LARGE);

        const started = component.startEditing();
        http().expectOne('http://localhost/resolved-url').error(new ProgressEvent('error'));
        await started;

        expect(component.isEditing()).toBe(false);
        expect(component.isPaged()).toBe(true);
        expect(component.isPreparingEdit()).toBe(false);
        expect(notificationServiceMock.showError).toHaveBeenCalled();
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
      expect(component.isPreviewing()).toBe(false);

      void component.cancelEditing();
      expect(component.isEditing()).toBe(false);
      expect(component.editContent()).toBe('');
      expect(notificationServiceMock.confirmModal).not.toHaveBeenCalled();
    });

    describe('cancelling an edit that was changed', () => {
      beforeEach(async () => {
        component.textContent.set('Original content');
        await component.startEditing();
        component.editContent.set('Changed content');
      });

      it('stays in the editor, with the changes, when the user does not agree', async () => {
        (notificationServiceMock.confirmModal as Mock).mockResolvedValueOnce(false);

        await component.cancelEditing();

        expect(notificationServiceMock.confirmModal).toHaveBeenCalledOnce();
        expect(component.isEditing()).toBe(true);
        expect(component.editContent()).toBe('Changed content');
      });

      it('gives the changes up when the user agrees', async () => {
        (notificationServiceMock.confirmModal as Mock).mockResolvedValueOnce(true);

        await component.cancelEditing();

        expect(component.isEditing()).toBe(false);
        expect(component.textContent()).toBe('Original content');
      });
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
      component.togglePreview();
      expect(component.isPreviewing()).toBe(true);
      expect(component.renderedPreview()).toBeTruthy();
      component.togglePreview();
      expect(component.isPreviewing()).toBe(false);
    });

    it('shows Markdown without the scripts of the file', async () => {
      vi.spyOn(component, 'updateData').mockResolvedValue();
      openHtml('notes.md');
      component.textContent.set('# Merhaba\n\n<img src="a.png" onerror="alert(1)">');
      component.togglePreview();
      fixture.detectChanges();
      const preview: HTMLElement = fixture.nativeElement.querySelector('.markdown-preview');
      expect(preview.querySelector('h1')?.textContent).toBe('Merhaba');
      const image = preview.querySelector('img');
      expect(image?.getAttribute('src')).toBe('http://localhost/resolved-path');
      expect(image?.hasAttribute('onerror')).toBe(false);
    });

    it('preserves unsaved content while switching between source and preview', async () => {
      openHtml();
      component.startEditing();
      component.editContent.set('<h1>Draft</h1>');
      component.togglePreview();
      component.togglePreview();
      expect(component.isEditing()).toBe(true);
      expect(component.editContent()).toBe('<h1>Draft</h1>');
      expect(component.textContent()).toBe('<h1>Merhaba</h1>');
    });
  });

  describe('Download Action', () => {
    it('offers folder downloads of remotes in the app too', () => {
      component.data.items = [{ ...mockItems[0], IsDir: true }];
      component.data.isLocal = false;
      component.isServer = signal(false);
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

  describe('header while editing', () => {
    const labels = (): string[] =>
      Array.from(
        (fixture.nativeElement as HTMLElement).querySelectorAll('.header-actions button')
      ).map(button => button.getAttribute('aria-label') ?? '');

    it('keeps download and close away until the edit is saved or cancelled', () => {
      fixture.detectChanges();
      component.currentFileType.set('text');
      fixture.detectChanges();
      expect(labels().join()).toContain('closeViewer');
      expect(labels().join()).toContain('encoding');

      component.isEditing.set(true);
      fixture.detectChanges();

      expect(labels().join()).not.toContain('closeViewer');
      expect(labels().join()).not.toContain('download');
      // The encoding it is saved in stays in view.
      expect(labels().join()).toContain('encoding');

      component.isEditing.set(false);
      fixture.detectChanges();
      expect(labels().join()).toContain('closeViewer');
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
