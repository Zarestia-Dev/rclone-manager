import { NO_ERRORS_SCHEMA, signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { MatDialog, MatDialogRef } from '@angular/material/dialog';
import { provideTranslateService, TranslatePipe } from '@ngx-translate/core';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import en from '../../../../../resources/i18n/en-US/main.json';
import { FormatEtaPipe } from 'src/app/shared/pipes/format-eta.pipe';
import { FormatFileSizePipe } from 'src/app/shared/pipes/format-file-size.pipe';
import { WizardCardComponent } from './wizard-card.component';
import { WizardSetupRowComponent } from './setup-row/setup-row.component';
import { WizardDone } from './wizard-done';
import { WizardState } from './wizard.state';

describe('WizardCardComponent', () => {
  let fixture: ComponentFixture<WizardCardComponent>;
  let host: HTMLElement;
  let state: ReturnType<typeof makeState>;
  let openDialogs: unknown[];
  const dialogRef = {};

  // eslint-disable-next-line @typescript-eslint/explicit-function-return-type -- `state` takes its type from here
  const makeState = () => ({
    isLoading: signal(false),
    loadFailed: signal(false),
    remotes: signal([{ name: 'photos', type: 'drive' }]),
    step: signal('goal'),
    question: signal<string | null>(null),
    questions: signal<object[]>([]),
    goalId: signal('backup'),
    dryRun: { state: signal({ state: 'idle' }) },
    remoteName: signal('photos'),
    wish: signal(null),
    plan: signal(null),
    result: signal(null),
    data: null,
    folder: '',
    destination: signal('profile'),
    workingJob: signal(null),
    whereValid: signal(true),
    isComplete: signal(true),
    missing: signal<string | null>(null),
    when: { valid: signal(true) },
    chain: { jobs: signal([]) },
    hasWhen: signal(true),
    asksTheRest: signal(false),
    jobOnly: signal(false),
    connectionError: signal<string | null>(null),
    checkingConnection: signal(false),
    warnings: signal<object[]>([]),
    applyError: signal<object | null>(null),
    checkConnection: vi.fn(),
    fixConnection: vi.fn(),
    addingJob: signal(false),
    blockedByMountPlugin: signal(false),
    localLabel: signal(''),
    share: { name: signal('') },
    servePort: signal(8080),
    init: vi.fn(),
    back: vi.fn(),
    close: vi.fn(),
    answer: vi.fn(),
    apply: vi.fn(),
  });
  const heading = (): HTMLElement | null => host.querySelector('h2');
  const show = (step: string): void => {
    state.step.set(step);
    fixture.detectChanges();
  };

  beforeEach(() => {
    state = makeState();
    openDialogs = [dialogRef];
    TestBed.configureTestingModule({
      providers: [
        provideTranslateService(),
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
    TestBed.overrideComponent(WizardCardComponent, {
      set: {
        imports: [TranslatePipe, FormatEtaPipe, FormatFileSizePipe, WizardSetupRowComponent],
        schemas: [NO_ERRORS_SCHEMA],
        providers: [
          { provide: WizardState, useValue: state },
          {
            provide: WizardDone,
            useValue: {
              undoState: signal('idle'),
              doneKey: signal('started'),
              failed: signal(false),
            },
          },
        ],
      },
    });
    fixture = TestBed.createComponent(WizardCardComponent);
    host = fixture.nativeElement as HTMLElement;
    document.body.append(host);
    fixture.detectChanges();
  });

  it('has a heading in the texts of the app on every screen, and moves the focus to it', () => {
    for (const step of ['form', 'chain', 'working', 'done', 'goal']) {
      const before = heading();
      show(step);
      const key = heading()?.textContent?.trim() ?? '';
      const text = key
        .split('.')
        .reduce<unknown>((at, part) => (at as Record<string, unknown>)?.[part], en);
      expect(text, step).toEqual(expect.any(String));
      expect(heading(), step).not.toBe(before);
      expect(document.activeElement, step).toBe(heading());
    }
  });

  it('asks a question before anything else, and keeps it there to be changed', () => {
    const question = {
      id: 'deleted',
      recommended: 'keep',
      options: [{ id: 'keep', icon: 'shield' }],
    };
    state.question.set('deleted');
    state.questions.set([question]);
    show('form');
    expect(host.querySelector('app-wizard-where-section')).toBeNull();
    expect(host.querySelector('footer')).toBeNull();
    host.querySelector<HTMLElement>('[data-question="deleted"] .answers button')?.click();
    // The line that was answered has the focus, not a button that is gone.
    expect(document.activeElement?.getAttribute('aria-expanded')).not.toBeNull();
    expect(state.answer).toHaveBeenCalledExactlyOnceWith('keep', 'deleted');

    state.question.set(null);
    state.questions.set([{ ...question, answer: 'keep' }]);
    fixture.detectChanges();
    expect(host.querySelector('[data-question="deleted"]')).not.toBeNull();
    for (const part of ['where', 'when', 'review']) {
      expect(host.querySelector(`app-wizard-${part}-section`), part).not.toBeNull();
    }
  });

  it('tells what can cost files beside the button that starts it', () => {
    state.warnings.set([{ key: 'deletesInCloud', icon: 'trash' }]);
    show('form');
    expect(host.querySelector('main app-alert-banner')?.getAttribute('title')).toContain(
      'deletesInCloud'
    );
  });

  it('calls a new cloud ready only once it was opened', () => {
    Object.assign(state, { data: { created: true, remoteName: 'photos' } });
    state.checkingConnection.set(true);
    fixture.detectChanges();
    expect(heading()?.textContent).toContain('hello.added');
    state.checkingConnection.set(false);
    fixture.detectChanges();
    expect(heading()?.textContent).toContain('hello.created');
  });

  it('says that the new cloud cannot be opened, with a way to mend it', () => {
    state.connectionError.set('no route');
    fixture.detectChanges();
    const buttons = host.querySelectorAll<HTMLElement>('app-alert-banner button');
    buttons[0].click();
    buttons[1].click();
    expect(state.checkConnection).toHaveBeenCalledOnce();
    expect(state.fixConnection).toHaveBeenCalledOnce();
  });

  it('tells what is missing beside the button that cannot be used yet', () => {
    show('form');
    expect(host.querySelector('footer .missing')).toBeNull();
    state.missing.set('login');
    fixture.detectChanges();
    expect(host.querySelector('footer .missing')?.textContent).toBe('modals.tia.plan.asks.login');
  });

  it('starts nothing that is not complete', () => {
    state.isComplete.set(false);
    show('form');
    const start = Array.from(host.querySelectorAll<HTMLButtonElement>('footer button')).at(-1);
    expect(start?.disabled).toBe(true);
    state.isComplete.set(true);
    fixture.detectChanges();
    start?.click();
    expect(state.apply).toHaveBeenCalledOnce();
  });

  it('goes back with Escape, closes where there is nothing to go back to, and leaves a dialog on top its key', () => {
    const press = (handled = false): void => {
      const event = new KeyboardEvent('keydown', { key: 'Escape', cancelable: true });
      if (handled) event.preventDefault();
      document.dispatchEvent(event);
    };
    show('form');
    press(true);
    openDialogs = [dialogRef, {}];
    press();
    expect(state.back).not.toHaveBeenCalled();
    openDialogs = [dialogRef];
    press();
    expect(state.back).toHaveBeenCalledOnce();
    show('done');
    press();
    expect(state.close).toHaveBeenCalledOnce();
  });
});
