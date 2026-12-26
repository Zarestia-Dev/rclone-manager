import {
  ChangeDetectionStrategy,
  Component,
  computed,
  ElementRef,
  inject,
  input,
  output,
  signal,
} from '@angular/core';
import { NgTemplateOutlet } from '@angular/common';
import { TranslatePipe } from '@ngx-translate/core';
import { MatIconModule } from '@angular/material/icon';
import { MatToolbarModule } from '@angular/material/toolbar';
import { MatDividerModule } from '@angular/material/divider';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatInputModule } from '@angular/material/input';
import { A11yModule } from '@angular/cdk/a11y';
import { CdkMenuModule } from '@angular/cdk/menu';
import { ConnectedPosition, OverlayModule } from '@angular/cdk/overlay';

import { MatDialog } from '@angular/material/dialog';
import { IconService } from 'src/app/services/ui/icon.service';
import { PathService } from 'src/app/services/infrastructure/platform/path.service';
import { RemoteManagementService } from 'src/app/services/remote/remote-management.service';
import { FileBrowserItem, ExplorerRoot, STANDARD_MODAL_SIZE, fileBrowserItemKey } from '@app/types';
import { NautilusSettingsService } from 'src/app/services/ui/nautilus-settings.service';
import {
  ItemOrderVisibilityModalComponent,
  ItemOrderVisibilityConfigItem,
  ItemOrderVisibilityResult,
} from 'src/app/features/modals/item-order-visibility-modal/item-order-visibility-modal.component';
import { SlideMenuController } from 'src/app/shared/utils';
import { MatButtonModule } from '@angular/material/button';
import { PersistentMenuItemDirective } from 'src/app/shared/directives/persistent-menu-item.directive';
import { SlidingMenuDirective } from 'src/app/shared/directives/sliding-menu.directive';

interface BookmarkViewModel {
  bm: FileBrowserItem;
  key: string;
  /** The full path, which tells bookmarks of the same name apart. */
  location: string;
}

/** What the rename popover is open for. */
interface Renaming {
  row: HTMLElement;
  /** The name now, and the one an empty input brings back. */
  name: string;
  original: string;
  /** Gets an empty name for the original one. */
  save: (name: string) => void;
}

function sortAndFilterRoots(
  roots: ExplorerRoot[],
  hidden: Set<string>,
  orderMap: Map<string, number>
): ExplorerRoot[] {
  const visible = roots.filter(r => !hidden.has(r.name));
  if (orderMap.size === 0) return visible;

  return visible.sort((a, b) => (orderMap.get(a.name) ?? 9999) - (orderMap.get(b.name) ?? 9999));
}

@Component({
  selector: 'app-nautilus-sidebar',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    NgTemplateOutlet,
    TranslatePipe,
    MatIconModule,
    MatButtonModule,
    MatToolbarModule,
    MatDividerModule,
    MatFormFieldModule,
    MatInputModule,
    A11yModule,
    CdkMenuModule,
    OverlayModule,
    PersistentMenuItemDirective,
    SlidingMenuDirective,
  ],
  templateUrl: './nautilus-sidebar.component.html',
  styleUrl: './nautilus-sidebar.component.scss',
})
export class NautilusSidebarComponent {
  private readonly elementRef = inject(ElementRef);
  readonly iconService = inject(IconService);
  private readonly pathService = inject(PathService);
  private readonly remoteMetadata = inject(RemoteManagementService);
  protected readonly settings = inject(NautilusSettingsService);
  private readonly dialog = inject(MatDialog);

  // Inputs
  readonly isMobile = input.required<boolean>();
  readonly nautilusRemote = input.required<ExplorerRoot | null>();
  readonly starredMode = input.required<boolean>();
  readonly localDrives = input.required<ExplorerRoot[]>();
  readonly cloudRemotes = input.required<ExplorerRoot[]>();
  readonly bookmarks = input.required<FileBrowserItem[]>();
  readonly title = input.required<string>();
  readonly isDragging = input.required<boolean>();
  readonly canBookmarkDrag = input(false);

  readonly currentPath = input('');
  readonly isPickerMode = input(false);
  readonly hoveredSidebarItem = input<string | null>(null);
  readonly isSearchMode = input(false);

  // Outputs
  readonly remoteSelected = output<ExplorerRoot>();
  readonly bookmarkOpened = output<FileBrowserItem>();
  readonly remoteOpenedInNewTab = output<ExplorerRoot>();
  readonly remoteOpenedInNewWindow = output<ExplorerRoot>();
  readonly bookmarkOpenedInNewTab = output<FileBrowserItem>();
  readonly bookmarkOpenedInNewWindow = output<FileBrowserItem>();
  readonly starredSelected = output<void>();
  readonly toggleSearch = output<void>();
  readonly requestShortcuts = output<void>();
  readonly requestPreferences = output<void>();
  readonly sidenavAction = output<'close' | 'toggle'>();

  readonly requestAbout = output<ExplorerRoot>();
  readonly requestCleanup = output<ExplorerRoot>();
  readonly requestIndex = output<ExplorerRoot>();
  readonly bookmarkRenamed = output<{ bookmark: FileBrowserItem; name: string }>();
  readonly requestBookmarkRemoval = output<FileBrowserItem>();
  readonly requestProperties = output<FileBrowserItem>();

  readonly droppedToBookmark = output<{ event: DragEvent; target: FileBrowserItem }>();
  readonly droppedToRemote = output<{ event: DragEvent; target: ExplorerRoot }>();

  // Context menu sliding controller
  protected readonly menuCtrl = new SlideMenuController(
    '.sidebar-sliding-container',
    () => this.elementRef.nativeElement
  );

  // Computed
  readonly activeBookmarkKey = computed<string | null>(() => {
    const remote = this.nautilusRemote();
    if (this.starredMode() || !remote) return null;
    return `${this.pathService.normalizeRemoteName(remote.name)}::${this.currentPath()}`;
  });

  protected readonly getItemKey = fileBrowserItemKey;

  protected readonly renaming = signal<Renaming | null>(null);
  protected readonly renameBeside: ConnectedPosition[] = [
    { originX: 'end', originY: 'center', overlayX: 'start', overlayY: 'center', offsetX: 12 },
  ];
  protected readonly renameBelow: ConnectedPosition[] = [
    { originX: 'start', originY: 'bottom', overlayX: 'start', overlayY: 'top', offsetY: 4 },
    { originX: 'start', originY: 'top', overlayX: 'start', overlayY: 'bottom', offsetY: -4 },
  ];

  protected renameBookmark(bookmark: FileBrowserItem, row: HTMLElement): void {
    const original = bookmark.entry.Name;
    this.renaming.set({
      row,
      original,
      name: bookmark.label ?? original,
      save: name => this.bookmarkRenamed.emit({ bookmark, name }),
    });
  }

  protected renameDrive(drive: ExplorerRoot, original: string, row: HTMLElement): void {
    this.renaming.set({
      row,
      original,
      name: this.settings.sidebarDriveNames()[drive.name] || original,
      save: name => this.settings.renameDrive(drive.name, name),
    });
  }

  protected saveName(value: string): void {
    const item = this.renaming();
    if (!item) return;
    const name = value.trim();
    item.save(name === item.original ? '' : name);
    this.closeRename();
  }

  protected closeRename(): void {
    const row = this.renaming()?.row;
    this.renaming.set(null);
    row?.focus();
  }

  readonly anyBookmarkSelected = computed(() => {
    const active = this.activeBookmarkKey();
    return active !== null && this.bookmarks().some(bm => this._bookmarkKey(bm) === active);
  });

  readonly bookmarkViewModels = computed<BookmarkViewModel[]>(() =>
    this.bookmarks().map(bm => ({
      bm,
      key: this._bookmarkKey(bm),
      location: this.pathService.getFullDisplayPath(
        { name: bm.meta.remote, isLocal: bm.meta.isLocal },
        bm.entry.Path
      ),
    }))
  );

  private readonly _orderMap = computed(
    () => new Map<string, number>(this.settings.sidebarDriveOrder().map((name, i) => [name, i]))
  );

  readonly displayLocalDrives = computed<ExplorerRoot[]>(() =>
    sortAndFilterRoots(this.localDrives(), this.settings.sidebarHiddenDrives(), this._orderMap())
  );

  readonly displayCloudRemotes = computed<ExplorerRoot[]>(() =>
    sortAndFilterRoots(this.cloudRemotes(), this.settings.sidebarHiddenDrives(), this._orderMap())
  );

  /**
   * A remote's features cost a connection to it, so they are read when its menu opens, not for
   * every remote in the list. Empty Trash joins the menu when they arrive: it is measured again.
   */
  protected onRemoteMenuOpened(remote: ExplorerRoot): void {
    this.menuCtrl.reset();
    void this.remoteMetadata.getFeatures(remote.name).then(
      () => this.menuCtrl.reset(),
      () => undefined
    );
  }

  hasFeature(remote: ExplorerRoot, feature: string): boolean {
    return this.remoteMetadata.hasFeature(remote.name, feature);
  }

  readonly driveTooltips = computed<Map<string, string>>(() => {
    const map = new Map<string, string>();
    for (const drive of [...this.displayLocalDrives(), ...this.displayCloudRemotes()]) {
      const fs = drive.fileSystem ? ` [${drive.fileSystem}]` : '';
      map.set(drive.name, `${drive.name}\n${fs}`);
    }
    return map;
  });

  onConfigureSidebar(): void {
    const all = [...this.localDrives(), ...this.cloudRemotes()];
    const hidden = this.settings.sidebarHiddenDrives();
    const orderMap = this._orderMap();

    const sortedAll = [...all].sort(
      (a, b) => (orderMap.get(a.name) ?? 9999) - (orderMap.get(b.name) ?? 9999)
    );

    const items = sortedAll.map(root => this._toConfigItem(root, !hidden.has(root.name)));
    const defaultItems = all.map(root => this._toConfigItem(root, true));

    this.dialog
      .open(ItemOrderVisibilityModalComponent, {
        ...STANDARD_MODAL_SIZE,
        disableClose: true,
        data: {
          title: 'nautilus.sidebar.configureTitle',
          description: 'nautilus.sidebar.configureDescription',
          mode: 'visibility',
          iconHeader: 'tune',
          items,
          defaultItems,
        },
        panelClass: 'mobile-sheet-dialog',
      })
      .afterClosed()
      .subscribe((result: ItemOrderVisibilityResult | undefined) => {
        if (result) {
          if (result.isReset) {
            this.settings.saveSidebarConfig([], []);
          } else {
            const newOrder = result.items.map(i => i.id);
            const newHidden = result.hiddenIds;
            this.settings.saveSidebarConfig(newOrder, newHidden);
          }
        }
      });
  }

  // Handlers
  onToggleSearch(): void {
    this.toggleSearch.emit();
    this._closeSidenavOnMobile();
  }

  onSelectRemote(remote: ExplorerRoot): void {
    this.remoteSelected.emit(remote);
    this._closeSidenavOnMobile();
  }

  onOpenBookmark(bm: FileBrowserItem): void {
    this.bookmarkOpened.emit(bm);
    this._closeSidenavOnMobile();
  }

  onOpenRemoteInNewTab(remote: ExplorerRoot): void {
    this.remoteOpenedInNewTab.emit(remote);
    this._closeSidenavOnMobile();
  }

  onOpenRemoteInNewWindow(remote: ExplorerRoot): void {
    this.remoteOpenedInNewWindow.emit(remote);
    this._closeSidenavOnMobile();
  }

  onOpenBookmarkInNewTab(bm: FileBrowserItem): void {
    this.bookmarkOpenedInNewTab.emit(bm);
    this._closeSidenavOnMobile();
  }

  onOpenBookmarkInNewWindow(bm: FileBrowserItem): void {
    this.bookmarkOpenedInNewWindow.emit(bm);
    this._closeSidenavOnMobile();
  }

  private _bookmarkKey(bm: FileBrowserItem): string {
    const remote = this.pathService.normalizeRemoteName(bm.meta.remote ?? '');
    return `${remote}::${bm.entry.Path}`;
  }

  private _toConfigItem(root: ExplorerRoot, isVisible: boolean): ItemOrderVisibilityConfigItem {
    return {
      id: root.name,
      label: this.settings.sidebarDriveNames()[root.name] || root.label || root.name,
      icon: root.isLocal ? 'hard-drive' : this.iconService.getIconName(root.type),
      isVisible,
    };
  }

  private _closeSidenavOnMobile(): void {
    if (this.isMobile()) this.sidenavAction.emit('close');
  }
}
