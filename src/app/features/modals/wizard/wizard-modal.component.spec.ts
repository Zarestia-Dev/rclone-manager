import { computed, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { MatDialogRef } from '@angular/material/dialog';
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
  const isLoading = signal(false);
  const loadFailed = signal(false);
  const remotes = signal([{ name: 'photos', type: 'drive' }]);
  const settingsOpen = signal(false);
  const step = signal('goal');
  const doneKey = signal('started');
  const undoState = signal('idle');
  const preview = signal({ state: 'idle' });
  const data = { remoteName: 'photos' };
  const state = {
    ...{ isLoading, loadFailed, remotes, settingsOpen, step, doneKey, undoState, preview, data },
    remoteName: signal('photos'),
    question: signal('deleted'),
    whereAbout: signal('mirror'),
    plan: signal({ firstRunResync: true }),
    workingJob: signal({ jobid: 1 }),
    result: signal({ execution: { mountPoint: '/mnt/photos' } }),
    localLabel: signal('/home/me'),
    shareName: signal(''),
    servePort: signal(8080),
    init: vi.fn(),
  };

  const text = (key: string): unknown =>
    key.split('.').reduce<unknown>((at, part) => (at as Record<string, unknown>)?.[part], en);

  beforeEach(() => {
    TestBed.configureTestingModule({ providers: [{ provide: MatDialogRef, useValue: {} }] });
    TestBed.overrideComponent(WizardModalComponent, {
      set: {
        template: '',
        imports: [],
        hostDirectives: [],
        providers: [{ provide: WizardState, useValue: state }],
      },
    });
    const component = TestBed.createComponent(WizardModalComponent).componentInstance;
    guide = computed(() => (component as unknown as { guide: () => Guide | null }).guide());
  });

  it('has Tia say something on every screen', () => {
    for (const name of ['goal', 'question', 'where', 'when', 'review', 'working', 'done']) {
      step.set(name);
      const says = guide();
      expect(text(says?.title ?? ''), name).toEqual(expect.any(String));
      if (says?.note) expect(text(says.note), name).toEqual(expect.any(String));
    }
  });

  it('shows how it went', () => {
    step.set('done');
    expect(guide()).toMatchObject({ mood: 'pleased', params: { path: '/mnt/photos' } });
    doneKey.set('twoWayFailed');
    expect(guide()?.mood).toBe('lost');
    undoState.set('removed');
    expect(guide()?.title).toBe('modals.wizard.undo.removedTitle');
    loadFailed.set(true);
    expect(guide()).toEqual({ mood: 'lost', title: 'modals.wizard.loadFailed' });
    isLoading.set(true);
    expect(guide()).toBeNull();
  });
});
