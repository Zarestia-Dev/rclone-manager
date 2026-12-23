import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { signal, WritableSignal } from '@angular/core';
import { ExplorerRoot, FileBrowserItem } from '@app/types';
import { NautilusComponent } from './nautilus.component';

describe('Nautilus folder navigation', () => {
  const roots: ExplorerRoot[] = [
    { name: 'C:\\', label: 'Windows', type: 'local', isLocal: true },
    { name: '/', label: 'Unix', type: 'local', isLocal: true },
    { name: '/mnt/data', label: 'Mounted volume', type: 'local', isLocal: true },
    { name: 'drive', label: 'Cloud', type: 'drive', isLocal: false },
  ];
  const pane = { remote: null as ExplorerRoot | null };
  const tabSvc = {
    activeTabIndex: (): number => 0,
    activePaneIndex: vi.fn(() => 0),
    tabs: (): { left: typeof pane; right: typeof pane }[] => [{ left: pane, right: pane }],
    createTab: vi.fn(),
    openFolder: vi.fn(),
  };
  const context = {
    tabSvc,
    nautilusService: { lookupRemoteByName: vi.fn() },
    notificationService: { showError: vi.fn() },
    translate: { instant: vi.fn((key: string) => key) },
  };

  const folder = (root: ExplorerRoot, path: string): FileBrowserItem => ({
    entry: {
      ID: '',
      Name: 'Folder',
      Path: path,
      IsDir: true,
      Size: -1,
      ModTime: '',
      MimeType: 'inode/directory',
    },
    meta: { remote: root.name, isLocal: root.isLocal },
  });

  function open(item: FileBrowserItem, newTab = false): void {
    NautilusComponent.prototype['navigateTo'].call(
      context as unknown as NautilusComponent,
      item,
      newTab
    );
  }

  beforeEach(() => {
    vi.clearAllMocks();
    pane.remote = null;
    tabSvc.activePaneIndex.mockReturnValue(0);
    context.nautilusService.lookupRemoteByName.mockImplementation(
      (name: string) => roots.find(root => root.name === name) ?? null
    );
  });

  for (const root of roots) {
    for (const path of ['', 'Users/Test/My files #1/ç']) {
      it.each([0, 1])(`opens starred ${root.name}:${path} in pane %s`, paneIndex => {
        tabSvc.activePaneIndex.mockReturnValue(paneIndex);
        open(folder(root, path));
        expect(tabSvc.openFolder).toHaveBeenCalledExactlyOnceWith(root, path);
      });

      it(`opens starred ${root.name}:${path} in a new tab`, () => {
        open(folder(root, path), true);
        expect(tabSvc.createTab).toHaveBeenCalledExactlyOnceWith(root, path);
        expect(tabSvc.openFolder).not.toHaveBeenCalled();
      });
    }
  }

  it('preserves the root when navigating an ordinary folder', () => {
    pane.remote = roots[0];
    open(folder(roots[0], 'Users/Test'));
    expect(tabSvc.openFolder).toHaveBeenCalledExactlyOnceWith(roots[0], 'Users/Test');
  });

  it.each([false, true])('reports an unavailable starred root (new tab: %s)', newTab => {
    open(folder({ ...roots[3], name: 'removed' }, 'folder'), newTab);
    expect(context.notificationService.showError).toHaveBeenCalledOnce();
    expect(tabSvc.openFolder).not.toHaveBeenCalled();
    expect(tabSvc.createTab).not.toHaveBeenCalled();
  });
});

describe('Nautilus paste destination', () => {
  const remote: ExplorerRoot = { name: '/', label: 'Unix', type: 'local', isLocal: true };
  const target: FileBrowserItem = {
    entry: {
      ID: '',
      Name: 'files',
      Path: 'home/test/files',
      IsDir: true,
      Size: -1,
      ModTime: '',
      MimeType: '',
    },
    meta: { remote: '/', isLocal: true },
  };
  const context = {
    actions: { contextMenuItem: vi.fn() },
    tabSvc: { activeRemote: vi.fn(), activePath: (): string => 'other', refreshPath: vi.fn() },
    nautilusService: { lookupRemoteByName: vi.fn() },
    fileOps: { pasteItems: vi.fn() },
    allRemotesLookup: (): ExplorerRoot[] => [remote],
  };
  beforeEach(() => {
    vi.clearAllMocks();
    context.actions.contextMenuItem.mockReturnValue(null);
    context.tabSvc.activeRemote.mockReturnValue(null);
    context.nautilusService.lookupRemoteByName.mockReturnValue(remote);
  });
  it.each([true, false])(
    'uses the complete starred target location (explicit target: %s)',
    async explicit => {
      if (!explicit) context.actions.contextMenuItem.mockReturnValue(target);
      await NautilusComponent.prototype['pasteItems'].call(
        context as unknown as NautilusComponent,
        explicit ? target : undefined
      );
      expect(context.fileOps.pasteItems).toHaveBeenCalledExactlyOnceWith(
        remote,
        target.entry.Path,
        [remote]
      );
      expect(context.tabSvc.refreshPath).toHaveBeenCalledWith('/', target.entry.Path);
    }
  );
  it('pastes into the current directory when no folder is targeted', async () => {
    context.tabSvc.activeRemote.mockReturnValue(remote);
    await NautilusComponent.prototype['pasteItems'].call(context as unknown as NautilusComponent);
    expect(context.fileOps.pasteItems).toHaveBeenCalledExactlyOnceWith(remote, 'other', [remote]);
  });
  it('does not paste into the virtual starred background', async () => {
    await NautilusComponent.prototype['pasteItems'].call(context as unknown as NautilusComponent);
    expect(context.fileOps.pasteItems).not.toHaveBeenCalled();
  });
  it('does not fall back to the current root when the target is unavailable', async () => {
    context.tabSvc.activeRemote.mockReturnValue(remote);
    context.nautilusService.lookupRemoteByName.mockReturnValue(null);
    await NautilusComponent.prototype['pasteItems'].call(
      context as unknown as NautilusComponent,
      target
    );
    expect(context.fileOps.pasteItems).not.toHaveBeenCalled();
  });
});

describe('Nautilus skip to files', () => {
  let host: HTMLElement;
  const context = {
    host: { nativeElement: null as unknown as HTMLElement },
    tabSvc: { activePaneIndex: vi.fn((): 0 | 1 => 0) },
  };

  function skip(): void {
    NautilusComponent.prototype['skipToFiles'].call(context as unknown as NautilusComponent);
  }

  function pane(index: number, items: string[], tabStop = items[0]): HTMLElement {
    const wrapper = document.createElement('div');
    wrapper.setAttribute('data-pane-index', String(index));
    const list = document.createElement('div');
    list.className = 'nautilus-grid';
    list.tabIndex = items.length ? -1 : 0;
    for (const key of items) {
      const item = document.createElement('div');
      item.setAttribute('data-item-key', key);
      item.tabIndex = key === tabStop ? 0 : -1;
      list.appendChild(item);
    }
    wrapper.appendChild(list);
    return wrapper;
  }

  beforeEach(() => {
    host = document.createElement('div');
    const content = document.createElement('div');
    content.className = 'nautilus-content';
    host.appendChild(content);
    document.body.appendChild(host);
    context.host.nativeElement = host;
    context.tabSvc.activePaneIndex.mockReturnValue(0);
  });

  afterEach(() => host.remove());

  const content = (): HTMLElement => host.querySelector('.nautilus-content') as HTMLElement;
  const focusedKey = (): string | null =>
    (document.activeElement as HTMLElement | null)?.getAttribute('data-item-key') ?? null;

  it("focuses the item in the active pane's tab order", () => {
    content().append(pane(0, ['a', 'b']), pane(1, ['c', 'd'], 'd'));
    context.tabSvc.activePaneIndex.mockReturnValue(1);
    skip();
    expect(focusedKey()).toBe('d');
  });

  it('focuses an empty pane itself', () => {
    content().append(pane(0, []));
    skip();
    expect(document.activeElement).toBe(host.querySelector('.nautilus-grid'));
  });

  it('falls back to the first pane when the active one is not shown', () => {
    content().append(pane(0, ['a', 'b'], 'b'));
    context.tabSvc.activePaneIndex.mockReturnValue(1);
    skip();
    expect(focusedKey()).toBe('b');
  });

  it('does nothing while no pane is rendered', () => {
    const before = document.activeElement;
    skip();
    expect(document.activeElement).toBe(before);
  });
});

describe('Nautilus split divider gestures', () => {
  const context = {
    tabSvc: { splitDividerPos: signal(50) },
    settings: { saveSplitDividerPos: vi.fn() },
    setSplitDividerPosition: NautilusComponent.prototype['setSplitDividerPosition'],
    _splitDragCleanup: undefined as (() => void) | undefined,
  };
  let container: HTMLElement;
  let divider: HTMLElement;
  let previousCursor: string;

  function pointer(type: string, x: number, pointerId = 1, button = 0): PointerEvent {
    return Object.assign(
      new MouseEvent(type, { bubbles: true, cancelable: true, clientX: x, button }),
      { pointerId }
    ) as PointerEvent;
  }

  function start(x = 300, pointerId = 1, button = 0): void {
    divider.dispatchEvent(pointer('pointerdown', x, pointerId, button));
  }

  beforeEach(() => {
    context.tabSvc.splitDividerPos.set(50);
    context.settings.saveSplitDividerPos.mockClear();
    previousCursor = document.body.style.cursor;
    document.body.style.cursor = 'crosshair';
    container = document.createElement('div');
    divider = document.createElement('div');
    container.appendChild(divider);
    vi.spyOn(container, 'getBoundingClientRect').mockReturnValue(new DOMRect(100, 0, 400, 300));
    divider.addEventListener('pointerdown', event => {
      NautilusComponent.prototype.onSplitDividerDrag.call(
        context as unknown as NautilusComponent,
        event as PointerEvent
      );
    });
  });

  afterEach(() => {
    context._splitDragCleanup?.();
    document.body.style.cursor = previousCursor;
    vi.restoreAllMocks();
  });

  describe('from the keyboard', () => {
    function key(name: string, init: KeyboardEventInit = {}): KeyboardEvent {
      const event = new KeyboardEvent('keydown', { key: name, cancelable: true, ...init });
      NautilusComponent.prototype.onSplitDividerKey.call(
        context as unknown as NautilusComponent,
        event
      );
      return event;
    }

    it.each([
      ['ArrowLeft', 45],
      ['ArrowRight', 55],
      ['Home', 20],
      ['End', 80],
    ])('%s moves the divider to %s percent and saves it', (name, expected) => {
      const event = key(name);
      expect(event.defaultPrevented).toBe(true);
      expect(context.tabSvc.splitDividerPos()).toBe(expected);
      expect(context.settings.saveSplitDividerPos).toHaveBeenCalledExactlyOnceWith(expected);
    });

    it('stops at the limits without saving again', () => {
      context.tabSvc.splitDividerPos.set(22);
      key('ArrowLeft');
      expect(context.tabSvc.splitDividerPos()).toBe(20);
      key('ArrowLeft');
      expect(context.tabSvc.splitDividerPos()).toBe(20);
      expect(context.settings.saveSplitDividerPos).toHaveBeenCalledOnce();
    });

    it('leaves other keys and shortcuts with a modifier alone', () => {
      expect(key('Tab').defaultPrevented).toBe(false);
      expect(key('ArrowLeft', { ctrlKey: true }).defaultPrevented).toBe(false);
      expect(key('ArrowRight', { altKey: true }).defaultPrevented).toBe(false);
      expect(context.tabSvc.splitDividerPos()).toBe(50);
      expect(context.settings.saveSplitDividerPos).not.toHaveBeenCalled();
    });
  });

  it('resizes relative to the container and saves the final release position once', () => {
    start();
    window.dispatchEvent(pointer('pointermove', 340));
    expect(context.tabSvc.splitDividerPos()).toBe(60);
    expect(context.settings.saveSplitDividerPos).not.toHaveBeenCalled();
    window.dispatchEvent(pointer('pointerup', 380));
    expect(context.tabSvc.splitDividerPos()).toBe(70);
    expect(context.settings.saveSplitDividerPos).toHaveBeenCalledExactlyOnceWith(70);
    expect(document.body.style.cursor).toBe('crosshair');
    window.dispatchEvent(pointer('pointermove', 200));
    window.dispatchEvent(pointer('pointerup', 200));
    expect(context.tabSvc.splitDividerPos()).toBe(70);
    expect(context.settings.saveSplitDividerPos).toHaveBeenCalledOnce();
  });

  it.each([
    [0, 20],
    [600, 80],
  ])('clamps a release at %s to %s percent', (x, expected) => {
    start();
    window.dispatchEvent(pointer('pointerup', x));
    expect(context.tabSvc.splitDividerPos()).toBe(expected);
    expect(context.settings.saveSplitDividerPos).toHaveBeenCalledExactlyOnceWith(expected);
  });

  it('does not resize or persist a click below the movement threshold', () => {
    start();
    window.dispatchEvent(pointer('pointermove', 307));
    window.dispatchEvent(pointer('pointerup', 303));
    expect(context.tabSvc.splitDividerPos()).toBe(50);
    expect(context.settings.saveSplitDividerPos).not.toHaveBeenCalled();
    expect(document.body.style.cursor).toBe('crosshair');
  });

  it.each([1, 2])('ignores mouse button %s', button => {
    start(300, 1, button);
    window.dispatchEvent(pointer('pointermove', 400));
    window.dispatchEvent(pointer('pointerup', 400));
    expect(context.tabSvc.splitDividerPos()).toBe(50);
    expect(context.settings.saveSplitDividerPos).not.toHaveBeenCalled();
    expect(document.body.style.cursor).toBe('crosshair');
  });

  it('ignores movement, release and cancellation from a different pointer', () => {
    start();
    window.dispatchEvent(pointer('pointermove', 400, 2));
    window.dispatchEvent(pointer('pointerup', 400, 2));
    window.dispatchEvent(pointer('pointercancel', 400, 2));
    expect(context.tabSvc.splitDividerPos()).toBe(50);
    expect(document.body.style.cursor).toBe('col-resize');
    window.dispatchEvent(pointer('pointerup', 340));
    expect(context.settings.saveSplitDividerPos).toHaveBeenCalledExactlyOnceWith(60);
  });

  it.each(['pointercancel', 'blur', 'cleanup'])(
    'removes listeners and restores the cursor on %s without saving',
    action => {
      start();
      window.dispatchEvent(pointer('pointermove', 340));
      if (action === 'cleanup') context._splitDragCleanup?.();
      else if (action === 'blur') window.dispatchEvent(new Event('blur'));
      else window.dispatchEvent(pointer('pointercancel', 340));
      window.dispatchEvent(pointer('pointermove', 400));
      window.dispatchEvent(pointer('pointerup', 400));
      expect(context.tabSvc.splitDividerPos()).toBe(60);
      expect(context.settings.saveSplitDividerPos).not.toHaveBeenCalled();
      expect(document.body.style.cursor).toBe('crosshair');
      expect(context._splitDragCleanup).toBeUndefined();
    }
  );

  it('replaces a previous gesture without leaving its listeners active', () => {
    start();
    start(300, 2);
    window.dispatchEvent(pointer('pointermove', 400, 1));
    window.dispatchEvent(pointer('pointerup', 400, 1));
    expect(context.tabSvc.splitDividerPos()).toBe(50);
    window.dispatchEvent(pointer('pointerup', 340, 2));
    expect(context.settings.saveSplitDividerPos).toHaveBeenCalledExactlyOnceWith(60);
    expect(document.body.style.cursor).toBe('crosshair');
  });

  it('ignores zero-width containers instead of storing an invalid ratio', () => {
    vi.mocked(container.getBoundingClientRect).mockReturnValue(new DOMRect(100, 0, 0, 300));
    start();
    window.dispatchEvent(pointer('pointermove', 400));
    window.dispatchEvent(pointer('pointerup', 400));
    expect(context.tabSvc.splitDividerPos()).toBe(50);
    expect(context.settings.saveSplitDividerPos).not.toHaveBeenCalled();
  });

  it('ignores a divider that has no parent container', () => {
    divider.remove();
    start();
    window.dispatchEvent(pointer('pointerup', 400));
    expect(context.settings.saveSplitDividerPos).not.toHaveBeenCalled();
    expect(context._splitDragCleanup).toBeUndefined();
    expect(document.body.style.cursor).toBe('crosshair');
  });
});

describe('Nautilus keyboard selection in a pane', () => {
  it('selects through the selection service and never opens the item', () => {
    const files = [{ entry: { Path: 'a' } }, { entry: { Path: 'b' } }] as FileBrowserItem[];
    const context = {
      getActivePaneFiles: vi.fn(() => files),
      selectionSvc: { handleItemClick: vi.fn() },
      isMobile: (): boolean => true,
      navigateTo: vi.fn(),
    };
    const modifiers = { shiftKey: true, ctrlKey: false, metaKey: false };

    NautilusComponent.prototype.onItemSelect.call(
      context as unknown as NautilusComponent,
      files[1],
      modifiers,
      1,
      1
    );

    expect(context.getActivePaneFiles).toHaveBeenCalledWith(1);
    expect(context.selectionSvc.handleItemClick).toHaveBeenCalledExactlyOnceWith(
      files[1],
      modifiers,
      1,
      1,
      files
    );
    expect(context.navigateTo).not.toHaveBeenCalled();
  });
});

describe('Nautilus tap on a phone', () => {
  const folder = { entry: { Path: 'dir', IsDir: true } } as FileBrowserItem;
  const file = { entry: { Path: 'a.txt', IsDir: false } } as FileBrowserItem;
  const ctrl = { shiftKey: false, ctrlKey: true, metaKey: false };

  function tap(
    item: FileBrowserItem,
    state: {
      isSelecting: boolean;
      isPickerMode?: boolean;
      isMobile?: boolean;
      selection?: 'files' | 'folders' | 'both';
      multi?: boolean;
      activePane?: 0 | 1;
    }
  ): {
    handleItemClick: ReturnType<typeof vi.fn>;
    navigateTo: ReturnType<typeof vi.fn>;
    switchPane: ReturnType<typeof vi.fn>;
  } {
    const context = {
      getActivePaneFiles: vi.fn(() => [item]),
      selectionSvc: { handleItemClick: vi.fn() },
      tabSvc: { activePaneIndex: (): number => state.activePane ?? 0, switchPane: vi.fn() },
      isMobile: (): boolean => state.isMobile ?? true,
      isSelecting: (): boolean => state.isSelecting,
      isPickerMode: (): boolean => state.isPickerMode ?? false,
      pickerOptions: (): { multi: boolean; selection?: string } => ({
        multi: state.multi ?? true,
        selection: state.selection,
      }),
      navigateTo: vi.fn(),
    };
    NautilusComponent.prototype.onItemClick.call(
      context as unknown as NautilusComponent,
      item,
      new MouseEvent('click'),
      0,
      1
    );
    return {
      handleItemClick: context.selectionSvc.handleItemClick,
      navigateTo: context.navigateTo,
      switchPane: context.tabSvc.switchPane,
    };
  }

  it.each([file, folder])(
    'opens $entry.Path without selecting it when nothing is selected',
    item => {
      const { handleItemClick, navigateTo } = tap(item, { isSelecting: false, activePane: 1 });
      expect(handleItemClick).not.toHaveBeenCalled();
      expect(navigateTo).toHaveBeenCalledWith(item);
    }
  );

  it('moves to the pane of the item it opens', () => {
    const { switchPane, navigateTo } = tap(file, { isSelecting: false, activePane: 0 });
    expect(switchPane).toHaveBeenCalledWith(1);
    expect(navigateTo).toHaveBeenCalledWith(file);
  });

  it('selects the file a single-item picker opens', () => {
    const { handleItemClick, navigateTo } = tap(file, {
      isSelecting: false,
      isPickerMode: true,
      multi: false,
    });
    expect(handleItemClick.mock.calls[0][1]).toBeInstanceOf(MouseEvent);
    expect(navigateTo).toHaveBeenCalledWith(file);
  });

  it('toggles the item without opening it while something is selected', () => {
    const { handleItemClick, navigateTo } = tap(folder, { isSelecting: true });
    expect(handleItemClick.mock.calls[0][1]).toEqual(ctrl);
    expect(navigateTo).not.toHaveBeenCalled();
  });

  it('opens a folder of a files-only picker while files are selected', () => {
    const { handleItemClick, navigateTo } = tap(folder, {
      isSelecting: true,
      isPickerMode: true,
      selection: 'files',
    });
    expect(handleItemClick.mock.calls[0][1]).toBeInstanceOf(MouseEvent);
    expect(navigateTo).toHaveBeenCalledWith(folder);
  });

  it.each(['folders', 'both'] as const)(
    'toggles a folder of a picker that selects %s',
    selection => {
      const { handleItemClick, navigateTo } = tap(folder, {
        isSelecting: true,
        isPickerMode: true,
        selection,
      });
      expect(handleItemClick.mock.calls[0][1]).toEqual(ctrl);
      expect(navigateTo).not.toHaveBeenCalled();
    }
  );

  it('toggles a file of a multi picker', () => {
    const { handleItemClick, navigateTo } = tap(file, { isSelecting: true, isPickerMode: true });
    expect(handleItemClick.mock.calls[0][1]).toEqual(ctrl);
    expect(navigateTo).not.toHaveBeenCalled();
  });

  it('does not navigate on a click in a wide window', () => {
    const { navigateTo } = tap(file, { isSelecting: false, isMobile: false });
    expect(navigateTo).not.toHaveBeenCalled();
  });
});

describe('Nautilus tap beside the items', () => {
  function tapBeside(isSelecting: boolean): ReturnType<typeof vi.fn> {
    const clearSelection = vi.fn();
    NautilusComponent.prototype['onBackgroundTap'].call(
      { isSelecting: () => isSelecting, selectionSvc: { clearSelection } },
      1
    );
    return clearSelection;
  }

  it('ends the selection', () => {
    expect(tapBeside(false)).toHaveBeenCalledWith(1);
  });

  it('keeps the selection while the selection bar is up', () => {
    expect(tapBeside(true)).not.toHaveBeenCalled();
  });
});

describe('Nautilus sorting', () => {
  const item = (name: string, size: number, modified: string, isDir = false): FileBrowserItem => ({
    entry: {
      ID: '',
      Name: name,
      Path: name,
      IsDir: isDir,
      Size: size,
      ModTime: modified,
      MimeType: '',
    },
    meta: { remote: 'drive', isLocal: false },
  });
  const files = [
    item('b10.txt', 5, '2026-01-02T00:00:00Z'),
    item('.hidden', 1, '2026-01-09T00:00:00Z'),
    item('b2.txt', 9, '2026-01-01T00:00:00Z'),
    item('Zdir', -1, '2026-01-05T00:00:00Z', true),
    item('.hiddendir', -1, '2026-01-06T00:00:00Z', true),
  ];

  function sort(column: string, ascending: boolean): string[] {
    const context = {
      settings: { sortColumn: (): string => column, sortAscending: (): boolean => ascending },
      getItemKey: (entry: FileBrowserItem): string => entry.entry.Path,
    };
    return NautilusComponent.prototype['_sortFiles']
      .call(context as unknown as NautilusComponent, files)
      .map(entry => entry.entry.Name);
  }

  it('puts folders first and hidden items last, comparing numbers inside names', () => {
    expect(sort('name', true)).toEqual(['Zdir', '.hiddendir', 'b2.txt', 'b10.txt', '.hidden']);
    expect(sort('name', false)).toEqual(['Zdir', '.hiddendir', 'b10.txt', 'b2.txt', '.hidden']);
  });

  it('sorts by size and by modification time', () => {
    expect(sort('size', true).slice(2)).toEqual(['b10.txt', 'b2.txt', '.hidden']);
    expect(sort('modified', true)).toEqual(['Zdir', '.hiddendir', 'b2.txt', 'b10.txt', '.hidden']);
    expect(sort('modified', false).slice(2)).toEqual(['b10.txt', 'b2.txt', '.hidden']);
  });

  it('sorts by type', () => {
    const mimes: Record<string, string | undefined> = {
      'b10.txt': 'text/plain',
      'b2.txt': 'image/png',
      '.hidden': 'application/json',
    };
    const typed = files.map(file => ({
      ...file,
      entry: { ...file.entry, MimeType: mimes[file.entry.Name] as string },
    }));
    const context = {
      settings: { sortColumn: (): string => 'type', sortAscending: (): boolean => true },
    };
    const order = (ascending: boolean): string[] => {
      context.settings.sortAscending = (): boolean => ascending;
      return NautilusComponent.prototype['_sortFiles']
        .call(context as unknown as NautilusComponent, typed)
        .map(entry => entry.entry.Name);
    };
    expect(order(true)).toEqual(['Zdir', '.hiddendir', 'b2.txt', 'b10.txt', '.hidden']);
    expect(order(false)).toEqual(['Zdir', '.hiddendir', 'b10.txt', 'b2.txt', '.hidden']);
  });

  it('leaves the order alone for an unknown column', () => {
    expect(sort('other', true)).toEqual(['Zdir', '.hiddendir', 'b10.txt', 'b2.txt', '.hidden']);
  });
});

describe('Nautilus search mode', () => {
  function searchContext(): {
    self: NautilusComponent;
    isSearchMode: WritableSignal<boolean>;
    searchFilter: WritableSignal<string>;
    openLayer: ReturnType<typeof vi.fn>;
    release: ReturnType<typeof vi.fn>;
  } {
    const release = vi.fn();
    const openLayer = vi.fn(() => release);
    const isSearchMode = signal(false);
    const searchFilter = signal('');
    const context = {
      isSearchMode,
      searchFilter,
      navigationHistory: { openLayer },
      closeSearchMode: NautilusComponent.prototype['closeSearchMode'],
    };
    return {
      self: context as unknown as NautilusComponent,
      isSearchMode,
      searchFilter,
      openLayer,
      release,
    };
  }

  it('gives back its history layer when the search closes', () => {
    const { self, isSearchMode, searchFilter, release } = searchContext();
    NautilusComponent.prototype.toggleSearchMode.call(self);
    searchFilter.set('report');
    expect(isSearchMode()).toBe(true);

    NautilusComponent.prototype['closeSearchMode'].call(self);

    expect(release).toHaveBeenCalledOnce();
    expect(isSearchMode()).toBe(false);
    expect(searchFilter()).toBe('');
  });

  it('hands the words over to Tia and shows the folder again', () => {
    const { self, isSearchMode, searchFilter } = searchContext();
    const openTia = vi.fn();
    Object.assign(self, { modalService: { openTia } });
    NautilusComponent.prototype.toggleSearchMode.call(self);
    searchFilter.set(' report ');

    NautilusComponent.prototype['searchRemote'].call(self, 'gdrive');

    expect(openTia).toHaveBeenCalledExactlyOnceWith({ remote: 'gdrive', query: 'report' });
    expect(isSearchMode()).toBe(false);
    expect(searchFilter()).toBe('');
  });

  it('holds one layer per search however often it is toggled', () => {
    const { self, openLayer, release } = searchContext();
    for (let i = 0; i < 4; i++) NautilusComponent.prototype.toggleSearchMode.call(self);

    expect(openLayer).toHaveBeenCalledTimes(2);
    expect(release).toHaveBeenCalledTimes(2);
  });
});

describe('Nautilus slow listings', () => {
  const hide = (layout: 'list' | 'grid'): ReturnType<typeof vi.fn>[] => {
    const setListColumns = vi.fn();
    const setGridCaptions = vi.fn();
    const context = {
      slowListingColumns: (): string[] => ['modified', 'type'],
      settings: {
        layout: (): string => layout,
        listColumns: (): string[] => ['type', 'size', 'modified', 'location'],
        gridCaptions: (): string[] => ['modified', 'size'],
        setListColumns,
        setGridCaptions,
      },
    };
    NautilusComponent.prototype['hideSlowColumns'].call(context as unknown as NautilusComponent);
    return [setListColumns, setGridCaptions];
  };

  it('hides the costly columns of the list and keeps the others in order', () => {
    const [columns, captions] = hide('list');
    expect(columns).toHaveBeenCalledExactlyOnceWith(['size', 'location']);
    expect(captions).not.toHaveBeenCalled();
  });

  it('hides the costly captions of the grid', () => {
    const [columns, captions] = hide('grid');
    expect(captions).toHaveBeenCalledExactlyOnceWith(['size']);
    expect(columns).not.toHaveBeenCalled();
  });
});
