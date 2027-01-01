import { computed, signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { MAT_DIALOG_DATA, MatDialogRef } from '@angular/material/dialog';
import { MatIconRegistry } from '@angular/material/icon';
import { provideTranslateService } from '@ngx-translate/core';
import { Observable, of, Subject } from 'rxjs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TiaModalOptions } from 'src/app/services/ui/modal.service';
import { TiaModalComponent } from './tia-modal.component';
import { TiaChange, TiaChangeService } from './tia-change.service';
import { TiaFileSearchService } from './tia-file-search.service';
import { TiaExisting, TiaPlan, TiaPlanService } from './tia-plan.service';
import { TiaAdviceService } from './tia-advice.service';
import { TiaGroup, TiaSearchService } from './tia-search.service';
import { TiaResult, TiaResultsService } from './tia-results.service';

describe('TiaModalComponent', () => {
  let fixture: ComponentFixture<TiaModalComponent>;
  let component: TiaModalComponent;
  let closed: Subject<void>;
  const close = vi.fn();
  const open = vi.fn();
  const leave = vi.fn();
  const stay = vi.fn();
  const found = signal<TiaGroup[]>([]);
  const remote = signal<string | null>(null);
  const enterRemote = vi.fn((name: string) => remote.set(name));
  const startSearch = vi.fn();
  const reply = vi.fn((): string | null => null);
  let handedOver: TiaModalOptions | null = null;
  const search = signal<{ status: string; error?: string } | null>(null);
  const leaveRemote = vi.fn();
  const plan = signal<TiaPlan | null>(null);
  const existing = signal<TiaExisting | null>(null);
  const isVague = signal(false);
  const change = signal<TiaChange | null>(null);
  const saveChange = vi.fn();
  const startSetup = vi.fn();
  const setup = signal<object | null>(null);
  const openPlan = vi.fn();
  const choose = vi.fn();
  const planOf = (more: Partial<TiaPlan> = {}): TiaPlan => ({
    goals: ['backup'],
    icon: 'bolt',
    tone: 'primary',
    title: 'Back up',
    note: 'note',
    steps: [],
    rows: [
      {
        id: 'time',
        said: 'every evening',
        icon: 'clock',
        title: 'At 18:00',
        choices: [{ label: '20:00', choose }],
      },
    ],
    status: 'ready',
    button: 'Continue',
    blocked: false,
    starts: false,
    warnings: [],
    leaves: true,
    start: startSetup,
    open: openPlan,
    ...more,
  });
  const stopSearch = vi.fn();

  const result = (id: string): TiaResult => ({
    id,
    icon: 'gear',
    title: id,
    leaves: true,
    open: () => open(id),
    actions: [
      { icon: 'folder-open', label: 'Browse', leaves: true, run: leave },
      { icon: 'play', label: 'Start', leaves: false, run: stay },
    ],
  });
  const group = (...ids: string[]): TiaGroup => ({
    title: 'group',
    total: ids.length,
    results: ids.map(result),
  });

  const box = (): HTMLInputElement => fixture.nativeElement.querySelector('input');
  const rows = (): HTMLElement[] =>
    Array.from(fixture.nativeElement.querySelectorAll('.result-main'));
  const type = (value: string): void => {
    box().value = value;
    box().dispatchEvent(new Event('input'));
    fixture.detectChanges();
  };
  const press = (target: HTMLElement, key: string, init: KeyboardEventInit = {}): void => {
    target.dispatchEvent(
      new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...init })
    );
  };

  beforeEach(() => {
    vi.useFakeTimers();
    vi.stubGlobal('matchMedia', () => ({ matches: false }));
    vi.clearAllMocks();
    closed = new Subject();
    found.set([group('one', 'two')]);
    remote.set(null);
    search.set(null);
    plan.set(null);
    setup.set(null);
    existing.set(null);
    isVague.set(false);
    change.set(null);
    reply.mockReturnValue(null);
    TestBed.configureTestingModule({
      imports: [TiaModalComponent],
      providers: [
        provideTranslateService(),
        { provide: MatDialogRef, useValue: { close, afterClosed: (): Subject<void> => closed } },
        {
          provide: MatIconRegistry,
          useValue: {
            getDefaultFontSetClass: (): string[] => [],
            getNamedSvgIcon: (): Observable<SVGElement> =>
              of(document.createElementNS('http://www.w3.org/2000/svg', 'svg')),
          },
        },
      ],
    });
    TestBed.overrideComponent(TiaModalComponent, {
      set: {
        providers: [
          {
            provide: TiaResultsService,
            useValue: { setupResult: (): TiaResult => result('setup') },
          },
          {
            provide: TiaSearchService,
            useValue: {
              find: found,
              findFiles: found,
              suggestions: (): TiaGroup[] => [group('start')],
              onlyAnswers: (groups: TiaGroup[]): TiaGroup[] => groups,
              besidePlan: (groups: TiaGroup[]): TiaGroup[] => groups.slice(1),
              allGoals: (): TiaGroup => group('goal'),
              reply,
            },
          },
          {
            provide: TiaPlanService,
            useFactory: (): object => ({
              query: signal(''),
              setup,
              plan,
              existing,
              read: (): object => ({ vague: isVague() }),
              setUpAgain: vi.fn(),
            }),
          },
          {
            provide: TiaAdviceService,
            useValue: { advice: signal(null) },
          },
          {
            provide: TiaChangeService,
            useValue: { change, state: signal({ step: 'open' }), save: saveChange },
          },
          { provide: MAT_DIALOG_DATA, useFactory: (): TiaModalOptions | null => handedOver },
          {
            provide: TiaFileSearchService,
            useValue: {
              remote,
              search,
              running: computed(() => search()?.status === 'running'),
              enter: enterRemote,
              start: startSearch,
              leave: leaveRemote,
              stop: stopSearch,
            },
          },
        ],
      },
    });
    fixture = TestBed.createComponent(TiaModalComponent);
    component = fixture.componentInstance;
    document.body.appendChild(fixture.nativeElement);
    fixture.detectChanges();
  });

  afterEach(() => {
    fixture.destroy();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('brings up the keyboard of a phone only for the name of a file', () => {
    vi.spyOn(window.navigator, 'userAgent', 'get').mockReturnValue('Android 14; Pixel 7');
    const focusedAfter = (change: () => void): boolean => {
      box().blur();
      change();
      fixture.detectChanges();
      return document.activeElement === box();
    };
    expect(focusedAfter(() => search.set({ status: 'done' }))).toBe(false);
    expect(focusedAfter(() => (search.set(null), remote.set('gdrive')))).toBe(true);
    expect(focusedAfter(() => search.set({ status: 'running' }))).toBe(false);
    vi.restoreAllMocks();
    expect(focusedAfter(() => search.set({ status: 'done' }))).toBe(true);
  });

  it('shows suggestions until something is typed', () => {
    expect(rows().map(row => row.textContent?.trim())).toEqual(['start']);
    type('  ');
    expect(rows()).toHaveLength(1);
    type('o');
    expect(rows()).toHaveLength(2);
  });

  describe('a sentence', () => {
    /** Types and pauses, which is when a card may come. */
    const write = (text: string): void => {
      type(text);
      vi.advanceTimersByTime(500);
      fixture.detectChanges();
    };

    it('shows no card for half of it, keeps the one it has, and shows it at once with Enter', () => {
      plan.set(planOf());
      type('back up');
      expect(card()).toBeNull();
      press(box(), 'Enter');
      fixture.detectChanges();
      expect(card()).not.toBeNull();
      expect(openPlan).not.toHaveBeenCalled();
      type('back up my photos');
      expect(card()).not.toBeNull();
    });

    const card = (): HTMLElement => fixture.nativeElement.querySelector('app-tia-plan');

    it('gets a plan, which Enter goes on with once the panel is gone', () => {
      plan.set(planOf());
      write('back up my photos');
      expect(card().textContent).toContain('At 18:00');
      expect(component.firstId()).toBeUndefined();
      expect(rows()).toHaveLength(0);
      press(box(), 'Enter');
      expect(open).not.toHaveBeenCalled();
      closed.next();
      expect(openPlan).toHaveBeenCalledOnce();
    });

    it('shows other meanings of a part, and closes them with the choice', () => {
      plan.set(planOf());
      write('back up my photos');
      const part = card().querySelector<HTMLElement>('.plan-row');
      press(box(), 'ArrowDown');
      expect(document.activeElement).toBe(part);
      part?.click();
      fixture.detectChanges();
      card().querySelector<HTMLElement>('.choices button')?.click();
      fixture.detectChanges();
      expect(choose).toHaveBeenCalledOnce();
      expect(card().querySelector('.choices')).toBeNull();
      expect(document.activeElement).toBe(part);
    });

    it('leads to what is missing instead of going on', () => {
      const [row] = planOf().rows;
      plan.set(planOf({ blocked: true, rows: [{ ...row, missing: true }] }));
      write('back up my photos');
      press(box(), 'Enter');
      expect(close).not.toHaveBeenCalled();
      expect(document.activeElement?.textContent?.trim()).toBe('20:00');
    });

    it('opens what is there already, and runs it only with its button', () => {
      existing.set({ goals: ['backup'], schedule: '', from: 'a', to: 'b' } as never);
      write('back up my photos');
      const buttons = Array.from(card().querySelectorAll<HTMLElement>('footer button'));
      buttons.at(-1)?.click();
      expect(stay).toHaveBeenCalledOnce();
      expect(close).not.toHaveBeenCalled();
      press(box(), 'Enter');
      closed.next();
      expect(open).toHaveBeenCalledExactlyOnceWith('setup');
    });

    it('that needs more is shown in full in the same panel', () => {
      plan.set(planOf({ leaves: false }));
      write('mount gdrive');
      press(box(), 'Enter');
      expect(openPlan).toHaveBeenCalledOnce();
      expect(close).not.toHaveBeenCalled();
    });

    it('that leaves nothing open is started from its card, only with the button', () => {
      plan.set(planOf({ starts: true }));
      write('back up my photos');
      press(box(), 'Enter');
      expect(startSetup).not.toHaveBeenCalled();
      expect(close).not.toHaveBeenCalled();
      (document.activeElement as HTMLElement).click();
      expect(startSetup).toHaveBeenCalledOnce();
    });

    it('that changes something shows it, and makes the change only with its button', () => {
      plan.set(planOf());
      const base = { icon: 'clock', title: 'Change', choices: [], before: '18:00', after: '22:00' };
      change.set({ ...base, save: vi.fn() });
      write('change the time to 22');
      expect(card()).toBeNull();
      const text = fixture.nativeElement.querySelector('app-tia-change').textContent;
      expect(text).toContain('18:00');
      expect(text).toContain('22:00');
      press(box(), 'Enter');
      expect(saveChange).not.toHaveBeenCalled();
      (document.activeElement as HTMLElement).click();
      expect(saveChange).toHaveBeenCalledOnce();
    });

    it('is no plan when something has that name, or in the search for files', () => {
      plan.set(planOf());
      found.set([{ ...group('one'), named: true }]);
      write('back up my photos');
      expect(card()).toBeNull();
      found.set([group('one')]);
      fixture.detectChanges();
      expect(card()).not.toBeNull();
      remote.set('gdrive');
      fixture.detectChanges();
      expect(card()).toBeNull();
    });

    it('with a plan has a result, also when nothing else is found', () => {
      plan.set(planOf());
      found.set([]);
      write('back up my photos');
      vi.advanceTimersByTime(600);
      expect(component.nothingFound()).toBe(false);
      expect(component.mood()).toBe('found');
    });

    it('that means nothing says so and offers what Tia can do', () => {
      found.set([{ ...group('files'), offer: true }]);
      write('paint the button');
      vi.advanceTimersByTime(600);
      expect(component.mood()).toBe('lost');
      expect(rows().map(row => row.textContent?.trim())).toEqual(['files', 'goal']);
      write('paint button');
      expect(component.lost()).toBe(false);
      write('赤いボタンを紫に塗って');
      expect(component.lost()).toBe(true);
      // What was left of a question is the name of a file.
      found.set([{ ...group('files'), offer: true, searched: 'a.txt' }]);
      write('where is my a.txt');
      expect(component.lost()).toBe(false);
    });

    it('that only names a cloud is no plan when it asks for what runs', async () => {
      plan.set(planOf());
      write('is my cloud backup ok');
      vi.advanceTimersByTime(600);
      expect(component.plan()).not.toBeNull();
      isVague.set(true);
      found.set([{ title: 'runs', results: [], total: 1, asked: true }]);
      write('is my cloud backup ok?');
      vi.advanceTimersByTime(600);
      expect(component.plan()).toBeNull();
    });

    it('about jobs is answered also when there are none', () => {
      found.set([]);
      reply.mockReturnValue('nothing.runs');
      write('is anything running now');
      fixture.detectChanges();
      expect(component.lost()).toBe(false);
      expect(component.nothingFound()).toBe(false);
      expect(fixture.nativeElement.querySelector('.lost h2').textContent).toBe('nothing.runs');
    });
  });

  it('reads along while typing, then shows how it went', () => {
    expect(component.mood()).toBe('attentive');
    type('o');
    expect(component.mood()).toBe('searching');
    vi.advanceTimersByTime(400);
    type('on');
    vi.advanceTimersByTime(400);
    expect(component.mood()).toBe('searching');
    vi.advanceTimersByTime(100);
    expect(component.mood()).toBe('found');

    found.set([]);
    fixture.detectChanges();
    expect(component.mood()).toBe('lost');
    expect(fixture.nativeElement.querySelector('.empty-state')).toBeTruthy();
    expect(fixture.nativeElement.querySelector('[role="status"]').textContent).not.toBe('');
  });

  it('opens the first result with Enter, once the panel is gone', () => {
    type('o');
    press(box(), 'Enter');
    expect(close).toHaveBeenCalledOnce();
    expect(open).not.toHaveBeenCalled();
    closed.next();
    expect(open).toHaveBeenCalledExactlyOnceWith('one');
  });

  it('ignores the Enter of an input method, and Enter without results', () => {
    type('o');
    press(box(), 'Enter', { isComposing: true });
    found.set([]);
    fixture.detectChanges();
    press(box(), 'Enter');
    expect(close).not.toHaveBeenCalled();
  });

  it('stays open for an action whose effect shows in the row', () => {
    const [browse, start] = fixture.nativeElement.querySelectorAll('.result .action-button');
    start.click();
    expect(stay).toHaveBeenCalledOnce();
    expect(close).not.toHaveBeenCalled();
    browse.click();
    expect(leave).not.toHaveBeenCalled();
    closed.next();
    expect(leave).toHaveBeenCalledOnce();
  });

  it('goes on with the search the file browser handed over', () => {
    fixture.destroy();
    handedOver = { remote: 'gdrive', query: 'report' };
    fixture = TestBed.createComponent(TiaModalComponent);
    handedOver = null;
    fixture.detectChanges();
    expect(box().value).toBe('report');
    expect(enterRemote).toHaveBeenCalledExactlyOnceWith('gdrive');
    expect(startSearch).toHaveBeenCalledExactlyOnceWith('report');
  });

  it('is not glad about a mere offer to search', () => {
    found.set([{ ...group('files'), offer: true }]);
    type('o');
    vi.advanceTimersByTime(500);
    expect(component.mood()).toBe('lost');
  });

  it('shows how a file search goes, and can stop it', () => {
    remote.set('gdrive');
    found.set([]);
    type('o');
    vi.advanceTimersByTime(500);
    search.set({ status: 'running' });
    fixture.detectChanges();
    expect(component.mood()).toBe('searching');
    stopSearch.mockClear();
    fixture.nativeElement.querySelector('.loading-container button').click();
    expect(stopSearch).toHaveBeenCalledOnce();

    search.set({ status: 'failed', error: 'Sign in again' });
    fixture.detectChanges();
    expect(component.mood()).toBe('lost');
    expect(fixture.nativeElement.querySelector('[role="alert"]').textContent).toContain(
      'Sign in again'
    );

    search.set({ status: 'done' });
    fixture.detectChanges();
    expect(component.mood()).toBe('lost');
    found.set([group('file')]);
    fixture.detectChanges();
    expect(component.mood()).toBe('found');
  });

  it('forgets the file search when the text changes', () => {
    remote.set('gdrive');
    type('o');
    expect(stopSearch).toHaveBeenCalledOnce();
  });

  it('says how to look for a file until something is typed', () => {
    const hint = (): Element | null => fixture.nativeElement.querySelector('.file-hint');
    expect(hint()).toBeNull();
    remote.set('gdrive');
    fixture.detectChanges();
    expect(hint()).not.toBeNull();
    type('o');
    expect(hint()).toBeNull();
  });

  it('marks what matches the search', () => {
    found.set([group('photos')]);
    type('pho');
    expect(fixture.nativeElement.querySelector('mark')?.textContent).toBe('pho');
  });

  it('leaves the remote with Backspace, but only in the empty box', () => {
    remote.set('gdrive');
    type('o');
    press(box(), 'Backspace');
    expect(leaveRemote).not.toHaveBeenCalled();
    type('');
    press(box(), 'Backspace');
    expect(leaveRemote).toHaveBeenCalledOnce();
  });

  it('moves through the results with the arrow keys and back to the box', () => {
    type('o');
    box().focus();
    press(box(), 'ArrowDown');
    expect(document.activeElement).toBe(rows()[0]);
    press(rows()[0], 'ArrowDown');
    expect(document.activeElement).toBe(rows()[1]);
    press(rows()[1], 'ArrowDown');
    expect(document.activeElement).toBe(rows()[1]);
    // From a button beside a result, too.
    press(fixture.nativeElement.querySelectorAll('.result .action-button')[2], 'ArrowUp');
    expect(document.activeElement).toBe(rows()[0]);
    press(rows()[0], 'ArrowUp');
    expect(document.activeElement).toBe(box());
  });
});
