import { inject, Injectable, signal, computed, effect, untracked } from '@angular/core';
import { LocalStorageService } from './state/local-storage.service';
import { AppSettingsService } from '../settings/app-settings.service';
import {
  captionLineCount,
  DEFAULT_LIST_COLUMNS,
  FILE_COLUMNS,
  FileColumn,
} from 'src/app/shared/types/ui';

export type SortColumn = 'name' | 'size' | 'type' | 'modified';

/** What rclone has to read of every entry of a listing. */
export interface ListedFields {
  modTime: boolean;
  mimeType: boolean;
}

/** Where each managed setting of the view was kept in this browser before it was managed. */
const LEGACY_KEYS: readonly (readonly [string, string])[] = [
  ['nautilus.default_layout', 'layout'],
  ['nautilus.sort_key', 'sort'],
  ['nautilus.show_hidden_items', 'show_hidden'],
  ['nautilus.grid_icon_size', 'grid_icon_size'],
  ['nautilus.list_icon_size', 'list_icon_size'],
  ['nautilus.sidebar_drive_order', 'sidebar_drive_order'],
  ['nautilus.sidebar_hidden_drives', 'sidebar_hidden_drives'],
];

/** The ids of a stored list that name a column, each once, in the stored order. */
function knownColumns(stored: readonly string[]): FileColumn[] {
  return [...new Set(stored)].filter((id): id is FileColumn =>
    FILE_COLUMNS.includes(id as FileColumn)
  );
}

/**
 * Owns all Nautilus view-state (layout, sort, icon size, show-hidden, sidebar) and keeps it in
 * the managed settings, so every window and browser shows the files the same way and a change
 * made in one reaches the others. Only the split divider stays in this browser: it suits the
 * width of its screen.
 */
@Injectable()
export class NautilusSettingsService {
  private readonly localStorage = inject(LocalStorageService);
  private readonly appSettings = inject(AppSettingsService);

  // ── Icon size tables ────────────────────────────────────────────────────────
  readonly GRID_ICON_SIZES = [48, 64, 96, 128, 160, 256] as const;
  readonly LIST_ICON_SIZES = [16, 24, 32, 48] as const;

  // ── Writable state ──────────────────────────────────────────────────────────
  readonly layout = signal<'grid' | 'list'>('grid');
  readonly showHidden = signal(false);
  /** Each layout keeps its own icon size; the defaults are those of the settings schema. */
  readonly savedGridIconSize = signal(96);
  readonly savedListIconSize = signal(24);

  /** The optional columns of the list layout, left to right. */
  readonly listColumns = signal<readonly FileColumn[]>(DEFAULT_LIST_COLUMNS);
  /** The lines under a name in the grid layout, top to bottom. */
  readonly gridCaptions = signal<readonly FileColumn[]>([]);

  readonly sidebarDriveOrder = signal<string[]>([]);
  readonly sidebarHiddenDrives = signal<Set<string>>(new Set());
  /** The names the user gave local drives, by drive; only the sidebar shows them. */
  readonly sidebarDriveNames = signal<Readonly<Record<string, string>>>({});

  private readonly _sortColumn = signal<SortColumn>('name');
  private readonly _sortAscending = signal(true);

  readonly sortColumn = this._sortColumn.asReadonly();
  readonly sortAscending = this._sortAscending.asReadonly();

  // ── Computeds ───────────────────────────────────────────────────────────────
  readonly iconSize = computed(() =>
    this.layout() === 'grid' ? this.savedGridIconSize() : this.savedListIconSize()
  );
  readonly sortKey = computed(
    () => `${this._sortColumn()}-${this._sortAscending() ? 'asc' : 'desc'}`
  );
  readonly sortDirection = computed((): 'asc' | 'desc' => (this._sortAscending() ? 'asc' : 'desc'));
  readonly listRowHeight = computed(() => this.iconSize() + 16);

  /** The columns of the list, or the captions the grid has room for at this icon size. */
  readonly shownColumns = computed(() =>
    this.layout() === 'list'
      ? this.listColumns()
      : this.gridCaptions().slice(0, captionLineCount(this.iconSize()))
  );

  /**
   * A modification time or a MIME type costs a request of its own on some backends (S3 reads
   * both with one HEAD request per file), so a listing asks only for what is shown or sorted by.
   */
  readonly listedFields = computed<ListedFields>(
    () => {
      const shown = this.shownColumns();
      const sort = this._sortColumn();
      return {
        modTime: sort === 'modified' || shown.includes('modified'),
        mimeType: sort === 'type' || shown.includes('type'),
      };
    },
    // A list that is the same again must not list the folder again.
    { equal: (a, b) => a.modTime === b.modTime && a.mimeType === b.mimeType }
  );

  private readonly _currentIconSizes = computed(() =>
    this.layout() === 'list'
      ? (this.LIST_ICON_SIZES as readonly number[])
      : (this.GRID_ICON_SIZES as readonly number[])
  );
  readonly increaseIconDisabled = computed(() => {
    const sizes = this._currentIconSizes();
    return this.iconSize() >= sizes[sizes.length - 1];
  });
  readonly decreaseIconDisabled = computed(() => this.iconSize() <= this._currentIconSizes()[0]);

  constructor() {
    // Each stored value is applied when it loads or changes, here or in another window.
    const follow = <T>(key: string, apply: (value: T) => void): void => {
      const value = computed(() => this.appSettings.options()?.[`nautilus.${key}`]?.value as T);
      effect(() => {
        const current = value();
        if (current !== undefined && current !== null) untracked(() => apply(current));
      });
    };
    follow<'grid' | 'list'>('layout', value => this.layout.set(value));
    follow<string>('sort', value => this.applySort(value));
    follow<boolean>('show_hidden', value => this.showHidden.set(value));
    follow<number>('grid_icon_size', value => this.savedGridIconSize.set(value));
    follow<number>('list_icon_size', value => this.savedListIconSize.set(value));
    follow<string[]>('list_columns', value => this.listColumns.set(knownColumns(value)));
    follow<string[]>('grid_captions', value => this.gridCaptions.set(knownColumns(value)));
    follow<string[]>('sidebar_drive_order', value => this.sidebarDriveOrder.set(value));
    follow<string[]>('sidebar_hidden_drives', value =>
      this.sidebarHiddenDrives.set(new Set(value))
    );
    follow<Record<string, string>>('sidebar_drive_names', value =>
      this.sidebarDriveNames.set(value)
    );

    const migration = effect(() => {
      if (!this.appSettings.options()) return;
      untracked(() => this._moveLegacySettings());
      migration.destroy();
    });
  }

  // ── Sort ────────────────────────────────────────────────────────────────────

  /** Applies a sort from an encoded key (e.g. 'name-asc') without persisting. */
  applySort(key: string): void {
    const [col, dir] = key.split('-');
    this._sortColumn.set(col as SortColumn);
    this._sortAscending.set(dir !== 'desc');
  }

  setSort(k: string): void {
    this.applySort(k);
    this._save('sort', k);
  }

  toggleSort(column: string): void {
    const col = column as SortColumn;
    if (this._sortColumn() === col) {
      this._sortAscending.update(v => !v);
    } else {
      this._sortColumn.set(col);
      // Size and date default to descending (largest/most-recent first).
      this._sortAscending.set(col === 'name' || col === 'type');
    }
    this._save('sort', this.sortKey());
  }

  // ── Columns and captions ────────────────────────────────────────────────────

  setListColumns(columns: readonly FileColumn[]): void {
    this.listColumns.set(columns);
    this._save('list_columns', columns);
  }

  setGridCaptions(captions: readonly FileColumn[]): void {
    this.gridCaptions.set(captions);
    this._save('grid_captions', captions);
  }

  // ── Layout ──────────────────────────────────────────────────────────────────

  setLayout(l: 'grid' | 'list'): void {
    this.layout.set(l);
    this._save('layout', l);
  }

  // ── Visibility ──────────────────────────────────────────────────────────────

  toggleShowHidden(v: boolean): void {
    this.showHidden.set(v);
    this._save('show_hidden', v);
  }

  // ── Icon size ────────────────────────────────────────────────────────────────

  increaseIconSize(): void {
    this._changeIconSize(1);
  }

  decreaseIconSize(): void {
    this._changeIconSize(-1);
  }

  // ── Persistence (public so callers like split-divider can invoke directly) ──

  saveSplitDividerPos(pos: number): void {
    this.localStorage.set('nautilus.split_divider_pos', Math.round(pos));
  }

  saveSidebarConfig(order: string[], hidden: string[]): void {
    this.sidebarDriveOrder.set(order);
    this.sidebarHiddenDrives.set(new Set(hidden));
    this._save('sidebar_drive_order', order);
    this._save('sidebar_hidden_drives', hidden);
  }

  /** An empty name brings the drive's own name back. */
  renameDrive(drive: string, name: string): void {
    const names = { ...this.sidebarDriveNames(), [drive]: name };
    if (!name) delete names[drive];
    this.sidebarDriveNames.set(names);
    this._save('sidebar_drive_names', names);
  }

  // ── Private ─────────────────────────────────────────────────────────────────

  /** The view changes at once; a save that fails (a locked vault) only loses the setting. */
  private _save(key: string, value: unknown): void {
    this.appSettings.saveSetting('nautilus', key, value).catch(error => {
      console.warn(`[NautilusSettings] Cannot save nautilus.${key}:`, error);
    });
  }

  /** Moves what this browser kept of the view before it was managed into the settings. */
  private _moveLegacySettings(): void {
    for (const [legacy, key] of LEGACY_KEYS) {
      const value = this.localStorage.get<unknown>(legacy, null);
      if (value === null) continue;
      this.localStorage.remove(legacy);
      this._save(key, value);
    }
  }

  private _changeIconSize(direction: 1 | -1): void {
    const sizes = this._currentIconSizes();
    const cur = this.iconSize();
    let idx = sizes.indexOf(cur);
    if (idx === -1) {
      idx = sizes.findIndex(s => s > cur);
      if (idx === -1) idx = sizes.length - 1;
    }
    const size = sizes[Math.max(0, Math.min(sizes.length - 1, idx + direction))];
    if (this.layout() === 'grid') {
      this.savedGridIconSize.set(size);
      this._save('grid_icon_size', size);
    } else {
      this.savedListIconSize.set(size);
      this._save('list_icon_size', size);
    }
  }
}
