import {
  afterNextRender,
  ChangeDetectionStrategy,
  Component,
  computed,
  DestroyRef,
  effect,
  ElementRef,
  inject,
  input,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import { MatDialogRef } from '@angular/material/dialog';

/** Shortest gap between two body shakes, so the mascot does not shiver all the time. */
const SHAKE_COOLDOWN_MS = 15000;

/** Out of sight for longer than this, Tia stretches when it is seen again. */
const NAP_MS = 60_000;

/** The ears are one leaf; the right one is its mirror image. */
const EARS = [
  { side: 'left', at: 'translate(41 51) rotate(-36) scale(0.88)' },
  { side: 'right', at: 'translate(79 51) rotate(36) scale(-0.88 0.88)' },
] as const;

/** The hearts a long cuddle or a followed tip sends up: where they start and the way they float. */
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
let lastSeen: { readonly place: DOMRect; readonly leaping: boolean } | undefined;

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
}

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

/** Where the mascot looks; the stylesheet reads it from data-look. */
type MascotLook =
  'ahead' | 'left' | 'right' | 'up-left' | 'up-right' | 'down' | 'down-left' | 'down-right';

/**
 * What Tia is busy with; the stylesheet reads it from data-mood. 'idle' looks round on its own.
 * In the search it listens for a question, reads along, and is glad about what it found or sorry that
 * there is nothing. With a balloon it says hello, tells something, is sorry about a problem, or is
 * pleased that its help was taken.
 */
export type MascotMood =
  'idle' | 'attentive' | 'searching' | 'found' | 'lost' | 'greeting' | 'telling' | 'pleased';

/** Where Tia looks in each mood; it turns to the first one as the mood begins. */
const MOOD_LOOKS: Readonly<Record<MascotMood, readonly MascotLook[]>> = {
  idle: ['ahead', 'left', 'right', 'up-left', 'up-right'],
  attentive: ['down-left', 'down', 'ahead'],
  searching: ['down-left'],
  found: ['down', 'down-left', 'ahead'],
  lost: ['down'],
  greeting: ['ahead', 'up-left'],
  telling: ['up-left', 'ahead'],
  pleased: ['ahead', 'left', 'right', 'up-left', 'up-right'],
};

/**
 * What the whole body is doing; the stylesheet reads it from data-body, and a new action waits until
 * it is still again. 'pressed' holds while a pointer is down on Tia, 'bounce' is the spring back
 * after it lets go. It waves an ear to say hello, has an idea (a spark over the head) when it begins
 * to tell something, nods as it goes on to the next thing, sighs when something went wrong, turns a
 * somersault when it is pleased, and claps its ears when a job is done ('cheer'). 'leap' is the jump
 * from where it was last seen.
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
  | 'somersault'
  | 'cheer'
  | 'stretch'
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
    '[class.elsewhere]': '!here()',
    '(click)': 'onClick($event)',
  },
})
export class MascotComponent {
  protected readonly ears = EARS;
  protected readonly heartsUp = HEARTS;
  protected readonly flyleaves = FLYLEAVES;

  readonly mood = input<MascotMood>('idle');
  /** What Tia is telling about; it nods when this changes while the mood stays. */
  readonly topic = input<string>();

  /** This is the one Tia that is drawn. */
  private readonly here = computed(() => onPage().at(-1) === this);
  /** Tia stands here, and is not still on its way. */
  readonly settled = computed(() => this.here() && this.body() !== 'leap');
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

  constructor() {
    onPage().at(-1)?.leave();
    onPage.update(all => [...all, this]);
    // Off at once when the dialog begins to close, not faded out with it. A dialog window of its own
    // has no such moment.
    inject<Partial<MatDialogRef<unknown>>>(MatDialogRef, { optional: true })
      ?.beforeClosed?.()
      .subscribe(() => this.handBack());
    afterNextRender(() => this.arrive());
    effect(() => {
      const mood = this.mood();
      this.topic();
      if (this.here()) untracked(() => this.enterMood(mood));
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
    });
    if (!document.hidden) this.schedule();
  }

  /** Claps its ears over a job that is done, unless it is busy or something is wrong. */
  cheer(): void {
    if (this.mood() !== 'lost') this.move('cheer');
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
    // The eyes were squeezed shut for the shake: blink the dizziness away as they open.
    if (this.body() === 'shake') this.blinks.set(1);
    if (this.body() === 'somersault') this.hearts.set(true);
    if (this.body() === 'leap') this.land(this.afterLeap);
    else this.body.set('still');
  }

  /** This Tia is over, and the one it came from is the one that is drawn again. */
  private handBack(): void {
    const wasHere = this.here();
    if (wasHere) this.leave();
    onPage.update(all => all.filter(tia => tia !== this));
    if (wasHere) onPage().at(-1)?.arrive();
  }

  /** Remembers where Tia is, also in the middle of a leap. */
  private leave(): void {
    const drawing = this.stage()?.nativeElement.firstElementChild;
    const place = drawing?.getBoundingClientRect();
    const leaping = this.body() === 'leap';
    // An element that has already left the page has no place any more.
    if (place?.width) lastSeen = this.host.closest('[inert]') ? undefined : { place, leaping };
    if (leaping) this.land('still');
  }

  /**
   * Leaps here from where Tia was last seen, unless it stands there. On the way it is drawn in the
   * browser's top layer: a dialog fades and grows as it opens, and Tia must not do that with it.
   */
  private arrive(): void {
    const from = lastSeen;
    const to = restingPlace(this.host);
    const stage = this.stage()?.nativeElement;
    if (!from || !to.width || this.reducedMotion.matches || !stage?.showPopover) return;
    const x = from.place.x + from.place.width / 2 - (to.x + to.width / 2);
    const y = from.place.bottom - to.bottom;
    const distance = Math.hypot(x, y);
    // It stands there already. In a dialog that is still on its way to that place it hops instead, or
    // it would vanish and come along with the dialog.
    const drawn = this.host.getBoundingClientRect();
    if (distance < 2 && Math.hypot(drawn.x - to.x, drawn.y - to.y) < 2) return;

    const { min, max, perPixel } = LEAP_RISE;
    const room = Math.min(from.place.y, to.y);
    const rise = Math.max(min, Math.min(max, distance * perPixel, room));
    this.leap.set({
      to,
      x,
      y,
      scale: from.place.width / to.width,
      // A body thrown from one height to another: the straight line plus this parabola peaks `rise`
      // over the higher end.
      arc: (Math.abs(y) + 2 * rise + 2 * Math.sqrt(rise * (Math.abs(y) + rise))) / 4,
      duration: Math.min(900, 560 + distance * 0.35),
      airborne: from.leaping,
      moved: false,
    });
    this.afterLeap = this.body();
    this.blinks.set(0);
    this.twitch.set(null);
    if (Math.abs(x) > to.width) this.look.set(x > 0 ? 'left' : 'right');
    this.body.set('leap');
    stage.popover = 'manual';
    stage.showPopover();
    this.follow();
  }

  /** The place Tia lands on can still move: a dialog loads its content while Tia is in the air. */
  private follow(): void {
    requestAnimationFrame(() => {
      const leap = this.leap();
      if (!leap || this.body() !== 'leap') return;
      const to = restingPlace(this.host);
      if (to.x !== leap.to.x || to.y !== leap.to.y) {
        this.leap.set({ ...leap, to, moved: true });
      }
      this.follow();
    });
  }

  /** The leap is over: Tia is part of the page again, and does `move` next. */
  private land(move: MascotBodyMove): void {
    const stage = this.stage()?.nativeElement;
    if (stage) stage.popover = null;
    this.look.set(MOOD_LOOKS[this.mood()][0]);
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
      this.look.set(MOOD_LOOKS[mood][0]);
    }
    if (move) this.move(move);
  }

  /** Does something with the whole body, unless it is at something else or motion is not wanted. */
  private move(move: MascotBodyMove): void {
    if (this.body() !== 'still' || !this.here() || this.reducedMotion.matches) return;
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
        return 'somersault';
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
    if (this.reducedMotion.matches || this.body() !== 'still' || !this.here()) return;

    const idle = this.mood() === 'idle' || this.mood() === 'pleased';
    const others = MOOD_LOOKS[this.mood()].filter(direction => direction !== this.look());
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
