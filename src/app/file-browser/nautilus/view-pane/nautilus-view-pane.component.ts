import {
  Component,
  input,
  output,
  inject,
  TemplateRef,
  computed,
  signal,
  viewChild,
  ElementRef,
  OnDestroy,
  ChangeDetectionStrategy,
  effect,
  afterRenderEffect,
  afterNextRender,
  Injector,
  untracked,
} from '@angular/core';
import { NgTemplateOutlet } from '@angular/common';
import { MatIconModule } from '@angular/material/icon';
import { MatButtonModule } from '@angular/material/button';
import { CdkMenuModule } from '@angular/cdk/menu';
import { MatTableModule } from '@angular/material/table';
import { TranslatePipe } from '@ngx-translate/core';
import { FormatFileSizePipe, FormatRelativeDatePipe } from '@app/pipes';
import { IconService } from 'src/app/services/ui/icon.service';
import { AppSettingsService } from 'src/app/services/settings/app-settings.service';
import { MascotComponent } from 'src/app/shared/components/mascot/mascot.component';
import { NautilusService } from 'src/app/services/ui/nautilus.service';
import { NautilusDragDropService } from 'src/app/services/ui/nautilus-drag-drop.service';
import {
  DEFAULT_LIST_COLUMNS,
  Entry,
  FILE_COLUMN_LABELS,
  FILE_COLUMNS,
  FileBrowserItem,
  captionLineCount,
  FileColumn,
  fileBrowserItemKey,
} from '@app/types';
import { PathService } from 'src/app/services/infrastructure/platform/path.service';
import { getShareInfo } from 'src/app/shared/utils';
import { getDirname } from 'src/app/shared/utils/path.utils';

export type SelectionModifiers = Pick<MouseEvent, 'shiftKey' | 'ctrlKey' | 'metaKey'>;

import { PillDirective } from '../../../shared/directives/pill.directive';
@Component({
  selector: 'app-nautilus-view-pane',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    NgTemplateOutlet,
    MatIconModule,
    MatButtonModule,
    CdkMenuModule,
    MatTableModule,
    TranslatePipe,
    FormatFileSizePipe,
    FormatRelativeDatePipe,
    PillDirective,
    MascotComponent,
  ],
  templateUrl: './nautilus-view-pane.component.html',
  styleUrl: './nautilus-view-pane.component.scss',
})
export class NautilusViewPaneComponent implements OnDestroy {
  readonly container = viewChild<ElementRef<HTMLElement>>('container');

  private readonly nautilusService = inject(NautilusService);
  private readonly injector = inject(Injector);
  protected readonly dragDrop = inject(NautilusDragDropService);
  protected readonly iconService = inject(IconService);
  private readonly pathService = inject(PathService);
  protected readonly mascotShown = inject(AppSettingsService).isMascotShown;
  protected readonly getShareInfo = getShareInfo;

  // --- Inputs ---
  public readonly files = input.required<FileBrowserItem[]>();
  public readonly selection = input.required<Set<string>>();
  public readonly paneIndex = input.required<0 | 1>();
  public readonly isSplitEnabled = input.required<boolean>();
  public readonly loading = input.required<boolean>();
  public readonly error = input<string | null>(null);
  /** The remote to sign in to again, when that is what the error asks for. */
  public readonly signInRemote = input<string | null>(null);
  /** The files are what a search in the folder left over. */
  public readonly filtered = input<boolean>(false);
  /** The remote to search as a whole when the folder has no match. */
  public readonly searchableRemote = input<string | null>(null);

  public readonly layout = input.required<'grid' | 'list'>();
  public readonly iconSize = input.required<number>();
  public readonly listRowHeight = input.required<number>();
  /** The columns after the name in the list layout, left to right. */
  public readonly columns = input<readonly FileColumn[]>(DEFAULT_LIST_COLUMNS);
  /** The lines under a name in the grid layout, top to bottom, for the icon size to fit. */
  public readonly captions = input<readonly FileColumn[]>([]);
  public readonly isDragging = input.required<boolean>();
  public readonly hoveredFolder = input<FileBrowserItem | null>(null);
  public readonly hoveredFolderPaneIndex = input<number | null>(null);
  public readonly cutItemPaths = input.required<Set<string>>();
  public readonly starredMode = input.required<boolean>();
  public readonly sortKey = input.required<string>();
  public readonly sortDirection = input.required<'asc' | 'desc'>();
  public readonly activePaneIndex = input.required<0 | 1>();
  public readonly isItemSelectable = input.required<(entry: Entry) => boolean>();
  public readonly fileMenu = input<TemplateRef<unknown> | null | undefined>(undefined);
  public readonly isMultiSelectEnabled = input<boolean>(true);
  public readonly isMobile = input<boolean>(false);
  /** Touch selection mode: every item shows whether it is selected. */
  public readonly selectionMode = input<boolean>(false);
  public readonly directoryKey = input<string>('');

  // --- Outputs ---
  public readonly switchPane = output<0 | 1>();
  public readonly clearSelection = output<0 | 1>();
  public readonly setContextItem = output<FileBrowserItem | null>();
  public readonly dropToCurrentDirectory = output<{ event: DragEvent; paneIndex: 0 | 1 }>();
  public readonly itemClick = output<{ item: FileBrowserItem; event: Event; index: number }>();
  public readonly itemKeydown = output<{ item: FileBrowserItem; event: KeyboardEvent }>();
  /** Selection from the keyboard: Space, or an arrow key that moves the selection with focus. */
  public readonly itemSelect = output<{
    item: FileBrowserItem;
    index: number;
    modifiers: SelectionModifiers;
  }>();
  public readonly navigateTo = output<FileBrowserItem>();
  public readonly toggleStar = output<FileBrowserItem>();
  public readonly toggleSort = output<string>();
  public readonly refresh = output<void>();
  public readonly searchRemote = output<string>();
  public readonly signIn = output<string>();
  public readonly cancelLoad = output<0 | 1>();
  public readonly updateSelection = output<Set<string>>();

  // --- State ---
  protected readonly lassoActive = signal(false);
  protected readonly lassoRect = signal({ left: 0, top: 0, width: 0, height: 0 });
  private _lassoStart = { x: 0, y: 0 };
  private _isLassoing = false;
  private _lassoJustFinished = false;
  private _lastMoveEvent?: MouseEvent;
  private _autoScrollRafId: number | null = null;
  private _lassoRafId: number | null = null;
  private _removeLassoListeners?: () => void;

  private readonly _renderLimit = signal(200);
  private static readonly GRID_RENDER_BATCH = 200;
  private _lastResetKey = '';

  // --- Computeds ---
  protected readonly gridColumns = computed(() => `repeat(auto-fill, ${this.iconSize() + 40}px)`);
  protected readonly displayedColumns = computed((): string[] => [
    'name',
    ...this.columns(),
    ...(this.starredMode() ? ['star'] : []),
  ]);

  protected readonly captionLines = computed((): FileColumn[] =>
    this.captions().slice(0, captionLineCount(this.iconSize()))
  );

  protected readonly columnLabels = FILE_COLUMN_LABELS;
  protected readonly allColumns = FILE_COLUMNS;
  /** Columns whose header sorts the list. */
  private static readonly SORTABLE: ReadonlySet<FileColumn> = new Set(['size', 'type', 'modified']);

  /** Items to actually render (progressive: slice of `files()`). */
  protected readonly renderedFiles = computed(() => this.files().slice(0, this._renderLimit()));

  /** True when there are more items to render than currently shown. */
  protected readonly hasMore = computed(() => this._renderLimit() < this.files().length);

  /** Item that last had keyboard focus in this pane. */
  private readonly _focusedKey = signal<string | null>(null);

  /**
   * The one item in the pane's tab order (roving tabindex): the last focused
   * item, else the first selected one, else the first item.
   */
  protected readonly activeKey = computed((): string | null => {
    const items = this.renderedFiles();
    if (items.length === 0) return null;
    const keys = items.map(fileBrowserItemKey);
    const focused = this._focusedKey();
    if (focused && keys.includes(focused)) return focused;
    const selection = this.selection();
    return keys.find(key => selection.has(key)) ?? keys[0];
  });

  constructor() {
    afterRenderEffect(() => {
      this.renderedFiles();
      this.layout();
      this.iconSize();
      this.listRowHeight();
      if (!this.lassoActive()) return;

      // Newly rendered batches must participate in the ongoing gesture, even
      // when the pointer stays still while the pane scrolls.
      untracked(() => {
        this._cacheItemRects();
        this._scheduleLassoFrame();
      });
    });
    effect(() => {
      const dirKey = this.directoryKey();
      const sort = `${this.sortKey()}:${this.sortDirection()}`;
      const resetKey = `${dirKey}|${sort}|${this.layout()}`;
      if (resetKey !== this._lastResetKey) {
        this._lastResetKey = resetKey;
        untracked(() => this._onMouseUp(true));
        this._focusedKey.set(null);
        this._renderLimit.set(NautilusViewPaneComponent.GRID_RENDER_BATCH);
        this._resetScroll();
      }
    });
  }

  private _resetScroll(): void {
    const container = this.container()?.nativeElement;
    if (container) {
      container.scrollTop = 0;
      container.scrollLeft = 0;
    }
  }

  // ---------------------------------------------------------------------------
  // Drag — ghost + self-hover fix
  // ---------------------------------------------------------------------------

  protected readonly _draggedItemPath = signal<string | null>(null);

  private _pendingPointerDrag: {
    item: FileBrowserItem;
    items: FileBrowserItem[];
    pointerId: number;
    startX: number;
    startY: number;
    started: boolean;
    svgIcon: SVGElement | null;
    targetEl: HTMLElement;
  } | null = null;
  private _ignoreNextItemClick = false;

  private readonly _onWindowPointerMove = (event: PointerEvent): void => {
    if (!this._pendingPointerDrag || event.pointerId !== this._pendingPointerDrag.pointerId) return;

    const dx = Math.abs(event.clientX - this._pendingPointerDrag.startX);
    const dy = Math.abs(event.clientY - this._pendingPointerDrag.startY);

    if (!this._pendingPointerDrag.started) {
      if (dx < 8 && dy < 8) return;

      this._pendingPointerDrag.started = true;
      this._pendingPointerDrag.targetEl.setPointerCapture?.(event.pointerId);
      this._draggedItemPath.set(this._pendingPointerDrag.item.entry.Path);
      this.dragDrop.beginInternalPointerDrag(
        this._pendingPointerDrag.items,
        { x: event.clientX, y: event.clientY },
        this._pendingPointerDrag.svgIcon
      );
      event.preventDefault();
      return;
    }

    this.dragDrop.updateInternalPointerDrag({ x: event.clientX, y: event.clientY });
    event.preventDefault();
  };

  private readonly _onWindowPointerUp = async (event: PointerEvent): Promise<void> => {
    if (!this._pendingPointerDrag || event.pointerId !== this._pendingPointerDrag.pointerId) return;

    const wasDragging = this._pendingPointerDrag.started;
    this._pendingPointerDrag = null;
    this._removePointerListeners();

    if (wasDragging) {
      this._ignoreNextItemClick = true;
      setTimeout(() => {
        this._ignoreNextItemClick = false;
      }, 0);
      try {
        await this.dragDrop.commitInternalPointerDrag({ x: event.clientX, y: event.clientY });
      } catch (err) {
        console.error('[NautilusViewPane] Error committing internal pointer drag:', err);
      } finally {
        this._draggedItemPath.set(null);
      }
    } else {
      this._draggedItemPath.set(null);
    }
  };

  private readonly _onWindowPointerCancel = (): void => {
    if (!this._pendingPointerDrag) return;
    this._pendingPointerDrag = null;
    this._draggedItemPath.set(null);
    this.dragDrop.cancelInternalPointerDrag();
    this._removePointerListeners();
  };

  private _removePointerListeners(): void {
    window.removeEventListener('pointermove', this._onWindowPointerMove);
    window.removeEventListener('pointerup', this._onWindowPointerUp);
    window.removeEventListener('pointercancel', this._onWindowPointerCancel);
    window.removeEventListener('blur', this._onWindowPointerCancel);
  }

  // ---------------------------------------------------------------------------
  // Pointer / item interaction
  // ---------------------------------------------------------------------------

  protected onItemPointerDown(event: PointerEvent, item: FileBrowserItem): void {
    this._ignoreNextItemClick = false;
    if (
      this.isMobile() ||
      (event.pointerType && event.pointerType !== 'mouse') ||
      event.button !== 0 ||
      !this.isMultiSelectEnabled()
    ) {
      return;
    }

    const target = event.target as HTMLElement;
    if (target.closest('button') || target.closest('a')) return;

    event.preventDefault();
    event.stopPropagation();

    const itemKey = this.getItemKey(item);
    const items = this.selection().has(itemKey)
      ? this.files().filter(f => this.selection().has(this.getItemKey(f)))
      : [item];

    const itemEl = event.currentTarget as HTMLElement;
    const svgIcon = itemEl.querySelector<SVGElement>('mat-icon:not(.cut-icon) svg') ?? null;

    this._pendingPointerDrag = {
      item,
      items,
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      started: false,
      svgIcon,
      targetEl: itemEl,
    };

    window.addEventListener('pointermove', this._onWindowPointerMove);
    window.addEventListener('pointerup', this._onWindowPointerUp);
    window.addEventListener('pointercancel', this._onWindowPointerCancel);
    window.addEventListener('blur', this._onWindowPointerCancel);
  }

  /**
   * A long press on a phone selects the item, or extends the selection up to it, instead of
   * opening the item menu. The click that may follow the press must not toggle it again.
   */
  protected onItemContextMenu(event: Event, item: FileBrowserItem, index: number): void {
    if (!this.isMobile()) return;
    event.preventDefault();
    event.stopPropagation();
    this._ignoreNextItemClick = true;
    this.itemSelect.emit({
      item,
      index,
      modifiers: { shiftKey: this.selection().size > 0, ctrlKey: true, metaKey: false },
    });
  }

  protected onItemClick(event: MouseEvent, item: FileBrowserItem, index: number): void {
    if (this._ignoreNextItemClick) {
      event.stopPropagation();
      event.preventDefault();
      return;
    }

    this.itemClick.emit({ item, event, index });
    event.stopPropagation();
  }

  protected onItemPointerUp(event: PointerEvent): void {
    if (!this._pendingPointerDrag || event.pointerId !== this._pendingPointerDrag.pointerId) return;

    if (!this._pendingPointerDrag.started) {
      this._pendingPointerDrag = null;
      this._removePointerListeners();
    }
  }

  protected onItemKeydown(event: Event, item: FileBrowserItem): void {
    if (event.target !== event.currentTarget) return;
    this.itemKeydown.emit({ item, event: event as KeyboardEvent });
  }

  // ---------------------------------------------------------------------------
  // Keyboard: one tab stop, arrow keys move inside (roving tabindex)
  // ---------------------------------------------------------------------------

  protected onItemFocus(event: FocusEvent): void {
    const target = event.target as HTMLElement;
    const key = target.getAttribute('data-item-key');
    if (key !== null) this._focusedKey.set(key);
  }

  /**
   * Arrow keys move focus between items, as in a file manager: alone they also
   * select the item, with Shift they extend the selection from the anchor, and
   * with Ctrl or Cmd they only move focus. Space selects the focused item
   * (Ctrl or Cmd + Space toggles it, Shift + Space selects the range).
   */
  protected onListKeydown(event: KeyboardEvent): void {
    if (event.altKey) return;
    const target = event.target as HTMLElement;
    const itemEl = target.hasAttribute('data-item-key') ? target : null;
    if (!itemEl && target !== event.currentTarget) return;

    const files = this.files();
    if (files.length === 0) return;
    const currentKey = itemEl?.getAttribute('data-item-key') ?? this.activeKey();
    const current = files.findIndex(f => fileBrowserItemKey(f) === currentKey);
    const modifiers: SelectionModifiers = {
      shiftKey: event.shiftKey,
      ctrlKey: event.ctrlKey,
      metaKey: event.metaKey,
    };

    if (event.key === ' ') {
      if (current < 0) return;
      event.preventDefault();
      this.itemSelect.emit({ item: files[current], index: current, modifiers });
      return;
    }

    // Ctrl + Shift + Left/Right move tabs; leave all Ctrl + Shift arrows alone.
    const toggleOnly = event.ctrlKey || event.metaKey;
    if (toggleOnly && event.shiftKey) return;

    const next =
      !itemEl && current >= 0 && event.key.startsWith('Arrow')
        ? current
        : this._targetIndex(event.key, current, files.length);
    if (next === null) return;
    event.preventDefault();

    if (next >= this._renderLimit()) {
      const batch = NautilusViewPaneComponent.GRID_RENDER_BATCH;
      this._renderLimit.set(Math.min(files.length, Math.ceil((next + 1) / batch) * batch));
    }
    const item = files[next];
    const key = fileBrowserItemKey(item);
    this._focusedKey.set(key);
    if (!toggleOnly && (next !== current || !itemEl)) {
      this.itemSelect.emit({ item, index: next, modifiers });
    }
    this._focusItem(key);
  }

  private _targetIndex(key: string, current: number, count: number): number | null {
    const last = count - 1;
    let next: number | null;
    switch (key) {
      case 'Home':
        next = 0;
        break;
      case 'End':
        next = last;
        break;
      case 'ArrowDown':
      case 'ArrowUp': {
        const step = this.layout() === 'grid' ? this._gridColumnCount() : 1;
        if (key === 'ArrowUp') {
          next = current - step >= 0 ? current - step : null;
        } else if (current + step <= last) {
          next = current + step;
        } else {
          // The row below is shorter: go to its last item, as file managers do.
          const isLastRow = Math.floor(current / step) === Math.floor(last / step);
          next = isLastRow ? null : last;
        }
        break;
      }
      case 'ArrowLeft':
      case 'ArrowRight':
        if (this.layout() !== 'grid') return null;
        next = current + (key === 'ArrowRight' ? 1 : -1);
        break;
      default:
        return null;
    }
    if (next === null || next < 0 || next > last || next === current) return null;
    return next;
  }

  /** Items in the first visual row of the grid, read from the rendered layout. */
  private _gridColumnCount(): number {
    const items = this.container()?.nativeElement.querySelectorAll<HTMLElement>('.grid-item');
    if (!items?.length) return 1;
    const top = items[0].getBoundingClientRect().top;
    let columns = 0;
    for (const item of Array.from(items)) {
      if (Math.abs(item.getBoundingClientRect().top - top) > 1) break;
      columns++;
    }
    return Math.max(1, columns);
  }

  private _focusItem(key: string): void {
    const focus = (): boolean => {
      const container = this.container()?.nativeElement;
      const el = Array.from(container?.querySelectorAll<HTMLElement>('[data-item-key]') ?? []).find(
        candidate => candidate.getAttribute('data-item-key') === key
      );
      if (!el) return false;
      el.focus();
      el.scrollIntoView?.({ block: 'nearest' });
      return true;
    };
    if (!focus()) afterNextRender(() => void focus(), { injector: this.injector });
  }

  // ---------------------------------------------------------------------------
  // Utilities
  // ---------------------------------------------------------------------------

  protected isStarred(item: FileBrowserItem): boolean {
    return this.nautilusService.isSaved('starred', item.meta.remote || '', item.entry.Path);
  }

  protected readonly getItemKey = fileBrowserItemKey;

  protected isSortable(column: FileColumn): boolean {
    return NautilusViewPaneComponent.SORTABLE.has(column);
  }

  protected sortBy(column: FileColumn): void {
    if (this.isSortable(column)) this.toggleSort.emit(column);
  }

  /** The folder an entry is in, as its path is shown elsewhere. */
  protected locationOf(item: FileBrowserItem): string {
    return this.pathService.getFullDisplayPath(
      { name: item.meta.remote, isLocal: item.meta.isLocal },
      getDirname(item.entry.Path)
    );
  }

  /** What a narrow list row shows under the name, in place of its hidden columns. */
  protected captionColumns(item: FileBrowserItem): FileColumn[] {
    return this.columns().filter(column => this.hasCaption(item, column));
  }

  /** Whether a grid caption has anything to say for an entry. */
  protected hasCaption(item: FileBrowserItem, column: FileColumn): boolean {
    if (column === 'size') return !item.entry.IsDir;
    if (column === 'modified') return !!item.entry.ModTime;
    return true;
  }

  /** Sort state of a column header, for screen readers. */
  protected ariaSort(column: string): 'ascending' | 'descending' | null {
    if (!this.sortKey().startsWith(column)) return null;
    return this.sortDirection() === 'asc' ? 'ascending' : 'descending';
  }

  // ---------------------------------------------------------------------------
  // Lasso Selection
  // ---------------------------------------------------------------------------

  private _cachedItemRects: {
    key: string;
    left: number;
    top: number;
    right: number;
    bottom: number;
  }[] = [];
  private _containerRect: DOMRect | null = null;

  protected onMouseDown(event: MouseEvent): void {
    // Emit pane switch on any left-click before any early returns.
    if (event.button === 0) {
      this.switchPane.emit(this.paneIndex());
    }
    if (this.isMobile() || event.button !== 0 || !this.isMultiSelectEnabled()) return;

    const target = event.target as HTMLElement;
    const container = this.container()?.nativeElement;
    if (!container) return;

    const rect = container.getBoundingClientRect();
    const isScrollbar =
      event.clientX > rect.left + container.clientWidth ||
      event.clientY > rect.top + container.clientHeight;
    if (isScrollbar) return;

    if (
      target.closest('.grid-item') ||
      target.closest('tr.mat-mdc-row') ||
      target.closest('button') ||
      target.closest('a')
    ) {
      return;
    }

    event.preventDefault();
    this._onMouseUp(true);
    this._containerRect = rect;

    this._lassoStart = {
      x: event.clientX - rect.left + container.scrollLeft,
      y: event.clientY - rect.top + container.scrollTop,
    };

    this._cacheItemRects();

    this._isLassoing = false;
    this._lassoJustFinished = false;

    this.lassoActive.set(true);
    this.lassoRect.set({ left: this._lassoStart.x, top: this._lassoStart.y, width: 0, height: 0 });

    const moveHandler = (e: MouseEvent): void => {
      this._lastMoveEvent = e;
      this._scheduleLassoFrame();
    };
    const scrollHandler = (): void => {
      if (this._lastMoveEvent) this._scheduleLassoFrame();
      else this._updateLassoSelection();
    };
    const resizeObserver = new ResizeObserver(() => {
      if (!this.lassoActive()) return;
      this._cacheItemRects();
      this._scheduleLassoFrame();
    });
    resizeObserver.observe(container);
    const upHandler = (): void => this._onMouseUp();
    const cancelHandler = (): void => this._onMouseUp(true);
    this._removeLassoListeners = (): void => {
      resizeObserver.disconnect();
      window.removeEventListener('mousemove', moveHandler);
      window.removeEventListener('mouseup', upHandler);
      window.removeEventListener('blur', cancelHandler);
      container.removeEventListener('scroll', scrollHandler);
    };

    window.addEventListener('mousemove', moveHandler);
    window.addEventListener('mouseup', upHandler);
    window.addEventListener('blur', cancelHandler);
    container.addEventListener('scroll', scrollHandler);
  }

  private _cacheItemRects(): void {
    const container = this.container()?.nativeElement;
    if (!container) return;
    const rect = container.getBoundingClientRect();
    this._containerRect = rect;

    // Read geometry only when rendered content changes, not on every mouse move.
    const selector = this.layout() === 'grid' ? '.grid-item' : 'tr.mat-mdc-row';
    const items = container.querySelectorAll(selector);
    this._cachedItemRects = Array.from(items).map(itemEl => {
      const key = (itemEl as HTMLElement).getAttribute('data-item-key') || '';
      const r = itemEl.getBoundingClientRect();
      return {
        key,
        left: r.left - rect.left + container.scrollLeft,
        top: r.top - rect.top + container.scrollTop,
        right: r.right - rect.left + container.scrollLeft,
        bottom: r.bottom - rect.top + container.scrollTop,
      };
    });
  }

  private _scheduleLassoFrame(): void {
    if (this._lassoRafId !== null) return;
    this._lassoRafId = requestAnimationFrame(() => {
      this._lassoRafId = null;
      if (this._lastMoveEvent) this._onMouseMove(this._lastMoveEvent);
    });
  }

  private _onMouseMove(event: MouseEvent): void {
    if (!this.lassoActive()) return;

    const container = this.container()?.nativeElement;
    if (!container) return;

    const rect = this._containerRect ?? container.getBoundingClientRect();
    let currentX = event.clientX - rect.left + container.scrollLeft;
    let currentY = event.clientY - rect.top + container.scrollTop;

    currentX = Math.max(0, Math.min(currentX, container.scrollWidth));
    currentY = Math.max(0, Math.min(currentY, container.scrollHeight));

    const width = Math.abs(this._lassoStart.x - currentX);
    const height = Math.abs(this._lassoStart.y - currentY);
    const left = Math.min(this._lassoStart.x, currentX);
    const top = Math.min(this._lassoStart.y, currentY);

    if (width > 5 || height > 5) {
      this._isLassoing = true;
    }

    this.lassoRect.set({ left, top, width, height });
    this._handleAutoScroll(event, container);
    this._updateLassoSelection();
  }

  private _onMouseUp(cancelled = false): void {
    if (!cancelled && this._lastMoveEvent) this._onMouseMove(this._lastMoveEvent);
    this._removeLassoListeners?.();
    this._removeLassoListeners = undefined;
    if (!cancelled && this._isLassoing) {
      this._lassoJustFinished = true;
      setTimeout(() => (this._lassoJustFinished = false), 150);
    }
    this._isLassoing = false;
    this.lassoActive.set(false);
    this._lastMoveEvent = undefined;
    this._cachedItemRects = [];
    this._containerRect = null;
    this._stopAutoScroll();

    if (this._lassoRafId !== null) {
      cancelAnimationFrame(this._lassoRafId);
      this._lassoRafId = null;
    }
  }

  protected onContainerClick(event: MouseEvent): void {
    if (this._lassoJustFinished) {
      event.stopPropagation();
      return;
    }
    this.clearSelection.emit(this.paneIndex());
  }

  private _handleAutoScroll(event: MouseEvent, container: HTMLElement): void {
    const rect = this._containerRect ?? container.getBoundingClientRect();
    const threshold = 40;
    let scrollY = 0;

    if (event.clientY < rect.top + threshold) scrollY = -15;
    else if (event.clientY > rect.bottom - threshold) scrollY = 15;

    this._stopAutoScroll();
    if (scrollY !== 0) {
      const tick = (): void => {
        container.scrollBy(0, scrollY);
        this._updateLassoSelection();
        this._autoScrollRafId = requestAnimationFrame(tick);
      };
      this._autoScrollRafId = requestAnimationFrame(tick);
    }
  }

  private _stopAutoScroll(): void {
    if (this._autoScrollRafId !== null) {
      cancelAnimationFrame(this._autoScrollRafId);
      this._autoScrollRafId = null;
    }
  }

  private _updateLassoSelection(): void {
    if (!this._isLassoing) return;
    const lasso = this.lassoRect();
    const lassoRight = lasso.left + lasso.width;
    const lassoBottom = lasso.top + lasso.height;

    const newSelection = new Set<string>();

    for (const item of this._cachedItemRects) {
      if (!item.key) continue;
      const intersects =
        lasso.left <= item.right &&
        lassoRight >= item.left &&
        lasso.top <= item.bottom &&
        lassoBottom >= item.top;

      if (intersects) newSelection.add(item.key);
    }

    const current = this.selection();
    const isDifferent =
      newSelection.size !== current.size || [...newSelection].some(k => !current.has(k));

    if (isDifferent) {
      this.updateSelection.emit(newSelection);
    }
  }

  ngOnDestroy(): void {
    this._onMouseUp(true);
    this._onWindowPointerCancel();
    this._removePointerListeners();
  }

  protected onGridScroll(event: Event): void {
    if (this._pendingPointerDrag && !this._pendingPointerDrag.started) {
      this._onWindowPointerCancel();
    }
    const el = event.target as HTMLElement;
    const nearBottom = el.scrollTop + el.clientHeight >= el.scrollHeight - 200;
    if (nearBottom && this.hasMore()) {
      this._renderLimit.update(v => v + NautilusViewPaneComponent.GRID_RENDER_BATCH);
    }
  }
}
