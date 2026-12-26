import { ComponentRef, DOCUMENT, inject, Injectable, Injector, Type } from '@angular/core';
import { Overlay, OverlayRef } from '@angular/cdk/overlay';
import { ComponentPortal } from '@angular/cdk/portal';
import { animationsFinished } from '../../shared/utils/animation.util';
import { VaultService } from '../security/vault.service';

/** An open full-window overlay. */
export interface CoveringOverlay<T> {
  readonly overlayRef: OverlayRef;
  readonly componentRef: ComponentRef<T>;
  /** Class pair in `animations.scss`: `<name>-enter` and `<name>-leave`. */
  readonly animation: 'slide-overlay' | 'slide-overlay-left';
}

interface Cover {
  overlayRef: OverlayRef;
  returnFocus: HTMLElement | null;
}

/**
 * Full-window overlays (the main UI, Flow and the file browser as workspaces, and the file
 * picker) hide everything behind them. While one is open, that content is made `inert`, so
 * keyboard focus and screen readers cannot wander into it, and focus moves into the overlay.
 * Closing the top overlay returns focus to where it was.
 *
 * Overlays can stack (the picker over a dialog, a new workspace before the old one closes),
 * so only the top one stays interactive, along with anything opened after it.
 */
@Injectable({ providedIn: 'root' })
export class CoveringOverlayService {
  private readonly document = inject(DOCUMENT);
  private readonly covers: Cover[] = [];
  private inertElements: Element[] = [];
  private readonly overlay = inject(Overlay);
  private readonly vault = inject(VaultService);

  open<T>(
    component: Type<T>,
    animation: CoveringOverlay<T>['animation'],
    injector?: Injector
  ): CoveringOverlay<T> {
    const overlayRef = this.overlay.create({
      positionStrategy: this.overlay.position().global().top('0').left('0').bottom('0'),
      width: '100vw',
      height: '100dvh',
      scrollStrategy: this.overlay.scrollStrategies.block(),
    });
    const componentRef = overlayRef.attach(new ComponentPortal(component, null, injector));
    const host = componentRef.location.nativeElement as HTMLElement;
    host.classList.add(`${animation}-enter`);
    host.style.width = '100vw';
    host.style.height = '100dvh';
    this.cover(overlayRef, host);
    // The content reads its keys from the window. Without a listener here, a dialog under the overlay
    // would take Escape as its own.
    overlayRef.keydownEvents().subscribe();
    return { overlayRef, componentRef, animation };
  }

  /** Uncovers what is behind at once and removes the overlay after its leave animation. */
  close({ overlayRef, componentRef, animation }: CoveringOverlay<unknown>, animate = true): void {
    this.uncover(overlayRef);
    if (!animate || !this.vault.isAccessible()) {
      overlayRef.dispose();
      return;
    }
    const host = componentRef.location.nativeElement as HTMLElement;
    host.classList.add(`${animation}-leave`);
    void animationsFinished(host).then(() => overlayRef.dispose());
  }

  cover(overlayRef: OverlayRef, host: HTMLElement): void {
    if (this.covers.some(cover => cover.overlayRef === overlayRef)) return;
    const active = this.document.activeElement;
    this.covers.push({
      overlayRef,
      returnFocus: active instanceof HTMLElement && active !== this.document.body ? active : null,
    });
    this.update();
    if (host.contains(this.document.activeElement)) return;
    if (!host.hasAttribute('tabindex')) {
      host.tabIndex = -1;
      host.style.outline = 'none';
    }
    host.focus({ preventScroll: true });
  }

  uncover(overlayRef: OverlayRef): void {
    const index = this.covers.findIndex(cover => cover.overlayRef === overlayRef);
    if (index < 0) return;
    const wasTop = index === this.covers.length - 1;
    const [{ returnFocus }] = this.covers.splice(index, 1);
    // A newer overlay that took focus from this one returns it where this one would have.
    const above = this.covers[index];
    if (above?.returnFocus && overlayRef.hostElement.contains(above.returnFocus)) {
      above.returnFocus = returnFocus;
    }
    const active = this.document.activeElement;
    const focusWasInside =
      !active || active === this.document.body || overlayRef.hostElement.contains(active);
    this.update();
    if (wasTop && focusWasInside && returnFocus?.isConnected && !returnFocus.closest('[inert]')) {
      returnFocus.focus({ preventScroll: true });
    }
  }

  private update(): void {
    for (const element of this.inertElements) element.removeAttribute('inert');
    this.inertElements = [];
    const top = this.covers.at(-1);
    if (!top) return;

    const wrapper = top.overlayRef.hostElement;
    const container = wrapper.parentElement;
    const behind = Array.from(this.document.body.children).filter(
      element => !container || !element.contains(container)
    );
    if (container) {
      for (const element of Array.from(container.children)) {
        if (element === wrapper) break;
        behind.push(element);
      }
    }
    for (const element of behind) {
      // Keep live regions, such as the CDK announcer, so announcements still reach screen readers.
      if (element.hasAttribute('inert') || element.hasAttribute('aria-live')) continue;
      element.setAttribute('inert', '');
      this.inertElements.push(element);
    }
  }
}
