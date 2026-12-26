import { VaultService } from '../security/vault.service';
import { NavigationHistoryService } from './navigation-history.service';
import type { Tab } from './nautilus-tab.service';
import {
  ComponentRef,
  DestroyRef,
  inject,
  Injectable,
  signal,
  computed,
  effect,
  untracked,
  WritableSignal,
} from '@angular/core';
import { Title } from '@angular/platform-browser';
import { Subject, merge } from 'rxjs';
import { Overlay, OverlayRef } from '@angular/cdk/overlay';
import { ComponentPortal } from '@angular/cdk/portal';
import { filter, take } from 'rxjs/operators';
import { AppSettingsService } from 'src/app/services/settings/app-settings.service';
import { EventListenersService } from 'src/app/services/infrastructure/system/event-listeners.service';
import { PathService } from 'src/app/services/infrastructure/platform/path.service';
import { buildNautilusPath } from 'src/app/shared/utils/nautilus-url.utils';
import { RemoteManagementService } from 'src/app/services/remote/remote-management.service';
import { MountManagementService } from 'src/app/services/operations/mount-management.service';
import { withMountedWindowsDrives } from 'src/app/shared/utils/path.utils';
import { takeUntilDestroyed, outputToObservable } from '@angular/core/rxjs-interop';
import {
  CACHE_UPDATED,
  FileBrowserItem,
  CollectionType,
  FilePickerConfig,
  FilePickerResult,
  ExplorerRoot,
} from '@app/types';
import { TauriBaseService } from '../infrastructure/platform/tauri-base.service';
import { isMobile } from '../infrastructure/platform/api-client.service';
import type { NautilusComponent } from 'src/app/file-browser/nautilus/nautilus.component';
import { animationsFinished, generatePrefixedId } from 'src/app/shared/utils';
import { CoveringOverlayService } from './covering-overlay.service';

/** A folder of this computer by its full path, or one in a remote. */
export type ShownFolder =
  { readonly localPath: string } | { readonly remote: string; readonly path: string };

@Injectable({
  providedIn: 'root',
})
export class NautilusService extends TauriBaseService {
  // Retain the primary workspace when the main view is temporarily unmounted.
  private workspace: {
    tabs: Tab[];
    activeTab: number;
    activePane: 0 | 1;
  } | null = null;
  get primaryWorkspace(): typeof this.workspace {
    return this.workspace;
  }
  set primaryWorkspace(value: typeof this.workspace) {
    this.workspace = this.vault.isAccessible() ? value : null;
  }
  private readonly vault = inject(VaultService);

  private readonly navigationHistory = inject(NavigationHistoryService);
  private releasePickerHistory?: () => void;
  private readonly overlay = inject(Overlay);
  private readonly covering = inject(CoveringOverlayService);
  private readonly appSettingsService = inject(AppSettingsService);
  private readonly remoteManagement = inject(RemoteManagementService);
  private readonly mountManagement = inject(MountManagementService);
  private readonly pathService = inject(PathService);
  readonly eventListenersService = inject(EventListenersService);
  private readonly destroyRef = inject(DestroyRef);
  private readonly titleService = inject(Title);

  private readonly _filePickerState = signal<{
    isOpen: boolean;
    options?: FilePickerConfig;
  }>({
    isOpen: false,
  });
  readonly filePickerState = this._filePickerState.asReadonly();

  private readonly _filePickerResult = new Subject<FilePickerResult>();
  readonly filePickerResult$ = this._filePickerResult.asObservable();

  private readonly _starredItems = signal<FileBrowserItem[]>([]);
  readonly starredItems = this._starredItems.asReadonly();

  private readonly _bookmarks = signal<FileBrowserItem[]>([]);
  readonly bookmarks = this._bookmarks.asReadonly();

  readonly selectedNautilusRemote = signal<string | null>(null);
  readonly targetPath = signal<string | null>(null);
  /** The folder the file browser shows now; null for a collection and while no browser is there. */
  readonly shownFolder = signal<ShownFolder | null>(null);
  /** The remote it is in; null for a local folder. */
  readonly shownRemote = computed(() => {
    const folder = this.shownFolder();
    return folder && 'remote' in folder ? folder.remote : null;
  });

  private readonly _isStandaloneWindow = signal(false);
  readonly isStandaloneWindow = this._isStandaloneWindow.asReadonly();

  private readonly _isBrowserOverlayOpen = signal(false);
  readonly isBrowserOverlayOpen = this._isBrowserOverlayOpen.asReadonly();

  private readonly _localDrives = signal<ExplorerRoot[]>([]);
  readonly localDrives = computed(() => {
    const drives = this._localDrives();
    return this.pathService.enginePathStyle() === 'windows'
      ? withMountedWindowsDrives(drives, this.mountManagement.mountedRemotes())
      : drives;
  });

  private readonly _cloudRemotes = signal<ExplorerRoot[]>([]);
  readonly cloudRemotes = this._cloudRemotes.asReadonly();

  readonly allRemotesLookup = computed(() => [...this.localDrives(), ...this._cloudRemotes()]);

  readonly starredKeys = computed(() => {
    const set = new Set<string>();
    for (const i of this._starredItems()) {
      const remote = this.pathService.normalizeRemoteName(i.meta?.remote);
      set.add(`${remote}:${i.entry.Path}`);
    }
    return set;
  });

  private pickerOverlayRef: OverlayRef | null = null;
  private pickerComponentRef: ComponentRef<NautilusComponent> | null = null;
  private isBrowserOpening = false;
  private browserRequest = 0;
  private isPickerOpening = false;

  private browserOverlayRef: OverlayRef | null = null;
  private browserComponentRef: ComponentRef<NautilusComponent> | null = null;
  private loadRemoteDataInFlight: Promise<void> | null = null;
  private nextLoadRemoteDataPromise: Promise<void> | null = null;
  private nextLoadWithDrives = false;

  private readonly collectionConfig: Record<
    CollectionType,
    {
      category: string;
      key: string;
      signal: WritableSignal<FileBrowserItem[]>;
      allowFiles: boolean;
    }
  > = {
    starred: { category: 'nautilus', key: 'starred', signal: this._starredItems, allowFiles: true },
    bookmarks: {
      category: 'nautilus',
      key: 'bookmarks',
      signal: this._bookmarks,
      allowFiles: false,
    },
  };

  constructor() {
    super();
    effect(() => {
      const accessible = this.vault.isAccessible();
      untracked(() => {
        if (accessible) {
          for (const type of Object.keys(this.collectionConfig) as CollectionType[]) {
            void this.loadCollection(type);
          }
          void this.loadRemoteData();
        } else {
          this.closeBrowserOverlay();
          if (this._filePickerState().isOpen) this.closeFilePicker(null);
          this.primaryWorkspace = null;
          this.selectedNautilusRemote.set(null);
          this.targetPath.set(null);
          this._starredItems.set([]);
          this._bookmarks.set([]);
          this._cloudRemotes.set([]);
          this._localDrives.set([]);
          this.setWindowTitle('RClone Manager');
        }
      });
    });
    this.setupBrowseListener();

    merge(
      this.eventListenersService.listenToRcloneEngineReady(),
      this.eventListenersService.listenToBackendSwitched()
    )
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(() => {
        void this.loadRemoteData();
      });

    // The drives belong to the engine, not to the remotes: these change only the remote list. The
    // raw event announces a change that is not in the cache yet; the refreshed cache sends its own.
    merge(
      this.eventListenersService
        .listenToRemoteCacheUpdated()
        .pipe(filter(payload => payload === CACHE_UPDATED)),
      this.eventListenersService.listenToRemoteSettingsChanged()
    )
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(() => {
        void this.loadRemoteData(false);
      });
  }

  async loadRemoteData(includeDrives = true): Promise<void> {
    if (!this.vault.isAccessible()) return;
    if (this.loadRemoteDataInFlight) {
      this.nextLoadWithDrives ||= includeDrives;
      if (!this.nextLoadRemoteDataPromise) {
        this.nextLoadRemoteDataPromise = this.loadRemoteDataInFlight
          .catch(() => undefined)
          .then(() => {
            const withDrives = this.nextLoadWithDrives;
            this.nextLoadRemoteDataPromise = null;
            this.nextLoadWithDrives = false;
            return this.loadRemoteData(withDrives);
          });
      }
      return this.nextLoadRemoteDataPromise;
    }

    const promise = (async (): Promise<void> => {
      try {
        const loadCloud = (async (): Promise<void> => {
          try {
            const configsRes = await this.remoteManagement.getAllRemoteConfigs();
            if (!this.vault.isAccessible()) return;
            const configs = (configsRes ?? {}) as Record<string, { type?: string; Type?: string }>;
            const remoteNames = Object.keys(configs);

            this._cloudRemotes.set(
              remoteNames.map(name => {
                const config = configs[name];
                return {
                  name,
                  label: name,
                  type: config?.type ?? config?.Type ?? 'cloud',
                  isLocal: false,
                };
              })
            );
          } catch (err) {
            console.warn('[NautilusService] Error loading cloud remotes:', err);
          }
        })();

        const loadDrives = (async (): Promise<void> => {
          if (!includeDrives) return;
          try {
            const drives = await this.remoteManagement.getLocalDrives();
            if (!this.vault.isAccessible()) return;
            this._localDrives.set(
              drives.map(drive => ({
                name: drive.name,
                label: drive.label || drive.name,
                type: 'hard-drive',
                isLocal: true,
                totalSpace: drive.total_space,
                fileSystem: drive.file_system,
              }))
            );
          } catch (err) {
            console.warn('[NautilusService] Failed to load local drives:', err);
          }
        })();

        await Promise.allSettled([loadCloud, loadDrives]);
      } catch (e) {
        console.error('[NautilusService] Failed to load remote data:', e);
      } finally {
        this.loadRemoteDataInFlight = null;
      }
    })();

    this.loadRemoteDataInFlight = promise;
    return promise;
  }

  initializeFromUrl(): void {
    const urlParams = new URLSearchParams(window.location.search);
    const tauriWin = this.getCurrentTauriWindow();
    const isStandalone =
      urlParams.get('standalone') === 'nautilus' ||
      (tauriWin?.label?.startsWith('nautilus') ?? false);

    this._isStandaloneWindow.set(isStandalone);
  }

  setWindowTitle(title: string): void {
    if (this.isTauri) {
      void this.getCurrentTauriWindow()?.setTitle(title);
    }
    this.titleService.setTitle(title);
  }

  getNautilusUrl(remote: string | null, path: string | null): string {
    const remoteRoot = remote ? this.lookupRemoteByName(remote) : null;
    const pathStyle = this.pathService.pathStyleForRemote(remoteRoot);
    const canonical = pathStyle === 'windows' ? (path ?? '').replace(/\\/g, '/') : (path ?? '');
    return new URL(buildNautilusPath(remote, canonical), window.location.origin).href;
  }

  private get isStandaloneEnabled(): boolean {
    const opts = this.appSettingsService.options();
    return this.isTauri && !isMobile() && opts?.['general.standalone_dialogs']?.value === true;
  }

  async newNautilusWindow(
    remote: string | null,
    path: string | null,
    forceStandalone = false
  ): Promise<void> {
    if (!this.vault.isAccessible()) return;
    if (!forceStandalone && !this.isStandaloneEnabled) {
      await this.openBrowserOverlay(remote, path);
      return;
    }

    if (!(await this.openStandaloneWindow(remote, path)) && !forceStandalone) {
      await this.openBrowserOverlay(remote, path);
    }
  }

  /** Explicit window actions bypass the preference for opening browser overlays. */
  async openStandaloneWindow(remote: string | null, path: string | null): Promise<boolean> {
    if (!this.vault.isAccessible()) return false;
    if (this.isTauri && isMobile()) {
      await this.openBrowserOverlay(remote, path);
      return false;
    }

    const standaloneUrl = new URL(this.getNautilusUrl(remote, path));
    standaloneUrl.searchParams.set('standalone', 'nautilus');
    try {
      const opened = this.isTauri
        ? await this.invokeCommand<boolean>('new_window', {
            opts: {
              label: generatePrefixedId('nautilus'),
              url: standaloneUrl.href,
              title: 'RClone Nautilus',
              width: 1024,
              height: 768,
            },
          })
        : !!window.open(standaloneUrl.href, '_blank');
      if (!opened) throw new Error('Window was not created');
      this.closeBrowserOverlay();
      return true;
    } catch (error) {
      console.error('[NautilusService] Failed to open a new window:', error);
      this.notificationService.showError(
        this.translate.instant('nautilus.errors.windowOpenFailed')
      );
      return false;
    }
  }

  async openBrowserOverlay(remote: string | null, path: string | null): Promise<void> {
    await this.navigationHistory.layersClosed();
    if (!this.vault.isAccessible()) return;
    if (this.browserOverlayRef) {
      if (remote) {
        const remoteRoot = this.lookupRemoteByName(remote);
        if (path && remoteRoot) {
          this.targetPath.set(this.pathService.getFullDisplayPath(remoteRoot, path));
        } else {
          this.selectedNautilusRemote.set(remote);
        }
      }
      return;
    }
    if (this.isBrowserOpening) return;
    this.isBrowserOpening = true;
    const request = ++this.browserRequest;

    if (remote) {
      const remoteRoot = this.lookupRemoteByName(remote);
      if (path && remoteRoot) {
        this.targetPath.set(this.pathService.getFullDisplayPath(remoteRoot, path));
      } else {
        this.selectedNautilusRemote.set(remote);
      }
    }

    try {
      const { NautilusComponent } =
        await import('src/app/file-browser/nautilus/nautilus.component');
      if (!this.vault.isAccessible() || request !== this.browserRequest) return;
      const { overlayRef, componentRef } = this.createNautilusOverlay(NautilusComponent, () =>
        this.closeBrowserOverlay()
      );
      this.browserOverlayRef = overlayRef;
      this.browserComponentRef = componentRef;
      this._isBrowserOverlayOpen.set(true);
    } catch (err) {
      console.error('[NautilusService] Failed to open browser overlay:', err);
      if (request === this.browserRequest) this._isBrowserOverlayOpen.set(false);
    } finally {
      if (request === this.browserRequest) this.isBrowserOpening = false;
    }
  }

  closeBrowserOverlay(): void {
    this.browserRequest++;
    this.isBrowserOpening = false;
    this._isBrowserOverlayOpen.set(false);
    this.animateAndDisposeOverlay(this.browserComponentRef, this.browserOverlayRef);
    this.browserComponentRef = null;
    this.browserOverlayRef = null;
  }

  toggleNautilusOverlay(remote: string | null = null, path: string | null = null): void {
    if (this._isBrowserOverlayOpen()) {
      this.closeBrowserOverlay();
    } else {
      void this.newNautilusWindow(remote, path);
    }
  }

  openPath(path: string): void {
    const { remote, path: relativePath } = this.pathService.splitFsPath(path);
    void this.newNautilusWindow(remote || null, relativePath || null);
  }

  async openFilePicker(options: FilePickerConfig): Promise<void> {
    if (!this.vault.isAccessible()) return;
    if (this.pickerOverlayRef || this.isPickerOpening) return;
    this.isPickerOpening = true;
    try {
      this._filePickerState.set({
        isOpen: true,
        options: { ...options, requestId: options.requestId ?? generatePrefixedId('picker') },
      });
      await this.createPickerOverlay();
      if (!this.pickerOverlayRef) return;
      this.releasePickerHistory = this.navigationHistory.openLayer(() =>
        this.closeFilePicker(null)
      );
    } catch (err) {
      console.error('[NautilusService] Failed to open file picker:', err);
      this._filePickerState.set({ isOpen: false });
    } finally {
      this.isPickerOpening = false;
    }
  }

  closeFilePicker(result: FileBrowserItem[] | null): void {
    this.releasePickerHistory?.();
    this.releasePickerHistory = undefined;
    const requestId = this._filePickerState().options?.requestId;
    const items = result ?? [];

    this._filePickerResult.next({
      cancelled: result === null,
      items,
      paths: items.map(i => {
        const remoteRoot = this.lookupRemoteByName(i.meta.remote);
        return this.pathService.getFullDisplayPath(
          remoteRoot ?? {
            name: i.meta.remote,
            isLocal: i.meta.isLocal,
          },
          i.entry.Path
        );
      }),
      requestId,
    });

    this._filePickerState.set({ isOpen: false });
    this.animateAndDisposeOverlay(this.pickerComponentRef, this.pickerOverlayRef);
    this.pickerComponentRef = null;
    this.pickerOverlayRef = null;
  }

  isSaved(type: CollectionType, remote: string, path: string): boolean {
    if (type === 'starred') {
      const cleanRemote = this.pathService.normalizeRemoteName(remote);
      return this.starredKeys().has(`${cleanRemote}:${path}`);
    }
    return !!this.findBookmark(remote, path);
  }

  findBookmark(remote: string, path: string): FileBrowserItem | undefined {
    const cleanRemote = this.pathService.normalizeRemoteName(remote);
    return this._bookmarks().find(
      i =>
        this.pathService.normalizeRemoteName(i.meta?.remote) === cleanRemote &&
        i.entry.Path === path
    );
  }

  /** Changes only the name in the sidebar; an empty one brings the folder's own name back. */
  renameBookmark(bookmark: FileBrowserItem, name: string): void {
    const target = this.findBookmark(bookmark.meta.remote, bookmark.entry.Path);
    if (!target) return;
    const newList = this._bookmarks().map(b =>
      b === target ? { ...b, label: name || undefined } : b
    );
    this._bookmarks.set(newList);
    this.saveCollection('bookmarks', newList);
  }

  toggleItem(type: CollectionType, item: FileBrowserItem): void {
    const config = this.collectionConfig[type];

    if (!config.allowFiles && !item.entry.IsDir) {
      console.warn(`Cannot add a file to the ${type} collection`);
      return;
    }

    const normalizedRemote = this.pathService.normalizeRemoteName(item.meta?.remote ?? '');
    const list = config.signal();
    const isPresent = this.isSaved(type, normalizedRemote, item.entry.Path);

    const newList = isPresent
      ? list.filter(
          i =>
            !(
              this.pathService.normalizeRemoteName(i.meta?.remote) === normalizedRemote &&
              i.entry.Path === item.entry.Path
            )
        )
      : [...list, { ...item, meta: { ...item.meta, remote: normalizedRemote } }];

    config.signal.set(newList);
    this.saveCollection(type, newList);
  }

  /**
   * Resolve a parsed remote name to its `ExplorerRoot` from the engine-populated
   * registry (local drives + cloud remotes). Returns `null` if the remote is
   * not currently registered.
   */
  lookupRemoteByName(remoteName: string): ExplorerRoot | null {
    const all = this.allRemotesLookup();
    const byName = all.find(r => r.name === remoteName);
    if (byName) return byName;
    const normalized = this.pathService.normalizeRemoteName(remoteName);
    return all.find(r => this.pathService.normalizeRemoteName(r.name) === normalized) ?? null;
  }

  private setupBrowseListener(): void {
    this.eventListenersService
      .listenToBrowse()
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (path: string) => {
          if (path && this.vault.isAccessible()) {
            if (this._isStandaloneWindow()) {
              this.targetPath.set(path);
            } else {
              const { remote, path: relativePath } = this.pathService.splitFsPath(path);
              void this.newNautilusWindow(remote || null, relativePath || null);
            }
          }
        },
        error: (error: unknown) => console.error('Browse in app event error:', error),
      });
  }

  private async loadCollection(type: CollectionType): Promise<void> {
    if (!this.vault.isAccessible()) return;
    const config = this.collectionConfig[type];
    try {
      const fullKey = `${config.category}.${config.key}`;
      let rawItems = (await this.appSettingsService.getSettingValue<unknown[]>(fullKey)) ?? [];
      if (!Array.isArray(rawItems)) rawItems = [];

      const items: FileBrowserItem[] = [];
      for (const item of rawItems) {
        if (!item || typeof item !== 'object') continue;
        const rec = item as Record<string, unknown>;
        if (rec['entry'] && typeof rec['entry'] === 'object') {
          const entry = rec['entry'] as Record<string, unknown>;
          if (typeof entry['Path'] === 'string' && typeof entry['Name'] === 'string') {
            const meta = (rec['meta'] ?? {}) as Record<string, unknown>;
            items.push({
              entry: entry as unknown as FileBrowserItem['entry'],
              meta: {
                remote: (meta['remote'] as string) || (rec['remote'] as string) || '',
                isLocal: meta['isLocal'] === true,
                remoteType: meta['remoteType'] as string | undefined,
              },
              label: rec['label'] as string | undefined,
            });
          }
        }
      }

      if (!this.vault.isAccessible()) return;
      config.signal.set(items.filter(i => i.meta?.remote && i.entry?.Path));
    } catch (e) {
      console.warn(`Failed to load ${type}`, e);
    }
  }

  private saveCollection(type: CollectionType, items: FileBrowserItem[]): void {
    const { category, key } = this.collectionConfig[type];
    this.appSettingsService.saveSetting(category, key, items);
  }

  isSendToRegistered(remote: string, path: string | null): Promise<boolean> {
    return this.invokeCommand<boolean>('is_send_to_registered', { remote, path }).catch(
      () => false
    );
  }

  registerSendTo(remote: string, path: string | null): Promise<void> {
    return this.invokeCommand<void>('register_send_to', { remote, path });
  }

  unregisterSendTo(remote: string, path: string | null): Promise<void> {
    return this.invokeCommand<void>('unregister_send_to', { remote, path });
  }

  private createNautilusOverlay<T = unknown>(
    componentClass: typeof NautilusComponent,
    onClose: (result?: T) => void,
    showAnimation = true
  ): { overlayRef: OverlayRef; componentRef: ComponentRef<NautilusComponent> } {
    const overlayRef = this.overlay.create({
      positionStrategy: this.overlay.position().global().centerHorizontally().centerVertically(),
      scrollStrategy: this.overlay.scrollStrategies.block(),
    });

    const componentRef = overlayRef.attach(new ComponentPortal(componentClass));
    this.covering.cover(overlayRef, componentRef.location.nativeElement as HTMLElement);

    if (showAnimation) {
      componentRef.location.nativeElement.classList.add('slide-overlay-enter');
    }

    outputToObservable(componentRef.instance.closeOverlay)
      .pipe(take(1))
      .subscribe(res => onClose(res as T));
    overlayRef
      .backdropClick()
      .pipe(take(1))
      .subscribe(() => onClose());

    return { overlayRef, componentRef };
  }

  private async createPickerOverlay(): Promise<void> {
    const { NautilusComponent } = await import('src/app/file-browser/nautilus/nautilus.component');
    if (!this.vault.isAccessible() || !this._filePickerState().isOpen) return;
    const { overlayRef, componentRef } = this.createNautilusOverlay<FileBrowserItem[] | null>(
      NautilusComponent,
      items => this.closeFilePicker(items ?? null)
    );
    this.pickerOverlayRef = overlayRef;
    this.pickerComponentRef = componentRef;
  }

  private animateAndDisposeOverlay(
    componentRef: ComponentRef<unknown> | null,
    overlayRef: OverlayRef | null
  ): void {
    if (!overlayRef) return;
    this.covering.uncover(overlayRef);
    if (!this.vault.isAccessible() || !componentRef) {
      overlayRef.dispose();
      return;
    }
    const element = componentRef.location?.nativeElement as HTMLElement | undefined;
    element?.classList.add('slide-overlay-leave');
    void animationsFinished(element).then(() => overlayRef.dispose());
  }
}
