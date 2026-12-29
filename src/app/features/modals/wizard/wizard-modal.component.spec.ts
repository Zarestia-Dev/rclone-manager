import { computed, NO_ERRORS_SCHEMA, Signal, signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { MatDialog, MatDialogRef } from '@angular/material/dialog';
import { provideTranslateService, TranslatePipe } from '@ngx-translate/core';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import en from '../../../../../resources/i18n/en-US/main.json';
import { FormatEtaPipe } from 'src/app/shared/pipes/format-eta.pipe';
import { FormatFileSizePipe } from 'src/app/shared/pipes/format-file-size.pipe';
import { WizardModalComponent } from './wizard-modal.component';
import { WizardState } from './wizard.state';

interface Guide {
  mood: string;
  title: string;
  note?: string;
  params?: Record<string, unknown>;
}

describe('WizardModalComponent', () => {
  let guide: () => Guide | null;
  let side: () => string;
  let wishText: Signal<string | undefined>;
  const isLoading = signal(false);
  const loadFailed = signal(false);
  const remotes = signal([{ name: 'photos', type: 'drive' }]);
  const step = signal('goal');
  const doneKey = signal('started');
  const undoState = signal('idle');
  const preview = signal({ state: 'idle' });
  const data: { remoteName: string; created?: boolean } = { remoteName: 'photos' };
  const state = {
    ...{ isLoading, loadFailed, remotes, step, doneKey, undoState, preview, data },
    remoteName: signal('photos'),
    question: signal('deleted'),
    asksTheRest: signal(false),
    wish: signal<{ text: string } | null>(null),
    whereAbout: signal('mirror'),
    plan: signal({ firstRunResync: true }),
    jobOnly: signal(false),
    addingJob: signal(false),
    folder: '',
    workingJob: signal({ jobid: 1 }),
    result: signal({ execution: { mountPoint: '/mnt/photos' } }),
    localLabel: signal('/home/me'),
    shareName: signal(''),
    servePort: signal(8080),
    init: vi.fn(),
    back: vi.fn(),
    close: vi.fn(),
  };

  const text = (key: string): unknown =>
    key.split('.').reduce<unknown>((at, part) => (at as Record<string, unknown>)?.[part], en);

  const dialogRef = {};
  let openDialogs: unknown[];

  beforeEach(() => {
    openDialogs = [dialogRef];
    state.back.mockReset();
    state.close.mockReset();
    TestBed.configureTestingModule({
      providers: [
        { provide: MatDialogRef, useValue: dialogRef },
        {
          provide: MatDialog,
          useValue: {
            get openDialogs(): unknown[] {
              return openDialogs;
            },
          },
        },
      ],
    });
    TestBed.overrideComponent(WizardModalComponent, {
      set: {
        template: '',
        imports: [],
        providers: [{ provide: WizardState, useValue: state }],
      },
    });
    const component = TestBed.createComponent(WizardModalComponent).componentInstance;
    guide = computed(() => (component as unknown as { guide: () => Guide | null }).guide());
    side = computed(() => (component as unknown as { side: () => string }).side());
    wishText = computed(() => (component as unknown as { wishText: () => string }).wishText());
  });

  it('has Tia say something on every screen', () => {
    for (const name of [
      'goal',
      'question',
      'where',
      'chain',
      'when',
      'review',
      'working',
      'done',
    ]) {
      step.set(name);
      const says = guide();
      expect(text(says?.title ?? ''), name).toEqual(expect.any(String));
      if (says?.note) expect(text(says.note), name).toEqual(expect.any(String));
    }
  });

  it('says that only this is open when the user wrote the rest', () => {
    step.set('question');
    state.asksTheRest.set(true);
    expect(guide()?.note).toBe('modals.wizard.wish.rest');
    expect(text('modals.wizard.wish.rest')).toEqual(expect.any(String));
    state.asksTheRest.set(false);
  });

  it('keeps what the user wrote in sight until it is set up', () => {
    state.wish.set({ text: 'back up my photos' });
    const shown = ['goal', 'question', 'review', 'done'].map(name => {
      step.set(name);
      return wishText();
    });
    expect(shown).toEqual([undefined, 'back up my photos', 'back up my photos', undefined]);
    state.wish.set(null);
  });

  it('has Tia change sides from one screen to the next', () => {
    const sides = ['goal', 'question', 'where', 'when', 'review'].map(name => {
      step.set(name);
      return side();
    });
    expect(sides).toEqual(['right', 'left', 'right', 'left', 'right']);
  });

  it('greets by what it was opened for', () => {
    step.set('goal');
    expect(guide()?.title).toBe('modals.wizard.hello.default');
    data.created = true;
    state.addingJob.set(true);
    expect(guide()?.title).toBe('modals.wizard.hello.created');
    state.jobOnly.set(true);
    expect(guide()?.title).toBe('modals.wizard.hello.job');
    state.jobOnly.set(false);
  });

  describe('Escape', () => {
    const press = (handled = false): void => {
      const event = new KeyboardEvent('keydown', { key: 'Escape', cancelable: true });
      if (handled) event.preventDefault();
      document.dispatchEvent(event);
    };

    it('goes one step back, and closes where there is no step to go back to', () => {
      step.set('review');
      press();
      expect(state.back).toHaveBeenCalledOnce();
      expect(state.close).not.toHaveBeenCalled();
      step.set('done');
      press();
      expect(state.back).toHaveBeenCalledOnce();
      expect(state.close).toHaveBeenCalledOnce();
    });

    it('leaves the key to a control that used it and to a dialog on top', () => {
      step.set('review');
      press(true);
      openDialogs = [dialogRef, {}];
      press();
      expect(state.back).not.toHaveBeenCalled();
    });

    it('works in a window of its own, which is in no list of dialogs', () => {
      openDialogs = [];
      step.set('review');
      press();
      expect(state.back).toHaveBeenCalledOnce();
    });
  });

  it('shows how it went', () => {
    step.set('done');
    expect(guide()).toMatchObject({ mood: 'pleased', params: { path: '/mnt/photos' } });
    doneKey.set('twoWayFailed');
    expect(guide()).toEqual({ mood: 'lost', title: 'modals.wizard.done.twoWayFailed' });
    undoState.set('removed');
    expect(guide()?.title).toBe('modals.wizard.undo.removedTitle');
    loadFailed.set(true);
    expect(guide()).toEqual({ mood: 'lost', title: 'modals.wizard.loadFailed' });
    isLoading.set(true);
    expect(guide()).toBeNull();
  });
});

/** The real template around stand-ins for the steps. */
describe('WizardModalComponent focus', () => {
  let fixture: ComponentFixture<WizardModalComponent>;
  let button: HTMLButtonElement;
  let state: ReturnType<typeof makeState>;

  // eslint-disable-next-line @typescript-eslint/explicit-function-return-type -- `state` takes its type from here
  const makeState = (loading: boolean) => ({
    isLoading: signal(loading),
    loadFailed: signal(false),
    remotes: signal([{ name: 'photos', type: 'drive' }]),
    step: signal('goal'),
    question: signal('deleted'),
    undoState: signal('idle'),
    doneKey: signal('started'),
    preview: signal({ state: 'idle' }),
    remoteName: signal('photos'),
    wish: signal(null),
    plan: signal(null),
    result: signal(null),
    data: null,
    folder: '',
    goals: signal([]),
    destination: signal('profile'),
    whereAbout: signal(null),
    workingJob: signal(null),
    whereValid: signal(true),
    scheduleValid: signal(true),
    asksTheRest: signal(false),
    jobOnly: signal(false),
    addingJob: signal(false),
    isChain: signal(false),
    blockedByMountPlugin: signal(false),
    localLabel: signal(''),
    shareName: signal(''),
    servePort: signal(8080),
    stepNumber: signal(1),
    stepTotal: signal(3),
    init: vi.fn(),
  });

  const heading = (): HTMLElement | null => fixture.nativeElement.querySelector('h2');

  const setup = (loading = false): void => {
    state = makeState(loading);
    TestBed.configureTestingModule({
      providers: [
        provideTranslateService(),
        { provide: MatDialogRef, useValue: {} },
        { provide: MatDialog, useValue: { openDialogs: [] } },
      ],
    });
    TestBed.overrideComponent(WizardModalComponent, {
      set: {
        imports: [TranslatePipe, FormatEtaPipe, FormatFileSizePipe],
        schemas: [NO_ERRORS_SCHEMA],
        providers: [{ provide: WizardState, useValue: state }],
      },
    });
    fixture = TestBed.createComponent(WizardModalComponent);
    const host = fixture.nativeElement as HTMLElement;
    document.body.append(host);
    fixture.detectChanges();
    button = host.querySelector('button') as HTMLButtonElement;
    button.focus();
  };

  it('stays where the dialog put it when the first screen has loaded', () => {
    setup(true);
    state.isLoading.set(false);
    fixture.detectChanges();
    expect(document.activeElement).toBe(button);
  });

  it('goes to the heading of every new screen, one step back included', () => {
    setup();
    for (const name of ['question', 'where', 'when', 'review', 'when', 'working', 'done']) {
      const before = heading();
      state.step.set(name);
      fixture.detectChanges();
      expect(document.activeElement, name).toBe(heading());
      // The same element would keep focus, and a screen reader would say nothing.
      expect(heading(), name).not.toBe(before);
    }
    state.undoState.set('removed');
    fixture.detectChanges();
    expect(document.activeElement).toBe(heading());
  });

  it('goes to the heading from one question to the next', () => {
    setup();
    state.step.set('question');
    fixture.detectChanges();
    button.focus();
    state.question.set('device');
    fixture.detectChanges();
    expect(document.activeElement).toBe(heading());
  });

  it('stays in place when only the data of the screen changes', () => {
    setup();
    state.step.set('review');
    fixture.detectChanges();
    button.focus();
    state.preview.set({ state: 'running' });
    state.remotes.set([{ name: 'other', type: 's3' }]);
    state.remoteName.set('other');
    fixture.detectChanges();
    expect(document.activeElement).toBe(button);
  });
});
