import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { FileBrowserItem } from '@app/types';
import { NautilusActionsService } from 'src/app/services/ui/nautilus-actions.service';
import { NautilusFileOperationsService } from 'src/app/services/ui/nautilus-file-operations.service';
import { NautilusSelectionService } from 'src/app/services/ui/nautilus-selection.service';
import { NautilusService } from 'src/app/services/ui/nautilus.service';
import { NautilusSettingsService } from 'src/app/services/ui/nautilus-settings.service';
import { NautilusTabService } from 'src/app/services/ui/nautilus-tab.service';
import { KeyboardCallbacks, NautilusKeyboardDirective } from './nautilus-keyboard.directive';

@Component({ template: '', hostDirectives: [NautilusKeyboardDirective] })
class Host {}

const item = { entry: { Name: 'a.txt', Path: 'a.txt', IsDir: false } } as FileBrowserItem;

describe('NautilusKeyboardDirective', () => {
  const activeSelection = signal(new Set<string>());
  const showHidden = signal(false);
  let selected: FileBrowserItem[];
  let callbacks: Record<keyof KeyboardCallbacks, ReturnType<typeof vi.fn>>;
  const actions = {
    deleteSelectedItems: vi.fn(),
    openRename: vi.fn(),
    openNewFolder: vi.fn(),
    openPropertiesDialog: vi.fn(),
    openContextMenuOpenInNewTab: vi.fn(),
    openContextMenuOpenInNewWindow: vi.fn(),
  };
  const tabSvc = {
    activePaneIndex: signal(1),
    activeSelection,
    refresh: vi.fn(),
    toggleSplit: vi.fn(),
    isSplitEnabled: signal(true),
    switchPane: vi.fn(),
  };
  const fileOps = { copyItems: vi.fn(), cutItems: vi.fn(), clearClipboard: vi.fn() };
  const selectionSvc = { clearSelection: vi.fn() };
  const settings = { showHidden, toggleShowHidden: vi.fn() };

  function press(key: string, init: KeyboardEventInit = {}, target: EventTarget = window): void {
    target.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, ...init }));
  }

  beforeEach(() => {
    vi.clearAllMocks();
    activeSelection.set(new Set());
    selected = [];
    TestBed.configureTestingModule({
      providers: [
        { provide: NautilusService, useValue: { closeFilePicker: vi.fn() } },
        { provide: NautilusTabService, useValue: tabSvc },
        { provide: NautilusFileOperationsService, useValue: fileOps },
        { provide: NautilusActionsService, useValue: actions },
        { provide: NautilusSelectionService, useValue: selectionSvc },
        { provide: NautilusSettingsService, useValue: settings },
      ],
    });
    const fixture = TestBed.createComponent(Host);
    fixture.detectChanges();
    const directive = fixture.debugElement.injector.get(NautilusKeyboardDirective);
    callbacks = {
      navigateTo: vi.fn(),
      goBack: vi.fn(),
      goForward: vi.fn(),
      getSelectedItems: vi.fn(() => selected),
      setContextItem: vi.fn(),
      selectAll: vi.fn(),
      pasteItems: vi.fn(),
      toggleSearch: vi.fn(),
      isEditingPath: vi.fn(),
      pathSegments: vi.fn(),
      isPickerMode: vi.fn(() => false),
      isSearchMode: vi.fn(() => false),
      navigateToSegment: vi.fn(),
      focusFiles: vi.fn(),
    };
    directive.register(callbacks as unknown as KeyboardCallbacks);
  });

  it('deletes the selection with Delete', () => {
    press('Delete');
    expect(actions.deleteSelectedItems).toHaveBeenCalledOnce();
  });

  it('reloads the active pane with F5', () => {
    press('F5');
    expect(tabSvc.refresh).toHaveBeenCalledExactlyOnceWith(1);
  });

  it('flips the hidden files with Ctrl+H', () => {
    press('h', { ctrlKey: true });
    expect(settings.toggleShowHidden).toHaveBeenCalledExactlyOnceWith(true);
  });

  it('splits the view with Ctrl+/', () => {
    press('/', { ctrlKey: true });
    expect(tabSvc.toggleSplit).toHaveBeenCalledOnce();
  });

  it('moves to the other pane and its files with Ctrl+I, only while the view is split', () => {
    press('i', { ctrlKey: true });
    expect(tabSvc.switchPane).toHaveBeenCalledExactlyOnceWith(0);
    expect(callbacks.focusFiles).toHaveBeenCalledOnce();

    tabSvc.isSplitEnabled.set(false);
    press('i', { ctrlKey: true });
    expect(tabSvc.switchPane).toHaveBeenCalledOnce();
    tabSvc.isSplitEnabled.set(true);
  });

  it('copies what the file browser says is selected', () => {
    selected = [item];
    press('c', { ctrlKey: true });
    expect(fileOps.copyItems).toHaveBeenCalledExactlyOnceWith([item]);
  });

  it('lets Escape clear the selection first and the clipboard after', () => {
    activeSelection.set(new Set(['a.txt']));
    press('Escape');
    expect(selectionSvc.clearSelection).toHaveBeenCalledOnce();
    expect(fileOps.clearClipboard).not.toHaveBeenCalled();

    activeSelection.set(new Set());
    press('Escape');
    expect(fileOps.clearClipboard).toHaveBeenCalledOnce();
  });

  it('closes the picker with Escape before the dialog under it sees the key', () => {
    const dialog = vi.fn();
    document.addEventListener('keydown', dialog);
    press('Escape', {}, document.body);
    expect(dialog).toHaveBeenCalledOnce();

    callbacks.isPickerMode.mockReturnValue(true);
    press('Escape', {}, document.body);
    document.removeEventListener('keydown', dialog);
    expect(TestBed.inject(NautilusService).closeFilePicker).toHaveBeenCalledExactlyOnceWith(null);
    expect(dialog).toHaveBeenCalledOnce();
  });

  it('renames only a single selected item with F2', () => {
    selected = [item, item];
    press('F2');
    expect(actions.openRename).not.toHaveBeenCalled();

    selected = [item];
    press('F2');
    expect(callbacks.setContextItem).toHaveBeenCalledExactlyOnceWith(item);
    expect(actions.openRename).toHaveBeenCalledOnce();
  });

  it('opens an item in a new tab with Ctrl+Enter', () => {
    selected = [item];
    press('Enter', { ctrlKey: true });
    expect(actions.openContextMenuOpenInNewTab).toHaveBeenCalledOnce();
    expect(callbacks.navigateTo).not.toHaveBeenCalled();
  });

  it('leaves the keys to a text field', () => {
    const input = document.createElement('input');
    document.body.appendChild(input);
    press('Delete', {}, input);
    press('F5', {}, input);
    input.remove();
    expect(actions.deleteSelectedItems).not.toHaveBeenCalled();
    expect(tabSvc.refresh).not.toHaveBeenCalled();
  });
});
