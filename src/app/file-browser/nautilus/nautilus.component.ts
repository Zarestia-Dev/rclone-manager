// Nautilus file manager – handles tabs, split-view, rich file operations.
import * as pathUtils from 'src/app/shared/utils/path.utils';
import { NavigationHistoryService } from '../../services/ui/navigation-history.service';
import {
  Component,
  computed,
  DestroyRef,
  effect,
  ElementRef,
  inject,
  OnInit,
  output,
  signal,
  linkedSignal,
  untracked,
  viewChild,
  ChangeDetectionStrategy,
} from '@angular/core';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import { toSignal, takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { fromEvent } from 'rxjs';
import { map, startWith } from 'rxjs/operators';

import { MatIconModule } from '@angular/material/icon';
import { MatSidenav, MatSidenavModule } from '@angular/material/sidenav';
import { AlertBannerComponent } from 'src/app/shared/components/alert-banner/alert-banner.component';
import { MatButtonModule } from '@angular/material/button';
import { MatDividerModule } from '@angular/material/divider';
import { MatDialog } from '@angular/material/dialog';
import { CdkMenuModule } from '@angular/cdk/menu';

import { NautilusService } from 'src/app/services/ui/nautilus.service';
import { UiStateService } from 'src/app/services/ui/state/ui-state.service';
import { ModalService } from 'src/app/services/ui/modal.service';
import { NotificationService } from 'src/app/services/ui/notification.service';
import { PathService } from 'src/app/services/infrastructure/platform/path.service';
import { RemoteFacadeService } from 'src/app/services/facade/remote-facade.service';
import { RemoteManagementService } from 'src/app/services/remote/remote-management.service';
import { isServerMode } from 'src/app/services/infrastructure/platform/api-client.service';
import {
  fileBrowserItemKey,
  captionLineCount,
  DEFAULT_LIST_COLUMNS,
  Entry,
  ExplorerRoot,
  FILE_COLUMN_LABELS,
  FILE_COLUMNS,
  FileBrowserItem,
  FileColumn,
  FilePickerConfig,
  DEFAULT_PICKER_OPTIONS,
  STANDARD_MODAL_SIZE,
} from '@app/types';
import { FormatFileSizePipe } from '@app/pipes';
import { deepEqual } from 'src/app/shared/utils';
import { NautilusKeyboardDirective } from '../../shared/directives/nautilus-keyboard.directive';

import { NautilusFileOperationsService } from 'src/app/services/ui/nautilus-file-operations.service';
import { NautilusDragDropService } from 'src/app/services/ui/nautilus-drag-drop.service';
import { NautilusSettingsService } from 'src/app/services/ui/nautilus-settings.service';
import { NautilusTabService, PaneViewModel } from 'src/app/services/ui/nautilus-tab.service';
import { NautilusActionsService } from 'src/app/services/ui/nautilus-actions.service';
import { NautilusSelectionService } from 'src/app/services/ui/nautilus-selection.service';
import { FileViewerService } from 'src/app/services/ui/file-viewer.service';

import { NautilusSidebarComponent } from './sidebar/nautilus-sidebar.component';
import { NautilusToolbarComponent } from './toolbar/nautilus-toolbar.component';
import { OperationsPanelComponent } from '../operations-panel/operations-panel.component';
import { NautilusTabsComponent } from './tabs/nautilus-tabs.component';
import { NautilusTabOverviewComponent, TabPreview } from './tabs/nautilus-tab-overview.component';
import {
  NautilusViewPaneComponent,
  SelectionModifiers,
} from './view-pane/nautilus-view-pane.component';
import { NautilusBottomBarComponent } from './bottom-bar/nautilus-bottom-bar.component';
import { NautilusCaptionsModalComponent } from './captions-modal/nautilus-captions-modal.component';
import {
  ItemOrderVisibilityModalComponent,
  ItemOrderVisibilityResult,
} from 'src/app/features/modals/item-order-visibility-modal/item-order-visibility-modal.component';
import { AndroidShareService } from 'src/app/services/ui/android-share.service';
import { BackendTranslationService } from 'src/app/services/i18n/backend-translation.service';
import { NautilusContextMenuComponent } from './context-menu/nautilus-context-menu.component';

let nextLeftPaneId = 0;

/** A tap on a phone while something is selected is a Ctrl+click. */
const TOGGLE_SELECTION: SelectionModifiers = { shiftKey: false, ctrlKey: true, metaKey: false };

/** One collator for every name sort: `localeCompare` with options builds a new one per comparison. */
const NAME_COLLATOR = new Intl.Collator(undefined, { numeric: true });

@Component({
  selector: 'app-nautilus',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    NautilusSidebarComponent,
    NautilusToolbarComponent,
    OperationsPanelComponent,
    NautilusTabsComponent,
    NautilusTabOverviewComponent,
    NautilusViewPaneComponent,
    NautilusBottomBarComponent,
    TranslatePipe,
    MatIconModule,
    MatSidenavModule,
    MatButtonModule,
    MatDividerModule,
    CdkMenuModule,
    NautilusContextMenuComponent,
    AlertBannerComponent,
  ],
  providers: [
    FormatFileSizePipe,
    NautilusFileOperationsService,
    NautilusDragDropService,
    NautilusSettingsService,
    NautilusTabService,
    NautilusActionsService,
    NautilusSelectionService,
  ],
  hostDirectives: [NautilusKeyboardDirective],
  templateUrl: './nautilus.component.html',
  styleUrl: './nautilus.component.scss',
})
export class NautilusComponent implements OnInit {
  // ── Services ─────────────────────────────────────────────────────────────────
  private readonly destroyRef = inject(DestroyRef);
  private readonly translate = inject(TranslateService);
  private readonly notificationService = inject(NotificationService);
  private readonly backendTranslation = inject(BackendTranslationService);
  private readonly pathService = inject(PathService);
  private readonly formatFileSizePipe = inject(FormatFileSizePipe);
  private readonly keyboard = inject(NautilusKeyboardDirective);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly dialog = inject(MatDialog);
  private readonly modalService = inject(ModalService);
  private readonly remoteMetadata = inject(RemoteManagementService);
  private readonly remoteFacade = inject(RemoteFacadeService);

  protected readonly nautilusService = inject(NautilusService);
  private readonly uiStateService = inject(UiStateService);
  protected readonly fileOps = inject(NautilusFileOperationsService);
  protected readonly dragDrop = inject(NautilusDragDropService);
  protected readonly settings = inject(NautilusSettingsService);
  protected readonly tabSvc = inject(NautilusTabService);
  protected readonly actions = inject(NautilusActionsService);
  protected readonly selectionSvc = inject(NautilusSelectionService);
  protected readonly fileViewerSvc = inject(FileViewerService);
  protected readonly androidShare = inject(AndroidShareService);

  /** Paths shared into the app from another Android app (empty on desktop). */
  protected readonly pendingSharedPaths = this.androidShare.pendingSharedPaths;

  // ── Outputs & ViewChild ──────────────────────────────────────────────────────
  readonly closeOverlay = output<FileBrowserItem[] | null>();
  readonly sidenav = viewChild(MatSidenav);
  readonly fileUploadInput = viewChild<ElementRef<HTMLInputElement>>('fileUploadInput');
  readonly folderUploadInput = viewChild<ElementRef<HTMLInputElement>>('folderUploadInput');
  readonly contextMenu = viewChild(NautilusContextMenuComponent);

  // ── Responsive layout ────────────────────────────────────────────────────────
  private readonly _windowWidth = toSignal(
    fromEvent(window, 'resize').pipe(
      map(() => window.innerWidth),
      startWith(window.innerWidth)
    ),
    { initialValue: window.innerWidth }
  );

  protected readonly isMobile = computed(() => this._windowWidth() < 680);
  protected readonly isSidenavOpen = linkedSignal(() => !this.isMobile());
  protected readonly sidenavMode = computed(() => (this.isMobile() ? 'over' : 'side'));

  // ── Picker state ─────────────────────────────────────────────────────────────
  private readonly filePickerState = this.nautilusService.filePickerState;

  protected readonly isPickerMode = computed(() => this.filePickerState().isOpen);
  protected readonly isPrimaryRoutedView = computed(() => {
    if (this.isPickerMode()) {
      return false;
    }
    return (
      this.nautilusService.isStandaloneWindow() ||
      this.uiStateService.activeWorkspace() === 'nautilus'
    );
  });
  protected readonly pickerOptions = computed(
    (): FilePickerConfig => this.filePickerState().options ?? DEFAULT_PICKER_OPTIONS
  );
  protected readonly isMultiSelect = computed(
    () => !this.isPickerMode() || !!this.pickerOptions().multi
  );
  /** On a phone, a selection turns taps into toggles until it is empty again. */
  protected readonly isSelecting = computed(
    () => this.isMobile() && this.isMultiSelect() && this.tabSvc.activeSelection().size > 0
  );
  protected readonly isConfirmDisabled = computed(() => {
    if (!this.isPickerMode()) return false;
    const opts = this.pickerOptions();
    const count = this.tabSvc.activeSelection().size;
    if (count === 0) {
      return opts.selection === 'files';
    }
    return count < (opts.minSelection ?? 0);
  });
  protected readonly title = computed(() => {
    const state = this.filePickerState();
    if (!state.isOpen) return 'nautilus.titles.files';
    const sel = state.options?.selection;
    if (sel === 'folders') return 'nautilus.titles.selectFolder';
    if (sel === 'files') return 'nautilus.titles.selectFile';
    return 'nautilus.titles.selectItems';
  });

  // ── UI state ─────────────────────────────────────────────────────────────────
  protected readonly isEditingPath = signal(false);
  protected readonly isSearchMode = signal(false);
  protected readonly isCurrentPathRegistered = signal(false);
  protected readonly searchFilter = signal('');
  private readonly initialLocationApplied = signal(false);
  protected readonly navigationHistory = inject(NavigationHistoryService);
  private releaseSearchHistory?: () => void;
  private releaseSelectionHistory?: () => void;
  private readonly navigationReady = signal(false);
  private readonly _langChange = toSignal(this.translate.onLangChange.pipe(startWith(null)));

  // ── Computed path / breadcrumbs ──────────────────────────────────────────────
  protected readonly pathSegments = computed(() =>
    pathUtils.getPathSegments(this.tabSvc.activePath())
  );

  protected readonly fullPathInput = computed(() => {
    if (this.tabSvc.activeStarredMode()) return '';
    return this.pathService.getFullDisplayPath(
      this.tabSvc.activeRemote(),
      this.tabSvc.activePath()
    );
  });

  protected readonly bottomBarOffset = computed(() =>
    this.isMobile() || this.isPickerMode() ? '64px' : '4px'
  );

  // ── Sidebar data (filtered for picker mode) ──────────────────────────────────
  protected readonly filteredBookmarks = computed(() => {
    const marks = this.nautilusService.bookmarks();
    if (!this.isPickerMode()) return marks;
    return marks.filter(b => this._isInPickerScope(b));
  });

  protected readonly localDrives = computed<ExplorerRoot[]>(() => {
    const drives = this.nautilusService.localDrives();
    if (this.isPickerMode() && this.pickerOptions().mode === 'remote') return [];
    return drives;
  });

  protected readonly cloudRemotes = computed<ExplorerRoot[]>(() => {
    let list = this.nautilusService.cloudRemotes();
    if (this.isPickerMode() && this.pickerOptions().mode === 'local') return [];
    const allowed = this.pickerOptions().allowedRemotes;
    if (this.isPickerMode() && allowed?.length) {
      list = list.filter(r => allowed.includes(r.name));
    }
    return list;
  });

  protected readonly allRemotesLookup = computed(() => [
    ...this.localDrives(),
    ...this.cloudRemotes(),
  ]);

  // ── Sort options ─────────────────────────────────────────────────────────────
  protected readonly sortOptions = [
    { key: 'name-asc', label: 'nautilus.sort.az' },
    { key: 'name-desc', label: 'nautilus.sort.za' },
    { key: 'modified-desc', label: 'nautilus.sort.lastModified' },
    { key: 'modified-asc', label: 'nautilus.sort.firstModified' },
    { key: 'size-desc', label: 'nautilus.sort.sizeLargest' },
    { key: 'size-asc', label: 'nautilus.sort.sizeSmallest' },
    { key: 'type-asc', label: 'nautilus.sort.typeAz' },
    { key: 'type-desc', label: 'nautilus.sort.typeZa' },
  ];

  // ── File lists (filtered + sorted) ──────────────────────────────────────────
  protected readonly files = computed(() => this._getPaneFiles(0));
  protected readonly filesRight = computed(() => this._getPaneFiles(1));

  // ── Tab overview (narrow screens) ────────────────────────────────────────────
  /** Closed again whenever the window changes between the narrow and the wide layout. */
  protected readonly isTabOverviewOpen = linkedSignal({
    source: this.isMobile,
    computation: () => false,
  });
  /** Each tab with the first entries of its folder, as the list would show them. */
  protected readonly tabPreviews = computed((): TabPreview[] =>
    this.tabSvc.tabs().map(tab => ({
      id: tab.id,
      title: tab.title,
      files: this._sortFiles(
        tab.left
          .rawFiles()
          .filter(item => this.settings.showHidden() || !item.entry.Name.startsWith('.'))
      ).slice(0, 5),
    }))
  );

  protected readonly visiblePanes = computed((): PaneViewModel[] => {
    const leftKey = this.tabSvc.starredMode()
      ? '__starred__'
      : `${this.tabSvc.nautilusRemote()?.name ?? ''}:${this.tabSvc.currentPath()}`;

    const left: PaneViewModel = {
      index: 0,
      directoryKey: leftKey,
      files: this.files(),
      selection: this.tabSvc.selectedItems(),
      loading: this.tabSvc.isLoading(),
      ...this.describeError(this.tabSvc.errorState()),
      starredMode: this.tabSvc.starredMode(),
    };
    if (!this.tabSvc.isSplitEnabled()) return [left];

    const rightKey = this.tabSvc.starredModeRight()
      ? '__starred__'
      : `${this.tabSvc.nautilusRemoteRight()?.name ?? ''}:${this.tabSvc.currentPathRight()}`;

    return [
      left,
      {
        index: 1,
        directoryKey: rightKey,
        files: this.filesRight(),
        selection: this.tabSvc.selectedItemsRight(),
        loading: this.tabSvc.isLoadingRight(),
        ...this.describeError(this.tabSvc.errorStateRight()),
        starredMode: this.tabSvc.starredModeRight(),
      },
    ];
  });

  /** The remote Tia can search through; the search here looks only in the open folder. */
  protected readonly searchableRemote = computed(() => {
    const remote = this.tabSvc.activeRemote();
    if (!remote || remote.isLocal || this.tabSvc.activeStarredMode() || this.isPickerMode()) {
      return null;
    }
    return remote.name;
  });

  /**
   * What is selected: `name` is the one selected item's name, which the summary may shorten,
   * and `detail` the rest, which always stays in view.
   */
  protected readonly selectionSummary = computed((): { name: string; detail: string } | null => {
    this._langChange(); // recompute on language change

    const selectedPaths = this.tabSvc.activeSelection();
    const count = selectedPaths.size;
    if (count === 0) return null;

    const allFiles = this.tabSvc.activePaneIndex() === 0 ? this.files() : this.filesRight();
    const selected = allFiles.filter(item => selectedPaths.has(fileBrowserItemKey(item)));

    if (count === 1) {
      const item = selected[0];
      if (!item) return null;
      const name = `"${item.entry.Name}"`;
      const sel = this.translate.instant('nautilus.selection.selected');
      if (item.entry.IsDir) return { name, detail: sel };
      return { name, detail: `${sel} (${this.formatFileSizePipe.transform(item.entry.Size)})` };
    }

    const parts: string[] = [];
    const folderItems = selected.filter(i => i.entry.IsDir);
    const fileItems = selected.filter(i => !i.entry.IsDir);

    if (folderItems.length) {
      parts.push(
        this.translate.instant('nautilus.selection.folders', { count: folderItems.length })
      );
    }
    if (fileItems.length) {
      const totalSize = fileItems.reduce((sum, i) => sum + i.entry.Size, 0);
      parts.push(
        this.translate.instant('nautilus.selection.items', {
          count: fileItems.length,
          size: this.formatFileSizePipe.transform(totalSize),
        })
      );
    }

    return { name: '', detail: parts.join(', ') };
  });

  // ---------------------------------------------------------------------------
  // Lifecycle
  // ---------------------------------------------------------------------------

  constructor() {
    this._setupEffects();
    this._registerKeyboard();
    this._registerDragDrop();

    this.uiStateService.registerMobileSidebar({
      view: 'nautilus',
      isOver: this.isMobile,
      isOpen: this.isSidenavOpen,
      close: () => this.isSidenavOpen.set(false),
    });

    this.tabSvc.onCloseOverlay = (): void => this.closeOverlay.emit(null);

    this.destroyRef.onDestroy(() => {
      this._splitDragCleanup?.();
      this.nautilusService.setWindowTitle('RClone Manager');
      if (!this.isPickerMode()) this.nautilusService.shownFolder.set(null);
      this.releaseSearchHistory?.();
      this.releaseSelectionHistory?.();
      this.uiStateService.unregisterMobileSidebar('nautilus');
    });
  }

  async ngOnInit(): Promise<void> {
    const primary = this.isPrimaryRoutedView();
    const requested =
      this.nautilusService.targetPath() || this.nautilusService.selectedNautilusRemote();
    const workspace = primary ? this.nautilusService.primaryWorkspace : null;
    if (workspace) {
      this.tabSvc.tabs.set(workspace.tabs);
      this.tabSvc.switchTab(workspace.activeTab);
      this.tabSvc.switchPane(workspace.activePane);
    } else {
      const applied = await this.tabSvc.setupInitialTab(this.localDrives(), this.cloudRemotes());
      if (this.destroyRef.destroyed) return;
      this.initialLocationApplied.set(applied);
    }
    const location = primary ? this.navigationHistory.current()?.nautilus : null;
    if (location && !requested) this.restorePrimaryLocation(location);
    this.navigationReady.set(true);
    void this.dragDrop.setupDesktopNativeDropListener();
  }

  // ---------------------------------------------------------------------------
  // Effects
  // ---------------------------------------------------------------------------

  private _setupEffects(): void {
    // Back ends the selection before it leaves the folder.
    effect(() => {
      const selecting = this.isSelecting();
      untracked(() => {
        if (selecting) {
          this.releaseSelectionHistory ??= this.navigationHistory.openLayer(
            () => this.selectionSvc.clearSelection(),
            { preserveNavigationOnClose: true }
          );
        } else {
          this.releaseSelectionHistory?.();
          this.releaseSelectionHistory = undefined;
        }
      });
    });

    // What a search, the hidden-files switch or a reload took out of view is no longer selected.
    effect(() => {
      for (const pane of this.visiblePanes()) {
        untracked(() => this.selectionSvc.keepListed(pane.index, pane.files));
      }
    });

    // Check SendTo registration status
    effect(onCleanup => {
      const remote = this.tabSvc.activeRemote();
      const path = this.tabSvc.activePath();
      let stale = false;
      onCleanup(() => (stale = true));

      if (remote && !remote.isLocal) {
        this.nautilusService
          .isSendToRegistered(remote.name, path)
          .then(registered => {
            if (!stale) this.isCurrentPathRegistered.set(registered);
          })
          .catch(err => {
            console.error('Failed to check SendTo registration:', err);
          });
      } else {
        this.isCurrentPathRegistered.set(false);
      }
    });

    effect(() => {
      if (this.isPickerMode()) return;
      const remote = this.tabSvc.activeRemote();
      const path = this.tabSvc.activePath();
      this.nautilusService.shownFolder.set(
        !remote
          ? null
          : remote.isLocal
            ? { localPath: this.pathService.getFullDisplayPath(remote, path) }
            : { remote: remote.name, path }
      );
    });

    // Fallback: apply initialLocation if remote data wasn't ready during setupInitialTab.
    effect(() => {
      const open = this.isPickerMode();
      const applied = this.initialLocationApplied();
      const cfg = this.pickerOptions();

      if (open && !applied && cfg.initialLocation) {
        if (!this.tabSvc.isDataReadyForConfig(cfg, this.localDrives(), this.cloudRemotes())) return;
        if (this.tabSvc.isLocationAllowedByConfig(cfg.initialLocation, cfg)) {
          this.navigateToPath(cfg.initialLocation);
          this.initialLocationApplied.set(true);
        }
      }

      if (!open && applied) this.initialLocationApplied.set(false);
    });

    // Handle remote selection triggered externally (e.g. from system tray).
    effect(() => {
      if (!this.navigationReady()) return;
      const selectedMap = this.nautilusService.selectedNautilusRemote();
      if (selectedMap) {
        const remote = this.nautilusService.lookupRemoteByName(selectedMap);
        if (!remote) return;
        untracked(() => {
          if (this.tabSvc.tabs().length > 0) {
            this.selectRemote(remote);
            this.nautilusService.selectedNautilusRemote.set(null);
          }
        });
      }
    });

    // Handle path navigation triggered externally (e.g. from debug menu).
    effect(() => {
      if (!this.navigationReady()) return;
      const targetPath = this.nautilusService.targetPath();
      if (targetPath) {
        untracked(() => {
          const parsed = pathUtils.parseLocation(
            targetPath,
            this.allRemotesLookup(),
            this.pathService.enginePathStyle()
          );
          if (parsed && this.tabSvc.tabs().length > 0) {
            this.tabSvc.navigate(parsed.remote, parsed.path);
            this.nautilusService.targetPath.set(null);
          }
        });
      }
    });
    effect(() => {
      if (!this.navigationReady() || !this.isPrimaryRoutedView()) return;
      const location = this.tabSvc.navigationSnapshot();
      const workspace = {
        tabs: this.tabSvc.tabs(),
        activeTab: this.tabSvc.activeTabIndex(),
        activePane: this.tabSvc.activePaneIndex(),
      };
      untracked(() => {
        this.nautilusService.primaryWorkspace = workspace;
        if (location) this.navigationHistory.updateNautilus(location, true);
      });
    });

    this.navigationHistory.restored$.pipe(takeUntilDestroyed(this.destroyRef)).subscribe(entry => {
      if (this.navigationReady() && this.isPrimaryRoutedView() && entry.nautilus) {
        this.restorePrimaryLocation(entry.nautilus);
      }
    });

    effect(() => {
      const isPicker = this.isPickerMode();
      const remote = this.tabSvc.activeRemote();
      const path = this.tabSvc.activePath();
      const starred = this.tabSvc.activeStarredMode();
      this._langChange();

      const appSuffix = 'RClone Browser';
      let segment: string;

      if (isPicker) {
        segment = this.translate.instant(this.title());
      } else if (starred) {
        segment = this.translate.instant('nautilus.titles.starred');
      } else if (remote) {
        const seg = pathUtils.getDisplaySegment(remote, path, remote.label || remote.name);
        segment = this.translate.instant(seg);
      } else {
        segment = this.translate.instant('nautilus.titles.files');
      }

      const activeFile = this.fileViewerSvc.activeFileName();
      if (activeFile) {
        segment = segment ? `${activeFile} - ${segment}` : activeFile;
      }

      this.nautilusService.setWindowTitle(segment ? `${segment} - ${appSuffix}` : appSuffix);
    });
  }

  // ---------------------------------------------------------------------------
  // Registration helpers (called from constructor)
  // ---------------------------------------------------------------------------

  private _registerKeyboard(): void {
    this.keyboard.register({
      goBack: () => this.handleGoBack(),
      goForward: () => this.handleGoForward(),
      navigateTo: item => this.navigateTo(item),
      getSelectedItems: () => this.selectionSvc.getSelectedItemsList(this.getActivePaneFiles()),
      setContextItem: item => this.setContextItem(item),
      selectAll: () => this.selectAll(),
      pasteItems: () => this.pasteItems(),
      toggleSearch: () => this.toggleSearchMode(),
      isEditingPath: this.isEditingPath,
      pathSegments: this.pathSegments,
      isPickerMode: this.isPickerMode,
      isSearchMode: this.isSearchMode,
      navigateToSegment: index => this.navigateToSegment(index),
      focusFiles: () => this.skipToFiles(),
    });
  }

  private _registerDragDrop(): void {
    this.dragDrop.register({
      getContext: () => ({
        activeRemote: this.tabSvc.activeRemote(),
        activePath: this.tabSvc.activePath(),
        panes: [
          { remote: this.tabSvc.nautilusRemote(), path: this.tabSvc.currentPath() },
          { remote: this.tabSvc.nautilusRemoteRight(), path: this.tabSvc.currentPathRight() },
        ],
        files: this.files(),
        filesRight: this.filesRight(),
        activePaneIndex: this.tabSvc.activePaneIndex(),
        pathSegments: this.pathSegments(),
        tabs: this.tabSvc.tabs().map(t => ({
          id: t.id,
          left: { remote: t.left.remote, path: t.left.path },
        })),
        allRemotesLookup: this.allRemotesLookup(),
        bookmarks: this.nautilusService.bookmarks(),
      }),
      navigateTo: item => this.navigateTo(item),
      navigateToSegment: index => this.navigateToSegment(index),
      updatePath: path => this.updatePath(path),
      switchTab: index => this.tabSvc.switchTab(index),
      switchPane: index => this.tabSvc.switchPane(index),
      selectStarred: () => this.selectStarred(),
      selectRemote: remote => this.selectRemote(remote),
      openBookmark: bm => this.openBookmark(bm),
      toggleStar: item => this.nautilusService.toggleItem('starred', item),
      isStarred: item => this.isStarred(item),
      toggleBookmark: item => this.nautilusService.toggleItem('bookmarks', item),
      refresh: (remote, path) => {
        if (remote) {
          this.tabSvc.refreshPath(remote, path ?? this.tabSvc.activePath());
        } else {
          this.tabSvc.refresh(this.tabSvc.activePaneIndex());
        }
      },
    });
  }

  // ---------------------------------------------------------------------------
  // Navigation
  // ---------------------------------------------------------------------------

  selectRemote(remote: ExplorerRoot | null): void {
    if (!remote) return;
    this.tabSvc.openFolder(remote, '');
  }

  updatePath(newPath: string): void {
    this.tabSvc.openFolder(this.tabSvc.activeRemote(), newPath);
  }

  navigateToSegment(index: number): void {
    if (index < 0) {
      this.updatePath('');
      return;
    }
    const seg = this.pathSegments()[index];
    if (seg) this.updatePath(seg.path);
  }

  navigateToPath(rawInput: string): void {
    this.isEditingPath.set(false);

    const parsed = pathUtils.parseLocation(
      rawInput,
      this.allRemotesLookup(),
      this.pathService.enginePathStyle()
    );
    if (parsed) {
      this.tabSvc.navigate(parsed.remote, parsed.path);
      return;
    }

    const normalized = pathUtils.normalizePath(rawInput);
    const currentPath = this.tabSvc.activePath();
    this.tabSvc.navigate(
      this.tabSvc.activeRemote(),
      currentPath ? `${currentPath}/${normalized}` : normalized
    );
  }

  protected async onPopOutToWindow(): Promise<void> {
    const remote = this.tabSvc.activeRemote()?.name ?? null;
    const path = this.tabSvc.activePath() ?? null;
    if (await this.nautilusService.openStandaloneWindow(remote, path)) {
      this.closeOverlay.emit(null);
    }
  }

  protected navigateTo(item: FileBrowserItem, isNewTab = false): void {
    const idx = this.tabSvc.activeTabIndex();
    const tab = this.tabSvc.tabs()[idx];
    if (!tab) return;
    const pane = this.tabSvc.activePaneIndex() === 0 ? tab.left : tab.right;
    if (!pane) return;

    if (item.entry.IsDir) {
      // Starred panes have no root; each saved item carries its own location.
      const remote = pane.remote ?? this.nautilusService.lookupRemoteByName(item.meta.remote);
      if (!remote) {
        this.notificationService.showError(
          this.translate.instant('nautilus.errors.bookmarkRemoteNotFound', {
            remote: item.meta.remote,
          })
        );
        return;
      }
      if (!isNewTab) {
        this.tabSvc.openFolder(remote, item.entry.Path);
      } else {
        this.tabSvc.createTab(remote, item.entry.Path);
      }
    } else {
      if (this.isPickerMode()) {
        if (this.pickerOptions().multi) {
          return;
        }
        const pIdx = this.tabSvc.activePaneIndex();
        this.tabSvc.syncSelection(new Set([fileBrowserItemKey(item)]), pIdx);
        this.confirmSelection();
        return;
      }
      const files = this.getActivePaneFiles();
      this.actions.openFilePreview(item, files);
    }
  }

  openBookmark(bookmark: FileBrowserItem): void {
    const remoteDetails = this.nautilusService.lookupRemoteByName(bookmark.meta.remote);
    if (!remoteDetails) {
      this.notificationService.showError(
        this.translate.instant('nautilus.errors.bookmarkRemoteNotFound', {
          remote: bookmark.meta.remote,
        })
      );
      return;
    }
    this.selectRemote(remoteDetails);
    this.updatePath(bookmark.entry.Path);
  }

  selectStarred(): void {
    if (this.tabSvc.activeStarredMode()) return;
    this.tabSvc.openFolder(null, '');
  }

  // ---------------------------------------------------------------------------
  // Split divider
  // ---------------------------------------------------------------------------

  private _splitDragCleanup?: () => void;

  protected readonly leftPaneId = `nautilus-left-pane-${++nextLeftPaneId}`;

  /**
   * Moves focus to the active pane's files: the item in its tab order, or the
   * pane itself when it has none (an empty folder, or still loading).
   */
  protected skipToFiles(): void {
    const host = this.host.nativeElement;
    const pane =
      host.querySelector<HTMLElement>(
        `.nautilus-content [data-pane-index="${this.tabSvc.activePaneIndex()}"]`
      ) ?? host.querySelector<HTMLElement>('.nautilus-content [data-pane-index]');
    const target =
      pane?.querySelector<HTMLElement>('[data-item-key][tabindex="0"]') ??
      pane?.querySelector<HTMLElement>('.nautilus-grid, .nautilus-list-container');
    target?.focus();
  }

  /** The left pane's share of the split, in whole percent, for the divider's `aria-valuenow`. */
  readonly splitDividerValue = computed(() => Math.round(this.tabSvc.splitDividerPos()));

  /**
   * The keyboard side of the divider (the APG window splitter): Left and Right move it by 5%,
   * Home and End to its limits. Each step is saved, as a finished drag is.
   */
  onSplitDividerKey(event: KeyboardEvent): void {
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    const current = this.tabSvc.splitDividerPos();
    const next =
      event.key === 'ArrowLeft'
        ? current - 5
        : event.key === 'ArrowRight'
          ? current + 5
          : event.key === 'Home'
            ? 20
            : event.key === 'End'
              ? 80
              : null;
    if (next === null) return;
    event.preventDefault();
    this.setSplitDividerPosition(next);
  }

  protected setSplitDividerPosition(next: number): void {
    const pos = Math.max(20, Math.min(80, next));
    if (pos === this.tabSvc.splitDividerPos()) return;
    this.tabSvc.splitDividerPos.set(pos);
    this.settings.saveSplitDividerPos(pos);
  }

  onSplitDividerDrag(event: PointerEvent): void {
    if (event.button !== 0) return;
    const container = (event.currentTarget as HTMLElement).parentElement;
    if (!container) return;
    this._splitDragCleanup?.();
    event.preventDefault();
    const previousCursor = document.body.style.cursor;
    let moved = false;
    const onMove = (e: PointerEvent): void => {
      if (e.pointerId !== event.pointerId) return;
      if (!moved && Math.abs(e.clientX - event.clientX) < 8) return;
      const rect = container.getBoundingClientRect();
      if (rect.width === 0) return;
      moved = true;
      const pos = ((e.clientX - rect.left) / rect.width) * 100;
      this.tabSvc.splitDividerPos.set(Math.max(20, Math.min(80, pos)));
    };
    const cleanup = (): void => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onCancel);
      window.removeEventListener('blur', cleanup);
      document.body.style.cursor = previousCursor;
      this._splitDragCleanup = undefined;
    };
    const onUp = (e: PointerEvent): void => {
      if (e.pointerId !== event.pointerId) return;
      onMove(e);
      cleanup();
      if (moved) this.settings.saveSplitDividerPos(this.tabSvc.splitDividerPos());
    };
    const onCancel = (e: PointerEvent): void => {
      if (e.pointerId === event.pointerId) cleanup();
    };
    this._splitDragCleanup = cleanup;
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onCancel);
    window.addEventListener('blur', cleanup);
    document.body.style.cursor = 'col-resize';
  }

  // ---------------------------------------------------------------------------
  // Selection
  // ---------------------------------------------------------------------------

  getActivePaneFiles(paneIndex?: 0 | 1): FileBrowserItem[] {
    const idx = paneIndex ?? this.tabSvc.activePaneIndex();
    return idx === 0 ? this.files() : this.filesRight();
  }

  onItemClick(item: FileBrowserItem, event: Event, index: number, paneIndex: 0 | 1): void {
    const files = this.getActivePaneFiles(paneIndex);
    // While a selection is open a tap toggles, except on a folder of a picker that cannot pick
    // folders: it can't be selected, so the tap opens it.
    const folderIsNotPickable =
      this.isPickerMode() && item.entry.IsDir && this.pickerOptions().selection === 'files';
    const toggling = this.isSelecting() && !folderIsNotPickable;
    const modifiers = toggling ? TOGGLE_SELECTION : (event as MouseEvent);

    // On mobile, a tap outside a selection navigates/opens immediately.
    const opens =
      this.isMobile() &&
      !modifiers.ctrlKey &&
      !modifiers.shiftKey &&
      (item.entry.IsDir || !this.isPickerMode() || !this.pickerOptions().multi);

    // A tap that opens an item while browsing does not select it: on a phone any selection is the
    // selection mode, which would still be on, with the file marked, when its viewer closes.
    if (opens && !this.isPickerMode()) {
      if (this.tabSvc.activePaneIndex() !== paneIndex) this.tabSvc.switchPane(paneIndex);
    } else {
      this.selectionSvc.handleItemClick(item, modifiers, index, paneIndex, files);
    }

    if (opens) this.navigateTo(item);
  }

  /**
   * A click beside the items ends the selection. Not while the phone's selection bar is up: a
   * tap there is easily an accident, and the bar's close button and Back end the selection.
   */
  protected onBackgroundTap(paneIndex: 0 | 1): void {
    if (this.isSelecting()) return;
    this.selectionSvc.clearSelection(paneIndex);
  }

  onItemKeydown(item: FileBrowserItem, event: KeyboardEvent, paneIndex: 0 | 1): void {
    this.tabSvc.switchPane(paneIndex);
    this.keyboard.activateItem(event, item);
  }

  /** Selection made from the keyboard (arrow keys or Space); never opens the item. */
  onItemSelect(
    item: FileBrowserItem,
    modifiers: SelectionModifiers,
    index: number,
    paneIndex: 0 | 1
  ): void {
    const files = this.getActivePaneFiles(paneIndex);
    this.selectionSvc.handleItemClick(item, modifiers, index, paneIndex, files);
  }

  setContextItem(item: FileBrowserItem | null, paneIndex?: 0 | 1): void {
    this.contextMenu()?.reset();
    this.actions.contextMenuItem.set(item);
    const pIdx = paneIndex ?? this.tabSvc.activePaneIndex();
    const files = this.getActivePaneFiles(pIdx);
    this.selectionSvc.handleContextItem(item, pIdx, files);
  }

  protected onUpdateSelection(selection: Set<string>, paneIndex: 0 | 1): void {
    this.selectionSvc.updateSelection(selection, paneIndex, this.getActivePaneFiles(paneIndex));
  }

  selectAll(): void {
    const files = this.getActivePaneFiles();
    this.selectionSvc.selectAll(this.tabSvc.activePaneIndex(), files);
  }

  /** The selection bar's Copy and Cut: the clipboard holds the items, so the selection ends. */
  protected copyOrCutSelected(mode: 'copy' | 'cut'): void {
    const items = this.selectionSvc.getSelectedItemsList(this.getActivePaneFiles());
    if (mode === 'copy') this.fileOps.copyItems(items);
    else this.fileOps.cutItems(items);
    this.selectionSvc.clearSelection();
  }

  /** The selection bar's More menu is the item menu, for the first selected item. */
  protected openSelectionMenu(): void {
    const [first] = this.selectionSvc.getSelectedItemsList(this.getActivePaneFiles());
    this.setContextItem(first ?? null);
  }

  isItemSelectable = (item: Entry): boolean => this.selectionSvc.isItemSelectable(item);

  // ---------------------------------------------------------------------------
  // Clipboard & file ops
  // ---------------------------------------------------------------------------

  protected async pasteItems(targetFolder?: FileBrowserItem): Promise<void> {
    const contextItem = this.actions.contextMenuItem();
    const target = targetFolder ?? (contextItem?.entry?.IsDir ? contextItem : undefined);
    const dstPath = target?.entry.Path ?? this.tabSvc.activePath();
    const remote = target
      ? this.nautilusService.lookupRemoteByName(target.meta.remote)
      : this.tabSvc.activeRemote();
    if (!remote) return;
    await this.fileOps.pasteItems(remote, dstPath, this.allRemotesLookup());
    this.tabSvc.refreshPath(remote.name, dstPath);
  }

  // ── Stars & bookmarks ────────────────────────────────────────────────────────
  isStarred(item: FileBrowserItem): boolean {
    const remote = item.meta.remote || this.tabSvc.nautilusRemote()?.name;
    if (!remote) return false;
    return this.nautilusService.isSaved('starred', remote, item.entry.Path);
  }

  // ── Misc ─────────────────────────────────────────────────────────────────────
  private restorePrimaryLocation(
    location: NonNullable<ReturnType<NautilusTabService['navigationSnapshot']>>
  ): void {
    this.tabSvc.restoreNavigation(location);
    const restored = this.tabSvc.navigationSnapshot();
    if (restored && !deepEqual(restored, location)) {
      this.navigationHistory.replaceNautilus(restored);
    }
  }

  handleGoBack(): void {
    if (this.isSearchMode()) {
      this.closeSearchMode();
    } else if (this.isPrimaryRoutedView()) {
      if (this.navigationHistory.canGoBackInView()) this.navigationHistory.back();
    } else if (this.tabSvc.canGoBack()) {
      this.tabSvc.goBack();
    }
  }

  handleGoForward(): void {
    if (this.isPrimaryRoutedView()) this.navigationHistory.forward();
    else this.tabSvc.goForward();
  }

  toggleSearchMode(): void {
    if (this.isSearchMode()) {
      this.closeSearchMode();
      return;
    }
    this.isSearchMode.set(true);
    this.releaseSearchHistory = this.navigationHistory.openLayer(() => this.closeSearchMode());
  }

  protected closeSearchMode(): void {
    this.releaseSearchHistory?.();
    this.releaseSearchHistory = undefined;
    this.isSearchMode.set(false);
    this.searchFilter.set('');
  }

  private describeError(error: string | null): Pick<PaneViewModel, 'error' | 'signInRemote'> {
    return {
      error: error && this.backendTranslation.translateBackendMessage(error),
      signInRemote: this.remoteFacade.remoteToSignIn(error),
    };
  }

  protected async signInAgain(remote: string, pane: 0 | 1): Promise<void> {
    await this.remoteFacade.signInAgain(remote);
    this.tabSvc.refresh(pane);
  }

  /** Tia looks for the same words in the whole remote. The folder shows all its files again. */
  protected searchRemote(remote: string): void {
    const query = this.searchFilter().trim();
    this.closeSearchMode();
    this.modalService.openTia({ remote, query });
  }

  onSidebarSidenavAction(action: 'close' | 'toggle'): void {
    const sidenav = this.sidenav();
    if (!sidenav) return;
    if (action === 'close') sidenav.close();
    else sidenav.toggle();
  }

  // ---------------------------------------------------------------------------
  // Upload
  // ---------------------------------------------------------------------------

  /**
   * Triggered by toolbar "Upload Files" button.
   * Desktop: opens native file picker (Tauri IPC path).
   * Web:     triggers the hidden <input type="file"> (HTTP streaming path).
   */
  uploadFiles(): Promise<void> {
    return this.uploadFromDevice(this.fileUploadInput(), (remote, destination) =>
      this.fileOps.uploadExternalFiles(remote, destination)
    );
  }

  /**
   * Triggered by toolbar "Upload Folder" button.
   * Desktop: opens native folder picker (Tauri IPC path).
   * Web:     triggers the hidden <input webkitdirectory> (HTTP streaming path).
   */
  uploadFolder(): Promise<void> {
    return this.uploadFromDevice(this.folderUploadInput(), (remote, destination) =>
      this.fileOps.uploadExternalFolder(remote, destination)
    );
  }

  /** In the app `pick` opens the native dialog; in a browser the hidden `input` does. */
  private async uploadFromDevice(
    input: ElementRef<HTMLInputElement> | undefined,
    pick: (remote: ExplorerRoot, destination: string) => Promise<unknown>
  ): Promise<void> {
    if (isServerMode()) {
      input?.nativeElement.click();
      return;
    }
    const remote = this.tabSvc.activeRemote();
    if (!remote) return;
    const destination = this.tabSvc.activePath();
    await pick(remote, destination);
    this.tabSvc.refreshPath(remote.name, destination);
  }

  /**
   * Triggered when the user taps "Upload here" in the Android share banner.
   * Uses the paths stored in AndroidShareService and uploads them to the
   * current remote/folder.
   */
  async uploadSharedFiles(): Promise<void> {
    const remote = this.tabSvc.activeRemote();
    if (!remote) {
      this.notificationService.showError(
        this.translate.instant('nautilus.errors.noRemoteSelected')
      );
      return;
    }
    const destination = this.tabSvc.activePath();
    const success = await this.androidShare.uploadPending(paths =>
      this.fileOps.uploadLocalPaths(remote, destination, paths)
    );
    if (success) this.tabSvc.refreshPath(remote.name, destination);
  }

  /** Cancel the pending Android share without uploading. */
  cancelSharedFiles(): void {
    this.androidShare.cancelPendingShare();
  }

  /** Handler for the hidden file and folder inputs — server mode only. */
  protected async onWebUpload(event: Event): Promise<void> {
    const input = event.target as HTMLInputElement;
    if (!input.files || input.files.length === 0) return;
    const remote = this.tabSvc.activeRemote();
    if (remote) {
      const destination = this.tabSvc.activePath();
      await this.fileOps.uploadWebFiles(remote, destination, input.files);
      this.tabSvc.refreshPath(remote.name, destination);
    }
    input.value = '';
  }

  // ---------------------------------------------------------------------------
  // Picker confirmation
  // ---------------------------------------------------------------------------

  confirmSelection(): void {
    const files = this.getActivePaneFiles();
    let items = this.selectionSvc.getSelectedItemsList(files);
    const remote = this.tabSvc.activeRemote();
    const currentPath = this.tabSvc.activePath();

    if (this.isPickerMode()) {
      const opts = this.pickerOptions();
      // If picking files and user selected a single folder, opening it navigates into the folder
      if (opts.selection === 'files' && items.length === 1 && items[0].entry.IsDir) {
        this.navigateTo(items[0]);
        return;
      }
      // If picking files, filter out folders from confirmed selection
      if (opts.selection === 'files') {
        items = items.filter(i => !i.entry.IsDir);
      }
    }

    // Allow confirming the current folder when no individual item is selected.
    if (
      items.length === 0 &&
      (this.pickerOptions().selection === 'folders' || this.pickerOptions().selection === 'both') &&
      remote
    ) {
      const name = pathUtils.extractName(currentPath, remote.name);
      items = [
        {
          entry: {
            Name: name,
            Path: currentPath,
            IsDir: true,
            Size: -1,
            ModTime: new Date().toISOString(),
            ID: '',
            MimeType: 'inode/directory',
          },
          meta: { remote: remote.name, isLocal: remote.isLocal, remoteType: remote.type },
        },
      ];
    }

    const minSel = this.pickerOptions().minSelection ?? 0;
    if (this.isPickerMode() && items.length < minSel) {
      this.notificationService.showError(
        this.translate.instant('nautilus.errors.minSelection', { count: minSel })
      );
      return;
    }

    this.closeOverlay.emit(items);
  }

  // ---------------------------------------------------------------------------
  // Private helpers
  // ---------------------------------------------------------------------------

  /** Whether a picker's `mode` and `allowedRemotes` let the item's remote show. */
  private _isInPickerScope(item: FileBrowserItem): boolean {
    const cfg = this.pickerOptions();
    if (cfg.mode === 'local' && !item.meta.isLocal) return false;
    if (cfg.mode === 'remote' && item.meta.isLocal) return false;
    if (cfg.allowedRemotes?.length && !item.meta.isLocal) {
      return cfg.allowedRemotes.includes(
        this.pathService.normalizeRemoteName(item.meta.remote ?? '')
      );
    }
    return true;
  }

  private _getPaneFiles(paneIndex: number): FileBrowserItem[] {
    const isStarred = paneIndex === 0 ? this.tabSvc.starredMode() : this.tabSvc.starredModeRight();
    const rawFiles = paneIndex === 0 ? this.tabSvc.rawFiles() : this.tabSvc.rawFilesRight();
    const cfg = this.pickerOptions();
    const isPicker = this.isPickerMode();

    let files: FileBrowserItem[];

    if (isStarred) {
      files = this.nautilusService.starredItems();
      if (isPicker) files = files.filter(i => this._isInPickerScope(i));
    } else {
      files = rawFiles;
    }

    // Files pickers still list folders, to navigate; the selection service makes them unselectable.
    if (isPicker && cfg.selection === 'folders') {
      files = files.filter(f => f.entry.IsDir);
    }

    if (!this.settings.showHidden() && !isStarred) {
      files = files.filter(f => !f.entry.Name.startsWith('.'));
    }

    const search = this.searchFilter().toLowerCase().trim();
    if (search) {
      files = files.filter(f => f.entry.Name.toLowerCase().includes(search));
    }

    return this._sortFiles(files);
  }

  private _sortFiles(files: FileBrowserItem[]): FileBrowserItem[] {
    const sort = this.settings.sortColumn();
    const multiplier = this.settings.sortAscending() ? 1 : -1;
    const times = new Map<string, number>();
    if (sort === 'modified') {
      for (const item of files) {
        times.set(fileBrowserItemKey(item), Date.parse(item.entry.ModTime) || 0);
      }
    }

    // Folders come first and hidden items last, whatever the column.
    return [...files].sort((a, b) => {
      if (a.entry.IsDir !== b.entry.IsDir) return a.entry.IsDir ? -1 : 1;
      const aHidden = a.entry.Name.startsWith('.');
      const bHidden = b.entry.Name.startsWith('.');
      if (aHidden !== bHidden) return aHidden ? 1 : -1;

      switch (sort) {
        case 'name':
          return NAME_COLLATOR.compare(a.entry.Name, b.entry.Name) * multiplier;
        case 'size':
          return (a.entry.Size - b.entry.Size) * multiplier;
        case 'type':
          return NAME_COLLATOR.compare(a.entry.MimeType ?? '', b.entry.MimeType ?? '') * multiplier;
        case 'modified':
          return (
            ((times.get(fileBrowserItemKey(a)) ?? 0) - (times.get(fileBrowserItemKey(b)) ?? 0)) *
            multiplier
          );
        default:
          return 0;
      }
    });
  }

  // ── Columns, captions and the cost of showing them ───────────────────────────

  protected openColumnsDialog(): void {
    const chosen = this.settings.listColumns();
    const item = (id: FileColumn): { id: string; label: string; isVisible: boolean } => ({
      id,
      label: FILE_COLUMN_LABELS[id],
      isVisible: chosen.includes(id),
    });
    const order = [...chosen, ...FILE_COLUMNS.filter(id => !chosen.includes(id))];
    this.dialog
      .open(ItemOrderVisibilityModalComponent, {
        ...STANDARD_MODAL_SIZE,
        disableClose: true,
        data: {
          title: 'nautilus.columns.visibleColumns',
          description: 'nautilus.columns.visibleColumnsDescription',
          mode: 'visibility',
          iconHeader: 'tune',
          items: order.map(item),
          defaultItems: FILE_COLUMNS.map(id => ({
            ...item(id),
            isVisible: DEFAULT_LIST_COLUMNS.includes(id),
          })),
        },
        panelClass: 'mobile-sheet-dialog',
      })
      .afterClosed()
      .subscribe((result: ItemOrderVisibilityResult | undefined) => {
        if (result) this.settings.setListColumns(result.orderedVisibleIds as FileColumn[]);
      });
  }

  protected openCaptionsDialog(): void {
    this.dialog
      .open(NautilusCaptionsModalComponent, {
        ...STANDARD_MODAL_SIZE,
        height: 'auto',
        disableClose: true,
        data: {
          captions: this.settings.gridCaptions(),
          lines: captionLineCount(this.settings.iconSize()),
        },
        panelClass: 'mobile-sheet-dialog',
      })
      .afterClosed()
      .subscribe((captions: FileColumn[] | undefined) => {
        if (captions) this.settings.setGridCaptions(captions);
      });
  }

  private readonly slowListingDismissed = signal<ReadonlySet<string>>(new Set());

  /**
   * On storage that reads a file's modification time or type with a request of its own, a
   * column or caption that shows one makes every listing take a request per file. The shown
   * costly columns, or none when the storage is not slow, the user closed the notice for it, or
   * nothing costly is shown.
   */
  protected readonly slowListingColumns = computed((): FileColumn[] => {
    const remote = this.tabSvc.activeRemote();
    if (!remote || remote.isLocal || this.tabSvc.starredMode()) return [];
    if (this.slowListingDismissed().has(remote.name)) return [];
    if (!this.remoteMetadata.hasFeature(remote.name, 'SlowModTime')) return [];
    return this.settings
      .shownColumns()
      .filter(column => column === 'modified' || column === 'type');
  });

  protected hideSlowColumns(): void {
    const costly = this.slowListingColumns();
    if (this.settings.layout() === 'list') {
      this.settings.setListColumns(this.settings.listColumns().filter(c => !costly.includes(c)));
    } else {
      this.settings.setGridCaptions(this.settings.gridCaptions().filter(c => !costly.includes(c)));
    }
  }

  protected dismissSlowListing(): void {
    const remote = this.tabSvc.activeRemote();
    if (remote) this.slowListingDismissed.update(names => new Set(names).add(remote.name));
  }

  protected async toggleSendToRegistration(): Promise<void> {
    const remote = this.tabSvc.activeRemote();
    const path = this.tabSvc.activePath();
    if (!remote || remote.isLocal) return;

    const registered = this.isCurrentPathRegistered();

    try {
      if (registered) {
        await this.nautilusService.unregisterSendTo(remote.name, path);
      } else {
        await this.nautilusService.registerSendTo(remote.name, path);
      }
      this.isCurrentPathRegistered.set(!registered);

      const msgKey = registered
        ? 'nautilus.notifications.sendToRemoved'
        : 'nautilus.notifications.sendToAdded';
      this.notificationService.showSuccess(
        this.translate.instant(msgKey, { remote: remote.name, path: path || '/' })
      );
    } catch (e) {
      this.notificationService.showError(
        this.translate.instant('nautilus.errors.sendToFailed', {
          error: this.backendTranslation.translateBackendMessage(e),
        })
      );
    }
  }
}
