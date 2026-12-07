import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { MatIconRegistry } from '@angular/material/icon';
import { provideTranslateService } from '@ngx-translate/core';
import { of } from 'rxjs';
import { NautilusTabItem } from '@app/types';
import { NautilusService } from 'src/app/services/ui/nautilus.service';
import { NautilusTabsComponent } from './nautilus-tabs.component';

function pointer(type: string, x: number, y = 20, pointerId = 1): MouseEvent {
  return Object.assign(
    new MouseEvent(type, {
      bubbles: true,
      cancelable: true,
      clientX: x,
      clientY: y,
      button: 0,
    }),
    { pointerId }
  );
}

describe('Nautilus tab gestures', () => {
  let fixture: ComponentFixture<NautilusTabsComponent>;
  let component: NautilusTabsComponent;
  let tabs: NautilusTabItem[];
  let frames: Map<number, FrameRequestCallback>;
  let elements: HTMLElement[];
  const newWindow = vi.fn();

  beforeEach(async () => {
    vi.stubGlobal(
      'ResizeObserver',
      class {
        observe = vi.fn();
        disconnect = vi.fn();
      }
    );
    newWindow.mockReset().mockResolvedValue(true);
    frames = new Map();
    let frameId = 0;
    vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
      frames.set(++frameId, callback);
      return frameId;
    });
    vi.stubGlobal('cancelAnimationFrame', (id: number) => frames.delete(id));
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (
      this: HTMLElement
    ) {
      const index = this.getAttribute('data-tab-index');
      return index === null
        ? new DOMRect(0, 0, 300, 40)
        : new DOMRect(Number(index) * 100, 0, 100, 40);
    });
    await TestBed.configureTestingModule({
      imports: [NautilusTabsComponent],
      providers: [
        provideTranslateService(),
        { provide: NautilusService, useValue: { openStandaloneWindow: newWindow } },
        {
          provide: MatIconRegistry,
          useValue: {
            getNamedSvgIcon: vi.fn(() =>
              of(document.createElementNS('http://www.w3.org/2000/svg', 'svg'))
            ),
            getDefaultFontSetClass: (): string[] => ['material-icons'],
          },
        },
      ],
    }).compileComponents();
    fixture = TestBed.createComponent(NautilusTabsComponent);
    component = fixture.componentInstance;
    tabs = Array.from({ length: 3 }, (_, id) => ({
      id,
      title: `Tab ${id}`,
      path: `folder/${id}`,
      remote: null,
    }));
    fixture.componentRef.setInput('tabs', tabs);
    fixture.componentRef.setInput('activeTabIndex', 0);
    fixture.detectChanges();
    elements = Array.from(fixture.nativeElement.querySelectorAll('[data-tab-index]'));
  });

  afterEach(() => {
    fixture.destroy();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  describe('moving a tab without dragging', () => {
    function openMenu(index: number): string[] {
      elements[index].dispatchEvent(
        new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 10, clientY: 10 })
      );
      fixture.detectChanges();
      return Array.from(document.querySelectorAll<HTMLElement>('[role="menuitem"]')).map(item =>
        (item.textContent ?? '').trim()
      );
    }

    function clickItem(label: string): void {
      const item = Array.from(document.querySelectorAll<HTMLElement>('[role="menuitem"]')).find(
        element => element.textContent?.trim() === label
      );
      expect(item).toBeDefined();
      item?.click();
    }

    it.each([
      [0, ['nautilus.contextMenu.moveTabRight']],
      [1, ['nautilus.contextMenu.moveTabLeft', 'nautilus.contextMenu.moveTabRight']],
      [2, ['nautilus.contextMenu.moveTabLeft']],
    ])('offers only the possible moves in the menu of tab %s', (index, expected) => {
      const labels = openMenu(index).filter(label => label.includes('moveTab'));
      expect(labels).toEqual(expected);
    });

    function press(index: number, key: string): KeyboardEvent {
      const event = new KeyboardEvent('keydown', {
        key,
        ctrlKey: true,
        shiftKey: true,
        bubbles: true,
        cancelable: true,
      });
      elements[index].dispatchEvent(event);
      return event;
    }

    it('moves the focused tab with Ctrl+Shift+Left and Right and keeps it focused', async () => {
      const outside = vi.fn();
      window.addEventListener('keydown', outside);
      component.moveTab.subscribe(({ previousIndex, currentIndex }) => {
        const next = [...tabs];
        const [moved] = next.splice(previousIndex, 1);
        next.splice(currentIndex, 0, moved);
        tabs = next;
        fixture.componentRef.setInput('tabs', next);
      });
      elements[1].focus();
      expect(press(1, 'ArrowLeft').defaultPrevented).toBe(true);
      fixture.detectChanges();
      await fixture.whenStable();
      const titles = (): string[] =>
        Array.from(fixture.nativeElement.querySelectorAll('[data-tab-index] .tab-title')).map(
          element => (element as HTMLElement).textContent?.trim() ?? ''
        );
      expect(titles()).toEqual(['Tab 1', 'Tab 0', 'Tab 2']);
      const focused = document.activeElement as HTMLElement;
      expect(focused.getAttribute('data-tab-index')).toBe('0');
      expect(focused.textContent).toContain('Tab 1');
      // The file browser's window shortcut must not move a second tab.
      expect(outside).not.toHaveBeenCalled();

      elements = Array.from(fixture.nativeElement.querySelectorAll('[data-tab-index]'));
      press(0, 'ArrowLeft');
      fixture.detectChanges();
      expect(titles()).toEqual(['Tab 1', 'Tab 0', 'Tab 2']);
      press(0, 'ArrowRight');
      fixture.detectChanges();
      await fixture.whenStable();
      expect(titles()).toEqual(['Tab 0', 'Tab 1', 'Tab 2']);
      window.removeEventListener('keydown', outside);
    });

    it('offers the current moves when a reordered tab’s menu is reopened', () => {
      const firstMenu = openMenu(2);
      expect(firstMenu).not.toContain('nautilus.contextMenu.moveTabRight');
      component.moveTab.subscribe(({ previousIndex, currentIndex }) => {
        const next = [...tabs];
        const [moved] = next.splice(previousIndex, 1);
        next.splice(currentIndex, 0, moved);
        fixture.componentRef.setInput('tabs', next);
      });

      clickItem('nautilus.contextMenu.moveTabLeft');
      fixture.detectChanges();
      // Use the same tab element, which moved from the last position to the middle.
      const reopenedMenu = openMenu(2);
      expect(reopenedMenu).toContain('nautilus.contextMenu.moveTabLeft');
      expect(reopenedMenu).toContain('nautilus.contextMenu.moveTabRight');
    });

    it('moves the tab one place from its menu', () => {
      const moved = vi.fn();
      component.moveTab.subscribe(moved);
      openMenu(1);
      clickItem('nautilus.contextMenu.moveTabLeft');
      expect(moved).toHaveBeenCalledExactlyOnceWith({ previousIndex: 1, currentIndex: 0 });
      openMenu(1);
      clickItem('nautilus.contextMenu.moveTabRight');
      expect(moved).toHaveBeenLastCalledWith({ previousIndex: 1, currentIndex: 2 });
    });
  });

  it('preserves clicks below the movement threshold', () => {
    const switched = vi.fn();
    const moved = vi.fn();
    component.switchTab.subscribe(switched);
    component.moveTab.subscribe(moved);
    elements[0].dispatchEvent(pointer('pointerdown', 50));
    window.dispatchEvent(pointer('pointermove', 54));
    window.dispatchEvent(pointer('pointerup', 54));
    elements[0].click();
    expect(switched).toHaveBeenCalledExactlyOnceWith(0);
    expect(moved).not.toHaveBeenCalled();
    expect(component['_dragGhost']).toBeNull();
  });

  it('reorders once and suppresses the click following a drag', () => {
    const moved = vi.fn();
    const switched = vi.fn();
    component.moveTab.subscribe(moved);
    component.switchTab.subscribe(switched);
    elements[0].dispatchEvent(pointer('pointerdown', 50));
    window.dispatchEvent(pointer('pointermove', 260));
    expect(component['_dragGhost']?.isConnected).toBe(true);
    window.dispatchEvent(pointer('pointerup', 260));
    elements[0].click();
    expect(moved).toHaveBeenCalledExactlyOnceWith({ previousIndex: 0, currentIndex: 2 });
    expect(switched).not.toHaveBeenCalled();
    expect(component['_dragGhost']).toBeNull();
    expect(component['_scrollFrame']).toBeNull();
  });

  it('ignores another pointer releasing or cancelling the gesture', () => {
    const moved = vi.fn();
    component.moveTab.subscribe(moved);
    elements[0].dispatchEvent(pointer('pointerdown', 50));
    window.dispatchEvent(pointer('pointermove', 260));
    window.dispatchEvent(pointer('pointercancel', 260, 20, 2));
    window.dispatchEvent(pointer('pointerup', 260, 20, 2));
    expect(moved).not.toHaveBeenCalled();
    expect(component['_dragGhost']).not.toBeNull();
    window.dispatchEvent(pointer('pointerup', 260));
    expect(moved).toHaveBeenCalledOnce();
  });

  it.each(['pointercancel', 'blur', 'destroy'])('cleans up without moving tabs on %s', action => {
    const moved = vi.fn();
    component.moveTab.subscribe(moved);
    elements[0].dispatchEvent(pointer('pointerdown', 50));
    window.dispatchEvent(pointer('pointermove', 295));
    const ghost = component['_dragGhost'];
    if (action === 'destroy') fixture.destroy();
    else window.dispatchEvent(action === 'blur' ? new Event('blur') : pointer(action, 295));
    window.dispatchEvent(pointer('pointerup', 295));
    expect(moved).not.toHaveBeenCalled();
    expect(ghost?.isConnected).toBe(false);
    expect(component['_scrollFrame']).toBeNull();
  });

  it('cancels when a tab disappears during a gesture', () => {
    const moved = vi.fn();
    component.moveTab.subscribe(moved);
    elements[0].dispatchEvent(pointer('pointerdown', 50));
    window.dispatchEvent(pointer('pointermove', 260));
    fixture.componentRef.setInput('tabs', tabs.slice(1));
    fixture.detectChanges();
    window.dispatchEvent(pointer('pointerup', 260));
    expect(moved).not.toHaveBeenCalled();
    expect(component['_dragGhost']).toBeNull();
  });

  it('does not start dragging from the close button', () => {
    const button = elements[0].querySelector('button');
    if (!button) throw new Error('Missing close button');
    button.dispatchEvent(pointer('pointerdown', 50));
    window.dispatchEvent(pointer('pointermove', 260));
    expect(component['_dragGhost']).toBeNull();
  });

  it('scrolls overflowing tabs while the pointer stays at the edge', () => {
    const container = fixture.nativeElement.querySelector('.tabs-scroll-container') as HTMLElement;
    elements[0].dispatchEvent(pointer('pointerdown', 50));
    window.dispatchEvent(pointer('pointermove', 295));
    const callbacks = [...frames.values()];
    frames.clear();
    callbacks.forEach(callback => callback(0));
    expect(container.scrollLeft).toBe(12);
  });

  it('detaches a tab after a deliberate vertical drag', async () => {
    const closed = vi.fn();
    component.closeTab.subscribe(closed);
    elements[1].dispatchEvent(pointer('pointerdown', 150));
    window.dispatchEvent(pointer('pointermove', 150, 120));
    window.dispatchEvent(pointer('pointerup', 150, 120));
    await Promise.resolve();
    expect(newWindow).toHaveBeenCalledExactlyOnceWith(null, 'folder/1');
    expect(closed).toHaveBeenCalledExactlyOnceWith(1);
  });

  it('closes the detached tab by identity after asynchronous tab reordering', async () => {
    let resolveWindow: (opened: boolean) => void = () => undefined;
    newWindow.mockReturnValue(
      new Promise<boolean>(resolve => {
        resolveWindow = resolve;
      })
    );
    const closed = vi.fn();
    component.closeTab.subscribe(closed);
    const pending = component['detachTabAction'](0);
    await component['detachTabAction'](0);
    fixture.componentRef.setInput('tabs', [tabs[1], tabs[2], tabs[0]]);
    fixture.detectChanges();
    resolveWindow(true);
    await pending;
    expect(newWindow).toHaveBeenCalledOnce();
    expect(closed).toHaveBeenCalledExactlyOnceWith(2);
  });

  it('keeps the tab when opening a new window fails', async () => {
    newWindow.mockRejectedValue(new Error('Window failed'));
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const closed = vi.fn();
    component.closeTab.subscribe(closed);
    await component['detachTabAction'](0);
    expect(closed).not.toHaveBeenCalled();
  });

  it('keeps the tab when the backend reports that no window was created', async () => {
    newWindow.mockResolvedValue(false);
    const closed = vi.fn();
    component.closeTab.subscribe(closed);
    await component['detachTabAction'](0);
    expect(closed).not.toHaveBeenCalled();
  });

  it('detaches when dragged beyond the horizontal edge', async () => {
    elements[1].dispatchEvent(pointer('pointerdown', 150));
    window.dispatchEvent(pointer('pointermove', 350));
    window.dispatchEvent(pointer('pointerup', 350));
    await Promise.resolve();
    expect(newWindow).toHaveBeenCalledExactlyOnceWith(null, 'folder/1');
  });

  it('captures the pointer and shows a top-layer preview at the grab offset', () => {
    const capture = vi.fn();
    const release = vi.fn();
    elements[0].setPointerCapture = capture;
    elements[0].hasPointerCapture = vi.fn(() => true);
    elements[0].releasePointerCapture = release;
    const showPopover = vi.fn();
    Object.defineProperty(HTMLElement.prototype, 'showPopover', {
      configurable: true,
      value: showPopover,
    });
    try {
      elements[0].dispatchEvent(pointer('pointerdown', 50));
      window.dispatchEvent(pointer('pointermove', 120, 30));
      expect(capture).toHaveBeenCalledWith(1);
      expect(showPopover).toHaveBeenCalledOnce();
      expect(component['_dragGhost']?.style.transform).toBe('translate(70px, 10px)');
      expect(component['_dragGhost']?.popover).toBe('manual');
      window.dispatchEvent(pointer('pointerup', 120, 30));
      expect(release).toHaveBeenCalledWith(1);
    } finally {
      Reflect.deleteProperty(HTMLElement.prototype, 'showPopover');
    }
  });
});
