import { Component, signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { CdkMenuModule } from '@angular/cdk/menu';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PersistentMenuItemDirective } from './persistent-menu-item.directive';
import { SlidingMenuDirective } from './sliding-menu.directive';

@Component({
  imports: [CdkMenuModule, PersistentMenuItemDirective, SlidingMenuDirective],
  template: `<div cdkMenu [appSlidingMenu]="view()">
    <div class="menu-pages-track">
      <div class="menu-page" [class.active-page]="view() === 'main'">
        <button cdkMenuItem>Import</button>
        <button
          appPersistentMenuItem
          data-slide-menu="open"
          (cdkMenuItemTriggered)="view.set('submenu')"
        >
          Advanced
        </button>
        <button cdkMenuItem>About</button>
      </div>
      <div class="menu-page" [class.active-page]="view() === 'submenu'">
        <button
          appPersistentMenuItem
          data-slide-menu="back"
          (cdkMenuItemTriggered)="view.set('main')"
        >
          Back
        </button>
        <button cdkMenuItem>Vault</button>
      </div>
    </div>
  </div>`,
})
class SlidingMenuHostComponent {
  readonly view = signal<'main' | 'submenu'>('main');
}

describe('SlidingMenuDirective', () => {
  let fixture: ComponentFixture<SlidingMenuHostComponent>;

  const settle = async (): Promise<void> => {
    fixture.detectChanges();
    await fixture.whenStable();
  };
  const button = (text: string): HTMLButtonElement =>
    [...(fixture.nativeElement as HTMLElement).querySelectorAll('button')].find(
      b => b.textContent?.trim() === text
    ) as HTMLButtonElement;
  const focused = (): string => document.activeElement?.textContent?.trim() ?? '';
  const KEY_CODES: Record<string, number> = {
    ArrowDown: 40,
    ArrowUp: 38,
    ArrowRight: 39,
    ArrowLeft: 37,
    End: 35,
  };
  const press = async (key: string): Promise<void> => {
    const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true });
    Object.defineProperty(event, 'keyCode', { configurable: true, value: KEY_CODES[key] });
    document.activeElement?.dispatchEvent(event);
    await settle();
  };

  beforeEach(async () => {
    fixture = TestBed.createComponent(SlidingMenuHostComponent);
    document.body.appendChild(fixture.nativeElement);
    await settle();
    button('Import').focus();
  });

  afterEach(() => fixture.nativeElement.remove());

  it('makes the page that is off screen inert', async () => {
    const [main, submenu] = (fixture.nativeElement as HTMLElement).querySelectorAll('.menu-page');
    expect(main.hasAttribute('inert')).toBe(false);
    expect(submenu.hasAttribute('inert')).toBe(true);

    fixture.componentInstance.view.set('submenu');
    await settle();
    expect(main.hasAttribute('inert')).toBe(true);
    expect(submenu.hasAttribute('inert')).toBe(false);
  });

  it('moves the arrow keys through the page on screen only, page switch included', async () => {
    const stops: string[] = [];
    for (let i = 0; i < 4; i++) {
      await press('ArrowDown');
      stops.push(focused());
    }
    expect(stops).toEqual(['Advanced', 'About', 'Import', 'Advanced']);

    await press('End');
    expect(focused()).toBe('About');
  });

  it('moves focus into the page it opens, and back to its opener on return', async () => {
    button('Advanced').focus();
    button('Advanced').click();
    await settle();
    expect(focused()).toBe('Back');

    await press('ArrowDown');
    expect(focused()).toBe('Vault');
    await press('ArrowDown');
    expect(focused()).toBe('Back');

    button('Back').click();
    await settle();
    expect(focused()).toBe('Advanced');
  });

  it('opens a page with the right arrow and goes back with the left arrow', async () => {
    button('Advanced').focus();
    await press('ArrowRight');
    expect(fixture.componentInstance.view()).toBe('submenu');
    expect(focused()).toBe('Back');

    await press('ArrowDown');
    await press('ArrowLeft');
    expect(fixture.componentInstance.view()).toBe('main');
    expect(focused()).toBe('Advanced');
  });

  it('starts at the top when a page is opened again', async () => {
    button('Advanced').focus();
    await press('ArrowRight');
    await press('ArrowDown');
    await press('ArrowLeft');
    await press('ArrowRight');
    expect(focused()).toBe('Back');
  });

  it('focuses the new page without scrolling the menu sideways', async () => {
    const back = button('Back');
    const focusSpy = vi.spyOn(back, 'focus');
    button('Advanced').focus();
    await press('ArrowRight');
    expect(focusSpy).toHaveBeenCalledWith({ preventScroll: true });
  });
});
