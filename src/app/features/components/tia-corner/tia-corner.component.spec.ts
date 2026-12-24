import { Component, input, signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { MatDialog } from '@angular/material/dialog';
import { provideTranslateService } from '@ngx-translate/core';
import { Subject } from 'rxjs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { RemoteFacadeService } from 'src/app/services/facade/remote-facade.service';
import { JobManagementService } from 'src/app/services/operations/job-management.service';
import { AppSettingsService, MascotTalk } from 'src/app/services/settings/app-settings.service';
import { ModalService } from 'src/app/services/ui/modal.service';
import { NotificationService } from 'src/app/services/ui/notification.service';
import { TiaAwayService } from 'src/app/services/ui/tia-away.service';
import { TiaProblem, TiaProblemsService } from 'src/app/services/ui/tia-problems.service';
import { TiaTip, TiaTipsService } from 'src/app/services/ui/tia-tips.service';
import { MascotComponent } from 'src/app/shared/components/mascot/mascot.component';
import { TiaCornerComponent } from './tia-corner.component';

const settled = signal(true);
const cheer = vi.fn();

@Component({
  selector: 'app-mascot',
  template: '',
  providers: [{ provide: MascotComponent, useExisting: MascotStub }],
})
class MascotStub {
  readonly settled = settled;
  readonly cheer = cheer;
  readonly mood = input<string>();
  readonly topic = input<string>();
}

describe('TiaCornerComponent', () => {
  let fixture: ComponentFixture<TiaCornerComponent>;
  const tip: TiaTip = { id: 'a', text: 'tip.a', icon: 'bell', action: 'go.a', open: vi.fn() };
  const other: TiaTip = { ...tip, id: 'b', text: 'tip.b' };

  const current = signal<TiaTip | null>(null);
  const pleased = signal(false);
  const loading = signal(false);
  const place = signal('general');
  const openTia = vi.fn();
  const mascotTalk = signal<MascotTalk>('all');
  const tips = {
    current,
    pleased,
    place,
    tips: signal([tip, other]),
    offer: vi.fn(),
    next: vi.fn(),
    follow: vi.fn(),
    dismiss: vi.fn(() => current.set(null)),
    quieten: vi.fn(),
    openTiaSettings: vi.fn(),
    hideMascot: vi.fn(),
  };
  const problem: TiaProblem = {
    ...tip,
    id: 'sync',
    run: 'sync 1',
    text: 'problem.text',
    name: 'photos',
    reason: 'No connection.',
    reasonKey: 'network',
    cause: 'No connection.',
    leaves: false,
    details: vi.fn(),
  };
  const problems = {
    current: signal<TiaProblem | null>(null),
    problems: signal<TiaProblem[]>([]),
    solved: signal(false),
    follow: vi.fn(),
    dismiss: vi.fn(),
  };
  const news: TiaTip = { ...tip, id: 'away', text: 'news.text', open: vi.fn() };
  const away = {
    current: signal<TiaTip | null>(null),
    follow: vi.fn(),
    dismiss: vi.fn(() => away.current.set(null)),
  };
  const finished = new Subject<void>();
  const withdraw = vi.fn();
  let allClosed: Subject<void>;

  const element = <T extends HTMLElement>(selector: string): T | null =>
    (fixture.nativeElement as HTMLElement).querySelector<T>(selector);

  beforeEach(() => {
    vi.useFakeTimers();
    vi.clearAllMocks();
    allClosed = new Subject();
    current.set(null);
    pleased.set(false);
    problems.current.set(null);
    away.current.set(null);
    problems.problems.set([problem]);
    problems.solved.set(false);
    mascotTalk.set('all');
    settled.set(true);
    loading.set(false);
    place.set('general');
    TestBed.configureTestingModule({
      imports: [TiaCornerComponent],
      providers: [
        provideTranslateService(),
        { provide: TiaTipsService, useValue: tips },
        { provide: TiaProblemsService, useValue: problems },
        { provide: TiaAwayService, useValue: away },
        { provide: JobManagementService, useValue: { finished$: finished } },
        { provide: ModalService, useValue: { openTia } },
        { provide: AppSettingsService, useValue: { mascotTalk } },
        { provide: NotificationService, useValue: { withdraw } },
        { provide: RemoteFacadeService, useValue: { loading } },
        { provide: MatDialog, useValue: { afterAllClosed: allClosed } },
      ],
    });
    TestBed.overrideComponent(TiaCornerComponent, {
      remove: { imports: [MascotComponent] },
      add: { imports: [MascotStub] },
    });
    fixture = TestBed.createComponent(TiaCornerComponent);
    document.body.appendChild(fixture.nativeElement);
    fixture.detectChanges();
  });

  afterEach(() => {
    fixture.destroy();
    vi.useRealTimers();
  });

  it('speaks once the remotes are loaded and no dialog is open', () => {
    vi.advanceTimersByTime(2900);
    expect(tips.offer).not.toHaveBeenCalled();
    vi.advanceTimersByTime(200);
    expect(tips.offer).not.toHaveBeenCalled();
    allClosed.next();
    allClosed.next();
    fixture.detectChanges();
    expect(tips.offer).toHaveBeenCalledOnce();
  });

  it('looks for a tip again where the user goes, but not while Tia is in a dialog', () => {
    place.set('mount');
    fixture.detectChanges();
    expect(tips.offer).not.toHaveBeenCalled();
    vi.advanceTimersByTime(3000);
    allClosed.next();
    fixture.detectChanges();
    expect(tips.offer).toHaveBeenCalledOnce();
    place.set('serve');
    fixture.detectChanges();
    expect(tips.offer).toHaveBeenCalledTimes(2);
    settled.set(false);
    place.set('general');
    fixture.detectChanges();
    expect(tips.offer).toHaveBeenCalledTimes(2);
  });

  it('shows the tip, with the mood that goes with it', () => {
    const mood = (): string => fixture.componentInstance.mood();
    expect(element('.tia-balloon')).toBeNull();
    expect(mood()).toBe('idle');
    current.set(tip);
    fixture.detectChanges();
    expect(element('.tia-balloon p')?.textContent).toBe('tip.a');
    expect(mood()).toBe('telling');
    current.set(null);
    pleased.set(true);
    expect(mood()).toBe('pleased');
  });

  it('keeps the balloon away while Tia is somewhere else', () => {
    current.set(tip);
    settled.set(false);
    fixture.detectChanges();
    expect(element('.tia-balloon')).toBeNull();
  });

  it('follows the tip and goes on to the next', () => {
    current.set(tip);
    fixture.detectChanges();
    const [follow, next] = Array.from(
      (fixture.nativeElement as HTMLElement).querySelectorAll<HTMLElement>(
        '.balloon-actions button'
      )
    );
    next.click();
    expect(tips.next).toHaveBeenCalledOnce();
    follow.click();
    expect(tips.follow).toHaveBeenCalledExactlyOnceWith(tip);
  });

  it('closes with Escape, which goes no further, and leaves the focus on Tia', () => {
    const outside = vi.fn();
    document.body.addEventListener('keydown', outside);
    current.set(tip);
    fixture.detectChanges();
    element('.balloon-actions button')?.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })
    );
    expect(tips.dismiss).toHaveBeenCalledOnce();
    expect(outside).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(element('.mascot-button'));
    document.body.removeEventListener('keydown', outside);
  });

  it('tells a problem before any tip', () => {
    current.set(tip);
    problems.current.set(problem);
    fixture.detectChanges();
    expect(element('.balloon-text')?.textContent).toBe('problem.textNo connection.');
    expect(fixture.componentInstance.mood()).toBe('lost');

    const [fix, details] = Array.from(
      (fixture.nativeElement as HTMLElement).querySelectorAll<HTMLElement>(
        '.balloon-actions button'
      )
    );
    fix.click();
    expect(problems.follow).toHaveBeenCalledExactlyOnceWith(problem);
    details.click();
    expect(problem.details).toHaveBeenCalledOnce();
    fixture.componentInstance.dismiss();
    expect(problems.dismiss).toHaveBeenCalledOnce();
    expect(tips.follow).not.toHaveBeenCalled();
    expect(tips.dismiss).not.toHaveBeenCalled();

    problems.current.set(null);
    fixture.detectChanges();
    expect(element('.balloon-text')?.textContent).toBe('tip.a');
  });

  it('shows all problems in the search panel when there are several', () => {
    problems.problems.set([problem, { ...problem, id: 'other' }]);
    problems.current.set(problem);
    fixture.detectChanges();
    element('.balloon-actions button:nth-child(2)')?.click();
    expect(openTia).toHaveBeenCalledOnce();
  });

  it('cheers when a job is done', () => {
    finished.next();
    expect(cheer).toHaveBeenCalledOnce();
  });

  it('is pleased about a problem that was solved', () => {
    problems.solved.set(true);
    expect(fixture.componentInstance.mood()).toBe('pleased');
  });

  it('offers no tip while something is wrong', () => {
    problems.current.set(problem);
    vi.advanceTimersByTime(3000);
    allClosed.next();
    fixture.detectChanges();
    expect(tips.offer).not.toHaveBeenCalled();
  });

  it('tells what went on while the user was away, after a problem and before a tip', () => {
    problems.current.set(problem);
    away.current.set(news);
    current.set(tip);
    fixture.detectChanges();
    expect(element('.balloon-text')?.textContent).toBe('problem.textNo connection.');
    problems.current.set(null);
    fixture.detectChanges();
    expect(element('.balloon-text')?.textContent).toBe('news.text');
    expect(fixture.componentInstance.mood()).toBe('telling');

    element('.balloon-actions button')?.click();
    expect(away.follow).toHaveBeenCalledExactlyOnceWith(news);
    expect(tips.follow).not.toHaveBeenCalled();
  });

  it('closes the news alone, and offers no tip on top of it', () => {
    away.current.set(news);
    vi.advanceTimersByTime(3000);
    allClosed.next();
    fixture.detectChanges();
    expect(tips.offer).not.toHaveBeenCalled();
    fixture.componentInstance.dismiss();
    expect(away.current()).toBeNull();
    expect(tips.dismiss).not.toHaveBeenCalled();
    expect(problems.dismiss).not.toHaveBeenCalled();
  });

  it('takes the place of the message that says the same, once for each problem', () => {
    fixture.detectChanges();
    expect(withdraw).not.toHaveBeenCalled();
    problems.current.set(problem);
    fixture.detectChanges();
    expect(withdraw).toHaveBeenCalledExactlyOnceWith('No connection.');
    // It failed again: the balloon looks the same, so the message is what tells it.
    problems.current.set({ ...problem, run: 'sync 2' });
    fixture.detectChanges();
    expect(withdraw).toHaveBeenCalledOnce();
  });

  describe('its menu', () => {
    /** The entries of the menu that a right click on Tia opens. */
    const entries = (): HTMLElement[] => {
      element('.mascot-button')?.dispatchEvent(
        new MouseEvent('contextmenu', { bubbles: true, cancelable: true })
      );
      fixture.detectChanges();
      return Array.from(document.querySelectorAll<HTMLElement>('[cdkmenuitem]'));
    };
    const labels = (): (string | undefined)[] => entries().map(item => item.textContent?.trim());

    it('is there without a balloon, to have Tia say less, set it up or hide it', () => {
      entries()[0].click();
      expect(tips.quieten).toHaveBeenCalledExactlyOnceWith('problems');
      entries()[1].click();
      expect(tips.openTiaSettings).toHaveBeenCalledOnce();
      entries()[2].click();
      expect(tips.hideMascot).toHaveBeenCalledOnce();
    });

    it('offers silence to who hears only problems, and to who is told one', () => {
      problems.current.set(problem);
      expect(labels()[0]).toBe('modals.tia.tips.nothing');
    });

    it('has nothing left to turn off once Tia is silent', () => {
      mascotTalk.set('nothing');
      expect(labels()).toEqual(['modals.tia.tips.settings', 'modals.tia.tips.hide']);
    });
  });

  it('opens the search with a click on Tia', () => {
    element('.mascot-button')?.click();
    expect(openTia).toHaveBeenCalledOnce();
  });
});
