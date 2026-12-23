import * as pathUtils from 'src/app/shared/utils/path.utils';
import type { NautilusNavigation } from './navigation-history.service';
import { inject, Injectable, signal, computed, DestroyRef, WritableSignal } from '@angular/core';
import { takeUntilDestroyed, toObservable } from '@angular/core/rxjs-interop';
import { TranslateService } from '@ngx-translate/core';
import { EMPTY, from, of } from 'rxjs';
import { catchError, distinctUntilChanged, finalize, map, switchMap, tap } from 'rxjs/operators';
import { LocalStorageService } from './state/local-storage.service';
import { PathService } from 'src/app/services/infrastructure/platform/path.service';
import { RemoteFileOperationsService } from 'src/app/services/remote/remote-file-operations.service';
import { JobManagementService } from 'src/app/services/operations/job-management.service';
import { NautilusService } from 'src/app/services/ui/nautilus.service';
import { ListedFields, NautilusSettingsService } from './nautilus-settings.service';
import { EventListenersService } from 'src/app/services/infrastructure/system/event-listeners.service';
import {
  CHECK_OPERATIONS,
  ExplorerRoot,
  FileBrowserItem,
  FilePickerConfig,
  NautilusTabItem,
} from '@app/types';
import { FileViewerService } from '../ui/file-viewer.service';
import { generatePrefixedId } from 'src/app/shared/utils';

export interface PaneState {
  remote: ExplorerRoot | null;
  path: string;
  selection: Set<string>;
  history: { remote: ExplorerRoot | null; path: string }[];
  historyIndex: number;
  rawFiles: WritableSignal<FileBrowserItem[]>;
  isLoading: WritableSignal<boolean>;
  error: WritableSignal<string | null>;
  refreshTrigger: WritableSignal<number>;
  loadedRemote?: ExplorerRoot | null;
  loadedPath?: string;
  loadedTrigger?: number;
  /** What the listing on screen was asked for; a view that shows more lists again. */
  loadedFields?: ListedFields;
}

const NO_FILES: FileBrowserItem[] = [];
const NO_SELECTION = new Set<string>();

export interface Tab {
  id: number;
  title: string;
  left: PaneState;
  right?: PaneState;
}

/** View-model snapshot passed to each <app-nautilus-view-pane>. */
export interface PaneViewModel {
  index: 0 | 1;
  directoryKey: string;
  files: FileBrowserItem[];
  selection: Set<string>;
  loading: boolean;
  error: string | null;
  /** The remote to sign in to again, when that is what the error asks for. */
  signInRemote: string | null;
  starredMode: boolean;
}

@Injectable()
export class NautilusTabService {
  private readonly destroyRef = inject(DestroyRef);
  private readonly translate = inject(TranslateService);
  private readonly remoteOps = inject(RemoteFileOperationsService);
  private readonly jobManagementService = inject(JobManagementService);
  private readonly pathService = inject(PathService);
  private readonly localStorage = inject(LocalStorageService);
  private readonly nautilusService = inject(NautilusService);
  private readonly settings = inject(NautilusSettingsService);
  private readonly eventListenersService = inject(EventListenersService);
  private readonly fileViewerSvc = inject(FileViewerService);

  public readonly listReadGroups: Record<0 | 1, string> = {
    0: generatePrefixedId('ui/nautilus/list-left'),
    1: generatePrefixedId('ui/nautilus/list-right'),
  };
  /** Set while rclone drops the listing a pane left unfinished; the next listing waits for it. */
  private readonly listStops: Record<0 | 1, Promise<void> | null> = { 0: null, 1: null };

  /** Callback when the last tab is closed. */
  onCloseOverlay: () => void = () => {
    /* empty */
  };

  // -- Signals --
  readonly pendingPreviewFilePath = signal<string | null>(null);

  private interfaceTabCounter = 0;
  private navigationGeneration = 0;
  readonly tabs = signal<Tab[]>([]);
  readonly activeTabIndex = signal(0);
  readonly activePaneIndex = signal<0 | 1>(0);
  readonly splitDividerPos = signal(
    this.localStorage.get<number>('nautilus.split_divider_pos', 50)
  );

  // -- Computeds --
  // The panes of the active tab hold all the state; what follows only reads them.
  private readonly leftPane = computed(() => this.tabs()[this.activeTabIndex()]?.left);
  private readonly rightPane = computed(() => this.tabs()[this.activeTabIndex()]?.right);
  private readonly activePane = computed(() =>
    this.activePaneIndex() === 0 ? this.leftPane() : this.rightPane()
  );

  readonly nautilusRemote = computed(() => this.leftPane()?.remote ?? null);
  readonly currentPath = computed(() => this.leftPane()?.path ?? '');
  readonly refreshTrigger = computed(() => this.leftPane()?.refreshTrigger() ?? 0);
  readonly rawFiles = computed(() => this.leftPane()?.rawFiles() ?? NO_FILES);
  readonly errorState = computed(() => this.leftPane()?.error() ?? null);
  readonly isLoading = computed(() => this.leftPane()?.isLoading() ?? false);
  readonly selectedItems = computed(() => this.leftPane()?.selection ?? NO_SELECTION);

  readonly nautilusRemoteRight = computed(() => this.rightPane()?.remote ?? null);
  readonly currentPathRight = computed(() => this.rightPane()?.path ?? '');
  readonly refreshTriggerRight = computed(() => this.rightPane()?.refreshTrigger() ?? 0);
  readonly rawFilesRight = computed(() => this.rightPane()?.rawFiles() ?? NO_FILES);
  readonly errorStateRight = computed(() => this.rightPane()?.error() ?? null);
  readonly isLoadingRight = computed(() => this.rightPane()?.isLoading() ?? false);
  readonly selectedItemsRight = computed(() => this.rightPane()?.selection ?? NO_SELECTION);

  readonly mappedTabs = computed((): NautilusTabItem[] =>
    this.tabs().map(tab => ({
      id: tab.id,
      title: tab.title,
      path: tab.left.path,
      remote: tab.left.remote ? { name: tab.left.remote.name, label: tab.left.remote.label } : null,
    }))
  );

  readonly activeSelection = computed(() => this.activePane()?.selection ?? NO_SELECTION);
  readonly activeRemote = computed(() => this.activePane()?.remote ?? null);
  readonly activePath = computed(() => this.activePane()?.path ?? '');
  readonly activeFiles = computed(() => this.activePane()?.rawFiles() ?? NO_FILES);

  readonly starredMode = computed(
    () => this.nautilusRemote() === null && this.currentPath() === ''
  );
  readonly starredModeRight = computed(
    () => this.nautilusRemoteRight() === null && this.currentPathRight() === ''
  );
  readonly activeStarredMode = computed(() =>
    this.activePaneIndex() === 0 ? this.starredMode() : this.starredModeRight()
  );

  readonly canGoBack = computed(() => (this.activePane()?.historyIndex ?? 0) > 0);
  readonly canGoForward = computed(() => {
    const pane = this.activePane();
    return pane ? pane.historyIndex < pane.history.length - 1 : false;
  });

  readonly isSplitEnabled = computed(() => !!this.tabs()[this.activeTabIndex()]?.right);
  readonly splitGridColumns = computed(() =>
    this.isSplitEnabled() ? `${this.splitDividerPos()}% 0.5rem 1fr` : '1fr'
  );

  constructor() {
    this.loadFilesForPane(0);
    this.loadFilesForPane(1);

    this.destroyRef.onDestroy(() => {
      void this.stopListReadJobs();
    });

    this.setupBackendEventListener();
  }

  // ── Selection ────────────────────────────────────────────────────────────────

  /** Sets what a pane of the active tab has selected; the tab keeps it when it is switched away. */
  syncSelection(newSelection: Set<string>, paneIndex?: 0 | 1): void {
    const pIdx = paneIndex ?? this.activePaneIndex();

    this.tabs.update(tabs =>
      tabs.map((tab, i) => {
        if (i !== this.activeTabIndex()) return tab;
        if (pIdx === 0) return { ...tab, left: { ...tab.left, selection: newSelection } };
        return {
          ...tab,
          right: tab.right ? { ...tab.right, selection: newSelection } : undefined,
        };
      })
    );
  }

  // ── Initial tab setup ────────────────────────────────────────────────────────

  /**
   * Bootstraps the first tab.  Called from `NautilusComponent.ngOnInit` after
   * `loadRemoteData` completes.  Returns `true` if the picker's `initialLocation`
   * was successfully applied (so the component can set `initialLocationApplied`).
   *
   * @param filteredLocalDrives  Local drives already filtered for picker mode.
   * @param filteredCloudRemotes Cloud remotes already filtered for picker mode.
   */
  async setupInitialTab(
    filteredLocalDrives: ExplorerRoot[],
    filteredCloudRemotes: ExplorerRoot[]
  ): Promise<boolean> {
    if (this.nautilusService.allRemotesLookup().length === 0) {
      await this.nautilusService.loadRemoteData();
    } else {
      void this.nautilusService.loadRemoteData();
    }

    const pickerState = this.nautilusService.filePickerState();
    let initialRemote: ExplorerRoot | null = null;
    let initialPath = '';
    let initialLocationApplied = false;

    const tryParse = (loc: string): boolean => {
      const parsed = pathUtils.parseLocation(
        loc,
        this.nautilusService.allRemotesLookup(),
        this.pathService.enginePathStyle()
      );
      if (parsed) {
        initialRemote = parsed.remote;
        initialPath = parsed.path;
        return true;
      }
      return false;
    };

    // Priority 1: Picker initial location
    const cfg = pickerState.options;
    const loc = cfg?.initialLocation;
    if (pickerState.isOpen && cfg && loc) {
      if (
        this.isDataReadyForConfig(cfg, filteredLocalDrives, filteredCloudRemotes) &&
        this.isLocationAllowedByConfig(loc, cfg) &&
        tryParse(loc)
      ) {
        initialLocationApplied = true;
      }
    }

    // Priority 2: Service-level overrides (Tray / Debug)
    if (!initialRemote) {
      const targetPath = this.nautilusService.targetPath();
      if (targetPath && tryParse(targetPath)) {
        this.nautilusService.targetPath.set(null);
      } else {
        const requestedName = this.nautilusService.selectedNautilusRemote();
        if (requestedName) {
          initialRemote = this.nautilusService.lookupRemoteByName(requestedName);
          if (initialRemote) this.nautilusService.selectedNautilusRemote.set(null);
        }
      }
    }

    // Priority 3: Picker-mode defaults
    if (!initialRemote && pickerState.isOpen && pickerState.options) {
      const opts = pickerState.options;
      if (opts.mode === 'remote') {
        initialRemote =
          (opts.allowedRemotes?.length
            ? filteredCloudRemotes.find(r => opts.allowedRemotes?.includes(r.name))
            : filteredCloudRemotes[0]) ?? null;
      } else {
        initialRemote = filteredLocalDrives[0] ?? null;
      }
    }

    // Priority 4: Standard fallback
    initialRemote ??= this.nautilusService.localDrives()[0] ?? null;

    if (initialRemote && initialPath) {
      try {
        const fsName = initialRemote.isLocal
          ? initialRemote.name
          : this.pathService.normalizeRemoteForRclone(initialRemote.name);
        // Only a file answers: rclone then skips listing the parent to look for a directory.
        const stat = await this.remoteOps.getStat(fsName, initialPath, { filesOnly: true });
        if (stat && stat.item && !stat.item.IsDir) {
          this.pendingPreviewFilePath.set(initialPath);
          initialPath = this.pathService.getParentPath(
            initialPath,
            this.pathService.pathStyleForRemote(initialRemote)
          );
        }
      } catch (err) {
        console.debug('Failed to getStat for initial path:', err);
      }
    }

    this.createTab(initialRemote, initialPath);
    return initialLocationApplied;
  }

  isLocationAllowedByConfig(loc: string, cfg: FilePickerConfig): boolean {
    const isLocal = this.pathService.isTrulyLocalPath(loc);
    if (cfg.mode === 'local') return isLocal;
    if (cfg.mode === 'remote') {
      if (isLocal) return false;
      const remote = this.pathService.getRemoteNameFromFs(loc);
      if (cfg.allowedRemotes?.length) return cfg.allowedRemotes.includes(remote);
      return true;
    }
    if (!isLocal && cfg.allowedRemotes?.length) {
      return cfg.allowedRemotes.includes(this.pathService.getRemoteNameFromFs(loc));
    }
    return true;
  }

  isDataReadyForConfig(
    cfg: FilePickerConfig,
    localDrives: ExplorerRoot[],
    cloudRemotes: ExplorerRoot[]
  ): boolean {
    if (cfg.initialLocation) {
      if (!this.pathService.isTrulyLocalPath(cfg.initialLocation)) {
        if (cloudRemotes.length === 0) return false;
        if (cfg.allowedRemotes?.length) {
          const r = this.pathService.getRemoteNameFromFs(cfg.initialLocation);
          return cfg.allowedRemotes.includes(r) && cloudRemotes.some(x => x.name === r);
        }
        return true;
      }
      return localDrives.length > 0;
    }

    if (cfg.mode === 'local') return localDrives.length > 0;
    if (cfg.mode === 'remote') {
      if (cloudRemotes.length === 0) return false;
      const allowed = cfg.allowedRemotes;
      if (allowed?.length) return cloudRemotes.some(x => allowed.includes(x.name));
      return true;
    }
    return true;
  }

  // -- Tab management --

  refresh(paneIndex: 0 | 1): void {
    const pane = paneIndex === 0 ? this.leftPane() : this.rightPane();
    if (!pane) return;
    pane.isLoading.set(true);
    pane.error.set(null);
    pane.refreshTrigger.update(v => v + 1);
  }

  /** Stops the listing a pane of the active tab is waiting for. */
  cancelLoad(paneIndex: 0 | 1): void {
    (paneIndex === 0 ? this.leftPane() : this.rightPane())?.isLoading.set(false);
    void this.stopListReadGroup(this.listReadGroups[paneIndex]);
  }

  /** Refresh matching panes now; invalidate inactive tabs for their next activation. */
  refreshPath(remote: string, path: string): void {
    this.refreshAffectedPaths([{ remote, path }]);
  }

  refreshAffectedPaths(affected: { remote: string; path: string; descendants?: boolean }[]): void {
    const targets = affected.map(target => ({
      ...this.normalizeRefreshLocation(target.remote, target.path),
      descendants: target.descendants,
    }));
    const matches = (remote: ExplorerRoot | null, path: string): boolean => {
      if (!remote) return false;
      const location = this.normalizeRefreshLocation(remote.name, path);
      return targets.some(
        target =>
          target.remote === location.remote &&
          (target.path === location.path ||
            (target.descendants && (!target.path || location.path.startsWith(`${target.path}/`))))
      );
    };

    const activeIndex = this.activeTabIndex();
    for (const [index, tab] of this.tabs().entries()) {
      for (const paneIndex of [0, 1] as const) {
        const pane = paneIndex === 0 ? tab.left : tab.right;
        if (!pane || !matches(pane.remote, pane.path)) continue;
        if (index === activeIndex) this.refresh(paneIndex);
        else pane.refreshTrigger.update(value => value + 1);
      }
    }
  }

  private normalizeRefreshLocation(remote: string, path: string): { remote: string; path: string } {
    let name = this.pathService.normalizeRemoteName(remote);
    let normalizedPath = pathUtils.normalizePath(path).replace(/^\/+|\/+$/g, '');
    if (/^[a-zA-Z]:[\\/]*$/.test(name)) {
      name = name.slice(0, 2).toUpperCase();
      if (normalizedPath.slice(0, 2).toUpperCase() === name) {
        normalizedPath = normalizedPath.slice(2).replace(/^\/+/, '');
      }
    }
    return { remote: name, path: normalizedPath };
  }

  createPaneState(remote: ExplorerRoot | null, path = ''): PaneState {
    return {
      remote,
      path,
      selection: new Set<string>(),
      history: [{ remote, path }],
      historyIndex: 0,
      rawFiles: signal<FileBrowserItem[]>([]),
      isLoading: signal(remote !== null),
      error: signal<string | null>(null),
      refreshTrigger: signal(0),
    };
  }

  createTab(remote: ExplorerRoot | null, path = ''): void {
    this.interfaceTabCounter = Math.max(
      this.interfaceTabCounter,
      ...this.tabs().map(tab => tab.id)
    );
    const id = ++this.interfaceTabCounter;
    const displaySeg = pathUtils.getDisplaySegment(remote, path);
    const title = displaySeg
      ? this.translate.instant(displaySeg)
      : this.translate.instant(!remote ? 'nautilus.titles.starred' : 'nautilus.titles.files');

    const paneState = this.createPaneState(remote, path);

    // Reuse active files if opening a duplicate location.
    const active = this.activePane();
    if (remote && active?.remote && remote.name === active.remote.name && path === active.path) {
      paneState.rawFiles.set(active.rawFiles());
      paneState.isLoading.set(active.isLoading());
      paneState.error.set(active.error());
    }

    const isInitial = this.tabs().length === 0;
    const isSplitPersisted = this.localStorage.get<boolean>('nautilus.is_split_enabled', false);

    const t: Tab = { id, title, left: paneState };
    if (isInitial && isSplitPersisted) {
      const rightRemoteName = this.localStorage.get<string | null>(
        'nautilus.right_remote_name',
        null
      );
      const rightPath = this.localStorage.get<string>('nautilus.right_path', '');
      let rightRemote: ExplorerRoot | null = null;
      if (rightRemoteName) {
        rightRemote =
          this.nautilusService.allRemotesLookup().find(r => r.name === rightRemoteName) ?? null;
      }
      t.right = this.createPaneState(rightRemote ?? remote, rightRemote ? rightPath : path);
    }

    this.tabs.update(list => [...list, t]);
    this.switchTab(this.tabs().length - 1);
  }

  closeTab(i: number): void {
    if (i < 0 || i >= this.tabs().length) return;
    this.tabs.update(list => list.filter((_, idx) => idx !== i));
    if (this.tabs().length === 0) {
      this.onCloseOverlay?.();
      return;
    }
    const newIndex =
      i <= this.activeTabIndex() ? Math.max(0, this.activeTabIndex() - 1) : this.activeTabIndex();
    this.switchTab(newIndex);
  }

  switchTab(i: number): void {
    this.navigationGeneration++;
    const list = this.tabs();
    if (i < 0 || i >= list.length) return;
    this.activeTabIndex.set(i);
    const t = list[i];
    if (!t.right) this.activePaneIndex.set(0);
    this.persistSplitState(t);
  }

  closeOtherTabs(index: number): void {
    const list = this.tabs();
    if (index < 0 || index >= list.length) return;
    this.tabs.set([list[index]]);
    this.switchTab(0);
  }

  closeTabsToRight(index: number): void {
    const list = this.tabs();
    if (index < 0 || index >= list.length) return;
    this.tabs.set(list.slice(0, index + 1));
    if (this.activeTabIndex() > index) this.switchTab(index);
  }

  duplicateTab(index: number): void {
    const tab = this.tabs()[index];
    if (!tab) return;
    this.createTab(tab.left.remote, tab.left.path);
  }

  /**
   * Moves a tab one place left (-1) or right (+1): the keyboard and menu way to reorder tabs,
   * which otherwise takes a drag. Returns false when the tab is already at that end.
   */
  moveTabBy(index: number, step: -1 | 1): boolean {
    const target = index + step;
    if (!this.tabs()[index] || target < 0 || target >= this.tabs().length) return false;
    this.moveTab(index, target);
    return true;
  }

  moveTab(previousIndex: number, currentIndex: number): void {
    this.tabs.update(list => {
      const newList = [...list];
      const [item] = newList.splice(previousIndex, 1);
      newList.splice(currentIndex, 0, item);
      return newList;
    });

    const activeIdx = this.activeTabIndex();
    if (activeIdx === previousIndex) {
      this.activeTabIndex.set(currentIndex);
    } else if (previousIndex < activeIdx && currentIndex >= activeIdx) {
      this.activeTabIndex.set(activeIdx - 1);
    } else if (previousIndex > activeIdx && currentIndex <= activeIdx) {
      this.activeTabIndex.set(activeIdx + 1);
    }
  }

  toggleSplit(): void {
    const idx = this.activeTabIndex();
    const tab = this.tabs()[idx];
    if (!tab) return;

    this.tabs.update(list =>
      list.map((t, i) => {
        if (i !== idx) return t;
        if (t.right) {
          const rest = { ...t };
          delete rest.right;
          return rest;
        }
        return { ...t, right: this.createPaneState(t.left.remote, t.left.path) };
      })
    );

    const updatedTab = this.tabs()[idx];
    if (!updatedTab.right) this.activePaneIndex.set(0);
    this.persistSplitState(updatedTab);
  }

  switchPane(index: 0 | 1): void {
    this.navigationGeneration++;
    if (!this.isSplitEnabled() && index === 1) return;
    this.activePaneIndex.set(index);
  }

  navigationSnapshot(): NautilusNavigation | null {
    const tab = this.tabs()[this.activeTabIndex()];
    const pane = this.activePaneIndex() === 0 ? tab?.left : tab?.right;
    if (!tab || !pane) return null;
    return {
      tab: tab.id,
      pane: this.activePaneIndex(),
      remote: pane.remote?.name ?? null,
      path: pane.path,
    };
  }

  restoreNavigation(location: NautilusNavigation): void {
    this.navigationGeneration++;
    const current = this.navigationSnapshot();
    if (
      current?.tab === location.tab &&
      current.pane === location.pane &&
      current.remote === location.remote &&
      current.path === location.path
    )
      return;
    let index = this.tabs().findIndex(tab => tab.id === location.tab);
    const remote =
      location.remote === null ? null : this.nautilusService.lookupRemoteByName(location.remote);
    const path = location.remote !== null && !remote ? '' : location.path;
    if (index < 0) {
      // After a reload the initial tab may already represent this URL, with a fresh ID.
      const current = this.navigationSnapshot();
      if (
        this.tabs().length === 1 &&
        current?.remote === (remote?.name ?? null) &&
        current?.path === path
      ) {
        index = 0;
        this.tabs.update(tabs =>
          tabs.map((tab, i) => (i === index ? { ...tab, id: location.tab } : tab))
        );
      } else {
        this.createTab(remote, path);
        index = this.activeTabIndex();
        this.tabs.update(tabs =>
          tabs.map((tab, i) => (i === index ? { ...tab, id: location.tab } : tab))
        );
      }
    }
    this.interfaceTabCounter = Math.max(
      this.interfaceTabCounter,
      ...this.tabs().map(tab => tab.id)
    );
    if (location.pane === 1 && !this.tabs()[index].right) {
      this.tabs.update(tabs =>
        tabs.map((tab, i) =>
          i === index ? { ...tab, right: this.createPaneState(remote, path) } : tab
        )
      );
    }
    this.switchTab(index);
    this.switchPane(location.pane);
    this.tabs.update(tabs =>
      tabs.map((tab, i) => {
        if (i !== index) return tab;
        const key = location.pane === 0 ? 'left' : 'right';
        const pane = tab[key];
        if (!pane) return tab;
        const historyIndex = pane.history.findIndex(
          entry => entry.remote?.name === remote?.name && entry.path === path
        );
        const matches = historyIndex >= 0;
        return {
          ...tab,
          [key]: {
            ...pane,
            history: matches ? pane.history : [{ remote, path }],
            historyIndex: matches ? historyIndex : 0,
          },
        };
      })
    );
    // History contains directory locations; restoration must not await a new stat request.
    this.executeNavigate(remote, path, false);
  }

  traverseHistory(direction: 1 | -1): void {
    const idx = this.activeTabIndex();
    const tab = this.tabs()[idx];
    if (!tab) return;
    const pIdx = this.activePaneIndex();
    const pane = pIdx === 0 ? tab.left : tab.right;
    if (!pane) return;

    const newHistoryIndex = pane.historyIndex + direction;
    if (newHistoryIndex < 0 || newHistoryIndex >= pane.history.length) return;

    const entry = pane.history[newHistoryIndex];
    this.tabs.update(tabs =>
      tabs.map((t, i) => {
        if (i !== idx) return t;
        if (pIdx === 0) return { ...t, left: { ...t.left, historyIndex: newHistoryIndex } };
        return {
          ...t,
          right: t.right ? { ...t.right, historyIndex: newHistoryIndex } : undefined,
        };
      })
    );
    this.openFolder(entry.remote, entry.path, false);
  }

  goBack(): void {
    this.traverseHistory(-1);
  }

  goForward(): void {
    this.traverseHistory(1);
  }

  /** Opens a folder the caller has listed or visited, so no stat request delays it. */
  openFolder(remote: ExplorerRoot | null, path: string, newHistory = true): void {
    this.pendingPreviewFilePath.set(null);
    this.executeNavigate(remote, path, newHistory);
  }

  /** Opens a path that may be a file, such as a typed path or a link: a file opens its folder. */
  async navigate(remote: ExplorerRoot | null, path: string): Promise<void> {
    const generation = ++this.navigationGeneration;
    const tabId = this.tabs()[this.activeTabIndex()]?.id;
    const paneIndex = this.activePaneIndex();
    const isCurrent = (): boolean =>
      !this.destroyRef.destroyed &&
      generation === this.navigationGeneration &&
      this.tabs()[this.activeTabIndex()]?.id === tabId &&
      this.activePaneIndex() === paneIndex;
    if (this.pendingPreviewFilePath() !== path) {
      this.pendingPreviewFilePath.set(null);
    }

    if (remote && path) {
      try {
        const fsName = remote.isLocal
          ? remote.name
          : this.pathService.normalizeRemoteForRclone(remote.name);
        // Only a file answers: rclone then skips listing the parent to look for a directory.
        const stat = await this.remoteOps.getStat(fsName, path, { filesOnly: true });
        if (!isCurrent()) return;
        if (stat && stat.item && !stat.item.IsDir) {
          const parentPath = this.pathService.getParentPath(
            path,
            this.pathService.pathStyleForRemote(remote)
          );
          this.pendingPreviewFilePath.set(path);
          this.executeNavigate(remote, parentPath, true);
          return;
        }
      } catch (err) {
        console.debug('Failed to getStat for path, assuming directory:', err);
      }
    }

    if (isCurrent()) this.executeNavigate(remote, path, true);
  }

  executeNavigate(remote: ExplorerRoot | null, path: string, newHistory: boolean): void {
    this.navigationGeneration++;
    const index = this.activeTabIndex();
    const pIdx = this.activePaneIndex();
    const tab = this.tabs()[index];
    if (!tab) return;

    const pane = pIdx === 0 ? tab.left : tab.right;
    if (!pane) return;

    const isNewLocation = pane.remote?.name !== remote?.name || pane.path !== path;
    let updatedHistory = pane.history;
    let updatedHistoryIndex = pane.historyIndex;

    if (newHistory && (pane.remote?.name !== remote?.name || pane.path !== path)) {
      if (pane.historyIndex < pane.history.length - 1) {
        updatedHistory = pane.history.slice(0, pane.historyIndex + 1);
      }
      updatedHistory = [...updatedHistory, { remote, path }];
      updatedHistoryIndex = updatedHistory.length - 1;
    }

    const currentStarredMode = pIdx === 0 ? this.starredMode() : this.starredModeRight();
    const targetStarredMode = !remote && path === '';
    const displaySeg = pathUtils.getDisplaySegment(remote, path);
    const computedTitle =
      targetStarredMode || (currentStarredMode && !remote)
        ? this.translate.instant('nautilus.titles.starred')
        : displaySeg
          ? this.translate.instant(displaySeg)
          : this.translate.instant('nautilus.titles.files');

    this.tabs.update(tabs =>
      tabs.map((t, i) => {
        if (i !== index) return t;
        const updatedPane: PaneState = {
          ...(isNewLocation ? this.createPaneState(remote, path) : pane),
          remote,
          path,
          selection: new Set<string>(),
          history: updatedHistory,
          historyIndex: updatedHistoryIndex,
        };
        return pIdx === 0
          ? { ...t, left: updatedPane, title: computedTitle }
          : { ...t, right: updatedPane };
      })
    );

    const updatedTab = this.tabs()[index];
    const updatedPane = pIdx === 0 ? updatedTab.left : updatedTab.right;
    if (!updatedPane) return;
    if (isNewLocation) updatedPane.isLoading.set(remote !== null);

    if (pIdx === 1) {
      this.persistSplitState(this.tabs()[index]);
    }
  }

  async stopListReadJobs(): Promise<void> {
    await Promise.all([
      this.stopListReadGroup(this.listReadGroups[0]),
      this.stopListReadGroup(this.listReadGroups[1]),
    ]);
  }

  async stopListReadGroup(group: string): Promise<void> {
    try {
      await this.jobManagementService.stopJobsByGroup(group);
    } catch (err) {
      console.debug('Failed to stop list read group:', err);
    }
  }

  // -- Private --

  private setupBackendEventListener(): void {
    this.eventListenersService
      .listenToJobCacheChanged()
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(({ job, ended }) => {
        // Only the end of a job changes files; a removal or its later updates change none.
        // A check changes nothing, and a download only the folder it saved the file in.
        if (!ended || !job || CHECK_OPERATIONS.has(job.job_type)) return;
        const download = job.job_type === 'download';
        const { remote_name: remote, destination } = job;
        const sources = download ? [] : [job.source].flat();

        const affected: { remote: string; path: string; descendants?: boolean }[] = [];
        const addAffected = (value: string): void => {
          if (!value || /^[a-z][a-z0-9+.-]*:\/\//i.test(value)) return;
          const parsed = this.pathService.splitFsPath(value);
          let name = parsed.remote || remote;
          let path = parsed.path;
          if (!parsed.remote && /^(?:[a-zA-Z]:[\\/]|[\\/])/.test(value)) {
            const local = this.pathService.splitLocalPath(value);
            name = local.remote;
            path = local.remainder;
          }
          if (!name || name === 'multiple') return;
          affected.push({ remote: name, path, descendants: true });
          affected.push({ remote: name, path: this.pathService.getParentPath(path) });
        };
        for (const path of sources) addAffected(path);
        if (destination) addAffected(destination);
        else if (!download && affected.length === 0 && remote) {
          affected.push({ remote, path: '', descendants: true });
        }
        this.refreshAffectedPaths(affected);
      });
  }

  private persistSplitState(tab: Tab): void {
    const isSplit = !!tab.right;
    this.localStorage.set('nautilus.is_split_enabled', isSplit);
    if (tab.right) {
      const rightRemote = tab.right.remote;
      if (rightRemote) {
        this.localStorage.set('nautilus.right_remote_name', rightRemote.name);
      } else {
        this.localStorage.remove('nautilus.right_remote_name');
      }
      this.localStorage.set('nautilus.right_path', tab.right.path);
    }
  }

  private loadFilesForPane(paneIndex: 0 | 1): void {
    const loadParams = computed(() => {
      const activeTab = this.tabs()[this.activeTabIndex()];
      const pane = paneIndex === 0 ? activeTab?.left : activeTab?.right;
      return {
        tabId: activeTab?.id,
        pane,
        remote: pane?.remote ?? null,
        path: pane?.path ?? '',
        _trigger: pane?.refreshTrigger() ?? 0,
        fields: this.settings.listedFields(),
      };
    });

    toObservable(loadParams)
      .pipe(
        distinctUntilChanged(
          (a, b) =>
            a.tabId === b.tabId &&
            a.pane?.rawFiles === b.pane?.rawFiles &&
            a.remote?.name === b.remote?.name &&
            a.path === b.path &&
            a._trigger === b._trigger &&
            a.fields === b.fields
        ),
        switchMap(({ tabId, pane, remote, path, _trigger, fields }) => {
          if (!remote || !pane) {
            pane?.rawFiles.set([]);
            pane?.isLoading.set(false);
            pane?.error.set(null);
            return EMPTY;
          }

          const isCurrentRequest = (): boolean => {
            const tab = this.tabs()[this.activeTabIndex()];
            const current = paneIndex === 0 ? tab?.left : tab?.right;
            return (
              tab?.id === tabId &&
              current?.rawFiles === pane.rawFiles &&
              current.refreshTrigger() === _trigger
            );
          };

          if (
            pane.loadedRemote?.name === remote.name &&
            pane.loadedPath === path &&
            pane.loadedTrigger === _trigger &&
            (!fields.modTime || pane.loadedFields?.modTime) &&
            (!fields.mimeType || pane.loadedFields?.mimeType)
          ) {
            return EMPTY;
          }

          pane.isLoading.set(true);
          pane.error.set(null);

          const fsName = remote.isLocal
            ? remote.name
            : this.pathService.normalizeRemoteForRclone(remote.name);
          const readGroup = this.listReadGroups[paneIndex];
          // The same for every entry of the listing.
          const entryRemote = this.pathService.normalizeRemoteName(fsName);

          let settled = false;
          const read = (): ReturnType<RemoteFileOperationsService['getRemotePaths']> =>
            this.remoteOps.getRemotePaths(
              fsName,
              path,
              { noModTime: !fields.modTime, noMimeType: !fields.mimeType },
              'filemanager',
              readGroup
            );
          const stopping = this.listStops[paneIndex];
          return from(stopping ? stopping.then(read) : read()).pipe(
            tap(() => (settled = true)),
            map(res => ({
              tabId,
              pane,
              _trigger,
              fields,
              files: (res.list || []).map(
                f =>
                  ({
                    entry: f,
                    meta: {
                      remote: entryRemote,
                      isLocal: remote.isLocal,
                      remoteType: remote.type,
                    },
                  }) as FileBrowserItem
              ),
              error: null as string | null,
            })),
            catchError(err => {
              settled = true;
              if (!isCurrentRequest()) return EMPTY;
              const errorMessage = (err?.message ?? err ?? '').toString().toLowerCase();
              const isCancelled =
                errorMessage.includes('cancelled') ||
                errorMessage.includes('canceled') ||
                errorMessage.includes('abort');

              if (isCancelled) {
                pane.isLoading.set(false);
                return EMPTY;
              }

              console.error('Error fetching files:', err);
              // As the backend sent it (Tauri rejects with a string); the view translates it.
              const errStr =
                (typeof err === 'string' ? err : err?.message) ||
                this.translate.instant('nautilus.errors.loadFailed');
              return of({
                tabId,
                pane,
                _trigger,
                fields,
                files: [] as FileBrowserItem[],
                error: errStr,
              });
            }),
            // A listing replaced before it ended would otherwise keep running in rclone.
            finalize(() => {
              if (settled) return;
              const stop: Promise<void> = this.stopListReadGroup(readGroup).finally(() => {
                if (this.listStops[paneIndex] === stop) this.listStops[paneIndex] = null;
              });
              this.listStops[paneIndex] = stop;
            })
          );
        }),
        takeUntilDestroyed(this.destroyRef)
      )
      .subscribe(({ tabId, pane: sourcePane, _trigger, fields, files, error }) => {
        const targetTab = this.tabs().find(tab => tab.id === tabId);
        const targetPane = paneIndex === 0 ? targetTab?.left : targetTab?.right;
        // Signal effects run later: a response can settle after navigation but
        // before switchMap sees it. The directory state also guards A -> B -> A.
        if (
          targetPane?.rawFiles !== sourcePane.rawFiles ||
          targetPane.refreshTrigger() !== _trigger
        )
          return;
        const isCurrentPane = this.tabs()[this.activeTabIndex()]?.id === tabId;

        targetPane.isLoading.set(false);
        targetPane.rawFiles.set(files);
        targetPane.error.set(error);
        targetPane.loadedRemote = targetPane.remote;
        targetPane.loadedPath = targetPane.path;
        targetPane.loadedTrigger = _trigger;
        targetPane.loadedFields = fields;

        const pending = this.pendingPreviewFilePath();
        if (pending && isCurrentPane && !error) {
          const item = files.find(f => f.entry.Path === pending);
          if (item) {
            this.pendingPreviewFilePath.set(null);
            const actualRemoteName = item.meta.remote ?? targetPane.remote?.name;
            if (actualRemoteName) {
              const isLocal = item.meta.isLocal;
              const idx = files.findIndex(f => f.entry.Path === item.entry.Path);
              if (idx !== -1) {
                this.fileViewerSvc.open(
                  files.map(f => f.entry),
                  idx,
                  actualRemoteName,
                  isLocal
                );
              }
            }
          }
        }
      });
  }
}
