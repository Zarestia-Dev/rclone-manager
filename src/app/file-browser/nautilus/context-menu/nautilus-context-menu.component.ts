import {
  Component,
  inject,
  computed,
  viewChild,
  TemplateRef,
  input,
  output,
  ElementRef,
  ChangeDetectionStrategy,
} from '@angular/core';
import { NgTemplateOutlet } from '@angular/common';
import { TranslatePipe } from '@ngx-translate/core';
import { MatIconModule } from '@angular/material/icon';
import { MatDividerModule } from '@angular/material/divider';
import { CdkMenuModule } from '@angular/cdk/menu';

import { NautilusTabService } from 'src/app/services/ui/nautilus-tab.service';
import { NautilusActionsService } from 'src/app/services/ui/nautilus-actions.service';
import { NautilusFileOperationsService } from 'src/app/services/ui/nautilus-file-operations.service';
import { NautilusSettingsService } from 'src/app/services/ui/nautilus-settings.service';
import { NautilusSelectionService } from 'src/app/services/ui/nautilus-selection.service';
import { PathService } from 'src/app/services/infrastructure/platform/path.service';
import { BackendService } from 'src/app/services/infrastructure/system/backend.service';
import {
  isMobile,
  isServerMode,
} from 'src/app/services/infrastructure/platform/api-client.service';
import { CopyToClipboardDirective } from '../../../shared/directives/copy-to-clipboard.directive';
import { FileBrowserItem, FilePickerConfig, DEFAULT_PICKER_OPTIONS } from '@app/types';
import { SlideMenuController } from 'src/app/shared/utils';
import { PersistentMenuItemDirective } from 'src/app/shared/directives/persistent-menu-item.directive';
import { SlidingMenuDirective } from 'src/app/shared/directives/sliding-menu.directive';

@Component({
  selector: 'app-nautilus-context-menu',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    NgTemplateOutlet,
    TranslatePipe,
    MatIconModule,
    MatDividerModule,
    CdkMenuModule,
    CopyToClipboardDirective,
    PersistentMenuItemDirective,
    SlidingMenuDirective,
  ],
  templateUrl: './nautilus-context-menu.component.html',
  styleUrls: ['../../../styles/_slide-menu.scss'],
})
export class NautilusContextMenuComponent {
  private readonly elementRef = inject(ElementRef);

  // Services
  public readonly tabSvc = inject(NautilusTabService);
  public readonly actions = inject(NautilusActionsService);
  public readonly fileOps = inject(NautilusFileOperationsService);
  public readonly settings = inject(NautilusSettingsService);
  protected readonly selectionSvc = inject(NautilusSelectionService);
  protected readonly pathService = inject(PathService);
  private readonly backendService = inject(BackendService);

  protected readonly isServer = isServerMode();
  /** The backend registers Send To entries on desktop only; a phone browser still reaches a desktop server. */
  protected readonly sendToSupported = this.isServer || !isMobile();

  // Inputs
  readonly files = input<FileBrowserItem[]>([]);
  readonly filesRight = input<FileBrowserItem[]>([]);
  readonly isPickerMode = input<boolean>(false);
  readonly pickerOptions = input<FilePickerConfig>(DEFAULT_PICKER_OPTIONS);
  readonly isCurrentPathRegistered = input<boolean>(false);
  readonly fullPathInput = input.required<string>();

  // Outputs
  readonly navigateTo = output<FileBrowserItem>();
  readonly uploadFiles = output<void>();
  readonly uploadFolder = output<void>();
  readonly pasteItems = output<void>();
  readonly selectAll = output<void>();
  readonly toggleSendTo = output<void>();

  // Template references for parent integration
  readonly fileMenuTemplate = viewChild<TemplateRef<unknown>>('fileMenuTemplate');
  readonly pathOptionsMenuTemplate = viewChild<TemplateRef<unknown>>('pathOptionsMenuTemplate');

  // Slide animation controller
  readonly menuCtrl = new SlideMenuController(
    '.nautilus-sliding-container',
    () => this.elementRef.nativeElement
  );

  // Computeds
  protected readonly activeSelectionCount = computed(() => this.tabSvc.activeSelection().size);

  /**
   * The selection that can be downloaded: one file, or folders and files of one remote (a ZIP).
   * The app's own files are left out; they are on this computer already.
   */
  protected readonly downloadItems = computed(() => {
    if (this.isPickerMode() || this.activeSelectionCount() === 0) return null;
    const items = this.selectionSvc.getSelectedItemsList(this.getActiveFiles());
    const first = items[0]?.meta;
    const mixed = items.some(
      ({ meta }) => meta.remote !== first.remote || meta.isLocal !== first.isLocal
    );
    const onThisComputer =
      !this.isServer && first?.isLocal && this.backendService.activeBackend() === 'Local';
    return first && !mixed && !onThisComputer ? items : null;
  });

  protected readonly supportsPublicLink = this.actions.supportsPublicLink;

  reset(): void {
    this.menuCtrl.reset();
    this.fileOps.checkSystemClipboard();
  }

  protected copyItems(): void {
    this.fileOps.copyItems(this.selectionSvc.getSelectedItemsList(this.getActiveFiles()));
  }

  protected cutItems(): void {
    this.fileOps.cutItems(this.selectionSvc.getSelectedItemsList(this.getActiveFiles()));
  }

  protected openContextMenuOpen(): void {
    const item = this.actions.contextMenuItem();
    if (item) {
      this.navigateTo.emit(item);
    }
  }

  private getActiveFiles(): FileBrowserItem[] {
    return this.tabSvc.activePaneIndex() === 0 ? this.files() : this.filesRight();
  }

  protected getFormattedPath(item: FileBrowserItem | null): string {
    if (!item) return this.fullPathInput();
    return this.pathService.getFullDisplayPath(
      {
        name: item.meta.remote,
        isLocal: item.meta.isLocal,
      },
      item.entry.Path
    );
  }
}
