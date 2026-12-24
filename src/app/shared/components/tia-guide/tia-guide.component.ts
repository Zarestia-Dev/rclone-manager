import { LiveAnnouncer } from '@angular/cdk/a11y';
import {
  ConnectedPosition,
  createFlexibleConnectedPositionStrategy,
  createOverlayRef,
  OverlayRef,
} from '@angular/cdk/overlay';
import { TemplatePortal } from '@angular/cdk/portal';
import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  effect,
  inject,
  Injector,
  signal,
  TemplateRef,
  untracked,
  viewChild,
  ViewContainerRef,
} from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { TranslatePipe } from '@ngx-translate/core';
import { GuideStep, TiaGuideService } from 'src/app/services/ui/tia-guide.service';
import { MascotLook, MascotSide } from '../mascot/mascot.component';
import { TiaSaysComponent } from '../tia-says/tia-says.component';

/** How long a page or a dialog may take to show what Tia wants to point at. */
const WAIT_MS = 10_000;

/** Marks the element Tia points at; see custom-theme.scss. */
const MARK = 'data-tia-mark';

/** Below or above the target, also at the edge of the window, then beside it. */
const POSITIONS: ConnectedPosition[] = [
  { originX: 'center', originY: 'bottom', overlayX: 'center', overlayY: 'top' },
  { originX: 'center', originY: 'top', overlayX: 'center', overlayY: 'bottom' },
  { originX: 'end', originY: 'bottom', overlayX: 'end', overlayY: 'top' },
  { originX: 'start', originY: 'bottom', overlayX: 'start', overlayY: 'top' },
  { originX: 'end', originY: 'top', overlayX: 'end', overlayY: 'bottom' },
  { originX: 'start', originY: 'top', overlayX: 'start', overlayY: 'bottom' },
  { originX: 'end', originY: 'center', overlayX: 'start', overlayY: 'center' },
  { originX: 'start', originY: 'center', overlayX: 'end', overlayY: 'center' },
];

/**
 * Tia beside something on the screen, with a few words about it. It waits until the element is
 * there, marks it and stays with it; it goes when the user takes up the element, presses Escape or
 * leaves the place.
 */
@Component({
  selector: 'app-tia-guide',
  imports: [MatButtonModule, MatIconModule, TranslatePipe, TiaSaysComponent],
  templateUrl: './tia-guide.component.html',
  styleUrl: './tia-guide.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class TiaGuideComponent {
  private readonly guide = inject(TiaGuideService);
  private readonly injector = inject(Injector);
  private readonly container = inject(ViewContainerRef);
  private readonly announcer = inject(LiveAnnouncer);
  private readonly balloon = viewChild.required<TemplateRef<unknown>>('balloon');
  private readonly tia = viewChild(TiaSaysComponent);

  /** The steps so far and those still to come whose element is on the screen. */
  readonly steps = signal<readonly GuideStep[]>([]);
  readonly index = signal(0);
  /** Where the element is, seen from Tia. */
  readonly facing = signal<MascotLook>('ahead');

  private target: HTMLElement | null = null;
  private overlay: OverlayRef | null = null;
  /** Where the element was when Tia was put beside it. */
  private place = '';
  /** Ends what watches the page for the steps that are shown. */
  private watch: AbortController | null = null;

  constructor() {
    effect(() => {
      const steps = this.guide.steps();
      untracked(() => {
        this.stop();
        if (steps.length) this.start(steps);
      });
    });
    inject(DestroyRef).onDestroy(() => {
      this.stop();
      this.guide.close();
    });
  }

  /**
   * Goes on to the next step, or ends. What comes is looked up again: the user may just have made
   * it appear (a node to connect), or closed it.
   */
  next(): void {
    const all = this.guide.steps();
    const done = this.steps().slice(0, this.index() + 1);
    const coming = all.slice(all.indexOf(done[done.length - 1]) + 1).filter(find);
    if (!coming.length) {
      this.close();
      return;
    }
    this.steps.set([...done, ...coming]);
    this.index.set(done.length);
    this.point();
  }

  close(): void {
    this.guide.close();
  }

  private start(steps: readonly GuideStep[]): void {
    const watch = new AbortController();
    this.watch = watch;
    const { signal } = watch;
    const deadline = setTimeout(() => {
      if (!this.target) this.close();
    }, WAIT_MS);

    // Once per frame at most, however much changes on the page.
    let frame = 0;
    const look = (): void => {
      frame ||= requestAnimationFrame(() => {
        frame = 0;
        if (this.target) this.follow();
        else this.begin(steps);
      });
    };
    const changes = new MutationObserver(look);
    changes.observe(document.body, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ['class', 'style', 'inert'],
    });
    signal.addEventListener('abort', () => {
      clearTimeout(deadline);
      cancelAnimationFrame(frame);
      changes.disconnect();
    });
    for (const type of ['scroll', 'resize', 'transitionend', 'animationend']) {
      window.addEventListener(type, look, { capture: true, passive: true, signal });
    }
    // The user has found it: with a click, or with the menu it was about.
    for (const type of ['click', 'contextmenu']) {
      window.addEventListener(type, event => this.onUse(event), { capture: true, signal });
    }
    // Escape closes only this, not the dialog Tia points into.
    window.addEventListener('keydown', event => this.onKeydown(event), { capture: true, signal });
    look();
  }

  private stop(): void {
    this.watch?.abort();
    this.watch = null;
    this.release();
    // While it still has a place on the page to leap off from.
    this.tia()?.mascot()?.handBack();
    this.overlay?.dispose();
    this.overlay = null;
    this.steps.set([]);
    this.index.set(0);
  }

  private begin(steps: readonly GuideStep[]): void {
    const present = steps.filter(find);
    if (!present.length) return;
    this.steps.set(present);
    this.point();
  }

  /** Marks the element of the step and puts Tia beside it. */
  private point(): void {
    const step = this.steps()[this.index()];
    const target = find(step);
    if (!target) return;
    this.release();
    this.target = target;
    target.setAttribute(MARK, '');
    if (!isOnScreen(target)) target.scrollIntoView({ block: 'center' });

    // The new one comes first: Tia leaps over to it from the old one.
    const before = this.overlay;
    this.overlay = createOverlayRef(this.injector, {
      positionStrategy: createFlexibleConnectedPositionStrategy(this.injector, target)
        .withPositions(POSITIONS)
        .withFlexibleDimensions(false)
        .withPush(),
    });
    const side = this.sideFor(target);
    this.overlay.attach(
      new TemplatePortal(this.balloon(), this.container, { $implicit: step, side })
    );
    // At once, not after the next render: it would show in the corner of the window for a frame.
    this.overlay.updatePosition();
    before?.dispose();
    this.place = placeOf(target);
    this.aim(target);
    void this.announcer.announce(step.text);
  }

  private release(): void {
    this.target?.removeAttribute(MARK);
    this.target = null;
  }

  /** Stays with the element. Without it Tia goes on, which ends where the user has left the place. */
  private follow(): void {
    if (!this.target || !isShown(this.target)) {
      // Drawn anew, as a list does when it is read again, or gone.
      if (find(this.steps()[this.index()])) this.point();
      else this.next();
      return;
    }
    // Only when it moved: a new position changes the page too, which leads back here.
    const place = placeOf(this.target);
    if (place === this.place) return;
    this.place = place;
    this.overlay?.updatePosition();
    this.aim(this.target);
  }

  /** Beside the element when that is at one side of the window; otherwise one side and then the other. */
  private sideFor(target: HTMLElement): MascotSide {
    const { left, width } = target.getBoundingClientRect();
    const at = (left + width / 2) / window.innerWidth;
    if (at < 1 / 3) return 'left';
    if (at > 2 / 3) return 'right';
    return this.index() % 2 ? 'left' : 'right';
  }

  /** Lets Tia look at the element. */
  private aim(target: HTMLElement): void {
    const tia = this.overlay?.overlayElement.querySelector('app-mascot')?.getBoundingClientRect();
    if (!tia) return;
    const to = target.getBoundingClientRect();
    const height = to.bottom <= tia.top ? 'up' : to.top >= tia.bottom ? 'down' : '';
    const side = to.right <= tia.left ? 'left' : to.left >= tia.right ? 'right' : '';
    this.facing.set(([height, side].filter(Boolean).join('-') || 'ahead') as MascotLook);
  }

  private onUse(event: Event): void {
    const step = this.steps()[this.index()];
    if (!step || !(event.target as Element).closest(step.target)) return;
    // One like it is as good. What the click brings up may be the next to point at, so that is
    // drawn first.
    requestAnimationFrame(() =>
      setTimeout(() => {
        if (this.steps()[this.index()] === step) this.next();
      })
    );
  }

  private onKeydown(event: KeyboardEvent): void {
    if (event.key !== 'Escape' || !this.target) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    this.close();
  }
}

/** The element of a step, if the user can see it or scroll to it. */
function find({ target, path }: GuideStep): HTMLElement | undefined {
  const elements = [...document.querySelectorAll<HTMLElement>(target)].filter(isShown);
  const holdsPath = (element: HTMLElement): boolean => {
    const value = element.querySelector('input')?.value;
    return !!value && !!path?.endsWith(value);
  };
  return elements.find(holdsPath) ?? elements.find(isOnScreen) ?? elements[0];
}

function isShown(element: HTMLElement): boolean {
  const dialog = [...document.querySelectorAll('mat-dialog-container')].at(-1);
  return (
    element.getClientRects().length > 0 &&
    getComputedStyle(element).visibility !== 'hidden' &&
    !element.closest('[inert]') &&
    (!dialog || dialog.contains(element))
  );
}

function placeOf(element: HTMLElement): string {
  const { x, y, width, height } = element.getBoundingClientRect();
  return [x, y, width, height].map(Math.round).join();
}

function isOnScreen(element: HTMLElement): boolean {
  const { top, bottom, left, right } = element.getBoundingClientRect();
  return top >= 0 && left >= 0 && bottom <= window.innerHeight && right <= window.innerWidth;
}
