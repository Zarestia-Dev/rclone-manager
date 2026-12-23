import { computed, signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { MAT_DIALOG_DATA, MatDialogRef } from '@angular/material/dialog';
import { MatIconRegistry } from '@angular/material/icon';
import { provideTranslateService } from '@ngx-translate/core';
import { Observable, of, Subject } from 'rxjs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TiaModalOptions } from 'src/app/services/ui/modal.service';
import { TiaModalComponent } from './tia-modal.component';
import { TiaFileSearchService } from './tia-file-search.service';
import { TiaGroup, TiaResult, TiaSearchService } from './tia-search.service';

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
  let handedOver: TiaModalOptions | null = null;
  const search = signal<{ status: string; error?: string } | null>(null);
  const leaveRemote = vi.fn();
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
            provide: TiaSearchService,
            useValue: {
              find: found,
              findFiles: found,
              suggestions: (): TiaGroup[] => [group('start')],
            },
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
    expect(component.mood()).toBe('attentive');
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
