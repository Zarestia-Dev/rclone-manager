import { inject, Injectable } from '@angular/core';
import { NautilusService } from './nautilus.service';
import { NautilusTabService } from './nautilus-tab.service';
import { FileBrowserItem, Entry, fileBrowserItemKey } from '@app/types';

@Injectable()
export class NautilusSelectionService {
  private readonly tabSvc = inject(NautilusTabService);
  private readonly nautilusService = inject(NautilusService);

  private lastSelectedKey: Record<0 | 1, string | null> = { 0: null, 1: null };

  isItemSelectable(item: Entry): boolean {
    const state = this.nautilusService.filePickerState();
    if (!state.isOpen) return true;
    const opts = state.options;
    if (!opts) return true;

    // Folders are always selectable and navigable in picker mode
    if (item.IsDir) return true;

    // When picking folders only, files are not selectable
    if (opts.selection === 'folders') return false;

    // Check allowed file extensions
    if (opts.allowedExtensions?.length) {
      const name = item.Name.toLowerCase();
      if (
        !opts.allowedExtensions.some(ext => {
          const normalized = ext.startsWith('.') ? ext.toLowerCase() : `.${ext.toLowerCase()}`;
          return name.endsWith(normalized);
        })
      ) {
        return false;
      }
    }
    return true;
  }

  getSelectedItemsList(currentFiles: FileBrowserItem[]): FileBrowserItem[] {
    const selection = this.tabSvc.activeSelection();
    return currentFiles.filter((item: FileBrowserItem) => selection.has(fileBrowserItemKey(item)));
  }

  handleItemClick(
    item: FileBrowserItem,
    event: Pick<MouseEvent, 'shiftKey' | 'ctrlKey' | 'metaKey'>,
    index: number,
    paneIndex: 0 | 1,
    currentFiles: FileBrowserItem[]
  ): void {
    if (this.nautilusService.filePickerState().isOpen && !this.isItemSelectable(item.entry)) return;

    if (this.tabSvc.activePaneIndex() !== paneIndex) {
      this.tabSvc.switchPane(paneIndex);
    }

    const currentSel =
      paneIndex === 0 ? this.tabSvc.selectedItems() : this.tabSvc.selectedItemsRight();
    const pickerState = this.nautilusService.filePickerState();
    const isPicker = pickerState.isOpen;
    const multi = !isPicker || !!pickerState.options?.multi;
    const isFileOnlyPicker = isPicker && pickerState.options?.selection === 'files';
    const itemKey = fileBrowserItemKey(item);
    const newSel = new Set<string>();

    const anchor = this.lastSelectedKey[paneIndex];
    const lastIdx =
      anchor && currentSel.has(anchor)
        ? currentFiles.findIndex(f => fileBrowserItemKey(f) === anchor)
        : -1;
    if (event.shiftKey && lastIdx >= 0 && multi) {
      if (event.ctrlKey || event.metaKey) {
        currentSel.forEach(k => newSel.add(k));
      }
      const safeLastIdx = Math.max(0, Math.min(lastIdx, currentFiles.length - 1));
      const safeIdx = Math.max(0, Math.min(index, currentFiles.length - 1));
      const start = Math.min(safeLastIdx, safeIdx);
      const end = Math.max(safeLastIdx, safeIdx);
      for (let i = start; i <= end; i++) {
        const f = currentFiles[i];
        if (f && this.isItemSelectable(f.entry) && (!isFileOnlyPicker || !f.entry.IsDir)) {
          newSel.add(fileBrowserItemKey(f));
        }
      }
    } else if ((event.ctrlKey || event.metaKey) && multi) {
      currentSel.forEach(k => newSel.add(k));
      if (newSel.has(itemKey)) {
        newSel.delete(itemKey);
      } else if (!isFileOnlyPicker || !item.entry.IsDir) {
        newSel.add(itemKey);
      }
      this.lastSelectedKey[paneIndex] = itemKey;
    } else {
      newSel.add(itemKey);
      this.lastSelectedKey[paneIndex] = itemKey;
    }

    this.tabSvc.syncSelection(newSel, paneIndex);
  }

  handleContextItem(
    item: FileBrowserItem | null,
    paneIndex: 0 | 1,
    currentFiles: FileBrowserItem[]
  ): void {
    if (this.tabSvc.activePaneIndex() !== paneIndex) {
      this.tabSvc.switchPane(paneIndex);
    }
    if (item && this.isItemSelectable(item.entry)) {
      const currentSelection =
        paneIndex === 0 ? this.tabSvc.selectedItems() : this.tabSvc.selectedItemsRight();
      if (!currentSelection.has(fileBrowserItemKey(item))) {
        this.tabSvc.syncSelection(new Set<string>([fileBrowserItemKey(item)]), paneIndex);
        this.lastSelectedKey[paneIndex] = currentFiles.some(
          f => fileBrowserItemKey(f) === fileBrowserItemKey(item)
        )
          ? fileBrowserItemKey(item)
          : null;
      }
    }
  }

  /** Unselects what the pane no longer lists: a search or a reload took it out of view. */
  keepListed(paneIndex: 0 | 1, files: FileBrowserItem[]): void {
    const selection =
      paneIndex === 0 ? this.tabSvc.selectedItems() : this.tabSvc.selectedItemsRight();
    const listed = new Set(files.map(fileBrowserItemKey));
    const kept = [...selection].filter(key => listed.has(key));
    if (kept.length !== selection.size) this.tabSvc.syncSelection(new Set(kept), paneIndex);
  }

  clearSelection(paneIndex?: 0 | 1): void {
    this.tabSvc.syncSelection(new Set(), paneIndex);
    if (paneIndex !== undefined) {
      this.lastSelectedKey[paneIndex] = null;
    } else {
      this.lastSelectedKey[0] = null;
      this.lastSelectedKey[1] = null;
    }
  }

  updateSelection(keys: Set<string>, paneIndex: 0 | 1, files: FileBrowserItem[]): void {
    const picker = this.nautilusService.filePickerState();
    const items = files.filter(
      item =>
        keys.has(fileBrowserItemKey(item)) &&
        this.isItemSelectable(item.entry) &&
        !(picker.isOpen && picker.options?.selection === 'files' && item.entry.IsDir)
    );
    const allowed = picker.isOpen && !picker.options?.multi ? items.slice(0, 1) : items;
    this.tabSvc.syncSelection(new Set(allowed.map(item => fileBrowserItemKey(item))), paneIndex);
    this.lastSelectedKey[paneIndex] = null;
  }

  selectAll(paneIndex: 0 | 1, currentFiles: FileBrowserItem[]): void {
    const picker = this.nautilusService.filePickerState();
    if (picker.isOpen && !picker.options?.multi) return;
    const isFileOnlyPicker = picker.isOpen && picker.options?.selection === 'files';

    const selectableFiles = currentFiles.filter(
      f => this.isItemSelectable(f.entry) && (!isFileOnlyPicker || !f.entry.IsDir)
    );
    this.tabSvc.syncSelection(new Set(selectableFiles.map(f => fileBrowserItemKey(f))), paneIndex);
  }
}
