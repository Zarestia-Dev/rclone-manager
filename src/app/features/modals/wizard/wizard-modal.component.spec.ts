import { computed, Signal, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { MatDialog, MatDialogRef } from '@angular/material/dialog';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import en from '../../../../../resources/i18n/en-US/main.json';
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
