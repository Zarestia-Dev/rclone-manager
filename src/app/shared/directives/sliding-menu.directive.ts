import {
  afterNextRender,
  contentChildren,
  Directive,
  effect,
  ElementRef,
  inject,
  Injector,
  input,
} from '@angular/core';
import { FocusKeyManager } from '@angular/cdk/a11y';
import { CdkMenu, CdkMenuItem } from '@angular/cdk/menu';

/**
 * Keyboard and screen reader support for the sliding (libadwaita-style) menus, whose pages sit
 * side by side and slide into view.
 *
 * - Only the page on screen takes part: the other one is `inert`, so screen readers don't list it
 *   and the menu's arrow keys, Home, End and type-ahead skip its items.
 * - When the page changes, focus moves to the new page's first item, or, going back, to the item
 *   that opened the page being left.
 * - Right arrow on an item marked `data-slide-menu="open"` opens its page, and left arrow goes back
 *   through the page's `data-slide-menu="back"` item.
 *
 * Bind it to the controller's current view: `[appSlidingMenu]="menuCtrl.currentMenuView()"`. The
 * items that switch pages need to be menu items (`appPersistentMenuItem`) so the keys reach them.
 */
@Directive({
  selector: '[cdkMenu][appSlidingMenu]',
  host: { '(keydown)': 'onKeydown($event)', '(focusin)': 'onFocusIn($event)' },
})
export class SlidingMenuDirective {
  /** The current view of the menu's `SlideMenuController`, so the directive follows page switches. */
  readonly appSlidingMenu = input.required<string>();

  private readonly host: HTMLElement = inject(ElementRef).nativeElement;
  private readonly menu = inject(CdkMenu);
  private readonly items = contentChildren(CdkMenuItem, { descendants: true });
  private readonly injector = inject(Injector);
  private readonly returnTo = new Map<Element, CdkMenuItem>();
  private shownPage: Element | null = null;

  constructor() {
    afterNextRender(() =>
      this.keyManager()?.skipPredicate(item => !!item._elementRef.nativeElement.closest('[inert]'))
    );
    effect(() => {
      this.appSlidingMenu();
      afterNextRender(() => this.showActivePage(), { injector: this.injector });
    });
  }

  onKeydown(event: KeyboardEvent): void {
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    const target = event.target as HTMLElement;
    let switcher: HTMLElement | null = null;
    if (event.key === 'ArrowRight') {
      switcher = target.closest<HTMLElement>('[data-slide-menu="open"]');
    } else if (event.key === 'ArrowLeft') {
      switcher = this.activePage()?.querySelector<HTMLElement>('[data-slide-menu="back"]') ?? null;
    }
    if (switcher && this.host.contains(switcher)) {
      event.preventDefault();
      switcher.click();
    }
  }

  /**
   * Keeps the menu's active item on the focused one, however focus got there (a click, or the
   * page switch below), so arrow keys continue from it and going back can return to it.
   */
  onFocusIn(event: FocusEvent): void {
    const item = this.items().find(i => i._elementRef.nativeElement === event.target);
    if (item) this.keyManager()?.updateActiveItem(item);
  }

  /** The menu's own key manager. CDK keeps it protected; the menus here only add a skip rule. */
  private keyManager(): FocusKeyManager<CdkMenuItem> | undefined {
    return (this.menu as unknown as { keyManager?: FocusKeyManager<CdkMenuItem> }).keyManager;
  }

  private pages(): HTMLElement[] {
    return [...this.host.querySelectorAll<HTMLElement>('.menu-page')];
  }

  private activePage(): HTMLElement | undefined {
    return this.pages().find(page => page.classList.contains('active-page'));
  }

  private showActivePage(): void {
    const page = this.activePage();
    for (const other of this.pages()) other.toggleAttribute('inert', other !== page);

    const left = this.shownPage;
    this.shownPage = page ?? null;
    // On open, the menu places focus itself.
    if (!left || !page || left === page) return;

    const keyManager = this.keyManager();
    if (!keyManager) return;
    if (keyManager.activeItem) this.returnTo.set(left, keyManager.activeItem);

    // The item that switched pages was just made inert, which drops focus to the body.
    const focus = document.activeElement;
    if (focus && focus !== document.body && !this.host.contains(focus)) return;

    // Going back returns to the item that opened the page; going forward starts at the top.
    const pages = this.pages();
    const back = pages.indexOf(page as HTMLElement) < pages.indexOf(left as HTMLElement);
    const previous = back ? this.returnTo.get(page) : undefined;
    const target =
      previous && page.contains(previous._elementRef.nativeElement)
        ? previous
        : this.items().find(i => !i.disabled && page.contains(i._elementRef.nativeElement));
    if (!target) return;
    keyManager.updateActiveItem(target);
    // The page is still sliding in: a plain focus scrolls the clipped container sideways to reveal
    // the item, which leaves the page shifted once the slide ends (WebKitGTK).
    target._elementRef.nativeElement.focus({ preventScroll: true });
  }
}
