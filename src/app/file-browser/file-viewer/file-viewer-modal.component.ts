import * as binaryUtil from 'src/app/shared/utils/binary-signature.util';
import * as pathUtils from 'src/app/shared/utils/path.utils';
import {
  Component,
  inject,
  OnInit,
  OnDestroy,
  HostListener,
  output,
  signal,
  computed,
  viewChild,
  ElementRef,
  ChangeDetectionStrategy,
  SecurityContext,
} from '@angular/core';

import { DomSanitizer, SafeHtml } from '@angular/platform-browser';
import { MatButtonModule } from '@angular/material/button';
import { TranslateService, TranslatePipe } from '@ngx-translate/core';
import { HttpClient, HttpHeaders, HttpErrorResponse } from '@angular/common/http';
import { MatIconModule } from '@angular/material/icon';
import { MatSliderModule } from '@angular/material/slider';
import { catchError, filter, takeUntil } from 'rxjs/operators';
import { Subject, of, firstValueFrom } from 'rxjs';
import { generatePrefixedId } from 'src/app/shared/utils';
import { marked } from 'marked';

// CodeMirror Imports
import { EditorView, basicSetup } from 'codemirror';
import { EditorState, Extension, Compartment, Prec, StateEffect } from '@codemirror/state';
import { keymap } from '@codemirror/view';
import { StreamLanguage } from '@codemirror/language';
import { closeSearchPanel, searchPanelOpen } from '@codemirror/search';
import { CdkMenuModule } from '@angular/cdk/menu';
import { CodeEditorToolbarComponent } from 'src/app/shared/components/code-editor-toolbar/code-editor-toolbar.component';
import { codeEditorExtensions } from 'src/app/shared/components/code-editor-toolbar/code-editor.extensions';

import { RemoteFileOperationsService } from 'src/app/services/remote/remote-file-operations.service';
import { PathService } from 'src/app/services/infrastructure/platform/path.service';
import { JobManagementService } from 'src/app/services/operations/job-management.service';
import { FileSystemService } from 'src/app/services/operations/file-system.service';
import { DownloadService } from 'src/app/services/operations/download.service';
import { OpenerService } from 'src/app/services/infrastructure/platform/opener.service';
import { BackendService } from 'src/app/services/infrastructure/system/backend.service';
import { NautilusService } from 'src/app/services/ui/nautilus.service';
import { FileViewerService } from 'src/app/services/ui/file-viewer.service';
import { IconService } from 'src/app/services/ui/icon.service';
import { NotificationService } from 'src/app/services/ui/notification.service';
import { FormatFileSizePipe } from '@app/pipes';
import { BackendTranslationService } from 'src/app/services/i18n/backend-translation.service';
import { PAGE_BYTES, TextWindow, decodePage, unitSize, type KnownEdges } from './paged-text';
import {
  TEXT_ENCODINGS,
  UnencodableCharacterError,
  encodingLabel,
  isMultiByteEncoding,
  type TextEncodingName,
} from 'src/app/shared/utils/text-encodings.util';
import { Entry, FilePickerResult, ArchiveListItem } from '@app/types';

import {
  isServerMode,
  isMobile,
} from 'src/app/services/infrastructure/platform/api-client.service';
import type {
  DetectedSignature,
  HexDumpRow,
  SaveChange,
  TextEncodingInfo,
  TextFile,
} from 'src/app/shared/utils/binary-signature.util';
import { prepareHtmlPreview } from 'src/app/shared/utils/html-preview.util';

/** A text file up to this size is read whole when it is opened; a larger one is read in pages. */
const MAX_TEXT_BYTES = 8 * 1024 * 1024;
/** Opening a file this large for editing asks first: all of it goes into memory. */
const LARGE_EDIT_BYTES = 32 * 1024 * 1024;
/** The encoding a text file is taken to have until its first bytes say otherwise. */
const UTF8: TextEncodingInfo = { encoding: 'utf-8', bomLength: 0 };
/** What the user is told before editing a file that saving does not write back as it was. */
const SAVE_CHANGE_MESSAGES = {
  lineBreaks: 'fileBrowser.fileViewer.saveChangeLineBreaks',
  characters: 'fileBrowser.fileViewer.saveChangeCharacters',
  encoding: 'fileBrowser.fileViewer.saveChangeEncoding',
} as const;
/** What the viewer reads of a binary file: enough to tell what it is. */
const PREVIEW_BYTES = 64 * 1024;

@Component({
  selector: 'app-file-viewer-modal',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    CdkMenuModule,
    MatButtonModule,
    MatIconModule,
    MatSliderModule,
    FormatFileSizePipe,
    TranslatePipe,
    CodeEditorToolbarComponent,
  ],
  providers: [FormatFileSizePipe],
  templateUrl: './file-viewer-modal.component.html',
  styleUrls: ['./file-viewer-modal.component.scss'],
})
export class FileViewerModalComponent implements OnInit, OnDestroy {
  public data!: {
    items: Entry[];
    currentIndex: number;
    url: string;
    isLocal: boolean;
    remoteName: string;
    isDirectUrl?: boolean;
  };

  private readonly sanitizer = inject(DomSanitizer);
  private readonly http = inject(HttpClient);
  private readonly fileViewerService = inject(FileViewerService);
  private readonly downloadService = inject(DownloadService);
  private readonly openerService = inject(OpenerService);
  private readonly backendService = inject(BackendService);
  public readonly iconService = inject(IconService);
  private readonly translate = inject(TranslateService);
  private readonly remoteOps = inject(RemoteFileOperationsService);
  private readonly nautilusService = inject(NautilusService);
  private readonly notificationService = inject(NotificationService);
  private readonly pathService = inject(PathService);
  private readonly jobManagementService = inject(JobManagementService);
  private readonly fileSystemService = inject(FileSystemService);
  private readonly backendTranslation = inject(BackendTranslationService);
  private readonly formatSize = inject(FormatFileSizePipe);

  private readonly readJobGroup = `ui/file-viewer/${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
  private activeProbeImg: HTMLImageElement | null = null;
  private lastRenderedText: string | null = null;
  private lastRenderedHtml: string | null = null;
  /** How the open text file is encoded; it is saved the same way, with its BOM. */
  private readonly fileEncoding = signal<TextEncodingInfo>(UTF8);
  /** The line break of the open text file: the editor holds `\n`, a file of `\r\n` is saved as it was. */
  private lineBreak: TextFile['lineBreak'] = '\n';
  /** What saving the open file changes besides the user's edits: its text is not restored byte for byte. */
  private saveChange: SaveChange | null = null;
  /** All the bytes of the open text file, once they are read whole: another encoding reads them again. */
  private fileBytes: Uint8Array | null = null;
  /** The encodings to choose from, and the one the open file is read in. */
  readonly encodings = TEXT_ENCODINGS;
  readonly encodingName = computed(() => this.fileEncoding().encoding);
  readonly encodingLabel = computed(() => encodingLabel(this.encodingName()));

  public currentUrl = signal<string>('');
  public readonly detectedSignature = signal<DetectedSignature | null>(null);
  public readonly hexDumpRows = signal<HexDumpRow[]>([]);

  // Zoom & Pan state for image preview
  zoomLevel = signal(1);
  panX = signal(0);
  panY = signal(0);
  isDragging = signal(false);
  private startDragX = 0;
  private startDragY = 0;
  private initialPanX = 0;
  private initialPanY = 0;
  private readonly mediaPointers = new Map<number, { x: number; y: number }>();
  private mediaGestureStartX = 0;
  private mediaGestureStartY = 0;
  private mediaGestureMoved = false;
  // A drag that starts on a player's controls or in the editor is theirs (seeking, selecting,
  // scrolling sideways), never a swipe to another file.
  private mediaGestureIsSwipe = true;
  private mediaPinchStartDistance = 0;
  private mediaPinchStartZoom = 1;
  private lastMediaTapAt = 0;
  private lastMediaTapX = 0;
  private lastMediaTapY = 0;
  readonly slideDirection = signal<'next' | 'previous' | null>(null);
  private slideAnimationFrame: number | null = null;

  zoomPercentage = computed(() => `${Math.round(this.zoomLevel() * 100)}%`);
  imageTransform = computed(
    () => `translate(${this.panX()}px, ${this.panY()}px) scale(${this.zoomLevel()})`
  );
  imageCursor = computed(() =>
    this.zoomLevel() > 1 ? (this.isDragging() ? 'grabbing' : 'grab') : 'default'
  );

  safePdfUrl = computed(() => {
    const url = this.currentUrl();
    if (!url) return null;
    return this.sanitizer.bypassSecurityTrustResourceUrl(url);
  });

  currentIndex = signal(0);
  currentItem = computed(() => this.data?.items?.[this.currentIndex()] ?? null);
  fileName = computed(() => this.currentItem()?.Name ?? '');
  fileSize = computed(() => this.currentItem()?.Size ?? null);
  textContent = signal('');
  folderSize = signal<{ count: number; bytes: number } | null>(null);
  coverImage = signal<string | null>(null);
  rawUrl = signal<string>('');
  fileCategory = computed(() => {
    const item = this.currentItem();
    return item ? this.iconService.getFileTypeCategory(item) : 'text';
  });
  currentFileType = signal<string>('text');
  isServer = computed(() => isServerMode());

  /** Normalized filesystem name for rclone API calls. */
  private get fsName(): string {
    return this.data.isLocal
      ? this.data.remoteName
      : this.pathService.normalizeRemoteForRclone(this.data.remoteName);
  }
  isMobile = computed(() => isMobile());
  isDownloadVisible = computed(() => {
    if (this.data.isDirectUrl) {
      return false;
    }
    return this.isServer() || !this.data.isLocal || this.backendService.activeBackend() !== 'Local';
  });
  isNativeOpenVisible = computed(() => {
    if (this.data.isDirectUrl || this.isServer()) {
      return false;
    }
    return this.currentFileType() !== 'directory' || this.data.isLocal;
  });

  isLoading = signal(true);
  isDownloading = signal(false);
  isOpeningNative = signal(false);
  parsedArchiveItems = signal<ArchiveListItem[]>([]);
  isExtracting = signal(false);
  archiveError = signal<string | null>(null);
  errorMessage = signal<string | null>(null);

  // Editing state
  isEditing = signal(false);
  /** A large text file is read through a window of pages until it is opened for editing. */
  isPaged = signal(false);
  /** The part of a paged file the editor holds, in bytes of the file. */
  readonly windowStart = signal(0);
  readonly windowEnd = signal(0);
  /** Where the window starts, in thousandths of the file: the slider's position. */
  readonly pagePosition = computed(() =>
    Math.round((this.windowStart() * 1000) / (this.fileSize() || 1))
  );
  /** True while a large file is read whole to be edited. */
  readonly isPreparingEdit = signal(false);
  private textWindow: TextWindow | null = null;
  private isLoadingPage = false;
  /** A page could not be read: the editor asks again only once the reader has left the edge. */
  private pageReadFailed = false;
  /** Counts the page reads; a read whose number is no longer the latest was overtaken. */
  private pageRequest = 0;
  /** The editor's text as of the last time it was read; see `currentEdit`. */
  editContent = signal('');
  private editChanged = false;

  // Markdown preview
  showMarkdownPreview = signal(false);
  renderedMarkdown = signal<SafeHtml>('');
  readonly showHtmlPreview = signal(false);
  readonly renderedHtml = signal<SafeHtml>('');
  readonly isPreviewing = computed(() => this.showMarkdownPreview() || this.showHtmlPreview());
  readonly isHtmlFile = computed(() => /\.(?:html?|xhtml|xht|shtml)$/i.test(this.fileName()));
  readonly canPreviewText = computed(() => this.isMarkdownFile() || this.isHtmlFile());

  isSaving = signal(false);

  isMarkdownFile = computed(() => {
    const name = this.fileName().toLowerCase();
    return name.endsWith('.md') || name.endsWith('.markdown');
  });

  readonly editorContainer = viewChild<ElementRef<HTMLDivElement>>('editorContainer');
  private editorView: EditorView | null = null;
  readonly codeEditor = signal<EditorView | null>(null);
  readonly codeLanguage = computed(() => this.fileName().split('.').pop()?.toUpperCase() ?? '');
  private readonly readOnlyCompartment = new Compartment();
  private readonly editableCompartment = new Compartment();
  /** Hides the line numbers while the window does not start at the file's start: they would be wrong. */
  private readonly lineNumbersCompartment = new Compartment();

  // Cancel pending requests when component updates or destroys
  private cancelCurrentRequest$ = new Subject<void>();
  private loadGeneration = 0;
  private destroyed = false;
  private pendingStop: Promise<void> | null = null;

  readonly closeViewer = output<void>();

  ngOnInit(): void {
    this.currentIndex.set(this.data.currentIndex);
    this.updateData();
  }

  ngOnDestroy(): void {
    this.destroyed = true;
    if (this.slideAnimationFrame !== null) {
      cancelAnimationFrame(this.slideAnimationFrame);
      this.slideAnimationFrame = null;
    }
    this.loadGeneration++;
    this.cancelProbeImg();
    this.cancelCurrentRequest$.next();
    this.cancelCurrentRequest$.complete();
    void this.stopReadJobs();
    if (this.editorView) {
      this.editorView.destroy();
      this.editorView = null;
      this.codeEditor.set(null);
    }
    this.fileViewerService.setActiveFileName(null);
  }

  private cancelProbeImg(): void {
    if (this.activeProbeImg) {
      this.activeProbeImg.onload = null;
      this.activeProbeImg.onerror = null;
      this.activeProbeImg.src = '';
      this.activeProbeImg = null;
    }
  }

  private stopReadJobs(): Promise<void> {
    this.pendingStop ??= this.jobManagementService
      .stopJobsByGroup(this.readJobGroup)
      .then(() => undefined)
      .catch(err => {
        console.debug('Failed to stop file viewer read jobs:', err);
      })
      .finally(() => {
        this.pendingStop = null;
      });
    return this.pendingStop;
  }

  /**
   * Start editing the current file
   */
  async startEditing(): Promise<void> {
    if (this.isPaged()) {
      if (!(await this.readWholeFile())) return;
    } else if (this.saveChange && !(await this.confirmSaveChange())) {
      return;
    }
    this.editContent.set(this.textContent());
    this.editChanged = false;
    this.isEditing.set(true);
    this.resetPreview();
    this.setEditorReadOnly(false, this.editContent());
  }

  /** Leaves editing; changes that were not saved are given up only when the user agrees. */
  async cancelEditing(): Promise<void> {
    if (this.hasUnsavedEdits() && !(await this.confirmDiscard())) return;
    this.isEditing.set(false);
    this.editContent.set('');
    this.editChanged = false;
    this.resetPreview();
    this.setEditorReadOnly(true, this.textContent());
  }

  /** Leaves any preview. */
  private resetPreview(): void {
    this.showMarkdownPreview.set(false);
    this.showHtmlPreview.set(false);
  }

  /** The text being edited. The editor is read only when asked: a large file is not copied on every key. */
  private currentEdit(): string {
    if (this.editorView && this.editChanged) {
      this.editContent.set(this.editorView.state.doc.toString());
      this.editChanged = false;
    }
    return this.editContent();
  }

  /**
   * Reads a text file's bytes in `encoding` and returns its text as the editor holds it. Saving
   * writes the text back in the same encoding and with the same line breaks; `saveChange` says
   * what differs from the file when it does not come back as it was.
   */
  private decodeFile(bytes: Uint8Array, encoding = binaryUtil.detectTextEncoding(bytes)): string {
    const file = binaryUtil.readTextFile(bytes, encoding);
    this.fileEncoding.set(encoding);
    this.lineBreak = file.lineBreak;
    this.saveChange = file.saveChange;
    return file.text;
  }

  /** Reads the file again in another encoding; a large file is read in pages when each of its characters is one byte. */
  async changeEncoding(name: TextEncodingName): Promise<void> {
    if (name === this.encodingName() || this.isEditing()) return;
    const generation = this.loadGeneration;
    // A file cut into pages cannot be cut anywhere in an encoding with more bytes for a character.
    if (this.isPaged() && !isMultiByteEncoding(name)) {
      this.fileEncoding.set({ encoding: name, bomLength: 0 });
      await this.jumpTo(this.windowStart());
      return;
    }
    const bytes = this.fileBytes ?? (await this.fetchWholeFile());
    if (!bytes || generation !== this.loadGeneration) return;
    const text = this.decodeFile(bytes, binaryUtil.textEncodingFor(bytes, name));
    this.showWholeFile(bytes, text);
    this.setEditorReadOnly(true, text);
  }

  private setEditorReadOnly(readOnly: boolean, content?: string): void {
    if (!this.editorView) {
      this.safeInitEditor(readOnly, content ?? this.textContent());
      return;
    }

    const effects = [
      this.readOnlyCompartment.reconfigure(EditorState.readOnly.of(readOnly)),
      this.editableCompartment.reconfigure(EditorView.editable.of(!readOnly)),
    ];

    if (content !== undefined && content !== this.editorView.state.doc.toString()) {
      this.editorView.dispatch({
        changes: { from: 0, to: this.editorView.state.doc.length, insert: content },
        effects,
      });
    } else {
      this.editorView.dispatch({ effects });
    }
  }

  private async initEditor(readOnly = true, content = ''): Promise<void> {
    if (this.currentFileType() !== 'text' || this.isPreviewing()) {
      return;
    }

    if (this.editorView) {
      this.editorView.destroy();
      this.editorView = null;
      this.codeEditor.set(null);
    }

    const editorContainer = this.editorContainer();
    if (!editorContainer) return;

    // Detect current theme
    const extensions: Extension[] = [
      basicSetup,
      codeEditorExtensions(this.translate),
      this.editableCompartment.of(EditorView.editable.of(!readOnly)),
      this.readOnlyCompartment.of(EditorState.readOnly.of(readOnly)),
      this.lineNumbersCompartment.of([]),
      // Copying a large document on every key would stall the editor: it is read when needed.
      EditorView.updateListener.of(update => {
        if (update.docChanged && this.isEditing()) this.editChanged = true;
      }),
    ];
    if (this.isPaged()) {
      // The ends of the file are not in the editor, so the keys for them ask the file.
      extensions.push(
        Prec.highest(
          keymap.of([
            { key: 'Mod-End', run: (): boolean => this.jumpFromKey(true) },
            { key: 'Mod-Home', run: (): boolean => this.jumpFromKey(false) },
          ])
        )
      );
    }

    // Lazy-load the language extension matching the file extension.
    // Only the actually needed language pack is dynamically imported,
    // keeping the main bundle ~100 KB lighter.
    const ext = this.fileName().split('.').pop()?.toLowerCase() || '';
    const langExt = await this.loadLanguageExtension(ext);
    if (langExt) extensions.push(langExt);

    const state = EditorState.create({
      doc: content,
      extensions: extensions,
    });

    this.editorView = new EditorView({
      state,
      parent: editorContainer.nativeElement,
    });
    this.codeEditor.set(this.editorView);
    if (this.isPaged()) {
      this.editorView.scrollDOM.addEventListener('scroll', () => this.loadPagesAroundViewport());
    }
  }

  /** Reads the next or the previous page of a paged file once the editor is scrolled close to what it holds. */
  private loadPagesAroundViewport(): void {
    const dom = this.editorView?.scrollDOM;
    const textWindow = this.textWindow;
    if (!dom || !textWindow || !this.isPaged() || this.isLoadingPage) return;
    const margin = dom.clientHeight * 3;
    const nearEnd =
      !textWindow.atEnd && dom.scrollHeight - dom.scrollTop - dom.clientHeight < margin;
    const nearStart = !textWindow.atStart && dom.scrollTop < margin;
    if (!nearEnd && !nearStart) this.pageReadFailed = false;
    else if (!this.pageReadFailed) void this.loadPage(nearEnd);
  }

  /** Adds the page after (or before) the window, and lets go of the page at its other end when it is full. */
  async loadPage(forward: boolean): Promise<void> {
    const textWindow = this.textWindow;
    const view = this.editorView;
    if (!textWindow || !view || this.isLoadingPage) return;
    const generation = this.loadGeneration;
    const request = ++this.pageRequest;
    this.isLoadingPage = true;
    try {
      const start = forward ? textWindow.end : Math.max(0, textWindow.start - PAGE_BYTES);
      const end = forward
        ? Math.min(textWindow.end + PAGE_BYTES, textWindow.size)
        : textWindow.start;
      const read = await this.readPage(
        start,
        end,
        { start: forward || start === 0, end: !forward || end >= textWindow.size },
        textWindow.size
      );
      if (!read || request !== this.pageRequest || generation !== this.loadGeneration) return;
      // A server that sends nothing more ends the file.
      if (forward && read.page.end <= textWindow.end) textWindow.size = textWindow.end;
      const length = view.state.doc.length;
      // Text put in front of the first line the reader sees must not push it out of view; at the
      // very start of the document the editor's own scroll anchor stays in front of the new text.
      const bounds = view.scrollDOM.getBoundingClientRect();
      const topLine = forward
        ? 0
        : view.posAtCoords({ x: bounds.left + bounds.width / 2, y: bounds.top }, false);
      const cut = forward ? textWindow.append(read.page) : textWindow.prepend(read.page);
      view.dispatch({
        changes: forward
          ? [...(cut ? [{ from: 0, to: cut }] : []), { from: length, insert: read.text }]
          : [{ from: 0, insert: read.text }, ...(cut ? [{ from: length - cut, to: length }] : [])],
        effects: [
          ...this.windowEffects(textWindow),
          ...(forward
            ? []
            : [EditorView.scrollIntoView(topLine + read.text.length, { y: 'start', yMargin: 0 })]),
        ],
      });
      this.windowStart.set(textWindow.start);
      this.windowEnd.set(textWindow.end);
    } catch (err) {
      this.pageFailed(err);
      return;
    } finally {
      if (request === this.pageRequest) this.isLoadingPage = false;
    }
    requestAnimationFrame(() => this.loadPagesAroundViewport());
  }

  /** Shows the part of a paged file at `offset`; an offset at or past the end shows the end. */
  async jumpTo(offset: number): Promise<void> {
    const view = this.editorView;
    const size = this.fileSize() ?? 0;
    if (!view || !this.isPaged()) return;
    const toEnd = offset >= size;
    // A UTF-16 page starts at a code unit.
    const unit = unitSize(this.fileEncoding().encoding);
    const from = toEnd ? Math.max(0, size - PAGE_BYTES) : Math.max(0, Math.floor(offset));
    const start = from - (from % unit);
    // Aligning moved the start back, so the end of the file is asked for as it is.
    const end = toEnd ? size : Math.min(start + PAGE_BYTES, size);
    const generation = this.loadGeneration;
    const request = ++this.pageRequest;
    this.isLoadingPage = true;
    this.pageReadFailed = false;
    try {
      const read = await this.readPage(start, end, { start: start === 0, end: end >= size }, size);
      if (!read || request !== this.pageRequest || generation !== this.loadGeneration) return;
      const textWindow = new TextWindow(size);
      textWindow.reset(read.page);
      this.textWindow = textWindow;
      view.dispatch({
        changes: { from: 0, to: view.state.doc.length, insert: read.text },
        selection: { anchor: toEnd ? read.text.length : 0 },
        effects: this.windowEffects(textWindow),
        scrollIntoView: true,
      });
      this.windowStart.set(textWindow.start);
      this.windowEnd.set(textWindow.end);
    } catch (err) {
      this.pageFailed(err);
      return;
    } finally {
      if (request === this.pageRequest) this.isLoadingPage = false;
    }
    requestAnimationFrame(() => this.loadPagesAroundViewport());
  }

  /** The slider: `permille` thousandths into the file. */
  jumpToPosition(permille: number): void {
    void this.jumpTo(Math.floor(((this.fileSize() ?? 0) * permille) / 1000));
  }

  /** Ctrl+End and Ctrl+Home; false leaves the key to the editor when it already holds that end of the file. */
  private jumpFromKey(toEnd: boolean): boolean {
    const textWindow = this.textWindow;
    if (!textWindow || (toEnd ? textWindow.atEnd : textWindow.atStart)) return false;
    void this.jumpTo(toEnd ? textWindow.size : 0);
    return true;
  }

  private async readPage(
    start: number,
    end: number,
    known: KnownEdges,
    size: number
  ): Promise<ReturnType<typeof decodePage> | null> {
    const body = await firstValueFrom(
      this.http
        .get(this.rawUrl(), {
          headers: new HttpHeaders({ Range: `bytes=${start}-${end - 1}` }),
          responseType: 'arraybuffer',
        })
        .pipe(takeUntil(this.cancelCurrentRequest$)),
      { defaultValue: null }
    );
    return body
      ? decodePage(new Uint8Array(body), start, known, size, this.fileEncoding().encoding)
      : null;
  }

  /** Line numbers count from the window's start: only right while that is the file's start. */
  private windowEffects(textWindow: TextWindow): StateEffect<unknown>[] {
    return [
      this.lineNumbersCompartment.reconfigure(
        textWindow.atStart ? [] : EditorView.editorAttributes.of({ class: 'cm-window-offset' })
      ),
    ];
  }

  private pageFailed(err: unknown): void {
    this.pageReadFailed = true;
    console.warn('Failed to read a page of the file:', err);
    this.notificationService.showError(
      this.translate.instant('fileBrowser.fileViewer.errorLoadFile', { name: this.fileName() })
    );
  }

  /**
   * Reads all of a paged file, so that it can be edited; a large one asks first, as it takes
   * memory and time. False when the user declined or the file could not be read.
   */
  private async readWholeFile(): Promise<boolean> {
    const bytes = await this.fetchWholeFile();
    if (!bytes) return false;
    const generation = this.loadGeneration;
    const text = this.decodeFile(
      bytes,
      binaryUtil.textEncodingFor(bytes, this.fileEncoding().encoding)
    );
    if (this.saveChange && !(await this.confirmSaveChange())) return false;
    if (generation !== this.loadGeneration) return false;
    this.showWholeFile(bytes, text);
    return true;
  }

  /** All the bytes of a paged file; null when the user declined, the read failed or the viewer moved on. */
  private async fetchWholeFile(): Promise<Uint8Array | null> {
    const size = this.fileSize() ?? 0;
    if (size >= LARGE_EDIT_BYTES && !(await this.confirmLargeEdit(size))) return null;
    const generation = this.loadGeneration;
    this.isPreparingEdit.set(true);
    try {
      const body = await firstValueFrom(
        this.http
          .get(this.rawUrl(), { responseType: 'arraybuffer' })
          .pipe(takeUntil(this.cancelCurrentRequest$)),
        { defaultValue: null }
      );
      return body && generation === this.loadGeneration ? new Uint8Array(body) : null;
    } catch (err) {
      this.pageFailed(err);
      return null;
    } finally {
      this.isPreparingEdit.set(false);
    }
  }

  /** The file is held whole from now on, so its line numbers are right again. */
  private showWholeFile(bytes: Uint8Array, text: string): void {
    this.fileBytes = bytes;
    this.textContent.set(text);
    this.isPaged.set(false);
    this.textWindow = null;
    this.editorView?.dispatch({ effects: this.lineNumbersCompartment.reconfigure([]) });
  }

  /** Asks before editing a file that saving cannot write back as it was read. */
  private confirmSaveChange(): Promise<boolean> {
    return this.notificationService.confirmModal(
      'fileBrowser.fileViewer.saveChangeTitle',
      this.translate.instant(SAVE_CHANGE_MESSAGES[this.saveChange ?? 'lineBreaks'], {
        name: this.fileName(),
        encoding: encodingLabel(this.fileEncoding().encoding),
      }),
      'common.continue',
      'common.cancel',
      { color: 'warn', icon: 'warning' }
    );
  }

  private confirmLargeEdit(size: number): Promise<boolean> {
    return this.notificationService.confirmModal(
      'fileBrowser.fileViewer.loadWholeFileTitle',
      this.translate.instant('fileBrowser.fileViewer.loadWholeFileMessage', {
        name: this.fileName(),
        size: this.formatSize.transform(size),
      }),
      'common.continue',
      'common.cancel',
      { color: 'warn', icon: 'warning' }
    );
  }

  private async loadLanguageExtension(ext: string): Promise<Extension | null> {
    switch (ext) {
      case 'js': {
        const { javascript } = await import('@codemirror/lang-javascript');
        return javascript();
      }
      case 'ts': {
        const { javascript } = await import('@codemirror/lang-javascript');
        return javascript({ typescript: true });
      }
      case 'json': {
        const { json } = await import('@codemirror/lang-json');
        return json();
      }
      case 'css':
      case 'scss':
      case 'sass': {
        const { css } = await import('@codemirror/lang-css');
        return css();
      }
      case 'html':
      case 'htm':
      case 'xhtml':
      case 'xht':
      case 'shtml':
      case 'xml': {
        const { html } = await import('@codemirror/lang-html');
        return html();
      }
      case 'py': {
        const { python } = await import('@codemirror/lang-python');
        return python();
      }
      case 'rs': {
        const { rust } = await import('@codemirror/lang-rust');
        return rust();
      }
      case 'yaml':
      case 'yml': {
        const { yaml } = await import('@codemirror/lang-yaml');
        return yaml();
      }
      case 'sql': {
        const { sql } = await import('@codemirror/lang-sql');
        return sql();
      }
      case 'go': {
        const { go } = await import('@codemirror/legacy-modes/mode/go');
        return StreamLanguage.define(go);
      }
      case 'sh':
      case 'bash':
      case 'zsh': {
        const { shell } = await import('@codemirror/legacy-modes/mode/shell');
        return StreamLanguage.define(shell);
      }
      case 'md':
      case 'markdown': {
        const { markdown } = await import('@codemirror/lang-markdown');
        return markdown();
      }
      default:
        return null;
    }
  }

  /**
   * Save changes to remote
   */
  async saveChanges(): Promise<void> {
    if (this.isSaving()) return;

    this.isSaving.set(true);
    const item = this.currentItem();

    try {
      const dirPath = pathUtils.getDirname(item.Path);
      const filename = pathUtils.getFilename(item.Path);

      const text = this.currentEdit();
      const content = binaryUtil.writeTextFile(text, this.lineBreak, this.fileEncoding());
      await this.remoteOps.uploadFileSimple(this.fsName, dirPath, filename, content);

      // The file is now what was written: another encoding reads these bytes, and nothing is lost.
      if (this.fileBytes) this.fileBytes = content;
      this.saveChange = null;
      this.textContent.set(this.editContent());
      this.lastRenderedText = null;
      this.isEditing.set(false);
      this.setEditorReadOnly(true, this.textContent());
    } catch (error) {
      console.error('Failed to save file:', error);
      this.notificationService.showError(
        this.translate.instant('fileBrowser.fileViewer.saveError'),
        error instanceof UnencodableCharacterError
          ? this.translate.instant('fileBrowser.fileViewer.unencodableCharacter', {
              character: error.character,
              encoding: encodingLabel(error.encoding),
            })
          : this.backendTranslation.translateBackendMessage(error)
      );
    } finally {
      this.isSaving.set(false);
    }
  }

  togglePreview(): void {
    if (!this.isHtmlFile()) return this.toggleMarkdownPreview();
    if (this.showHtmlPreview()) {
      this.showHtmlPreview.set(false);
      this.updatePreviewEditor();
      return;
    }
    const item = this.currentItem();
    if (!item) return;
    const content = this.isEditing() ? this.currentEdit() : this.textContent();
    if (this.lastRenderedHtml !== content) {
      const html = prepareHtmlPreview(content, path =>
        this.fileViewerService.resolveRelativePath(
          item,
          this.data.remoteName,
          this.data.isLocal,
          path
        )
      );
      // This value is used only in the iframe with a static, fully restricted sandbox.
      this.renderedHtml.set(this.sanitizer.bypassSecurityTrustHtml(html));
      this.lastRenderedHtml = content;
    }
    this.showHtmlPreview.set(true);
    this.updatePreviewEditor();
  }

  /** Toggle Markdown while retaining an unsaved edit when returning to source. */
  toggleMarkdownPreview(): void {
    const previewText = this.isEditing() ? this.currentEdit() : this.textContent();
    if (!this.showMarkdownPreview() && previewText) {
      const item = this.currentItem();
      if (!item) return;

      if (this.lastRenderedText !== previewText || !this.renderedMarkdown()) {
        const resolve = (path: string): string =>
          this.fileViewerService.resolveRelativePath(
            item,
            this.data.remoteName,
            this.data.isLocal,
            path
          );
        const content = previewText
          // Markdown images: ![alt](path)
          .replace(
            /!\[([^\]]*)\]\((?!https?:\/\/)([^)]+)\)/g,
            (_, alt: string, path: string) => `![${alt}](${resolve(path)})`
          )
          // Markdown links: [text](path)
          .replace(
            /\[([^\]]+)\]\((?!https?:\/\/)([^)]+)\)/g,
            (_, text: string, path: string) => `[${text}](${resolve(path)})`
          )
          // HTML images: <img src="path">
          .replace(
            /<img([^>]*)\ssrc=["']([^"']+)["']/gi,
            (_, attrs: string, path: string) => `<img${attrs} src="${resolve(path)}"`
          )
          // HTML links: <a href="path">
          .replace(
            /<a([^>]*)\shref=["']([^"']+)["']/gi,
            (_, attrs: string, path: string) => `<a${attrs} href="${resolve(path)}"`
          );

        const html = this.sanitizer.sanitize(SecurityContext.HTML, marked.parse(content) as string);
        this.renderedMarkdown.set(this.sanitizer.bypassSecurityTrustHtml(html ?? ''));
        this.lastRenderedText = previewText;
      }
    }

    this.showMarkdownPreview.update(v => !v);
    this.updatePreviewEditor();
  }

  private updatePreviewEditor(): void {
    if (!this.isPreviewing()) {
      this.safeInitEditor(
        !this.isEditing(),
        this.isEditing() ? this.currentEdit() : this.textContent()
      );
    } else if (this.editorView) {
      // Destroy editor when showing preview to save resources and avoid state desync
      this.editorView.destroy();
      this.editorView = null;
      this.codeEditor.set(null);
    }
  }

  zoomIn(): void {
    this.zoomLevel.update(z => Math.min(5, Math.round((z + 0.25) * 100) / 100));
  }

  zoomOut(): void {
    this.zoomLevel.update(z => {
      const next = Math.max(0.25, Math.round((z - 0.25) * 100) / 100);
      if (next <= 1) {
        this.panX.set(0);
        this.panY.set(0);
      }
      return next;
    });
  }

  resetZoom(): void {
    this.zoomLevel.set(1);
    this.panX.set(0);
    this.panY.set(0);
    this.isDragging.set(false);
  }

  onImageWheel(event: WheelEvent): void {
    if (this.currentFileType() !== 'image') return;
    event.preventDefault();
    if (event.deltaY < 0) {
      this.zoomIn();
    } else if (event.deltaY > 0) {
      this.zoomOut();
    }
  }

  onImageMouseDown(event: MouseEvent): void {
    if (this.zoomLevel() <= 1 || event.button !== 0) return;
    event.preventDefault();
    this.isDragging.set(true);
    this.startDragX = event.clientX;
    this.startDragY = event.clientY;
    this.initialPanX = this.panX();
    this.initialPanY = this.panY();
  }

  onImageMouseMove(event: MouseEvent): void {
    if (!this.isDragging()) return;
    event.preventDefault();
    const dx = event.clientX - this.startDragX;
    const dy = event.clientY - this.startDragY;
    this.panX.set(this.initialPanX + dx);
    this.panY.set(this.initialPanY + dy);
  }

  onImageMouseUp(): void {
    this.isDragging.set(false);
  }

  onMediaPointerDown(event: PointerEvent): void {
    if (event.pointerType === 'mouse') return;
    event.preventDefault();
    this.mediaPointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
    if (this.mediaPointers.size === 1) {
      this.mediaGestureStartX = event.clientX;
      this.mediaGestureStartY = event.clientY;
      this.mediaGestureMoved = false;
      this.mediaGestureIsSwipe =
        !(event.target instanceof Element) || !event.target.closest('video, audio, .cm-editor');
      this.initialPanX = this.panX();
      this.initialPanY = this.panY();
    } else if (this.mediaPointers.size === 2) {
      this.mediaPinchStartDistance = this.getMediaPointerDistance();
      this.mediaPinchStartZoom = this.zoomLevel();
    }
  }

  onMediaPointerMove(event: PointerEvent): void {
    const pointer = this.mediaPointers.get(event.pointerId);
    if (!pointer) return;
    event.preventDefault();
    pointer.x = event.clientX;
    pointer.y = event.clientY;

    if (this.mediaPointers.size >= 2 && this.mediaPinchStartDistance > 0) {
      const scale = this.getMediaPointerDistance() / this.mediaPinchStartDistance;
      const nextZoom = Math.max(0.25, Math.min(5, this.mediaPinchStartZoom * scale));
      this.zoomLevel.set(Math.round(nextZoom * 100) / 100);
      this.mediaGestureMoved = true;
      return;
    }

    const dx = event.clientX - this.mediaGestureStartX;
    const dy = event.clientY - this.mediaGestureStartY;
    if (Math.hypot(dx, dy) < 8) return;
    this.mediaGestureMoved = true;

    if (this.zoomLevel() > 1) {
      this.panX.set(this.initialPanX + dx);
      this.panY.set(this.initialPanY + dy);
    }
  }

  async onMediaPointerUp(event: PointerEvent): Promise<void> {
    if (!this.mediaPointers.has(event.pointerId)) return;
    const pointer = this.mediaPointers.get(event.pointerId);
    this.mediaPointers.delete(event.pointerId);
    if (this.mediaPointers.size > 0 || !pointer) return;

    const dx = pointer.x - this.mediaGestureStartX;
    const dy = pointer.y - this.mediaGestureStartY;
    if (!this.mediaGestureMoved) {
      const now = Date.now();
      const timeSinceLastTap = now - this.lastMediaTapAt;
      const distanceFromLastTap = Math.hypot(
        event.clientX - this.lastMediaTapX,
        event.clientY - this.lastMediaTapY
      );
      if (timeSinceLastTap <= 300 && distanceFromLastTap <= 24) {
        this.toggleMediaZoom();
        this.lastMediaTapAt = 0;
      } else {
        this.lastMediaTapAt = now;
        this.lastMediaTapX = event.clientX;
        this.lastMediaTapY = event.clientY;
      }
      return;
    }

    if (
      this.mediaGestureIsSwipe &&
      this.zoomLevel() <= 1 &&
      Math.abs(dx) >= 50 &&
      Math.abs(dx) > Math.abs(dy) * 1.25
    ) {
      if (dx < 0) await this.next();
      else await this.back();
    }
  }

  onMediaPointerCancel(event: PointerEvent): void {
    this.mediaPointers.delete(event.pointerId);
    this.mediaGestureMoved = false;
  }

  private getMediaPointerDistance(): number {
    const pointers = [...this.mediaPointers.values()];
    if (pointers.length < 2) return 0;
    return Math.hypot(pointers[0].x - pointers[1].x, pointers[0].y - pointers[1].y);
  }

  private toggleMediaZoom(): void {
    if (this.zoomLevel() > 1) {
      this.resetZoom();
    } else {
      this.zoomIn();
    }
  }

  @HostListener('window:keydown', ['$event'])
  handleKeyboardEvent(event: KeyboardEvent): void {
    if (event.defaultPrevented) return;
    if (event.key === 'Escape' && this.editorView && searchPanelOpen(this.editorView.state)) {
      event.preventDefault();
      event.stopPropagation();
      closeSearchPanel(this.editorView);
      return;
    }
    if (
      event.target instanceof Element &&
      event.target.closest(
        'input, textarea, select, [contenteditable], .cm-editor, app-code-editor-toolbar, [role="menu"]'
      )
    )
      return;
    if (this.isEditing()) return;

    switch (event.key) {
      case 'ArrowLeft':
        this.back();
        break;
      case 'ArrowRight':
        this.next();
        break;
      case 'Escape':
        this.closeViewer.emit();
        break;
      case '+':
      case '=':
        if (this.currentFileType() === 'image') {
          this.zoomIn();
        }
        break;
      case '-':
      case '_':
        if (this.currentFileType() === 'image') {
          this.zoomOut();
        }
        break;
      case '0':
        if (this.currentFileType() === 'image') {
          this.resetZoom();
        }
        break;
    }
  }

  async updateData(): Promise<void> {
    const generation = ++this.loadGeneration;
    const isCurrent = (): boolean => !this.destroyed && generation === this.loadGeneration;
    const item = this.currentItem();
    this.fileViewerService.setActiveFileName(item ? item.Name : null);

    // 1. Immediately reset state entirely, clear URLs so media elements unmount.
    this.cancelProbeImg();
    this.cancelCurrentRequest$.next();
    if (this.editorView) {
      this.editorView.destroy();
      this.editorView = null;
      this.codeEditor.set(null);
    }
    this.lastRenderedText = null;
    this.lastRenderedHtml = null;
    this.resetPreview();
    this.isPaged.set(false);
    this.textWindow = null;
    this.fileEncoding.set(UTF8);
    this.lineBreak = '\n';
    this.saveChange = null;
    this.fileBytes = null;
    this.windowStart.set(0);
    this.windowEnd.set(0);
    this.isPreparingEdit.set(false);
    this.pageRequest++;
    this.isLoadingPage = false;
    this.renderedHtml.set('');
    this.detectedSignature.set(null);
    this.hexDumpRows.set([]);
    this.isLoading.set(true);
    this.currentFileType.set('loading');
    this.currentUrl.set('');
    this.textContent.set('');
    this.folderSize.set(null);
    this.coverImage.set(null);
    this.isEditing.set(false);
    this.editContent.set('');
    this.editChanged = false;
    this.parsedArchiveItems.set([]);
    this.archiveError.set(null);
    this.errorMessage.set(null);
    this.resetZoom();

    try {
      await this.stopReadJobs();
      if (!isCurrent()) return;
      if (!item) {
        this.isLoading.set(false);
        return;
      }
      const url = this.data.isDirectUrl
        ? this.data.url
        : this.fileViewerService.generateUrl(item, this.data.remoteName, this.data.isLocal);
      const type = this.fileCategory();

      this.currentFileType.set(type);
      this.rawUrl.set(url);

      if (this.data.isDirectUrl) {
        if (type === 'image' || type === 'video' || type === 'audio' || type === 'pdf') {
          this.currentUrl.set(url);
          if (type === 'pdf') {
            this.isLoading.set(false);
          }
          return;
        }

        // For non-media or extensionless URLs (e.g. Unsplash dynamic images), probe image loading first
        const probeImg = new Image();
        this.activeProbeImg = probeImg;
        probeImg.referrerPolicy = 'no-referrer';
        probeImg.onload = (): void => {
          if (this.activeProbeImg === probeImg && this.rawUrl() === url) {
            this.activeProbeImg = null;
            this.currentFileType.set('image');
            this.currentUrl.set(url);
            this.isLoading.set(false);
          }
        };
        probeImg.onerror = (): void => {
          if (this.activeProbeImg === probeImg && this.rawUrl() === url) {
            this.activeProbeImg = null;
            this.isLoading.set(false);
          }
        };
        probeImg.src = url;
        return;
      }

      await this.updateContent();
    } catch (err) {
      if (!isCurrent()) return;
      console.error('Failed to update data:', err);
      this.errorMessage.set(
        this.backendTranslation.translateBackendMessage(this.extractErrorMessage(err))
      );
      this.currentFileType.set('error');
      this.isLoading.set(false);
    }
  }

  async updateContent(): Promise<void> {
    if (this.data.isDirectUrl) return;
    const generation = this.loadGeneration;
    const isCurrent = (): boolean => !this.destroyed && generation === this.loadGeneration;
    try {
      if (this.currentFileType() === 'directory') {
        const item = this.currentItem();
        if (!item) return;

        // For local: fsName is "C:" or "/", path is "path/to/dir"
        // For remote: fsName is "gdrive:", path is "path/to/dir"
        try {
          const size = await this.remoteOps.getSize(
            this.fsName,
            item.Path,
            'filemanager',
            this.readJobGroup
          );
          if (isCurrent()) this.folderSize.set(size);
        } catch (err) {
          if (!isCurrent()) return;
          console.error('Failed to get folder size:', err);
          this.notificationService.showError(
            this.translate.instant('fileBrowser.fileViewer.errorCalculateSize')
          );
        } finally {
          if (isCurrent()) this.isLoading.set(false);
        }
        return;
      }

      // Content-inspectable files: text files or binary files (for hex preview & signature detection)
      if (this.fileCategory() === 'text' || this.fileCategory() === 'binary') {
        // Only the start of a binary or a large file is requested, to be fast and avoid large downloads.
        const size = this.currentItem()?.Size ?? 0;
        const paged = this.fileCategory() === 'binary' || size > MAX_TEXT_BYTES;
        const firstBytes = this.fileCategory() === 'binary' ? PREVIEW_BYTES : PAGE_BYTES;
        const headers = paged
          ? new HttpHeaders({ Range: `bytes=0-${firstBytes - 1}` })
          : new HttpHeaders();

        this.http
          .get(this.rawUrl(), {
            headers,
            responseType: 'arraybuffer',
            observe: 'response',
          })
          .pipe(
            takeUntil(this.cancelCurrentRequest$),
            catchError(err => {
              console.warn('Browser cannot render file:', err);
              this.currentFileType.set('error');
              this.errorMessage.set(
                this.backendTranslation.translateBackendMessage(this.extractErrorMessage(err))
              );
              return of(null);
            })
          )
          .subscribe(res => {
            if (res?.body) {
              const uint8 = new Uint8Array(res.body);
              // What the first bytes say decides, as in an editor; the rest of a large file is not read for it.
              const inspection = binaryUtil.inspectBinary(
                uint8.subarray(0, PREVIEW_BYTES),
                this.fileName()
              );

              if (inspection.isBinary) {
                // Special handling for LNK files to show target info even if binary
                if (inspection.shortcutTargets && inspection.shortcutTargets.length > 0) {
                  const info = binaryUtil.extractLnkSummary(
                    uint8,
                    this.translate.instant('fileBrowser.fileViewer.shortcutTargets')
                  );
                  this.textContent.set(info);
                  this.safeInitEditor(true, info);
                  this.currentFileType.set('text');
                } else {
                  this.detectedSignature.set(inspection.signature);
                  this.hexDumpRows.set(inspection.hexDump ?? binaryUtil.generateHexDump(uint8));
                  this.currentFileType.set('binary');
                }
              } else {
                this.currentFileType.set('text');
                const partial = paged && res.status === 206 && uint8.length < size;
                this.isPaged.set(partial);
                let text: string;
                if (partial) {
                  this.fileEncoding.set(binaryUtil.detectTextEncoding(uint8));
                  const first = decodePage(
                    uint8,
                    0,
                    { start: true, end: false },
                    size,
                    this.fileEncoding().encoding
                  );
                  this.textWindow = new TextWindow(size);
                  this.textWindow.reset(first.page);
                  this.windowEnd.set(first.page.end);
                  text = first.text;
                } else {
                  text = this.decodeFile(uint8);
                  this.fileBytes = uint8;
                  this.textContent.set(text);
                }
                // Initialize CodeMirror in read-only mode
                this.safeInitEditor(true, text);
              }
            }
            this.isLoading.set(false);
          });
        return;
      }

      const audio = this.currentItem();
      if (this.currentFileType() === 'audio' && audio) {
        this.coverImage.set(
          this.fileViewerService.getAudioCover(audio, this.data.remoteName, this.data.isLocal)
        );
      }

      if (this.currentFileType() === 'archive') {
        const item = this.currentItem();
        if (!item) return;
        const targetPath = item.Path;
        const source = this.getArchiveSource(item);

        try {
          const res = await this.remoteOps.archiveList(source, {
            long: true, // size and date columns
            group: this.readJobGroup, // stopped when the viewer moves on
          });
          if (!this.isStillViewing(targetPath, generation)) return;
          if (res?.success) {
            this.parsedArchiveItems.set(res.items);
            this.archiveError.set(null);
          } else {
            this.archiveError.set('Unknown error');
            this.parsedArchiveItems.set([]);
          }
        } catch (err) {
          if (!this.isStillViewing(targetPath, generation)) return;
          console.error('Failed to list archive:', err);
          this.archiveError.set(this.backendTranslation.translateBackendMessage(err));
          this.parsedArchiveItems.set([]);
        } finally {
          if (this.isStillViewing(targetPath, generation)) {
            this.isLoading.set(false);
          }
        }
        return;
      }
      if (!isCurrent()) return;
      const mediaTypes = ['image', 'video', 'audio', 'pdf'];
      if (mediaTypes.includes(this.currentFileType())) {
        this.currentUrl.set(this.rawUrl());
      }
      if (!['image', 'video', 'audio'].includes(this.currentFileType())) {
        this.isLoading.set(false);
      }
    } catch (error) {
      if (!isCurrent()) return;
      console.error('Error updating content:', error);
      this.notificationService.showError(
        this.translate.instant('fileBrowser.fileViewer.errorUnexpected')
      );
      this.isLoading.set(false);
    }
  }

  // Fired by Image/Video/Audio/Iframe onload events
  onLoadComplete(): void {
    this.isLoading.set(false);
  }

  onLoadError(event?: Event): void {
    // Ignore events when URL is not set or component is actively resetting/transitioning
    if (!this.currentUrl() || this.currentFileType() === 'loading') {
      return;
    }

    const mediaError = (event?.target as HTMLMediaElement)?.error;

    // MEDIA_ERR_ABORTED (1): Playback was aborted by the user / navigation, not an error
    if (mediaError?.code === 1) {
      return;
    }

    this.isLoading.set(false);
    this.currentFileType.set('error');

    // Default generic message
    this.errorMessage.set(
      this.translate.instant('fileBrowser.fileViewer.errorLoadFile', { name: this.fileName() })
    );

    console.error(
      'Failed to load file:',
      this.fileName(),
      'Event:',
      event,
      'MediaError:',
      mediaError ? { code: mediaError.code, message: mediaError.message } : 'N/A'
    );
  }

  /**
   * Extracts a human-readable error string from an unknown error or HttpErrorResponse,
   * properly decoding ArrayBuffer error payloads without displaying '[object ArrayBuffer]'.
   */
  private extractErrorMessage(err: unknown): string {
    if (err instanceof HttpErrorResponse || (err && typeof err === 'object' && 'status' in err)) {
      const httpErr = err as HttpErrorResponse;
      let message = '';

      const isArrayBuffer =
        httpErr.error instanceof ArrayBuffer ||
        Object.prototype.toString.call(httpErr.error) === '[object ArrayBuffer]';

      const rawBytes = isArrayBuffer
        ? new Uint8Array(httpErr.error as ArrayBuffer)
        : ArrayBuffer.isView(httpErr.error)
          ? new Uint8Array(httpErr.error.buffer, httpErr.error.byteOffset, httpErr.error.byteLength)
          : null;

      if (rawBytes) {
        try {
          const decoded = new TextDecoder('utf-8').decode(rawBytes).replace(/\0/g, '').trim();
          if (decoded && !decoded.startsWith('<!DOCTYPE') && !decoded.startsWith('<html')) {
            message = decoded;
          }
        } catch {
          // ignore decode failure
        }
      } else if (typeof httpErr.error === 'string' && httpErr.error.trim()) {
        const trimmed = httpErr.error.replace(/\0/g, '').trim();
        if (!trimmed.startsWith('<!DOCTYPE') && !trimmed.startsWith('<html')) {
          message = trimmed;
        }
      } else if (httpErr.error && typeof httpErr.error === 'object' && 'message' in httpErr.error) {
        message = String((httpErr.error as { message: unknown }).message || '');
      }

      if (message) return message;

      if (httpErr.status) {
        const match = httpErr.message?.match(/:\s*(\d{3}\s+.*)$/);
        return match ? match[1] : `HTTP ${httpErr.status}`;
      }
      return httpErr.message || 'Unknown error';
    }

    if (err instanceof Error) {
      return err.message;
    }

    return typeof err === 'string' ? err : 'Unknown error';
  }

  /** True while an edit would be lost by leaving the file: moving on or closing the viewer. */
  hasUnsavedEdits(): boolean {
    return this.isEditing() && this.currentEdit() !== this.textContent();
  }

  confirmDiscard(): Promise<boolean> {
    return this.notificationService.confirmModal(
      'flow.workflow.unsavedChanges',
      this.translate.instant('fileBrowser.fileViewer.discardConfirm'),
      'flow.workflow.discard',
      'common.cancel',
      { color: 'warn', icon: 'warning' }
    );
  }

  async back(): Promise<void> {
    if (this.currentIndex() > 0) {
      if (this.hasUnsavedEdits() && !(await this.confirmDiscard())) return;
      this.startSlideAnimation('previous');
      this.currentIndex.update(i => i - 1);
      await this.updateData();
    }
  }

  async next(): Promise<void> {
    if (this.currentIndex() < this.data.items.length - 1) {
      if (this.hasUnsavedEdits() && !(await this.confirmDiscard())) return;
      this.startSlideAnimation('next');
      this.currentIndex.update(i => i + 1);
      await this.updateData();
    }
  }

  private startSlideAnimation(direction: 'next' | 'previous'): void {
    if (this.slideAnimationFrame !== null) {
      cancelAnimationFrame(this.slideAnimationFrame);
    }
    this.slideDirection.set(null);
    this.slideAnimationFrame = requestAnimationFrame(() => {
      this.slideAnimationFrame = null;
      if (!this.destroyed) {
        this.slideDirection.set(direction);
      }
    });
  }

  /**
   * Download the current file using the DownloadService
   */
  async download(): Promise<void> {
    if (this.data.isDirectUrl) {
      await this.openerService.openUrl(this.data.url);
      return;
    }
    if (this.isDownloading()) return;
    this.isDownloading.set(true);
    try {
      await this.downloadService.download(this.fsName, this.currentItem(), this.data.isLocal);
    } catch (err) {
      console.error('Failed to download file:', err);
    } finally {
      this.isDownloading.set(false);
    }
  }

  async extractArchive(): Promise<void> {
    if (this.isExtracting()) return;

    const item = this.currentItem();

    // Use internal Nautilus picker for folder selection
    const requestId = generatePrefixedId('extract');
    this.nautilusService.openFilePicker({
      selection: 'folders',
      mode: 'both', // Allow picking both local and remote folders
      multi: false,
      requestId,
    });

    try {
      const result: FilePickerResult = await firstValueFrom(
        this.nautilusService.filePickerResult$.pipe(
          filter(picked => picked.requestId === requestId)
        )
      );
      if (result.cancelled || !result.paths.length) return;

      this.isExtracting.set(true);
      const selectedPath = result.paths[0];
      const source = this.getArchiveSource(item);

      await this.remoteOps.archiveExtract(source, selectedPath);
    } catch (err) {
      console.error('Failed to extract archive:', err);
      this.notificationService.showError(
        this.translate.instant('fileBrowser.fileViewer.errorExtract')
      );
    } finally {
      this.isExtracting.set(false);
    }
  }

  /**
   * Open the current file natively using Android / system default application intent
   */
  async openNativeFile(): Promise<void> {
    if (this.isOpeningNative()) return;
    this.isOpeningNative.set(true);
    try {
      const item = this.currentItem();
      if (item?.IsDir && this.data.isLocal) {
        await this.fileSystemService.openInFiles(
          pathUtils.joinPath(this.data.remoteName, item.Path)
        );
        return;
      }
      await this.downloadService.openFileNatively(
        this.fsName,
        item?.Path ?? '',
        this.fileName(),
        this.data.isLocal
      );
    } catch (err) {
      console.error('Failed to open file natively:', err);
    } finally {
      this.isOpeningNative.set(false);
    }
  }

  /** Checks whether the viewer is still showing the file at the given path (stale-navigation guard). */
  private isStillViewing(targetPath: string, generation: number): boolean {
    return (
      !this.destroyed &&
      generation === this.loadGeneration &&
      this.currentItem()?.Path === targetPath
    );
  }

  /** Builds the full rclone source path for archive operations. */
  private getArchiveSource(item: Entry): string {
    return this.data.isLocal
      ? pathUtils.joinPath(this.data.remoteName, item.Path)
      : `${this.pathService.normalizeRemoteForRclone(this.data.remoteName)}${item.Path}`;
  }

  /** Schedules editor initialization after the next render, swallowing init errors. */
  private safeInitEditor(readOnly: boolean, content: string): void {
    requestAnimationFrame(() => {
      void this.initEditor(readOnly, content).catch(e => console.error('initEditor failed', e));
    });
  }
}
