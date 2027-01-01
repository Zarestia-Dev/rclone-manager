import {
  afterNextRender,
  booleanAttribute,
  ChangeDetectionStrategy,
  ChangeDetectorRef,
  Component,
  computed,
  DestroyRef,
  effect,
  ElementRef,
  inject,
  input,
  output,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import { MatDialogRef } from '@angular/material/dialog';
import { TiaGuideService } from 'src/app/services/ui/tia-guide.service';

/** Shortest gap between two body shakes, so the mascot does not shiver all the time. */
const SHAKE_COOLDOWN_MS = 15000;

/** Out of sight for longer than this, Tia stretches when it is seen again. */
const NAP_MS = 60_000;

/** The ears are one leaf; the right one is its mirror image. */
const EARS = [
  { side: 'left', at: 'translate(41 51) rotate(-36) scale(0.88)' },
  { side: 'right', at: 'translate(79 51) rotate(36) scale(-0.88 0.88)' },
] as const;

/** The outline of the body; the blindfold is cut along it. */
const HEAD =
  'M60 40 C82 40 100 56 100 78 C100 97 83 106 60 106 C37 106 20 97 20 78 C20 56 38 40 60 40 Z';

/** The hearts a long cuddle sends up: where they start and the way they float. */
const HEARTS = [
  { at: 'translate(50 42)', way: '--dx: -7px; --dy: -24px; --delay: 0ms' },
  { at: 'translate(66 36)', way: '--dx: 5px; --dy: -26px; --delay: 350ms' },
  { at: 'translate(58 44)', way: '--dx: -2px; --dy: -28px; --delay: 700ms' },
] as const;

/** The little leaves that a shake or a cheer throws off the ears. */
const FLYLEAVES = [
  { at: 'translate(18 28)', way: '--dx: -16px; --dy: -14px; --rot: -160deg; --delay: 300ms' },
  { at: 'translate(102 28)', way: '--dx: 18px; --dy: -16px; --rot: 200deg; --delay: 380ms' },
  { at: 'translate(62 34)', way: '--dx: 6px; --dy: -26px; --rot: 120deg; --delay: 460ms' },
] as const;

/**
 * Every Tia on the page, the newest last. There is only one Tia, so only the newest is drawn: a
 * dialog's Tia is the one from the corner, and it goes back there when the dialog closes.
 */
const onPage = signal<readonly MascotComponent[]>([]);

/**
 * Where Tia was drawn last, in the viewport, and whether it was on its way; the next one jumps off
 * from there. Nothing when that place was behind another workspace.
 */
let lastSeen: SeenPlace | undefined;

interface SeenPlace {
  readonly place: DOMRect;
  readonly leaping: boolean;
  /** The dialog it stood in; missing while it is drawn over everything. */
  readonly dialog?: Element | null;
  /** performance.now() */
  readonly at: number;
}

/**
 * Gone for longer than this (the vault was locked, another page was shown), Tia is just there again:
 * nobody remembers a place it could come from.
 */
const FORGOTTEN_MS = 1000;

/**
 * Before Tia goes back, it waits where it is this long: what closed may only have made room for the
 * next thing, and then Tia leaps there or gets out of its way.
 */
const LINGER_MS = 200;

/** The same while something is on its way that Tia is to point at. */
const LINGER_FOR_GUIDE_MS = 2000;

/** A leap, for the stylesheet: pixels, milliseconds, and the size it starts with. */
interface MascotLeap {
  /** Where it lands. */
  readonly to: DOMRect;
  /** Where it starts, seen from there: to the side, down, and how large. */
  readonly x: number;
  readonly y: number;
  readonly scale: number;
  /** How far the arc rises over the straight line between the two. */
  readonly arc: number;
  readonly duration: number;
  /** It was already in the air, so it does not crouch first. */
  readonly airborne: boolean;
  /** The landing place has moved since it took off. */
  readonly moved: boolean;
  /** It still stands where it starts (see LINGER_MS). */
  readonly waiting: boolean;
}

/** The part of a leap that Tia crouches for, before it leaves the ground; also in the keyframes. */
const CROUCH = 0.18;

/** How far a leap rises over the higher of its two ends: with the distance, but never far. */
const LEAP_RISE = { min: 16, max: 72, perPixel: 0.12 } as const;

/**
 * Where the element comes to rest in the viewport. A dialog that still grows or slides in moves it
 * by a transform, which `getBoundingClientRect` includes and the offsets leave out.
 */
function restingPlace(element: HTMLElement): DOMRect {
  let x = element.offsetLeft;
  let y = element.offsetTop;
  for (let box = element.offsetParent; box instanceof HTMLElement; box = box.offsetParent) {
    x += box.offsetLeft + box.clientLeft;
    y += box.offsetTop + box.clientTop;
  }
  for (let box = element.parentElement; box; box = box.parentElement) {
    x -= box.scrollLeft;
    y -= box.scrollTop;
  }
  return new DOMRect(x, y, element.offsetWidth, element.offsetHeight);
}

const centre = ({ x, width }: DOMRect): number => x + width / 2;

/** Under the window, straight below `place`: Tia goes there when something covers that place. */
const outside = ({ x, width, height }: DOMRect): DOMRect =>
  new DOMRect(x, window.innerHeight + height / 2, width, height);

const isOutside = (place: DOMRect | undefined): boolean => !!place && place.y >= window.innerHeight;

/** A dialog that Tia does not stand in has opened over its place. */
function isHidden({ place, dialog }: SeenPlace): boolean {
  const top = [...document.querySelectorAll<HTMLElement>('mat-dialog-container')].at(-1);
  if (!top || dialog === undefined || dialog === top) return false;
  const { left, right, top: upper, bottom } = restingPlace(top);
  const y = place.y + place.height / 2;
  return centre(place) > left && centre(place) < right && y > upper && y < bottom;
}

/** Where the mascot looks; the stylesheet reads it from data-look. */
export type MascotLook =
  'ahead' | 'left' | 'right' | 'up' | 'up-left' | 'up-right' | 'down' | 'down-left' | 'down-right';

/** The side of its balloon Tia stands on. */
export type MascotSide = 'left' | 'right';

const mirrored = (look: MascotLook): MascotLook =>
  look.replace(/left|right/, side => (side === 'left' ? 'right' : 'left')) as MascotLook;

/**
 * What Tia is busy with; the stylesheet reads it from data-mood. 'idle' looks round on its own.
 * In the search it listens for a question, reads along, and is glad about what it found or sorry that
 * there is nothing. With a balloon it says hello, tells something, is sorry about a problem, or is
 * pleased that its help was taken.
 */
export type MascotMood =
  'idle' | 'attentive' | 'searching' | 'found' | 'lost' | 'greeting' | 'telling' | 'pleased';

/**
 * Where Tia looks in each mood; it turns to the first one as the mood begins. This is for the right
 * side of a balloon, and mirrored on the left.
 */
const MOOD_LOOKS: Readonly<Record<MascotMood, readonly MascotLook[]>> = {
  idle: ['ahead', 'left', 'right', 'up-left', 'up-right'],
  attentive: ['down-left', 'down', 'ahead'],
  searching: ['down-left'],
  found: ['down', 'down-left', 'ahead'],
  lost: ['down'],
  greeting: ['ahead', 'up-left', 'up-right'],
  telling: ['up-left', 'ahead', 'up-right'],
  pleased: ['ahead', 'left', 'right', 'up-left', 'up-right'],
};

/**
 * What the whole body is doing; the stylesheet reads it from data-body, and a new action waits until
 * it is still again. 'pressed' holds while a pointer is down on Tia, 'bounce' is the spring back
 * after it lets go. It waves an ear to say hello, has an idea (a spark over the head) when it begins
 * to tell something, nods as it goes on to the next thing, sighs when something went wrong, and claps
 * its ears when it is pleased or a job is done ('cheer'). Sent away, it trips over its own feet and
 * falls out of sight ('trip'). 'leap' is the jump from where it was last
 * seen.
 */
type MascotBodyMove =
  | 'still'
  | 'shake'
  | 'hop'
  | 'pressed'
  | 'bounce'
  | 'wave'
  | 'idea'
  | 'nod'
  | 'sigh'
  | 'cheer'
  | 'stretch'
  | 'trip'
  | 'leap';

/**
 * How Tia feels about a long press; the stylesheet reads it from data-hold. It melts into a cuddle,
 * has had enough, then squirms to get free.
 */
type MascotHoldMood = 'cuddle' | 'sated' | 'squirm';

type MascotHoldStep = MascotHoldMood | 'hearts' | 'glance' | 'escape';

/**
 * A long press, by milliseconds since it began. The hearts and the moment Tia has had enough are
 * far apart, so the cuddle and the wish to get away read as two separate moods.
 */
const HOLD_TIMELINE: readonly (readonly [number, MascotHoldStep])[] = [
  [700, 'cuddle'],
  [1600, 'hearts'],
  [4200, 'sated'],
  [4600, 'glance'],
  [5000, 'squirm'],
  [5900, 'escape'],
];

/**
 * Tia, the small decorative mascot: it blinks, turns its head, twitches an ear, hops, stretches, and
 * now and then shakes itself like a pet, which sends green wind round its body and throws off a few
 * leaves.
 * Pressing it squashes it until the pointer lets go, and it springs back with a happy face. Held
 * longer, it melts into a cuddle and sends up a few hearts, then has had enough, squirms and shakes
 * itself free (see HOLD_TIMELINE).
 * In its search panel and beside its balloon a mood says what it is busy with (see MascotMood).
 * Motion is plain CSS that runs only for an action; the component sets a few signals from one
 * timer chain, which stops while the window is hidden and does nothing when the user asks for
 * reduced motion.
 */
@Component({
  selector: 'app-mascot',
  templateUrl: './mascot.component.html',
  styleUrl: './mascot.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    'aria-hidden': 'true',
    '[class.elsewhere]': '!drawn()',
    '(click)': 'onClick($event)',
  },
})
export class MascotComponent {
  protected readonly ears = EARS;
  protected readonly head = HEAD;
  protected readonly heartsUp = HEARTS;
  protected readonly flyleaves = FLYLEAVES;

  readonly mood = input<MascotMood>('idle');
  /** What Tia is telling about; it nods when this changes while the mood stays. */
  readonly topic = input<string>();
  readonly side = input<MascotSide>('right');
  /** Where the thing is that Tia tells about, when that is not the balloon. */
  readonly facing = input<MascotLook>();
  /** A black band over the eyes: Tia does not look at what is secret. */
  readonly blindfold = input(false, { transform: booleanAttribute });

  /** Where Tia looks now and then, the first one as the mood begins. */
  private readonly looks = computed<readonly MascotLook[]>(() => {
    const facing = this.facing();
    if (facing) return [facing, 'ahead'];
    const looks = MOOD_LOOKS[this.mood()];
    return this.side() === 'right' ? looks : looks.map(mirrored);
  });

  /** Tia has fallen out of sight (see trip). */
  readonly gone = output();

  /** This is the one Tia there is. */
  private readonly here = computed(() => onPage().at(-1) === this);
  /** Something covers this place, so Tia has left the window until it can come back. */
  private readonly away = signal(false);
  protected readonly drawn = computed(() => this.here() && !this.away());
  /** Tia stands here, and is not still on its way. */
  readonly settled = computed(() => this.drawn() && this.body() !== 'leap');
  /** The leap that brought Tia here; the stylesheet reads it while the body leaps. */
  readonly leap = signal<MascotLeap | null>(null);

  readonly look = signal<MascotLook>('ahead');
  /** Blinks the running blink animation plays in a row; 0 while the eyes are open. */
  readonly blinks = signal(0);
  /** The ear that twitches, if any. */
  readonly twitch = signal<'left' | 'right' | null>(null);
  readonly body = signal<MascotBodyMove>('still');
  /** The mood of a long press; null while not held long enough, and after it. */
  readonly hold = signal<MascotHoldMood | null>(null);
  /** The hearts of a cuddle are floating up; cleared when the last one has faded. */
  readonly hearts = signal(false);

  private readonly changeDetector = inject(ChangeDetectorRef);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
  /** Holds the drawing; a leap lifts it out of the page (see arrive). */
  private readonly stage = viewChild<ElementRef<HTMLElement>>('stage');
  private readonly reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
  private timer: ReturnType<typeof setTimeout> | undefined;
  private holdTimer: ReturnType<typeof setTimeout> | undefined;
  /** Let go after it had enough: shake the cuddle off once the bounce lands. */
  private shakeOff = false;
  /** performance.now() of the last shake; monotonic, so a clock change cannot block shakes. */
  private lastShake = -SHAKE_COOLDOWN_MS;
  /** The last press was held long enough to be a cuddle. */
  private cuddled = false;
  /**
   * The mood before this one. Searching only leads from one to the next, so a search that ends like
   * the one before it is no news.
   */
  private lastMood: MascotMood = 'idle';
  /** performance.now() when the window was hidden. */
  private hiddenAt = 0;
  /** The move that waits until the leap has landed. */
  private afterLeap: MascotBodyMove = 'still';
  /** performance.now() at the start of the leap. */
  private leapStart = 0;
  /** The next look at where the leap goes (see follow). */
  private frame = 0;
  private readonly guide = inject(TiaGuideService);
  /** Looks out for the moment when nothing covers this place any more. */
  private readonly uncovered = new MutationObserver(() => {
    if (!this.isCovered()) this.comeBack();
  });

  constructor() {
    onPage().at(-1)?.leave();
    onPage.update(all => [...all, this]);
    // Off at once when the dialog begins to close, not faded out with it. A dialog window of its own
    // has no such moment.
    inject<Partial<MatDialogRef<unknown>>>(MatDialogRef, { optional: true })
      ?.beforeClosed?.()
      .subscribe(() => this.handBack());
    afterNextRender(() => {
      if (!this.host.closest('[inert]')) this.arrive();
      // Loaded late, behind the workspace the user is in: the Tia there stays the one that is drawn.
      else onPage.update(all => [this, ...all.filter(tia => tia !== this)]);
    });
    effect(() => {
      const mood = this.mood();
      this.topic();
      if (this.drawn()) untracked(() => this.enterMood(mood));
    });
    // Known only once the balloon has its place, and it changes when the page moves.
    effect(() => {
      const facing = this.facing();
      if (facing && untracked(this.body) === 'still') this.look.set(facing);
    });

    // A hidden window (in the tray, minimised) gets no timer wake-ups at all.
    const onVisibilityChange = (): void => {
      if (document.hidden) {
        this.hiddenAt = performance.now();
        this.stop();
        return;
      }
      if (performance.now() - this.hiddenAt > NAP_MS) this.move('stretch');
      if (this.timer === undefined) this.schedule();
    };
    document.addEventListener('visibilitychange', onVisibilityChange);
    inject(DestroyRef).onDestroy(() => {
      document.removeEventListener('visibilitychange', onVisibilityChange);
      this.stop();
      this.handBack();
      // Its balloon may still be closing (see app-tia-says). Tia is no longer in it when it leapt to
      // another place, and otherwise goes with it.
      if (onPage().length) this.host.classList.add('elsewhere');
      this.uncovered.disconnect();
    });
    if (!document.hidden) this.schedule();
  }

  /** Claps its ears over a job that is done, unless it is busy or something is wrong. */
  cheer(): void {
    if (this.mood() !== 'lost') this.move('cheer');
  }

  /** Sent away: hops off, trips over a stone and falls out of sight. `gone` follows, at once without motion. */
  trip(): void {
    if (this.reducedMotion.matches || !this.settled()) {
      this.gone.emit();
      return;
    }
    this.stopHold();
    this.hold.set(null);
    this.blinks.set(0);
    this.twitch.set(null);
    this.look.set('left');
    this.body.set('trip');
  }

  /**
   * A press squashes Tia until the pointer lets go. It waits for a shake or hop to finish, and
   * cancels a running blink or ear twitch, which would otherwise replay after the press. Holding on
   * walks through HOLD_TIMELINE.
   */
  onPress(event: PointerEvent): void {
    this.cuddled = false;
    if (this.body() !== 'still') return;
    // Keep receiving the release even if the pointer slides off the body.
    (event.target as Element).setPointerCapture(event.pointerId);
    this.blinks.set(0);
    this.twitch.set(null);
    this.body.set('pressed');
    this.holdFrom(0);
  }

  /**
   * Spring back and look at whoever pressed. Also runs when the browser cancels the press or the
   * capture is lost without a pointerup, so Tia never stays squashed. Let go after it had enough,
   * it shakes the cuddle off once it lands.
   */
  onRelease(): void {
    if (this.body() !== 'pressed') return;
    this.stopHold();
    const mood = this.hold();
    this.shakeOff = mood === 'sated' || mood === 'squirm';
    this.hold.set(null);
    this.look.set('ahead');
    this.body.set('bounce');
  }

  /** Letting go of a cuddle is not a click on whatever Tia sits in. */
  onClick(event: Event): void {
    if (this.cuddled) event.stopPropagation();
  }

  /**
   * The body animation ended; ignore animations that bubbled up from inside it, and the purr and
   * squirm of a press, which ends on the pointer instead.
   */
  onBodyEnd(event: AnimationEvent): void {
    if (event.target !== event.currentTarget || this.body() === 'pressed') return;
    if (this.body() === 'bounce' && this.shakeOff) {
      this.shakeOff = false;
      this.shake();
      return;
    }
    if (this.body() === 'trip') {
      // Out of the window, so the next Tia does not leap off from here. Two animations end here.
      if (!this.away()) this.gone.emit();
      this.away.set(true);
      return;
    }
    // The eyes were squeezed shut for the shake: blink the dizziness away as they open.
    if (this.body() === 'shake') this.blinks.set(1);
    if (this.body() !== 'leap') this.body.set('still');
    else if (isOutside(this.leap()?.to)) this.stayAway();
    else this.land(this.afterLeap);
  }

  /**
   * This Tia is over, and the one it came from is the one that is drawn again. Call it before the
   * element leaves the page, which takes the place to leap off from with it.
   */
  handBack(): void {
    const wasHere = this.here();
    if (wasHere) this.leave();
    onPage.update(all => all.filter(tia => tia !== this));
    if (wasHere) onPage().at(-1)?.arrive(true);
  }

  /** Another workspace or a dialog is in front of this place. The guide sees to its own. */
  private isCovered(): boolean {
    if (this.host.closest('[inert]')) return true;
    // One that is closing loses this class.
    const dialog = [...document.querySelectorAll('mat-dialog-container.mdc-dialog--open')].at(-1);
    return !!dialog && !dialog.contains(this.host) && !this.host.closest('.tia-guide');
  }

  /** Remembers where Tia is, also in the middle of a leap. */
  private leave(): void {
    const at = performance.now();
    if (this.away()) {
      this.uncovered.disconnect();
      this.away.set(false);
      lastSeen = { place: outside(restingPlace(this.host)), leaping: false, at };
      return;
    }
    const drawing = this.stage()?.nativeElement.firstElementChild;
    const place = drawing?.getBoundingClientRect();
    const onItsWay = this.body() === 'leap';
    const leaping = onItsWay && !this.leap()?.waiting;
    // An element that has already left the page has no place any more.
    if (place?.width) {
      const dialog = onItsWay ? undefined : this.host.closest('mat-dialog-container');
      lastSeen =
        !onItsWay && this.host.closest('[inert]') ? undefined : { place, leaping, dialog, at };
    }
    if (onItsWay) this.land('still');
  }

  /** Out of the window until nothing covers this place. */
  private stayAway(): void {
    this.away.set(true);
    this.land('still');
    this.uncovered.observe(document.body, {
      childList: true,
      subtree: true,
      attributeFilter: ['inert'],
    });
  }

  private comeBack(): void {
    if (!this.here()) return;
    this.leave();
    this.arrive(true);
  }

  /**
   * Leaps here from where Tia was last seen, unless it stands there. On the way it is drawn in the
   * browser's top layer: a dialog fades and grows as it opens, and Tia must not do that with it.
   */
  private arrive(goesBack = false): void {
    const from = lastSeen;
    const to = restingPlace(this.host);
    const stage = this.stage()?.nativeElement;
    if (!from || performance.now() - from.at > FORGOTTEN_MS) return;
    if (!to.width || this.reducedMotion.matches || !stage?.showPopover) return;
    // What has just opened hides it: it would burst through that, right in front of the user.
    if (!goesBack && isHidden(from)) return;
    // It fell out of sight, and the place here is covered: a leap from one to the other would show
    // over the edge of the window.
    if (goesBack && isOutside(from.place) && this.isCovered()) {
      this.stayAway();
      return;
    }
    // It stands there already. In a dialog that is still on its way to that place it hops instead, or
    // it would vanish and come along with the dialog.
    const drawn = this.host.getBoundingClientRect();
    const { place } = from;
    const distance = Math.hypot(centre(place) - centre(to), place.bottom - to.bottom);
    if (distance < 2 && Math.hypot(drawn.x - to.x, drawn.y - to.y) < 2) return;

    this.afterLeap = this.body();
    this.blinks.set(0);
    this.twitch.set(null);
    this.leapStart = performance.now();
    this.setLeap(from, to, goesBack && !from.leaping);
    this.body.set('leap');
    // Drawn first: a popover that is not leaping yet would show in the corner of the window.
    this.changeDetector.detectChanges();
    stage.popover = 'manual';
    stage.showPopover();
    // What is left of the last leap would decide with its start.
    cancelAnimationFrame(this.frame);
    this.follow(from, false);
  }

  private setLeap({ place, leaping }: SeenPlace, to: DOMRect, waiting: boolean): void {
    const x = centre(place) - centre(to);
    const y = place.bottom - to.bottom;
    const distance = Math.hypot(x, y);
    const { min, max, perPixel } = LEAP_RISE;
    const room = Math.min(place.y, to.y);
    const rise = Math.max(min, Math.min(max, distance * perPixel, room));
    this.leap.set({
      to,
      x,
      y,
      scale: place.width / to.width,
      // A body thrown from one height to another: the straight line plus this parabola peaks `rise`
      // over the higher end.
      arc: (Math.abs(y) + 2 * rise + 2 * Math.sqrt(rise * (Math.abs(y) + rise))) / 4,
      duration: Math.min(900, 560 + distance * 0.35),
      airborne: leaping,
      moved: false,
      waiting,
    });
    if (!waiting && Math.abs(x) > to.width) this.look.set(x > 0 ? 'left' : 'right');
  }

  /**
   * Takes off when the wait is over. The place Tia lands on can still move: a dialog loads its
   * content while Tia is in the air, or one opens in front of that place.
   */
  private follow(from: SeenPlace, wasCovered: boolean): void {
    this.frame = requestAnimationFrame(() => {
      const leap = this.leap();
      if (!leap || this.body() !== 'leap') return;
      const covered = this.isCovered();
      const place = restingPlace(this.host);
      // Not at once: a dialog that begins to close still looks open for a frame.
      const to = covered && wasCovered ? outside(place) : place;
      if (leap.waiting) {
        // What has just opened is over Tia in the top layer.
        if (covered && !wasCovered) this.raise();
        const linger = this.guide.steps().length ? LINGER_FOR_GUIDE_MS : LINGER_MS;
        if (performance.now() - from.at > linger) {
          this.leapStart = performance.now();
          this.setLeap(from, to, false);
        }
      } else if (to.x !== leap.to.x || to.y !== leap.to.y) {
        const crouches =
          !leap.airborne && performance.now() - this.leapStart < leap.duration * CROUCH;
        if (crouches) this.setLeap(from, to, false);
        else this.leap.set({ ...leap, to, moved: true });
      }
      this.follow(from, covered);
    });
  }

  private raise(): void {
    const stage = this.stage()?.nativeElement;
    stage?.hidePopover();
    stage?.showPopover();
  }

  /** The leap is over: Tia is part of the page again, and does `move` next. */
  private land(move: MascotBodyMove): void {
    const stage = this.stage()?.nativeElement;
    if (stage) stage.popover = null;
    this.look.set(this.looks()[0]);
    this.body.set(move);
  }

  /** Turns to what the mood is about, with the move that belongs to it. */
  private enterMood(mood: MascotMood): void {
    const move = this.moveInto(mood);
    if (mood !== 'searching') this.lastMood = mood;
    if (mood === 'idle') return;
    if (this.body() === 'leap') {
      if (move) this.afterLeap = move;
    } else {
      this.look.set(this.looks()[0]);
    }
    if (move) this.move(move);
  }

  /** Does something with the whole body, unless it is at something else or motion is not wanted. */
  private move(move: MascotBodyMove): void {
    if (this.body() !== 'still' || !this.drawn() || this.reducedMotion.matches) return;
    this.blinks.set(0);
    this.twitch.set(null);
    this.body.set(move);
  }

  private moveInto(mood: MascotMood): MascotBodyMove | null {
    // The same mood again is a new topic, or Tia coming back to where it was.
    if (mood === this.lastMood && mood !== 'telling') return null;
    switch (mood) {
      case 'found':
        return 'hop';
      case 'lost':
        return 'sigh';
      case 'greeting':
        return 'wave';
      case 'telling':
        return this.lastMood === 'telling' ? 'nod' : 'idea';
      case 'pleased':
        return 'cheer';
      default:
        return null;
    }
  }

  private schedule(): void {
    // Nothing to wake up for when the user asks for reduced motion; the next time the window is
    // shown the preference is read again.
    if (this.reducedMotion.matches) {
      this.timer = undefined;
      return;
    }
    this.timer = setTimeout(
      () => {
        this.act();
        this.schedule();
      },
      2400 + Math.random() * 3200
    );
  }

  private stop(): void {
    clearTimeout(this.timer);
    this.timer = undefined;
    this.stopHold();
  }

  /**
   * Wait for the step at `index` of HOLD_TIMELINE. With reduced motion only the cuddle's face
   * changes: no hearts, no squirm and no shake.
   */
  private holdFrom(index: number): void {
    const [at, step] = HOLD_TIMELINE[index];
    const since = index === 0 ? 0 : HOLD_TIMELINE[index - 1][0];
    this.holdTimer = setTimeout(() => {
      this.holdTimer = undefined;
      this.holdStep(step);
      if (index + 1 < HOLD_TIMELINE.length && !this.reducedMotion.matches) {
        this.holdFrom(index + 1);
      }
    }, at - since);
  }

  private holdStep(step: MascotHoldStep): void {
    this.cuddled = true;
    switch (step) {
      case 'hearts':
        this.hearts.set(true);
        break;
      // Had enough: look round for a way out, one side and then the other.
      case 'sated':
        this.hold.set(step);
        this.look.set(this.look().endsWith('left') ? 'right' : 'left');
        break;
      case 'glance':
        this.look.set(this.look() === 'left' ? 'right' : 'left');
        break;
      // The squirm ends unsquashed, where the shake starts.
      case 'escape':
        this.hold.set(null);
        this.shake();
        break;
      default:
        this.hold.set(step);
    }
  }

  private stopHold(): void {
    clearTimeout(this.holdTimer);
    this.holdTimer = undefined;
  }

  private shake(): void {
    this.lastShake = performance.now();
    this.look.set('ahead');
    this.body.set('shake');
  }

  private act(): void {
    if (this.reducedMotion.matches || this.body() !== 'still' || !this.drawn()) return;

    const idle = this.mood() === 'idle' || this.mood() === 'pleased';
    const others = this.looks().filter(direction => direction !== this.look());
    const roll = Math.random();
    if (idle && roll < 0.1 && performance.now() - this.lastShake >= SHAKE_COOLDOWN_MS) {
      this.shake();
    } else if (roll < 0.42) {
      this.blink();
    } else if (roll < 0.76 && others.length) {
      this.look.set(others[Math.floor(Math.random() * others.length)]);
      // Pets often blink as they turn their head.
      if (Math.random() < 0.35) this.blink();
    } else if (roll < 0.92) {
      this.twitch.set(Math.random() < 0.5 ? 'left' : 'right');
    } else if (idle) {
      this.move(Math.random() < 0.5 ? 'hop' : 'stretch');
    } else {
      this.blink();
    }
  }

  /** One blink, or now and then two in a row. */
  private blink(): void {
    this.blinks.set(Math.random() < 0.25 ? 2 : 1);
  }
}
