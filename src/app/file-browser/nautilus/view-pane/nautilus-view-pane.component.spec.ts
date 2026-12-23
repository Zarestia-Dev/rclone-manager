import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideTranslateService } from '@ngx-translate/core';
import { signal } from '@angular/core';
import { of } from 'rxjs';
import { MatIconRegistry } from '@angular/material/icon';
import { NautilusViewPaneComponent } from './nautilus-view-pane.component';
import { FileBrowserItem, fileBrowserItemKey } from '@app/types';
import { NautilusService } from 'src/app/services/ui/nautilus.service';
import { NautilusDragDropService } from 'src/app/services/ui/nautilus-drag-drop.service';
import { IconService } from 'src/app/services/ui/icon.service';
import { PathService } from 'src/app/services/infrastructure/platform/path.service';
import { AppSettingsService } from 'src/app/services/settings/app-settings.service';

function createMockItem(name: string, path = name): FileBrowserItem {
  return {
    entry: {
      ID: name,
      Name: name,
      Path: path,
      IsDir: false,
      Size: 1024,
      ModTime: '2026-01-01T00:00:00Z',
      MimeType: 'text/plain',
    },
    meta: {
      remote: 'local',
      isLocal: true,
    },
  };
}

describe('NautilusViewPaneComponent (SRC-UX-003)', () => {
  let fixture: ComponentFixture<NautilusViewPaneComponent>;
  let component: NautilusViewPaneComponent;

  const mockNautilusService = {
    starredItems: signal<FileBrowserItem[]>([]),
    toggleItem: vi.fn(),
    isSaved: vi.fn(() => false),
  };

  const mockDragDrop = {
    isDragging: signal(false),
    beginInternalPointerDrag: vi.fn(),
    updateInternalPointerDrag: vi.fn(),
    commitInternalPointerDrag: vi.fn().mockResolvedValue(undefined),
    cancelInternalPointerDrag: vi.fn(),
    hoveredFolder: signal<FileBrowserItem | null>(null),
    hoveredFolderPaneIndex: signal<number | null>(null),
  };

  const mascotShown = signal(true);

  const mockIconService = {
    getIconForEntry: vi.fn((): string => 'file'),
  };

  const generateItems = (count: number): FileBrowserItem[] =>
    Array.from({ length: count }, (_, i) => createMockItem(`file-${i}.txt`, `path/file-${i}.txt`));

  beforeEach(async () => {
    vi.stubGlobal(
      'ResizeObserver',
      class {
        observe = vi.fn();
        disconnect = vi.fn();
      }
    );
    vi.clearAllMocks();
    await TestBed.configureTestingModule({
      imports: [NautilusViewPaneComponent],
      providers: [
        provideTranslateService(),
        { provide: NautilusService, useValue: mockNautilusService },
        { provide: NautilusDragDropService, useValue: mockDragDrop },
        { provide: IconService, useValue: mockIconService },
        { provide: AppSettingsService, useValue: { isMascotShown: mascotShown } },
        {
          provide: PathService,
          useValue: {
            getFullDisplayPath: (remote: { name: string }, path: string): string =>
              `${remote.name}:${path}`,
          },
        },
        {
          provide: MatIconRegistry,
          useValue: {
            getNamedSvgIcon: vi.fn(() =>
              of(document.createElementNS('http://www.w3.org/2000/svg', 'svg'))
            ),
            getDefaultFontSetClass: vi.fn(() => 'material-icons'),
          },
        },
      ],
    }).compileComponents();

    fixture = TestBed.createComponent(NautilusViewPaneComponent);
    component = fixture.componentInstance;

    // Set required inputs
    fixture.componentRef.setInput('files', generateItems(250));
    fixture.componentRef.setInput('selection', new Set<string>());
    fixture.componentRef.setInput('paneIndex', 0);
    fixture.componentRef.setInput('isSplitEnabled', false);
    fixture.componentRef.setInput('loading', false);
    fixture.componentRef.setInput('layout', 'grid');
    fixture.componentRef.setInput('iconSize', 48);
    fixture.componentRef.setInput('listRowHeight', 32);
    fixture.componentRef.setInput('isDragging', false);
    fixture.componentRef.setInput('cutItemPaths', new Set<string>());
    fixture.componentRef.setInput('starredMode', false);
    fixture.componentRef.setInput('sortKey', 'name');
    fixture.componentRef.setInput('sortDirection', 'asc');
    fixture.componentRef.setInput('activePaneIndex', 0);
    fixture.componentRef.setInput('isItemSelectable', () => true);
    fixture.componentRef.setInput('directoryKey', 'local:docs');

    fixture.detectChanges();
  });

  afterEach(() => {
    window.dispatchEvent(new MouseEvent('mouseup'));
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it.each(['grid', 'list'] as const)(
    'keeps selecting newly rendered batches during one %s lasso gesture',
    layout => {
      fixture.componentRef.setInput('layout', layout);
      fixture.componentRef.setInput('files', generateItems(650));
      fixture.detectChanges();

      const container = component.container()?.nativeElement;
      if (!container) throw new Error('Missing pane container');
      const selector = layout === 'grid' ? '.grid-item' : 'tr.mat-mdc-row';
      const frames = new Map<number, FrameRequestCallback>();
      let frameId = 0;
      vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
        frames.set(++frameId, callback);
        return frameId;
      });
      vi.stubGlobal('cancelAnimationFrame', (id: number) => frames.delete(id));
      const flushFrames = (): void => {
        const pending = [...frames.values()];
        frames.clear();
        pending.forEach(callback => callback(0));
      };
      Object.defineProperties(container, {
        clientWidth: { configurable: true, value: 100 },
        clientHeight: { configurable: true, value: 300 },
        scrollWidth: { configurable: true, value: 100 },
        scrollHeight: {
          configurable: true,
          get: () => container.querySelectorAll(selector).length * 10,
        },
      });
      Object.defineProperty(container, 'scrollBy', { configurable: true, value: vi.fn() });
      vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (
        this: HTMLElement
      ) {
        if (this === container) return new DOMRect(0, 0, 100, 300);
        // Items are siblings, so their DOM order is their order among the parent's children.
        // Querying the container for every item instead made the test slow enough to time out.
        const index = this.matches(selector)
          ? Array.prototype.indexOf.call(this.parentElement?.children ?? [], this)
          : -1;
        return new DOMRect(10, index * 10 - container.scrollTop, 80, 10);
      });
      let selected = new Set<string>();
      component.updateSelection.subscribe(value => {
        selected = value;
        fixture.componentRef.setInput('selection', value);
      });

      container.dispatchEvent(new MouseEvent('mousedown', { button: 0, clientX: 0, clientY: 0 }));
      window.dispatchEvent(new MouseEvent('mousemove', { clientX: 95, clientY: 7000 }));
      flushFrames();
      fixture.detectChanges();
      flushFrames();
      expect(selected.size).toBe(200);

      // Keep the mouse held and stationary as scrolling reveals each next batch.
      for (const count of [400, 600, 650]) {
        container.scrollTop = container.scrollHeight - container.clientHeight;
        container.dispatchEvent(new Event('scroll'));
        fixture.detectChanges();
        flushFrames();
        expect(selected.size).toBe(count);
      }

      // Shrinking the rectangle still removes items selected from later batches.
      container.scrollTop = 0;
      window.dispatchEvent(new MouseEvent('mousemove', { clientX: 95, clientY: 95 }));
      flushFrames();
      expect(selected.size).toBe(10);
      window.dispatchEvent(new MouseEvent('mouseup'));
      expect(component['_lassoRafId']).toBeNull();
      expect(component['_autoScrollRafId']).toBeNull();
    }
  );

  function startLasso(): {
    container: HTMLElement;
    frames: Map<number, FrameRequestCallback>;
    flush: () => void;
  } {
    const container = component.container()?.nativeElement;
    if (!container) throw new Error('Missing grid');
    const frames = new Map<number, FrameRequestCallback>();
    let id = 0;
    vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
      frames.set(++id, callback);
      return id;
    });
    vi.stubGlobal('cancelAnimationFrame', (frame: number) => frames.delete(frame));
    Object.defineProperties(container, {
      clientWidth: { configurable: true, value: 300 },
      clientHeight: { configurable: true, value: 300 },
      scrollWidth: { configurable: true, value: 300 },
      scrollHeight: { configurable: true, value: 300 },
      scrollBy: { configurable: true, value: vi.fn() },
    });
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (
      this: HTMLElement
    ) {
      return this === container ? new DOMRect(0, 0, 300, 300) : new DOMRect(20, 20, 40, 40);
    });
    container.dispatchEvent(new MouseEvent('mousedown', { button: 0, clientX: 10, clientY: 10 }));
    return {
      container,
      frames,
      flush: (): void => {
        const callbacks = [...frames.values()];
        frames.clear();
        callbacks.forEach(callback => callback(0));
      },
    };
  }

  it('applies the final mouse movement when release precedes the next animation frame', () => {
    startLasso();
    const selected = vi.fn();
    component.updateSelection.subscribe(selected);
    window.dispatchEvent(new MouseEvent('mousemove', { clientX: 100, clientY: 100 }));
    window.dispatchEvent(new MouseEvent('mouseup'));
    expect(selected).toHaveBeenCalledOnce();
    expect(selected.mock.calls[0][0].size).toBe(200);
  });

  it('does not change selection below the lasso movement threshold', () => {
    const { flush } = startLasso();
    fixture.componentRef.setInput('selection', new Set(['existing']));
    const selected = vi.fn();
    component.updateSelection.subscribe(selected);
    window.dispatchEvent(new MouseEvent('mousemove', { clientX: 12, clientY: 12 }));
    flush();
    expect(selected).not.toHaveBeenCalled();
  });

  it.each(['destroy', 'blur', 'directory', 'layout', 'sort'])(
    'cancels an unfinished lasso on %s and removes window listeners',
    action => {
      const { container, flush } = startLasso();
      const selected = vi.fn();
      component.updateSelection.subscribe(selected);
      window.dispatchEvent(new MouseEvent('mousemove', { clientX: 100, clientY: 100 }));
      if (action === 'destroy') fixture.destroy();
      else if (action === 'blur') window.dispatchEvent(new Event('blur'));
      else {
        const inputs = {
          directory: ['directoryKey', 'local:other'],
          layout: ['layout', 'list'],
          sort: ['sortKey', 'size'],
        };
        const [key, value] = inputs[action as keyof typeof inputs];
        fixture.componentRef.setInput(key, value);
        fixture.detectChanges();
      }
      expect(component['_lassoRafId']).toBeNull();
      expect(component['_autoScrollRafId']).toBeNull();
      window.dispatchEvent(new MouseEvent('mousemove', { clientX: 200, clientY: 200 }));
      container.dispatchEvent(new Event('scroll'));
      expect(component['_lassoRafId']).toBeNull();
      expect(component['_autoScrollRafId']).toBeNull();
      flush();
      expect(selected).not.toHaveBeenCalled();
    }
  );

  it('recalculates item positions when the pane is resized mid-lasso', () => {
    let onResize: () => void = () => undefined;
    const disconnect = vi.fn();
    vi.stubGlobal(
      'ResizeObserver',
      class {
        constructor(callback: () => void) {
          onResize = callback;
        }
        observe = vi.fn();
        disconnect = disconnect;
      }
    );
    const { container, flush } = startLasso();
    component.updateSelection.subscribe(selection =>
      fixture.componentRef.setInput('selection', selection)
    );
    window.dispatchEvent(new MouseEvent('mousemove', { clientX: 100, clientY: 100 }));
    flush();
    fixture.detectChanges();
    expect(component.selection().size).toBe(200);
    vi.mocked(HTMLElement.prototype.getBoundingClientRect).mockImplementation(function (
      this: HTMLElement
    ) {
      return this === container ? new DOMRect(0, 0, 300, 300) : new DOMRect(150, 150, 40, 40);
    });
    onResize();
    flush();
    fixture.detectChanges();
    expect(component.selection().size).toBe(0);
    window.dispatchEvent(new MouseEvent('mouseup'));
    expect(disconnect).toHaveBeenCalledOnce();
  });

  it('clears stale selection when every item disappears during a lasso', () => {
    const { flush } = startLasso();
    component.updateSelection.subscribe(selection =>
      fixture.componentRef.setInput('selection', selection)
    );
    window.dispatchEvent(new MouseEvent('mousemove', { clientX: 100, clientY: 100 }));
    flush();
    fixture.detectChanges();
    expect(component.selection().size).toBe(200);
    fixture.componentRef.setInput('files', []);
    fixture.detectChanges();
    flush();
    fixture.detectChanges();
    expect(component.selection().size).toBe(0);
  });

  describe('without anything to show', () => {
    const empty = (): HTMLElement => fixture.nativeElement.querySelector('.empty-state');
    const show = (inputs: Record<string, unknown>): void => {
      fixture.componentRef.setInput('files', []);
      Object.entries(inputs).forEach(([key, value]) => fixture.componentRef.setInput(key, value));
      fixture.detectChanges();
    };

    beforeEach(() => {
      vi.stubGlobal('matchMedia', () => ({ matches: false }));
      mascotShown.set(true);
    });

    it('calls a folder empty only when nothing was searched for', () => {
      show({});
      expect(empty().textContent).toContain('nautilus.empty.folderEmpty');
      show({ filtered: true });
      expect(empty().textContent).toContain('shared.codeEditor.noResults');
      expect(empty().querySelector('button, app-mascot')).toBeNull();
    });

    it('offers to search the whole remote, with or without Tia', () => {
      const searched = vi.fn();
      component.searchRemote.subscribe(searched);
      show({ filtered: true, searchableRemote: 'gdrive' });
      expect(empty().querySelector('app-mascot')).toBeTruthy();
      mascotShown.set(false);
      fixture.detectChanges();
      expect(empty().querySelector('app-mascot')).toBeNull();
      empty().querySelector('button')?.click();
      expect(searched).toHaveBeenCalledExactlyOnceWith('gdrive');
    });
  });

  it('cancels an active file drag when the pane is destroyed', () => {
    const element = fixture.nativeElement.querySelector('.grid-item') as HTMLElement;
    Object.defineProperty(element, 'setPointerCapture', { value: vi.fn() });
    element.dispatchEvent(
      Object.assign(
        new MouseEvent('pointerdown', { bubbles: true, button: 0, clientX: 10, clientY: 10 }),
        { pointerId: 1 }
      )
    );
    window.dispatchEvent(
      Object.assign(new MouseEvent('pointermove', { clientX: 40, clientY: 40 }), { pointerId: 1 })
    );
    expect(mockDragDrop.beginInternalPointerDrag).toHaveBeenCalledOnce();
    fixture.destroy();
    expect(mockDragDrop.cancelInternalPointerDrag).toHaveBeenCalledOnce();
  });

  it('limits initial progressive render batch to 200 items', () => {
    expect(component['files']().length).toBe(250);
    expect(component['renderedFiles']().length).toBe(200);
    expect(component['hasMore']()).toBe(true);
  });

  it('increments render batch when scrolled near bottom with hasMore', () => {
    const fakeScrollEvent = {
      target: {
        scrollTop: 800,
        clientHeight: 200,
        scrollHeight: 1000,
      },
    } as unknown as Event;

    component['onGridScroll'](fakeScrollEvent);
    fixture.detectChanges();

    expect(component['renderedFiles']().length).toBe(250);
    expect(component['hasMore']()).toBe(false);
  });

  it('retains render limit when files update in the same directory (no scroll snap)', () => {
    // 1. Expand render limit
    const fakeScrollEvent = {
      target: {
        scrollTop: 800,
        clientHeight: 200,
        scrollHeight: 1000,
      },
    } as unknown as Event;
    component['onGridScroll'](fakeScrollEvent);
    expect(component['renderedFiles']().length).toBe(250);

    // 2. Simulate file rename/deletion in the same directory (files array changes)
    const updatedFiles = generateItems(249);
    fixture.componentRef.setInput('files', updatedFiles);
    fixture.detectChanges();

    // Verify render limit was NOT reset back to 200
    expect(component['renderedFiles']().length).toBe(249);
  });

  it('resets render limit to 200 when directoryKey changes', () => {
    // 1. Expand render limit
    const fakeScrollEvent = {
      target: {
        scrollTop: 800,
        clientHeight: 200,
        scrollHeight: 1000,
      },
    } as unknown as Event;
    component['onGridScroll'](fakeScrollEvent);
    expect(component['renderedFiles']().length).toBe(250);

    // 2. Navigate to another directory
    fixture.componentRef.setInput('directoryKey', 'local:pictures');
    fixture.detectChanges();

    // Verify render limit is reset to 200
    expect(component['renderedFiles']().length).toBe(200);
    expect(component['hasMore']()).toBe(true);
  });

  it('resets render limit to 200 when sort changes', () => {
    // 1. Expand render limit
    const fakeScrollEvent = {
      target: {
        scrollTop: 800,
        clientHeight: 200,
        scrollHeight: 1000,
      },
    } as unknown as Event;
    component['onGridScroll'](fakeScrollEvent);
    expect(component['renderedFiles']().length).toBe(250);

    // 2. Sort column changes
    fixture.componentRef.setInput('sortKey', 'size');
    fixture.detectChanges();

    // Verify render limit is reset to 200
    expect(component['renderedFiles']().length).toBe(200);
  });

  it('emits switchPane on left click mouse down', () => {
    let switchedPane: number | null = null;
    component.switchPane.subscribe(pane => {
      switchedPane = pane;
    });

    const mouseEvent = {
      button: 0,
      target: document.createElement('div'),
      preventDefault: vi.fn(),
    } as unknown as MouseEvent;

    component['onMouseDown'](mouseEvent);
    expect(switchedPane).toBe(0);
  });

  it('emits clearSelection on container click when lasso is not active', () => {
    let clearedPane: number | null = null;
    component.clearSelection.subscribe(pane => {
      clearedPane = pane;
    });

    const clickEvent = new MouseEvent('click');
    component['onContainerClick'](clickEvent);

    expect(clearedPane).toBe(0);
  });

  describe('long press on a phone', () => {
    interface Pressed {
      key: string;
      index: number;
      modifiers: { shiftKey: boolean; ctrlKey: boolean; metaKey: boolean };
    }
    let pressed: Pressed[];

    beforeEach(() => {
      pressed = [];
      component.itemSelect.subscribe(({ item, index, modifiers }) =>
        pressed.push({ key: item.entry.Name, index, modifiers })
      );
      fixture.componentRef.setInput('isMobile', true);
      fixture.detectChanges();
    });

    function longPress(index: number): MouseEvent {
      const event = new MouseEvent('contextmenu', { bubbles: true, cancelable: true });
      fixture.nativeElement.querySelectorAll('.grid-item')[index].dispatchEvent(event);
      return event;
    }

    it('does not open an item on a double tap, which only toggles its selection', () => {
      const opened = vi.fn();
      component.navigateTo.subscribe(opened);
      const item = fixture.nativeElement.querySelectorAll('.grid-item')[0];
      item.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
      expect(opened).not.toHaveBeenCalled();

      fixture.componentRef.setInput('isMobile', false);
      fixture.detectChanges();
      item.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
      expect(opened).toHaveBeenCalledTimes(1);
    });

    it('selects the item instead of opening its menu', () => {
      const event = longPress(2);
      expect(pressed).toEqual([
        {
          key: 'file-2.txt',
          index: 2,
          modifiers: { shiftKey: false, ctrlKey: true, metaKey: false },
        },
      ]);
      expect(event.defaultPrevented).toBe(true);
    });

    it('keeps the press from reaching the menu of the empty space', () => {
      const reached = vi.fn();
      fixture.nativeElement
        .querySelector('.nautilus-grid')
        .addEventListener('contextmenu', reached);
      longPress(0);
      expect(reached).not.toHaveBeenCalled();
    });

    it('extends the selection up to the item while something is selected', () => {
      fixture.componentRef.setInput(
        'selection',
        new Set([fileBrowserItemKey(generateItems(1)[0])])
      );
      longPress(3);
      expect(pressed[0].modifiers).toEqual({ shiftKey: true, ctrlKey: true, metaKey: false });
    });

    it('swallows the click that follows the press, until the next touch', () => {
      const clicked = vi.fn();
      component.itemClick.subscribe(clicked);
      const item = fixture.nativeElement.querySelectorAll('.grid-item')[1] as HTMLElement;
      longPress(1);
      item.click();
      expect(clicked).not.toHaveBeenCalled();
      item.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, pointerType: 'touch' }));
      item.click();
      expect(clicked).toHaveBeenCalledTimes(1);
    });

    it('leaves the item menu to the pointer on a wide window', () => {
      fixture.componentRef.setInput('isMobile', false);
      const event = new MouseEvent('contextmenu', { cancelable: true });
      component['onItemContextMenu'](event, component.files()[0], 0);
      expect(pressed).toEqual([]);
      expect(event.defaultPrevented).toBe(false);
    });

    it('shows a check circle on every item only in selection mode', () => {
      expect(fixture.nativeElement.querySelector('.select-check')).toBeNull();
      fixture.componentRef.setInput('selectionMode', true);
      fixture.componentRef.setInput(
        'selection',
        new Set([fileBrowserItemKey(generateItems(1)[0])])
      );
      fixture.detectChanges();
      const checks = fixture.nativeElement.querySelectorAll('.select-check');
      expect(checks.length).toBe(200);
      expect(checks[0].classList.contains('checked')).toBe(true);
      expect(checks[1].classList.contains('checked')).toBe(false);
    });
  });

  describe('from the keyboard (one tab stop, arrows inside)', () => {
    interface Selected {
      key: string;
      index: number;
      shiftKey: boolean;
      ctrlKey: boolean;
    }
    let selected: Selected[];

    function container(): HTMLElement {
      return (fixture.nativeElement as HTMLElement).querySelector(
        '.nautilus-grid, .nautilus-list-container'
      ) as HTMLElement;
    }

    function items(): HTMLElement[] {
      return Array.from(container().querySelectorAll<HTMLElement>('[data-item-key]'));
    }

    function tabStops(): string[] {
      return Array.from(
        (fixture.nativeElement as HTMLElement).querySelectorAll<HTMLElement>('[tabindex="0"]')
      ).map(el => el.getAttribute('data-item-key') ?? el.className);
    }

    function press(target: HTMLElement, key: string, init: KeyboardEventInit = {}): KeyboardEvent {
      const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...init });
      target.dispatchEvent(event);
      fixture.detectChanges();
      return event;
    }

    /** Lays the grid out in rows of `columns`, as the browser would. */
    function layOutGrid(columns: number): void {
      items().forEach((el, i) => {
        const top = Math.floor(i / columns) * 100;
        const left = (i % columns) * 100;
        vi.spyOn(el, 'getBoundingClientRect').mockReturnValue({
          top,
          left,
          bottom: top + 90,
          right: left + 90,
          width: 90,
          height: 90,
          x: left,
          y: top,
          toJSON: () => ({}),
        } as DOMRect);
      });
    }

    function useFiles(count: number, layout: 'grid' | 'list' = 'grid'): void {
      fixture.componentRef.setInput('layout', layout);
      fixture.componentRef.setInput('files', generateItems(count));
      fixture.detectChanges();
    }

    beforeEach(() => {
      selected = [];
      component.itemSelect.subscribe(({ item, index, modifiers }) =>
        selected.push({
          key: `${item.meta.remote}:${item.entry.Path}`,
          index,
          shiftKey: modifiers.shiftKey,
          ctrlKey: modifiers.ctrlKey,
        })
      );
      useFiles(10);
    });

    it.each(['grid', 'list'] as const)('puts only one %s item in the tab order', layout => {
      useFiles(10, layout);
      expect(container().getAttribute('tabindex')).toBe('-1');
      const stops = tabStops().filter(stop => !stop.includes('sortable-header'));
      expect(stops).toEqual([items()[0].getAttribute('data-item-key')]);
      expect(items().filter(el => el.getAttribute('tabindex') === '-1')).toHaveLength(9);
    });

    it('starts the tab stop on the first selected item', () => {
      const third = items()[3].getAttribute('data-item-key') as string;
      fixture.componentRef.setInput('selection', new Set([third]));
      fixture.detectChanges();
      expect(items()[3].getAttribute('tabindex')).toBe('0');
      expect(items()[0].getAttribute('tabindex')).toBe('-1');
    });

    it('keeps the empty pane itself in the tab order', () => {
      useFiles(0);
      expect(container().getAttribute('tabindex')).toBe('0');
    });

    it('exposes the grid view as a named listbox with selectable options', () => {
      const first = items()[0].getAttribute('data-item-key') as string;
      fixture.componentRef.setInput('selection', new Set([first]));
      fixture.detectChanges();
      const listbox = container().querySelector('[role="listbox"]') as HTMLElement;
      expect(listbox.getAttribute('aria-label')).toBe('nautilus.view.fileList');
      expect(listbox.getAttribute('aria-multiselectable')).toBe('true');
      expect(items().map(el => el.getAttribute('role'))).toEqual(Array(10).fill('option'));
      expect(items()[0].getAttribute('aria-selected')).toBe('true');
      expect(items()[1].getAttribute('aria-selected')).toBe('false');
    });

    it('exposes the list view as a named grid with selectable rows', () => {
      useFiles(3, 'list');
      const first = items()[0].getAttribute('data-item-key') as string;
      fixture.componentRef.setInput('selection', new Set([first]));
      fixture.detectChanges();
      const table = container().querySelector('table') as HTMLElement;
      expect(table.getAttribute('role')).toBe('grid');
      expect(table.getAttribute('aria-label')).toBe('nautilus.view.fileList');
      expect(items().map(el => el.getAttribute('aria-selected'))).toEqual([
        'true',
        'false',
        'false',
      ]);
    });

    it('marks the sorted column header and keeps headers as column headers', () => {
      useFiles(3, 'list');
      fixture.componentRef.setInput('sortKey', 'size-desc');
      fixture.componentRef.setInput('sortDirection', 'desc');
      fixture.detectChanges();
      const headers = Array.from(container().querySelectorAll<HTMLElement>('th.sortable-header'));
      expect(headers.map(th => th.getAttribute('role'))).toEqual(Array(3).fill('columnheader'));
      expect(headers.map(th => th.getAttribute('aria-sort'))).toEqual([null, 'descending', null]);
    });

    it('Right and Left move focus and select, moving the tab stop with it', () => {
      const event = press(items()[0], 'ArrowRight');
      expect(event.defaultPrevented).toBe(true);
      expect(document.activeElement).toBe(items()[1]);
      expect(selected).toEqual([
        { key: 'local:path/file-1.txt', index: 1, shiftKey: false, ctrlKey: false },
      ]);
      expect(items()[1].getAttribute('tabindex')).toBe('0');
      expect(items()[0].getAttribute('tabindex')).toBe('-1');

      press(items()[1], 'ArrowLeft');
      expect(document.activeElement).toBe(items()[0]);
      expect(selected.at(-1)?.index).toBe(0);
    });

    it('Down and Up move by a whole row of the grid', () => {
      layOutGrid(4);
      press(items()[1], 'ArrowDown');
      expect(document.activeElement).toBe(items()[5]);
      press(items()[5], 'ArrowUp');
      expect(document.activeElement).toBe(items()[1]);
    });

    it('Down from above a shorter last row goes to the last item', () => {
      layOutGrid(4);
      press(items()[7], 'ArrowDown');
      expect(document.activeElement).toBe(items()[9]);
    });

    it('does nothing, and lets the key through, at the edges', () => {
      layOutGrid(4);
      for (const [index, key] of [
        [0, 'ArrowLeft'],
        [0, 'ArrowUp'],
        [9, 'ArrowRight'],
        [9, 'ArrowDown'],
        [8, 'ArrowDown'],
      ] as const) {
        expect(press(items()[index], key).defaultPrevented).toBe(false);
      }
      expect(selected).toEqual([]);
    });

    it('Home and End go to the first and last item', () => {
      press(items()[4], 'End');
      expect(document.activeElement).toBe(items()[9]);
      press(items()[9], 'Home');
      expect(document.activeElement).toBe(items()[0]);
    });

    it('End renders the rest of a long folder and focuses its last item', () => {
      useFiles(450);
      press(items()[0], 'End');
      expect(items()).toHaveLength(450);
      expect(document.activeElement).toBe(items()[449]);
      expect(selected).toEqual([
        { key: 'local:path/file-449.txt', index: 449, shiftKey: false, ctrlKey: false },
      ]);
    });

    it('in the list view, Down and Up move and Left and Right are left alone', () => {
      useFiles(5, 'list');
      press(items()[0], 'ArrowDown');
      expect(document.activeElement).toBe(items()[1]);
      press(items()[1], 'ArrowUp');
      expect(document.activeElement).toBe(items()[0]);
      expect(press(items()[0], 'ArrowRight').defaultPrevented).toBe(false);
      expect(document.activeElement).toBe(items()[0]);
    });

    it('Shift extends the selection; Ctrl moves focus only', () => {
      press(items()[0], 'ArrowRight', { shiftKey: true });
      expect(selected).toEqual([
        { key: 'local:path/file-1.txt', index: 1, shiftKey: true, ctrlKey: false },
      ]);

      press(items()[1], 'ArrowRight', { ctrlKey: true });
      expect(document.activeElement).toBe(items()[2]);
      expect(selected).toHaveLength(1);
    });

    it.each([
      [{}, false, false],
      [{ ctrlKey: true }, false, true],
      [{ shiftKey: true }, true, false],
    ])('Space with %o selects the focused item', (init, shiftKey, ctrlKey) => {
      const event = press(items()[2], ' ', init);
      expect(event.defaultPrevented).toBe(true);
      expect(selected).toEqual([{ key: 'local:path/file-2.txt', index: 2, shiftKey, ctrlKey }]);
    });

    it('leaves Alt and Ctrl + Shift arrows to the app shortcuts', () => {
      expect(press(items()[0], 'ArrowRight', { altKey: true }).defaultPrevented).toBe(false);
      expect(
        press(items()[0], 'ArrowRight', { ctrlKey: true, shiftKey: true }).defaultPrevented
      ).toBe(false);
      expect(document.activeElement).not.toBe(items()[1]);
      expect(selected).toEqual([]);
    });

    it('keeps the grid star out of the option: pointer only, hidden from screen readers', () => {
      fixture.componentRef.setInput('starredMode', true);
      fixture.detectChanges();
      const toggled: string[] = [];
      component.toggleStar.subscribe(item => toggled.push(item.entry.Name));
      const star = items()[0].querySelector('.star-button') as HTMLElement;
      expect(star.getAttribute('role')).not.toBe('button');
      expect(star.hasAttribute('tabindex')).toBe(false);
      expect(star.getAttribute('aria-hidden')).toBe('true');
      expect(items()[0].querySelector('[role="button"], button, [tabindex]')).toBeNull();
      star.click();
      expect(toggled).toEqual(['file-0.txt']);
    });

    it('keeps the list star button in the focused row only', () => {
      fixture.componentRef.setInput('starredMode', true);
      useFiles(3, 'list');
      const stars = Array.from(container().querySelectorAll<HTMLElement>('button.star-button'));
      expect(stars.map(b => b.getAttribute('tabindex'))).toEqual(['0', '-1', '-1']);
      expect(press(stars[0], 'ArrowDown').defaultPrevented).toBe(false);
      expect(container().querySelector('th:last-child')?.textContent?.trim()).toBe(
        'nautilus.titles.starred'
      );
    });

    it('remembers the item focused by a click as the tab stop', () => {
      items()[6].focus();
      fixture.detectChanges();
      expect(items()[6].getAttribute('tabindex')).toBe('0');
      expect(items()[0].getAttribute('tabindex')).toBe('-1');
    });

    it('arrow keys on the pane itself focus the current item', () => {
      container().focus();
      press(container(), 'ArrowDown');
      expect(document.activeElement).toBe(items()[0]);
      expect(selected.map(s => s.index)).toEqual([0]);
    });

    it('starts again from the first item in another folder', () => {
      press(items()[0], 'ArrowRight');
      fixture.componentRef.setInput('directoryKey', 'local:other');
      fixture.detectChanges();
      expect(items()[0].getAttribute('tabindex')).toBe('0');
    });
  });

  describe('columns and captions', () => {
    const headers = (): string[] =>
      Array.from(fixture.nativeElement.querySelectorAll('th')).map(th =>
        (th as HTMLElement).textContent.trim()
      );
    const cells = (row = 0): string[] =>
      Array.from(
        fixture.nativeElement.querySelectorAll('tr.mat-mdc-row')[row].querySelectorAll('td')
      ).map(td => (td as HTMLElement).textContent.trim());

    beforeEach(() => {
      fixture.componentRef.setInput('files', [createMockItem('a.txt', 'docs/a.txt')]);
      fixture.componentRef.setInput('layout', 'list');
    });

    it('shows the size and the date after the name by default', () => {
      fixture.detectChanges();
      expect(headers()).toEqual([
        'nautilus.columns.name',
        'nautilus.columns.size',
        'nautilus.columns.modified',
      ]);
    });

    it('shows the chosen columns in the chosen order', () => {
      fixture.componentRef.setInput('columns', ['location', 'type', 'size']);
      fixture.detectChanges();
      expect(headers()).toEqual([
        'nautilus.columns.name',
        'fileBrowser.properties.location',
        'nautilus.columns.type',
        'nautilus.columns.size',
      ]);
      expect(cells().slice(1)).toEqual(['local:docs', 'text/plain', '1.00 KB']);
    });

    it('names a folder or a type-less file by its kind', () => {
      const folder = createMockItem('pics');
      folder.entry.IsDir = true;
      const bare = createMockItem('README');
      bare.entry.MimeType = '';
      fixture.componentRef.setInput('files', [folder, bare]);
      fixture.componentRef.setInput('columns', ['type']);
      fixture.detectChanges();
      expect(cells(0)[1]).toBe('fileBrowser.properties.directory');
      expect(cells(1)[1]).toBe('fileBrowser.properties.file');
    });

    it('sorts by the header of a column that has an order, and not by the location', () => {
      const sorted: string[] = [];
      component.toggleSort.subscribe(column => sorted.push(column));
      fixture.componentRef.setInput('columns', ['type', 'location']);
      fixture.detectChanges();
      const [, type, location] = Array.from(
        fixture.nativeElement.querySelectorAll('th')
      ) as HTMLElement[];
      type.click();
      location.click();
      expect(sorted).toEqual(['type']);
    });

    it('keeps the star column last in starred mode', () => {
      fixture.componentRef.setInput('columns', ['type']);
      fixture.componentRef.setInput('starredMode', true);
      fixture.detectChanges();
      expect(headers()).toEqual([
        'nautilus.columns.name',
        'nautilus.columns.type',
        'nautilus.titles.starred',
      ]);
    });

    it.each([
      [48, 1],
      [64, 2],
      [96, 3],
      [256, 3],
    ])('shows as many grid captions as an icon of %i px has room for: %i', (size, lines) => {
      fixture.componentRef.setInput('layout', 'grid');
      fixture.componentRef.setInput('iconSize', size);
      fixture.componentRef.setInput('captions', ['size', 'type', 'modified']);
      fixture.detectChanges();
      const captions = Array.from(
        fixture.nativeElement.querySelectorAll('.grid-item .folder-caption')
      ).map(caption => (caption as HTMLElement).textContent.trim());
      expect(captions).toHaveLength(lines);
      expect(captions.slice(0, 2)).toEqual(['1.00 KB', 'text/plain'].slice(0, Math.min(lines, 2)));
    });

    it('leaves out a caption an entry has nothing for', () => {
      const folder = createMockItem('pics');
      folder.entry.IsDir = true;
      folder.entry.ModTime = '';
      fixture.componentRef.setInput('files', [folder]);
      fixture.componentRef.setInput('layout', 'grid');
      fixture.componentRef.setInput('iconSize', 160);
      fixture.componentRef.setInput('captions', ['size', 'modified', 'type']);
      fixture.detectChanges();
      const captions = Array.from(fixture.nativeElement.querySelectorAll('.folder-caption')).map(
        caption => (caption as HTMLElement).textContent.trim()
      );
      expect(captions).toEqual(['fileBrowser.properties.directory']);
    });
  });

  it('offers the way out of an error: to sign in again, or else to retry', () => {
    const refresh = vi.spyOn(component.refresh, 'emit');
    const signIn = vi.spyOn(component.signIn, 'emit');
    const press = (): void =>
      fixture.nativeElement.querySelector('.empty-state button[matButton]').click();
    fixture.componentRef.setInput('files', []);
    fixture.componentRef.setInput('error', 'No connection.');
    fixture.detectChanges();
    press();
    expect(refresh).toHaveBeenCalledOnce();
    fixture.componentRef.setInput('signInRemote', 'drive');
    fixture.detectChanges();
    press();
    expect(signIn).toHaveBeenCalledExactlyOnceWith('drive');
    expect(refresh).toHaveBeenCalledOnce();
  });
});
