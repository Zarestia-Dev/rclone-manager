import { Directive, ElementRef, HostListener, inject, WritableSignal, Signal } from '@angular/core';
import { NautilusService } from 'src/app/services/ui/nautilus.service';
import { NautilusTabService } from 'src/app/services/ui/nautilus-tab.service';
import { NautilusFileOperationsService } from 'src/app/services/ui/nautilus-file-operations.service';
import { NautilusActionsService } from 'src/app/services/ui/nautilus-actions.service';
import { NautilusSelectionService } from 'src/app/services/ui/nautilus-selection.service';
import { NautilusSettingsService } from 'src/app/services/ui/nautilus-settings.service';
import { FileBrowserItem } from '@app/types';
import { isInputFocused, isKeyboardEventInScope, matchesShortcut } from '../utils/keyboard-utils';

/** What only the file browser itself can do: the files it lists and the state of its toolbar. */
export interface KeyboardCallbacks {
  navigateTo: (item: FileBrowserItem) => void;
  goBack: () => void;
  goForward: () => void;
  getSelectedItems: () => FileBrowserItem[];
  setContextItem: (item: FileBrowserItem | null) => void;
  selectAll: () => void;
  pasteItems: () => Promise<void>;
  toggleSearch: () => void;
  isEditingPath: WritableSignal<boolean>;
  pathSegments: Signal<{ name: string; path: string }[]>;
  isPickerMode: Signal<boolean>;
  isSearchMode?: Signal<boolean>;
  navigateToSegment: (index: number) => void;
  /** Moves focus to the files of the active pane. */
  focusFiles: () => void;
}

@Directive({
  selector: '[appNautilusKeyboard]',
})
export class NautilusKeyboardDirective {
  private readonly elementRef = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly nautilusService: NautilusService = inject(NautilusService);
  private readonly tabSvc: NautilusTabService = inject(NautilusTabService);
  private readonly fileOps: NautilusFileOperationsService = inject(NautilusFileOperationsService);
  private readonly actions = inject(NautilusActionsService);
  private readonly selectionSvc = inject(NautilusSelectionService);
  private readonly settings = inject(NautilusSettingsService);

  private callbacks!: KeyboardCallbacks;

  register(callbacks: KeyboardCallbacks): void {
    this.callbacks = callbacks;
  }

  /**
   * The dialog under a picker listens for Escape on the document, which comes before the window, so
   * the picker takes the key on the body and lets it go no further.
   */
  @HostListener('body:keydown.escape', ['$event'])
  handlePickerEscape(event: Event): void {
    const inScope = isKeyboardEventInScope(event, this.elementRef.nativeElement);
    if (!inScope || !this.callbacks?.isPickerMode()) return;
    event.stopPropagation();
    this.handleKeyDown(event as KeyboardEvent);
  }

  @HostListener('window:keydown', ['$event'])
  handleKeyDown(event: KeyboardEvent): void {
    if (!isKeyboardEventInScope(event, this.elementRef.nativeElement) || !this.callbacks) {
      return;
    }

    if (isInputFocused(event)) {
      if (event.key === 'Escape') (event.target as HTMLElement).blur();
      return;
    }

    if (
      event.key === 'Enter' &&
      event.target instanceof Element &&
      event.target.closest('button, a, [role="button"]')
    ) {
      return;
    }

    if (this.handleClipboardShortcuts(event)) return;
    if (this.handleNavigationShortcuts(event)) return;
    if (this.handleSelectionShortcuts(event)) return;
    if (this.handleFileOperationsShortcuts(event)) return;
  }

  activateItem(event: KeyboardEvent, item: FileBrowserItem): void {
    if (!isKeyboardEventInScope(event, this.elementRef.nativeElement) || !this.callbacks) {
      return;
    }

    event.preventDefault();
    event.stopPropagation();
    this.callbacks.setContextItem(item);
    if (event.altKey) {
      this.actions.openPropertiesDialog('contextMenu');
    } else if (event.ctrlKey || event.metaKey) {
      this.actions.openContextMenuOpenInNewTab();
    } else if (event.shiftKey) {
      this.actions.openContextMenuOpenInNewWindow();
    } else {
      this.callbacks.navigateTo(item);
    }
  }

  @HostListener('window:paste', ['$event'])
  async handlePasteEvent(event: ClipboardEvent): Promise<void> {
    if (!isKeyboardEventInScope(event, this.elementRef.nativeElement) || !this.callbacks) return;
    if (isInputFocused(event)) return;

    const files = event.clipboardData?.files;
    if (files && files.length > 0) {
      event.preventDefault();
      const activeRemote = this.tabSvc.activeRemote();
      const activePath = this.tabSvc.activePath();
      if (activeRemote) {
        await this.fileOps.uploadWebFiles(activeRemote, activePath, files);
        this.tabSvc.refresh(this.tabSvc.activePaneIndex());
      }
      return;
    }

    const textData =
      event.clipboardData?.getData('text/uri-list') || event.clipboardData?.getData('text/plain');
    if (textData) {
      const paths = this.fileOps.parseClipboardPaths(textData);
      if (paths.length > 0) {
        event.preventDefault();
        await this.callbacks.pasteItems();
      }
    }
  }

  private handleClipboardShortcuts(event: KeyboardEvent): boolean {
    if (matchesShortcut('Ctrl + C', event)) {
      event.preventDefault();
      this.fileOps.copyItems(this.callbacks.getSelectedItems());
      return true;
    }
    if (matchesShortcut('Ctrl + X', event)) {
      event.preventDefault();
      this.fileOps.cutItems(this.callbacks.getSelectedItems());
      return true;
    }
    if (matchesShortcut('Ctrl + V', event)) {
      event.preventDefault();
      void this.callbacks.pasteItems();
      return true;
    }
    if (matchesShortcut('Ctrl + Shift + Z / Ctrl + Y', event)) {
      event.preventDefault();
      void this.fileOps.redoLastOperation();
      return true;
    }
    if (matchesShortcut('Ctrl + Z', event)) {
      event.preventDefault();
      void this.fileOps.undoLastOperation();
      return true;
    }
    return false;
  }

  private handleNavigationShortcuts(event: KeyboardEvent): boolean {
    if (matchesShortcut('Ctrl + L', event)) {
      event.preventDefault();
      this.callbacks.isEditingPath.set(true);
      return true;
    }

    if (matchesShortcut('Backspace / Alt + Up', event)) {
      if (this.callbacks.pathSegments().length > 0) {
        event.preventDefault();
        this.callbacks.navigateToSegment(this.callbacks.pathSegments().length - 2);
      }
      return true;
    }

    if (matchesShortcut('Alt + Left', event)) {
      event.preventDefault();
      this.callbacks.goBack();
      return true;
    }

    if (matchesShortcut('Alt + Right', event)) {
      event.preventDefault();
      this.callbacks.goForward();
      return true;
    }

    if (event.key === 'Enter') {
      const selected = this.callbacks.getSelectedItems();
      if (selected.length === 1) {
        this.activateItem(event, selected[0]);
        return true;
      }
    }

    if (matchesShortcut('Ctrl + Shift + Left', event)) {
      event.preventDefault();
      this.tabSvc.moveTabBy(this.tabSvc.activeTabIndex(), -1);
      return true;
    }

    if (matchesShortcut('Ctrl + Shift + Right', event)) {
      event.preventDefault();
      this.tabSvc.moveTabBy(this.tabSvc.activeTabIndex(), 1);
      return true;
    }

    if (matchesShortcut('Ctrl + Shift + Tab', event)) {
      event.preventDefault();
      const count = this.tabSvc.tabs().length;
      if (count > 0) {
        const next = (this.tabSvc.activeTabIndex() - 1 + count) % count;
        this.tabSvc.switchTab(next);
      }
      return true;
    }

    if (matchesShortcut('Ctrl + Tab', event)) {
      event.preventDefault();
      const count = this.tabSvc.tabs().length;
      if (count > 0) {
        const next = (this.tabSvc.activeTabIndex() + 1) % count;
        this.tabSvc.switchTab(next);
      }
      return true;
    }

    if (matchesShortcut('Ctrl + Shift + T', event)) {
      event.preventDefault();
      this.tabSvc.duplicateTab(this.tabSvc.activeTabIndex());
      return true;
    }

    if (matchesShortcut('Ctrl + T', event)) {
      event.preventDefault();
      this.tabSvc.createTab(this.tabSvc.activeRemote(), this.tabSvc.activePath());
      return true;
    }

    if (matchesShortcut('Ctrl + W', event)) {
      event.preventDefault();
      this.tabSvc.closeTab(this.tabSvc.activeTabIndex());
      return true;
    }

    return false;
  }

  private handleSelectionShortcuts(event: KeyboardEvent): boolean {
    if (matchesShortcut('Ctrl + A', event)) {
      event.preventDefault();
      this.callbacks.selectAll();
      return true;
    }

    if (matchesShortcut('Escape', event)) {
      event.preventDefault();
      if (this.callbacks.isSearchMode?.()) {
        this.callbacks.toggleSearch();
        return true;
      }
      if (this.callbacks.isPickerMode()) {
        this.nautilusService.closeFilePicker(null);
        return true;
      }
      if (this.tabSvc.activeSelection().size > 0) {
        this.selectionSvc.clearSelection();
      } else {
        this.fileOps.clearClipboard();
      }
      return true;
    }

    return false;
  }

  private handleFileOperationsShortcuts(event: KeyboardEvent): boolean {
    if (matchesShortcut('F2', event)) {
      const selected = this.callbacks.getSelectedItems();
      if (selected.length === 1) {
        event.preventDefault();
        this.callbacks.setContextItem(selected[0]);
        void this.actions.openRename();
        return true;
      }
    }

    if (matchesShortcut('Delete', event)) {
      event.preventDefault();
      void this.actions.deleteSelectedItems();
      return true;
    }

    if (matchesShortcut('F5 / Ctrl + R', event)) {
      event.preventDefault();
      this.tabSvc.refresh(this.tabSvc.activePaneIndex());
      return true;
    }

    if (matchesShortcut('Ctrl + Shift + N', event)) {
      event.preventDefault();
      void this.actions.openNewFolder();
      return true;
    }

    if (matchesShortcut('Alt + Enter', event)) {
      event.preventDefault();
      this.actions.openPropertiesDialog('contextMenu');
      return true;
    }

    if (matchesShortcut('Ctrl + /', event)) {
      event.preventDefault();
      this.tabSvc.toggleSplit();
      return true;
    }

    if (matchesShortcut('Ctrl + I', event) && this.tabSvc.isSplitEnabled()) {
      event.preventDefault();
      this.tabSvc.switchPane(this.tabSvc.activePaneIndex() === 0 ? 1 : 0);
      this.callbacks.focusFiles();
      return true;
    }

    if (matchesShortcut('Ctrl + F', event)) {
      event.preventDefault();
      this.callbacks.toggleSearch();
      return true;
    }

    if (matchesShortcut('Ctrl + H', event)) {
      event.preventDefault();
      this.settings.toggleShowHidden(!this.settings.showHidden());
      return true;
    }

    return false;
  }
}
