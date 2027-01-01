import { signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { MatDialogRef } from '@angular/material/dialog';
import { NEVER, Observable, Subject } from 'rxjs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GuideStep, TiaGuideService } from 'src/app/services/ui/tia-guide.service';
import { MascotComponent, MascotMood } from './mascot.component';

describe('MascotComponent', () => {
  let fixture: ComponentFixture<MascotComponent>;
  let component: MascotComponent;
  let reducedMotion: boolean;
  let hidden: boolean;
  let now: number;
  let random: ReturnType<typeof vi.spyOn>;
  /** What the dialog around the next Tia sends when it begins to close. */
  let beforeClosed: Observable<void>;
  /** What Tia is to point at next. */
  const steps = signal<readonly GuideStep[]>([]);

  // Math.random() answers, in the order the component asks for them.
  const NO_DELAY = 0; // timer delay: 2400ms
  const SHAKE = 0.05;
  const BLINK = 0.3;
  const TURN = 0.6;
  const TWITCH = 0.8;
  const HOP = 0.95;
  const LEFT = 0.2;
  const RIGHT = 0.7;
  const SINGLE = 0.9; // one blink, not two
  const DOUBLE = 0.1;
  const NO_BLINK = 0.9; // no blink while turning

  /** Create the component, with Math.random answering `values` in order and then 0. */
  const create = (...values: number[]): void => {
    values.forEach(value => random.mockReturnValueOnce(value));
    fixture = TestBed.createComponent(MascotComponent);
    component = fixture.componentInstance;
  };

  /** Queue the next Math.random answers. */
  const answer = (...values: number[]): void => {
    values.forEach(value => random.mockReturnValueOnce(value));
  };

  /** Let exactly one pending timer fire: its delay is 2400ms while Math.random() answers 0. */
  const tick = (): void => {
    vi.advanceTimersByTime(2400);
  };

  /** Show or hide the window. */
  const setHidden = (value: boolean): void => {
    hidden = value;
    document.dispatchEvent(new Event('visibilitychange'));
  };

  const svg = (of = fixture): SVGSVGElement => of.nativeElement.querySelector('svg');

  beforeEach(() => {
    vi.useFakeTimers();
    reducedMotion = false;
    hidden = false;
    now = 1000;
    random = vi.spyOn(Math, 'random').mockReturnValue(0);
    vi.spyOn(performance, 'now').mockImplementation(() => now);
    vi.stubGlobal('matchMedia', () => ({ matches: reducedMotion }));
    vi.spyOn(document, 'hidden', 'get').mockImplementation(() => hidden);
    beforeClosed = NEVER;
    steps.set([]);
    TestBed.configureTestingModule({
      imports: [MascotComponent],
      providers: [
        { provide: MatDialogRef, useValue: { beforeClosed: (): Observable<void> => beforeClosed } },
        { provide: TiaGuideService, useValue: { steps } },
      ],
    });
  });

  afterEach(() => {
    // First: a stub made over the fake timers puts the fake back, for every spec that follows.
    vi.unstubAllGlobals();
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('starts calm and is hidden from assistive technology', () => {
    create();
    fixture.detectChanges();

    expect(component.body()).toBe('still');
    expect(component.blinks()).toBe(0);
    expect(component.twitch()).toBeNull();
    expect(component.look()).toBe('ahead');
    expect(fixture.nativeElement.getAttribute('aria-hidden')).toBe('true');
  });

  describe('shaking', () => {
    it('starts on a low roll and stops when the body animation ends', () => {
      create(NO_DELAY, SHAKE);
      fixture.detectChanges();
      tick();
      fixture.detectChanges();

      expect(component.body()).toBe('shake');
      expect(svg().dataset['body']).toBe('shake');

      const motion = fixture.nativeElement.querySelector('.motion') as SVGGElement;
      motion.dispatchEvent(new Event('animationend'));
      expect(component.body()).toBe('still');
    });

    it('blinks once as the squeezed eyes open again', () => {
      create(NO_DELAY, SHAKE);
      fixture.detectChanges();
      tick();
      expect(component.blinks()).toBe(0);

      (fixture.nativeElement.querySelector('.motion') as SVGGElement).dispatchEvent(
        new Event('animationend')
      );
      expect(component.blinks()).toBe(1);
    });

    it('ignores animations that end inside the body', () => {
      create(NO_DELAY, SHAKE);
      fixture.detectChanges();
      tick();

      for (const selector of ['.ear', '.eyes']) {
        const part = fixture.nativeElement.querySelector(selector) as SVGGElement;
        part.dispatchEvent(new Event('animationend', { bubbles: true }));
      }
      expect(component.body()).toBe('shake');
    });

    it('turns back to the front first', () => {
      create(NO_DELAY, TURN, 0.99, NO_BLINK);
      tick();
      expect(component.look()).toBe('up-right');

      now += 15000;
      answer(SHAKE);
      tick();

      expect(component.body()).toBe('shake');
      expect(component.look()).toBe('ahead');
    });

    it('does not happen twice within the cooldown; the mascot blinks instead', () => {
      create(NO_DELAY, SHAKE);
      tick();
      component.body.set('still');

      answer(SHAKE, SINGLE);
      tick();

      expect(component.body()).toBe('still');
      expect(component.blinks()).toBe(1);
    });

    it('happens again once the cooldown has passed', () => {
      create(NO_DELAY, SHAKE);
      tick();
      component.body.set('still');
      now += 15000;

      answer(SHAKE);
      tick();

      expect(component.body()).toBe('shake');
    });

    it('blocks any other action while it runs', () => {
      create(NO_DELAY, SHAKE);
      tick();

      answer(BLINK, SINGLE);
      tick();
      expect(component.blinks()).toBe(0);
    });
  });

  describe('blinking', () => {
    it('blinks once on a middle roll and opens the eyes when the animation ends', () => {
      create(NO_DELAY, BLINK, SINGLE);
      fixture.detectChanges();
      tick();
      fixture.detectChanges();

      expect(component.blinks()).toBe(1);
      expect(svg().classList).toContain('blinking');
      expect(svg().style.getPropertyValue('--blinks')).toBe('1');

      (fixture.nativeElement.querySelector('.eyes') as SVGGElement).dispatchEvent(
        new Event('animationend')
      );
      fixture.detectChanges();
      expect(component.blinks()).toBe(0);
      expect(svg().classList).not.toContain('blinking');
    });

    it('sometimes blinks twice in a row', () => {
      create(NO_DELAY, BLINK, DOUBLE);
      fixture.detectChanges();
      tick();
      fixture.detectChanges();

      expect(component.blinks()).toBe(2);
      expect(svg().style.getPropertyValue('--blinks')).toBe('2');
    });
  });

  describe('looking around', () => {
    it('turns to a direction other than the current one on a high roll', () => {
      create(NO_DELAY, TURN, 0, NO_BLINK);
      tick();
      expect(component.look()).toBe('left');

      answer(TURN, 0.99, NO_BLINK);
      tick();
      expect(component.look()).toBe('up-right');

      answer(TURN, 0, NO_BLINK);
      tick();
      expect(component.look()).toBe('ahead');

      answer(TURN, 0.3, NO_BLINK);
      tick();
      expect(component.look()).toBe('right');

      answer(TURN, 0.6, NO_BLINK);
      tick();
      expect(component.look()).toBe('up-left');
    });

    it('exposes the direction to the stylesheet', () => {
      create(NO_DELAY, TURN, 0.99, NO_BLINK);
      fixture.detectChanges();
      tick();
      fixture.detectChanges();

      expect(svg().getAttribute('data-look')).toBe('up-right');
    });

    it('sometimes blinks while turning', () => {
      create(NO_DELAY, TURN, 0, 0.2, SINGLE);
      tick();

      expect(component.look()).toBe('left');
      expect(component.blinks()).toBe(1);
    });

    it('keeps the eyes open on most turns', () => {
      create(NO_DELAY, TURN, 0, NO_BLINK);
      tick();

      expect(component.look()).toBe('left');
      expect(component.blinks()).toBe(0);
    });
  });

  describe('ear twitch', () => {
    it('twitches the left or the right ear and stops when its animation ends', () => {
      create(NO_DELAY, TWITCH, LEFT);
      fixture.detectChanges();
      tick();
      fixture.detectChanges();

      const ears = fixture.nativeElement.querySelectorAll('.ear') as NodeListOf<SVGGElement>;
      expect(component.twitch()).toBe('left');
      expect(ears[0].classList).toContain('twitching');
      expect(ears[1].classList).not.toContain('twitching');

      ears[0].dispatchEvent(new Event('animationend', { bubbles: true }));
      fixture.detectChanges();
      expect(component.twitch()).toBeNull();
      expect(ears[0].classList).not.toContain('twitching');
      expect(component.body()).toBe('still');

      answer(TWITCH, RIGHT);
      tick();
      fixture.detectChanges();
      expect(component.twitch()).toBe('right');
      expect(ears[1].classList).toContain('twitching');
    });
  });

  describe('hopping', () => {
    it('hops on the highest roll and lands when the body animation ends', () => {
      create(NO_DELAY, HOP);
      fixture.detectChanges();
      tick();
      fixture.detectChanges();

      expect(component.body()).toBe('hop');
      expect(svg().dataset['body']).toBe('hop');
      expect(svg().dataset['body']).not.toBe('shake');

      (fixture.nativeElement.querySelector('.motion') as SVGGElement).dispatchEvent(
        new Event('animationend')
      );
      expect(component.body()).toBe('still');
    });

    it('stretches instead every now and then', () => {
      create(NO_DELAY, HOP, RIGHT);
      tick();
      expect(component.body()).toBe('stretch');
    });

    it('does not blink when it lands', () => {
      create(NO_DELAY, HOP);
      fixture.detectChanges();
      tick();

      (fixture.nativeElement.querySelector('.motion') as SVGGElement).dispatchEvent(
        new Event('animationend')
      );
      expect(component.blinks()).toBe(0);
    });

    it('blocks any other action while in the air', () => {
      create(NO_DELAY, HOP);
      tick();

      answer(BLINK, SINGLE);
      tick();
      expect(component.body()).toBe('hop');
      expect(component.blinks()).toBe(0);
    });
  });

  describe('pressing', () => {
    let capture: ReturnType<typeof vi.fn>;

    // jsdom has no pointer capture.
    beforeEach(() => {
      capture = vi.fn();
      Object.defineProperty(Element.prototype, 'setPointerCapture', {
        value: capture,
        configurable: true,
        writable: true,
      });
    });

    afterEach(() => {
      delete (Element.prototype as Partial<Element>).setPointerCapture;
    });

    const bodyShape = (): SVGPathElement => fixture.nativeElement.querySelector('.body');
    const motion = (): SVGGElement => fixture.nativeElement.querySelector('.motion');
    const pointer = (type: string, target: Element = bodyShape()): void => {
      target.dispatchEvent(new Event(type, { bubbles: true }));
      fixture.detectChanges();
    };

    it('squashes while held and captures the pointer on the body', () => {
      create();
      fixture.detectChanges();
      pointer('pointerdown');

      expect(component.body()).toBe('pressed');
      expect(svg().dataset['body']).toBe('pressed');
      expect(capture).toHaveBeenCalledTimes(1);
      expect(capture.mock.contexts[0]).toBe(bodyShape());
    });

    it('bounces back on release, looks at the user and then stands still', () => {
      create(NO_DELAY, TURN, 0, NO_BLINK);
      fixture.detectChanges();
      tick();
      expect(component.look()).toBe('left');

      pointer('pointerdown');
      // A turned head stays turned while pressed.
      expect(component.look()).toBe('left');

      pointer('pointerup');
      expect(component.body()).toBe('bounce');
      expect(svg().dataset['body']).toBe('bounce');
      expect(component.look()).toBe('ahead');

      motion().dispatchEvent(new Event('animationend'));
      expect(component.body()).toBe('still');
      expect(component.blinks()).toBe(0);
    });

    for (const type of ['pointercancel', 'lostpointercapture']) {
      it(`bounces back on ${type}`, () => {
        create();
        fixture.detectChanges();
        pointer('pointerdown');
        pointer(type);

        expect(component.body()).toBe('bounce');
      });
    }

    it('cancels a running blink and ear twitch', () => {
      create(NO_DELAY, BLINK, DOUBLE);
      fixture.detectChanges();
      tick();
      component.twitch.set('left');
      expect(component.blinks()).toBe(2);

      pointer('pointerdown');
      expect(component.blinks()).toBe(0);
      expect(component.twitch()).toBeNull();
    });

    it('waits for a shake or a hop to finish', () => {
      create(NO_DELAY, SHAKE);
      fixture.detectChanges();
      tick();
      pointer('pointerdown');
      expect(component.body()).toBe('shake');
      expect(capture).not.toHaveBeenCalled();

      component.body.set('hop');
      pointer('pointerdown');
      expect(component.body()).toBe('hop');
    });

    it('holds back the random actions while pressed', () => {
      create(NO_DELAY);
      fixture.detectChanges();
      pointer('pointerdown');

      answer(BLINK, SINGLE);
      tick();
      expect(component.blinks()).toBe(0);
      expect(component.body()).toBe('pressed');
    });

    it('ignores a release without a press', () => {
      create();
      fixture.detectChanges();
      pointer('pointerup');

      expect(component.body()).toBe('still');
    });

    it('keeps the long-press menu of touch screens away', () => {
      create();
      fixture.detectChanges();
      const event = new Event('contextmenu', { bubbles: true, cancelable: true });
      bodyShape().dispatchEvent(event);

      expect(event.defaultPrevented).toBe(true);
    });

    describe('held long', () => {
      /** Move the clock on to `ms` after the press, which happened at time 0 of the test. */
      let elapsed: number;
      const holdUntil = (ms: number): void => {
        vi.advanceTimersByTime(ms - elapsed);
        elapsed = ms;
        fixture.detectChanges();
      };
      const press = (): void => {
        create();
        fixture.detectChanges();
        pointer('pointerdown');
        elapsed = 0;
      };
      const lastHeart = (): SVGGElement =>
        fixture.nativeElement.querySelectorAll('.heart')[2] as SVGGElement;

      it('stays a plain press for the first moment', () => {
        press();
        holdUntil(699);

        expect(component.hold()).toBeNull();
        expect(svg().hasAttribute('data-hold')).toBe(false);
      });

      it('melts into a cuddle, then sends up hearts that clear when the last one fades', () => {
        press();
        holdUntil(700);
        expect(component.hold()).toBe('cuddle');
        expect(svg().getAttribute('data-hold')).toBe('cuddle');
        expect(component.hearts()).toBe(false);

        holdUntil(1600);
        expect(component.hearts()).toBe(true);
        expect(svg().classList).toContain('loving');

        lastHeart().dispatchEvent(new Event('animationend', { bubbles: true }));
        fixture.detectChanges();
        expect(component.hearts()).toBe(false);
        expect(svg().classList).not.toContain('loving');
        // A heart's animation does not end the press.
        expect(component.body()).toBe('pressed');
      });

      it('has had enough later and looks round one way and then the other', () => {
        press();
        holdUntil(4199);
        expect(component.hold()).toBe('cuddle');

        holdUntil(4200);
        expect(component.hold()).toBe('sated');
        expect(component.look()).toBe('left');

        holdUntil(4600);
        expect(component.look()).toBe('right');
      });

      it('glances away from the side it already faces', () => {
        create(NO_DELAY, TURN, 0, NO_BLINK);
        fixture.detectChanges();
        tick();
        expect(component.look()).toBe('left');

        pointer('pointerdown');
        vi.advanceTimersByTime(4200);
        expect(component.look()).toBe('right');
        vi.advanceTimersByTime(400);
        expect(component.look()).toBe('left');
      });

      it('squirms, then shakes itself free while still held', () => {
        press();
        holdUntil(5000);
        expect(component.hold()).toBe('squirm');
        // The squirm's own end does not let go.
        motion().dispatchEvent(new Event('animationend'));
        expect(component.body()).toBe('pressed');

        holdUntil(5900);
        expect(component.hold()).toBeNull();
        expect(component.body()).toBe('shake');
        expect(component.look()).toBe('ahead');

        // The press is over: lifting the finger later changes nothing.
        pointer('pointerup');
        expect(component.body()).toBe('shake');
      });

      it('starts the shake cooldown when it frees itself', () => {
        press();
        holdUntil(5900);
        motion().dispatchEvent(new Event('animationend'));
        expect(component.body()).toBe('still');
        expect(component.blinks()).toBe(1);
        component.blinks.set(0);

        // The next idle roll is a shake, which the cooldown turns into a blink.
        answer(SHAKE, SINGLE);
        holdUntil(7200);
        expect(component.body()).toBe('still');
        expect(component.blinks()).toBe(1);
      });

      it('bounces back happily when let go during the cuddle', () => {
        press();
        holdUntil(2000);
        pointer('pointerup');

        expect(component.hold()).toBeNull();
        expect(component.body()).toBe('bounce');
        // The hearts float on after the release.
        expect(component.hearts()).toBe(true);

        motion().dispatchEvent(new Event('animationend'));
        expect(component.body()).toBe('still');
      });

      for (const [moment, ms] of [
        ['it has had enough', 4300],
        ['it squirms', 5200],
      ] as const) {
        it(`shakes the cuddle off after the bounce when let go while ${moment}`, () => {
          press();
          holdUntil(ms);
          pointer('pointerup');
          expect(component.body()).toBe('bounce');
          expect(component.look()).toBe('ahead');

          motion().dispatchEvent(new Event('animationend'));
          expect(component.body()).toBe('shake');

          motion().dispatchEvent(new Event('animationend'));
          expect(component.body()).toBe('still');
          expect(component.blinks()).toBe(1);
        });
      }

      it('forgets the hold once let go', () => {
        press();
        holdUntil(500);
        pointer('pointerup');
        motion().dispatchEvent(new Event('animationend'));

        holdUntil(7000);
        expect(component.hold()).toBeNull();
        expect(component.hearts()).toBe(false);
      });

      it('only changes the face when the user prefers reduced motion', () => {
        reducedMotion = true;
        press();
        holdUntil(700);
        expect(component.hold()).toBe('cuddle');

        holdUntil(10000);
        expect(component.hold()).toBe('cuddle');
        expect(component.hearts()).toBe(false);
        expect(component.body()).toBe('pressed');

        pointer('pointerup');
        expect(component.body()).toBe('bounce');
        motion().dispatchEvent(new Event('animationend'));
        expect(component.body()).toBe('still');
      });

      it('stops when the window is hidden, and still lets go', () => {
        press();
        holdUntil(700);
        setHidden(true);
        holdUntil(7000);
        expect(component.hold()).toBe('cuddle');
        expect(component.body()).toBe('pressed');

        pointer('pointerup');
        expect(component.body()).toBe('bounce');
      });

      it('stops when destroyed', () => {
        press();
        fixture.destroy();
        vi.advanceTimersByTime(7000);

        expect(component.hold()).toBeNull();
        expect(component.body()).toBe('pressed');
      });
    });
  });

  describe('moods', () => {
    const setMood = (mood: MascotMood): void => {
      fixture.componentRef.setInput('mood', mood);
      fixture.detectChanges();
    };
    const land = (): void => {
      (fixture.nativeElement.querySelector('.motion') as SVGGElement).dispatchEvent(
        new Event('animationend')
      );
    };

    beforeEach(() => {
      create();
      fixture.detectChanges();
    });

    it('looks down at the search and tells the stylesheet what it is busy with', () => {
      setMood('attentive');
      expect(component.look()).toBe('down-left');
      expect(svg().getAttribute('data-mood')).toBe('attentive');
      setMood('lost');
      expect(component.look()).toBe('down');
      expect(component.body()).toBe('sigh');
    });

    it('sighs once, not for each search that finds nothing', () => {
      setMood('lost');
      land();
      setMood('searching');
      setMood('lost');
      expect(component.body()).toBe('still');
    });

    it('cheers, but not when something is wrong or while it does something else', () => {
      component.cheer();
      expect(component.body()).toBe('cheer');
      land();
      setMood('lost');
      component.cheer();
      expect(component.body()).toBe('sigh');
      land();
      component.cheer();
      expect(component.body()).toBe('still');
    });

    it('hops for the first find, not for each one after it', () => {
      setMood('found');
      expect(component.body()).toBe('hop');
      land();
      setMood('searching');
      setMood('found');
      expect(component.body()).toBe('still');

      setMood('lost');
      land();
      setMood('found');
      expect(component.body()).toBe('hop');
    });

    it('does not hop when the user prefers reduced motion', () => {
      reducedMotion = true;
      create();
      setMood('found');
      expect(component.body()).toBe('still');
      expect(component.look()).toBe('down');
    });

    it('neither shakes nor hops on its own while it searches', () => {
      setMood('attentive');
      random.mockReturnValue(SHAKE);
      tick();
      vi.advanceTimersByTime(4000);
      expect(component.body()).toBe('still');
      random.mockReturnValue(HOP);
      vi.advanceTimersByTime(12000);
      expect(component.body()).toBe('still');
    });
  });

  it('passes a click on, but not the one that ends a cuddle', () => {
    create();
    fixture.detectChanges();
    const clicked = vi.fn();
    const host = fixture.nativeElement as HTMLElement;
    host.parentElement?.addEventListener('click', clicked);
    const motion = host.querySelector('.motion') as SVGGElement;
    (motion as unknown as { setPointerCapture: unknown }).setPointerCapture = vi.fn();
    const pressFor = (ms: number): void => {
      motion.dispatchEvent(new Event('pointerdown'));
      vi.advanceTimersByTime(ms);
      motion.dispatchEvent(new Event('pointerup'));
      motion.dispatchEvent(new Event('click', { bubbles: true }));
      motion.dispatchEvent(new Event('animationend'));
    };

    pressFor(100);
    expect(clicked).toHaveBeenCalledOnce();
    pressFor(1000);
    expect(clicked).toHaveBeenCalledOnce();
    pressFor(100);
    expect(clicked).toHaveBeenCalledTimes(2);
    host.parentElement?.removeEventListener('click', clicked);
  });

  describe('telling something', () => {
    const enter = (mood: MascotMood, topic?: string): void => {
      fixture.componentRef.setInput('mood', mood);
      fixture.componentRef.setInput('topic', topic);
      fixture.detectChanges();
    };
    const land = (): void => {
      fixture.nativeElement.querySelector('.motion').dispatchEvent(new Event('animationend'));
      fixture.detectChanges();
    };

    it('waves hello', () => {
      create();
      enter('greeting');
      expect(component.body()).toBe('wave');
      expect(svg().dataset['body']).toBe('wave');
      land();
      expect(component.body()).toBe('still');
    });

    it('has an idea first and nods at each next topic', () => {
      create();
      enter('telling', 'a');
      expect(component.body()).toBe('idea');
      expect(component.look()).toBe('up-left');
      land();
      enter('telling', 'b');
      expect(component.body()).toBe('nod');
      land();
      enter('telling', 'b');
      expect(component.body()).toBe('still');
      enter('idle');
      enter('telling', 'c');
      expect(component.body()).toBe('idea');
    });

    it('looks the other way on the left side of its balloon', () => {
      create();
      fixture.componentRef.setInput('side', 'left');
      enter('telling');
      expect(component.look()).toBe('up-right');
    });

    it('looks at what it points at, also when that moves', () => {
      create();
      fixture.componentRef.setInput('facing', 'down');
      enter('telling');
      expect(component.look()).toBe('down');
      land();
      fixture.componentRef.setInput('facing', 'left');
      fixture.detectChanges();
      expect(component.look()).toBe('left');
    });

    it('cheers when pleased, without the hearts of a cuddle', () => {
      create();
      enter('pleased');
      expect(component.body()).toBe('cheer');
      land();
      expect(component.body()).toBe('still');
      expect(component.hearts()).toBe(false);
    });

    it('only turns its head with reduced motion', () => {
      reducedMotion = true;
      create();
      enter('telling', 'a');
      expect(component.body()).toBe('still');
      expect(component.look()).toBe('up-left');
    });
  });

  // Timer counts would include Angular's own change-detection timers, so these tests watch what
  // the mascot does instead.
  describe('hidden window', () => {
    it('does nothing while hidden and starts again when shown', () => {
      hidden = true;
      create(NO_DELAY, SHAKE);
      vi.advanceTimersByTime(60000);
      expect(component.body()).toBe('still');

      setHidden(false);
      tick();
      expect(component.body()).toBe('shake');
    });

    it('stretches when it was out of sight for a while', () => {
      create();
      setHidden(true);
      now += 30_000;
      setHidden(false);
      expect(component.body()).toBe('still');
      setHidden(true);
      now += 61_000;
      setHidden(false);
      expect(component.body()).toBe('stretch');
    });

    it('stops the timer when the window is hidden', () => {
      create(NO_DELAY, SHAKE);
      setHidden(true);
      tick();

      expect(component.body()).toBe('still');
    });

    it('keeps a single timer when shown twice', () => {
      // A second timer would act again on the default answer 0, which is a shake.
      create(NO_DELAY, BLINK, SINGLE);
      setHidden(false);
      setHidden(false);
      tick();

      expect(component.blinks()).toBe(1);
      expect(component.body()).toBe('still');
    });

    it('stops listening when destroyed', () => {
      hidden = true;
      create(NO_DELAY, SHAKE);
      fixture.destroy();

      setHidden(false);
      tick();
      expect(component.body()).toBe('still');
    });
  });

  describe('one Tia on the page', () => {
    /**
     * A Tia with this mood, that stands at `place`. A dialog that is still opening draws it somewhere
     * else, at `drawn`.
     */
    const tia = (
      place: DOMRect,
      mood: MascotMood = 'idle',
      drawn = place
    ): ComponentFixture<MascotComponent> => {
      const other = TestBed.createComponent(MascotComponent);
      const host: HTMLElement = other.nativeElement;
      stand(host, place);
      host.getBoundingClientRect = (): DOMRect => drawn;
      const stage = host.querySelector<HTMLElement>('.stage');
      if (!stage) throw new Error('no stage');
      stage.showPopover = vi.fn();
      stage.hidePopover = vi.fn();
      svg(other).getBoundingClientRect = (): DOMRect => drawn;
      other.componentRef.setInput('mood', mood);
      other.detectChanges();
      return other;
    };
    /** jsdom has no layout: where the element stands comes from here. */
    const stand = (host: HTMLElement, place: DOMRect): void => {
      Object.defineProperties(host, {
        offsetLeft: { value: place.x, configurable: true },
        offsetTop: { value: place.y, configurable: true },
        offsetWidth: { value: place.width, configurable: true },
        offsetHeight: { value: place.height, configurable: true },
      });
    };
    const land = (other: ComponentFixture<MascotComponent>): void => {
      other.nativeElement.querySelector('.motion').dispatchEvent(new Event('animationend'));
      other.detectChanges();
    };
    const isDrawn = (other: ComponentFixture<MascotComponent>): boolean =>
      !other.nativeElement.classList.contains('elsewhere');
    const stageOf = (other: ComponentFixture<MascotComponent>): HTMLElement =>
      other.nativeElement.querySelector('.stage');
    const corner = new DOMRect(900, 600, 80, 80);
    const dialog = new DOMRect(400, 100, 160, 160);
    let frames: Map<number, FrameRequestCallback>;
    let lastFrame = 0;
    const nextFrame = (): void => {
      const due = [...frames.values()];
      frames.clear();
      due.forEach(frame => frame(0));
    };
    /** Tia waits before it goes back. */
    const takeOff = (home: ComponentFixture<MascotComponent>): void => {
      expect(home.componentInstance.leap()?.waiting).toBe(true);
      nextFrame();
      expect(home.componentInstance.leap()?.waiting).toBe(true);
      now += 201;
      nextFrame();
      expect(home.componentInstance.leap()?.waiting).toBe(false);
      home.detectChanges();
    };
    /** Opens a dialog in front of the page; the function removes it. */
    const cover = (): (() => void) => {
      const box = document.createElement('mat-dialog-container');
      box.className = 'mdc-dialog--open';
      document.body.append(box);
      return () => box.remove();
    };
    const below = new DOMRect(corner.x, window.innerHeight + 40, 80, 80);

    beforeEach(() => {
      frames = new Map();
      vi.stubGlobal('requestAnimationFrame', (frame: FrameRequestCallback) => {
        frames.set(++lastFrame, frame);
        return lastFrame;
      });
      vi.stubGlobal('cancelAnimationFrame', (id: number) => frames.delete(id));
    });

    it('does not burst through a dialog that has opened over it, and leaps when it is beside that', () => {
      const box = document.createElement('mat-dialog-container');
      document.body.append(box);
      for (const [covered, place] of [
        [true, new DOMRect(300, 50, 500, 500)],
        [false, new DOMRect(0, 0, 300, 300)],
      ] as const) {
        const home = tia(new DOMRect(500, 300, 144, 144));
        stand(box, place);
        const guest = tia(dialog);
        expect(guest.componentInstance.body(), String(covered)).toBe(covered ? 'still' : 'leap');
        guest.destroy();
        home.destroy();
      }
      box.remove();
    });

    it('goes back unseen after it fell out of sight in a dialog', () => {
      const home = tia(corner);
      const guest = tia(dialog);
      land(guest);
      const uncover = cover();
      guest.componentInstance.trip();
      land(guest);
      guest.destroy();
      home.detectChanges();
      expect(home.componentInstance.body()).toBe('still');
      expect(isDrawn(home)).toBe(false);
      uncover();
    });

    it('leaps to a dialog and back, and does what the mood asks once it has landed', () => {
      const home = tia(corner);
      const guest = tia(dialog, 'greeting');
      home.detectChanges();
      expect([isDrawn(home), isDrawn(guest)]).toEqual([false, true]);
      expect(guest.componentInstance.body()).toBe('leap');
      expect(guest.componentInstance.settled()).toBe(false);
      expect(guest.componentInstance.look()).toBe('left');
      expect(guest.componentInstance.leap()).toMatchObject({
        x: 460,
        y: 420,
        scale: 0.5,
        airborne: false,
      });
      land(guest);
      expect(guest.componentInstance.settled()).toBe(true);
      expect(guest.componentInstance.body()).toBe('wave');
      expect(guest.componentInstance.look()).toBe('ahead');

      home.componentRef.setInput('mood', 'pleased');
      home.detectChanges();
      expect(home.componentInstance.body()).toBe('still');
      guest.destroy();
      expect(home.componentInstance.leap()).toMatchObject({ x: -460, y: -420, scale: 2 });
      takeOff(home);
      expect(isDrawn(home)).toBe(true);
      expect(home.componentInstance.body()).toBe('leap');
      land(home);
      expect(home.componentInstance.body()).toBe('cheer');
    });

    // What it stands in may still be closing with an animation.
    it('is gone from a place it leapt back from, and stays in one it has nowhere to go from', () => {
      const home = tia(corner);
      const guest = tia(dialog);
      guest.destroy();
      expect(isDrawn(guest)).toBe(false);

      home.detectChanges();
      fixture.destroy();
      home.destroy();
      expect(isDrawn(home)).toBe(true);
    });

    it('leaves the window when a dialog covers its place, and comes back when that is gone', async () => {
      const home = tia(corner, 'pleased');
      land(home);
      const uncover = cover();
      const pointing = tia(dialog, 'telling');
      land(pointing);
      pointing.destroy();
      takeOff(home);
      expect(home.componentInstance.leap()?.to).toEqual(below);
      land(home);
      expect(isDrawn(home)).toBe(false);
      expect(home.componentInstance.settled()).toBe(false);

      uncover();
      await Promise.resolve();
      home.detectChanges();
      expect(isDrawn(home)).toBe(true);
      expect(home.componentInstance.leap()).toMatchObject({
        x: 0,
        y: below.bottom - corner.bottom,
      });
      takeOff(home);
      expect(home.componentInstance.leap()?.to).toEqual(corner);
      land(home);
      expect(home.componentInstance.settled()).toBe(true);
    });

    it('comes in from under the window when it left it', () => {
      const home = tia(corner);
      const uncover = cover();
      const pointing = tia(dialog);
      land(pointing);
      pointing.destroy();
      takeOff(home);
      land(home);
      const next = tia(dialog);
      expect(next.componentInstance.leap()).toMatchObject({ y: below.bottom - dialog.bottom });
      uncover();
    });

    it('waits where it is for what it is to point at next, and leaps there from the ground', () => {
      const home = tia(corner);
      const panel = tia(dialog);
      land(panel);
      steps.set([{ target: '.field', text: 'This one' }]);
      panel.destroy();
      nextFrame();
      now += 900;
      nextFrame();
      expect(home.componentInstance.leap()?.waiting).toBe(true);
      svg(home).getBoundingClientRect = (): DOMRect => dialog;
      const field = tia(new DOMRect(100, 300, 80, 80));
      expect(field.componentInstance.leap()).toMatchObject({
        x: 340,
        y: -120,
        airborne: false,
        waiting: false,
      });
      expect(home.componentInstance.body()).toBe('still');
    });

    it('goes back when what it waits for never shows up', () => {
      const home = tia(corner);
      const panel = tia(dialog);
      land(panel);
      steps.set([{ target: '.field', text: 'This one' }]);
      panel.destroy();
      now += 2001;
      nextFrame();
      expect(home.componentInstance.leap()).toMatchObject({ waiting: false, to: corner });
    });

    it('stays in front of a dialog that opens while it waits', () => {
      const home = tia(corner);
      const panel = tia(dialog);
      land(panel);
      panel.destroy();
      nextFrame();
      expect(stageOf(home).showPopover).toHaveBeenCalledTimes(1);
      const uncover = cover();
      nextFrame();
      nextFrame();
      expect(stageOf(home).showPopover).toHaveBeenCalledTimes(2);
      uncover();
    });

    it('rises over the higher end of the way, and stays in the window', () => {
      tia(corner);
      const leap = tia(dialog).componentInstance.leap();
      if (!leap) throw new Error('no leap');
      // The highest point of the straight line from y to 0 with the parabola over it.
      const heights = Array.from({ length: 101 }, (_, i) => {
        const t = i / 100;
        return leap.y * (1 - t) - 4 * leap.arc * t * (1 - t);
      });
      expect(Math.min(...heights)).toBeCloseTo(-72, 0);
      expect(dialog.y + Math.min(...heights)).toBeGreaterThan(0);
    });

    it('is drawn over everything while it leaps, and is part of the page once it lands', () => {
      tia(corner);
      const guest = tia(dialog);
      expect(stageOf(guest).showPopover).toHaveBeenCalledTimes(1);
      expect(stageOf(guest).popover).toBe('manual');
      land(guest);
      expect(stageOf(guest).popover).toBeNull();
    });

    it('makes for the landing place when that moves on the way', () => {
      land(tia(corner));
      const guest = tia(dialog);
      expect(guest.componentInstance.leap()?.moved).toBe(false);
      // Still on the ground, it stays where it is and only aims anew.
      stand(guest.nativeElement, new DOMRect(400, 120, 160, 160));
      nextFrame();
      expect(guest.componentInstance.leap()).toMatchObject({
        moved: false,
        y: 400,
        to: { y: 120 },
      });
      now += 300;
      stand(guest.nativeElement, new DOMRect(400, 140, 160, 160));
      nextFrame();
      expect(guest.componentInstance.leap()).toMatchObject({ moved: true, to: { y: 140 } });
      land(guest);
      stand(guest.nativeElement, new DOMRect(400, 180, 160, 160));
      nextFrame();
      expect(guest.componentInstance.leap()).toMatchObject({ to: { y: 140 } });
    });

    it('leaves a dialog as that begins to close, not when it is gone', () => {
      const closing = new Subject<void>();
      const home = tia(corner);
      beforeClosed = closing;
      const guest = tia(dialog);
      land(guest);
      closing.next();
      home.detectChanges();
      guest.detectChanges();
      expect([isDrawn(home), isDrawn(guest)]).toEqual([true, false]);
      expect(home.componentInstance.body()).toBe('leap');
      takeOff(home);
      land(home);
      guest.destroy();
      expect(home.componentInstance.body()).toBe('still');
    });

    it('goes on from the middle of a leap without crouching again', () => {
      const home = tia(corner);
      const guest = tia(dialog);
      const other = tia(new DOMRect(100, 300, 80, 80));
      expect(other.componentInstance.leap()?.airborne).toBe(true);
      expect(guest.componentInstance.body()).toBe('still');
      expect(home.componentInstance.body()).toBe('still');
      land(other);
      expect(other.componentInstance.body()).toBe('still');
    });

    it('goes on from where it was, even when that Tia has left the page', () => {
      const first = tia(dialog);
      svg(first).getBoundingClientRect = (): DOMRect => new DOMRect();
      first.destroy();
      expect(tia(corner).componentInstance.body()).toBe('leap');
    });

    it('is just there when it was gone for long', () => {
      tia(dialog).destroy();
      now += 1001;
      expect(tia(corner).componentInstance.body()).toBe('still');
    });

    it('stays where the user is when a workspace behind it gets its own', () => {
      const guest = tia(dialog);
      const covered = document.createElement('div');
      covered.setAttribute('inert', '');
      const home = TestBed.createComponent(MascotComponent);
      covered.appendChild(home.nativeElement);
      TestBed.tick();
      home.detectChanges();
      guest.detectChanges();
      expect([isDrawn(guest), isDrawn(home)]).toEqual([true, false]);
      guest.destroy();
      home.detectChanges();
      expect(isDrawn(home)).toBe(true);
    });

    it('does not come out of a workspace that is covered', () => {
      const home = tia(corner);
      land(home);
      home.nativeElement.setAttribute('inert', '');
      expect(tia(dialog).componentInstance.body()).toBe('still');
    });

    it('does not leap on the spot, nor with reduced motion', () => {
      tia(corner).destroy();
      expect(tia(corner).componentInstance.body()).toBe('still');
      reducedMotion = true;
      const guest = tia(dialog);
      expect(guest.componentInstance.body()).toBe('still');
      expect(isDrawn(guest)).toBe(true);
    });

    it('hops on the spot when a dialog that slides in would take it along', () => {
      tia(corner);
      const below = new DOMRect(corner.x, corner.y + 700, 80, 80);
      expect(tia(corner, 'idle', below).componentInstance.body()).toBe('leap');
    });

    it('does nothing on its own while it is not drawn', () => {
      const home = tia(corner);
      tia(dialog);
      answer(BLINK, SINGLE);
      tick();
      expect(home.componentInstance.blinks()).toBe(0);
    });
  });

  it('stays still when the user prefers reduced motion', () => {
    reducedMotion = true;
    create(NO_DELAY, SHAKE);
    tick();

    expect(component.body()).toBe('still');
  });

  it('stops its timer when destroyed', () => {
    create(NO_DELAY, SHAKE);
    fixture.destroy();
    tick();

    expect(component.body()).toBe('still');
  });

  it('covers its eyes with a blindfold', () => {
    create();
    fixture.detectChanges();
    expect(svg().querySelector('.blindfold')).toBeNull();

    fixture.componentRef.setInput('blindfold', true);
    fixture.detectChanges();
    expect(svg().querySelector('.blindfold')).not.toBeNull();
    expect(svg().classList).toContain('blindfolded');
  });

  it('trips and falls out of sight when it is sent away', () => {
    create();
    fixture.detectChanges();
    const gone = vi.fn();
    component.gone.subscribe(gone);

    component.trip();
    fixture.detectChanges();
    expect(svg().dataset['body']).toBe('trip');
    expect(gone).not.toHaveBeenCalled();

    svg().querySelector('.motion')?.dispatchEvent(new Event('animationend'));
    fixture.detectChanges();
    expect(gone).toHaveBeenCalledOnce();
    expect(fixture.nativeElement.classList).toContain('elsewhere');
  });
});
