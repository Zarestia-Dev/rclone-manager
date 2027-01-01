import { NO_ERRORS_SCHEMA, signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideTranslateService, TranslatePipe } from '@ngx-translate/core';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { FormatEtaPipe } from 'src/app/shared/pipes/format-eta.pipe';
import { FormatFileSizePipe } from 'src/app/shared/pipes/format-file-size.pipe';
import { IconService } from 'src/app/services/ui/icon.service';
import { WizardState } from '../wizard.state';
import { WizardReviewSectionComponent } from './review-section.component';

describe('WizardReviewSectionComponent focus', () => {
  let fixture: ComponentFixture<WizardReviewSectionComponent>;
  let host: HTMLElement;
  const preview = signal<{ state: string; result?: unknown }>({ state: 'idle' });

  const card = (): HTMLElement | null => host.querySelector('.preview-card');
  const go = (state: string): void => {
    preview.set({ state });
    fixture.detectChanges();
  };

  beforeEach(() => {
    preview.set({ state: 'idle' });
    const none = signal(null);
    const text = signal('');
    const off = signal(false);
    TestBed.configureTestingModule({
      providers: [
        provideTranslateService(),
        { provide: IconService, useValue: { getIconName: (): string => 'folder' } },
      ],
    });
    TestBed.overrideComponent(WizardReviewSectionComponent, {
      set: {
        imports: [TranslatePipe, FormatEtaPipe, FormatFileSizePipe],
        schemas: [NO_ERRORS_SCHEMA],
        providers: [
          {
            provide: WizardState,
            useValue: {
              dryRun: {
                state: preview,
                result: signal({ groups: [], counts: {}, matched: 0 }),
                deleted: none,
                job: none,
                cancel: vi.fn(),
              },
              plan: signal({ canPreview: true }),
              sameSetup: none,
              advice: none,
              operationTone: none,
              operationIcon: text,
              flowDirection: text,
              flowCaption: text,
              summaryKey: text,
              localLabel: text,
              cloudLabel: text,
              targetLabel: text,
              remoteName: text,
              remoteType: text,
              cloudFolder: text,
              localPlace: text,
              localPlaceIcon: text,
              suggestedName: text,
              ownName: text,
              effects: signal([]),
              needsOpenApp: off,
              details: signal([]),
              destination: signal('profile'),
              jobOnly: signal(true),
              usesSaf: off,
              needsMountPlugin: off,
              offersStartOnLogin: off,
              runPreview: vi.fn(),
            },
          },
        ],
      },
    });
    fixture = TestBed.createComponent(WizardReviewSectionComponent);
    host = fixture.nativeElement as HTMLElement;
    document.body.append(host);
    fixture.detectChanges();
  });

  it('stays in the dry run when the button that had it is gone', () => {
    for (const state of ['running', 'done', 'running', 'idle', 'running', 'failed']) {
      card()?.querySelector('button')?.focus();
      go(state);
      expect(document.activeElement, state).toBe(card());
    }
  });

  it('leaves the user where they went while it ran', () => {
    go('running');
    const advanced = host.querySelector<HTMLElement>('.advanced');
    advanced?.focus();
    go('done');
    expect(document.activeElement).toBe(advanced);
  });

  it('does not take focus when the summary opens', () => {
    expect(card()?.contains(document.activeElement)).toBe(false);
  });
});
