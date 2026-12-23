import { ChangeDetectionStrategy, Component, OnInit, computed, inject } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { TranslatePipe } from '@ngx-translate/core';
import { EscapeCloseDirective } from 'src/app/shared/directives/escape-close.directive';
import { FormatEtaPipe } from 'src/app/shared/pipes/format-eta.pipe';
import { FormatFileSizePipe } from 'src/app/shared/pipes/format-file-size.pipe';
import { MascotMood } from 'src/app/shared/components/mascot/mascot.component';
import { TiaSaysComponent } from 'src/app/shared/components/tia-says/tia-says.component';
import { WizardState } from './wizard.state';
import { WizardSettingsPanelComponent } from './settings-panel.component';
import { WizardGoalStepComponent } from './steps/goal-step.component';
import { WizardQuestionStepComponent } from './steps/question-step.component';
import { WizardWhereStepComponent } from './steps/where-step.component';
import { WizardWhenStepComponent } from './steps/when-step.component';
import { WizardReviewStepComponent } from './steps/review-step.component';
import { WizardDoneStepComponent } from './steps/done-step.component';

/** What Tia says about a screen: translation keys that share their parameters. */
interface WizardGuide {
  readonly mood: MascotMood;
  readonly title: string;
  readonly note?: string;
  readonly params?: Record<string, unknown>;
}

/**
 * "What do you want to do?": the frame of the wizard. It asks in everyday words, shows what will
 * happen with the user's own numbers, then sets the operation up and starts it. Tia asks the
 * questions, so the heading of every screen is here. The steps are components of their own; what they share lives in `WizardState`.
 */
@Component({
  selector: 'app-wizard-modal',
  hostDirectives: [EscapeCloseDirective],
  imports: [
    MatButtonModule,
    MatIconModule,
    MatProgressBarModule,
    TranslatePipe,
    FormatEtaPipe,
    FormatFileSizePipe,
    TiaSaysComponent,
    WizardSettingsPanelComponent,
    WizardGoalStepComponent,
    WizardQuestionStepComponent,
    WizardWhereStepComponent,
    WizardWhenStepComponent,
    WizardReviewStepComponent,
    WizardDoneStepComponent,
  ],
  providers: [WizardState],
  templateUrl: './wizard-modal.component.html',
  styleUrls: [
    './wizard-modal.component.scss',
    './wizard-shared.scss',
    '../../../styles/_shared-modal.scss',
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class WizardModalComponent implements OnInit {
  protected readonly state = inject(WizardState);

  /** The bar says how far along the questions are; it has nothing to say when the list is empty. */
  protected readonly showsProgress = computed(() => {
    const s = this.state;
    return (
      !s.isLoading() &&
      !s.loadFailed() &&
      s.remotes().length > 0 &&
      s.step() !== 'done' &&
      !s.settingsOpen()
    );
  });

  /** Only the steps that go somewhere have buttons; the first screen's cards are its buttons. */
  protected readonly hasFooter = computed(() => {
    const s = this.state;
    if (s.isLoading() || s.loadFailed() || !s.remotes().length) return false;
    return s.settingsOpen() || ['question', 'where', 'when', 'review'].includes(s.step());
  });

  /** What Tia says on this screen; nothing until the clouds are loaded. */
  protected readonly guide = computed<WizardGuide | null>(() => {
    const s = this.state;
    const remote = s.remoteName();
    if (s.isLoading()) return null;
    if (s.loadFailed()) return { mood: 'lost', title: 'modals.wizard.loadFailed' };
    if (!s.remotes().length) return { mood: 'telling', title: 'modals.wizard.noRemotes' };
    if (s.settingsOpen()) {
      return {
        mood: 'attentive',
        title: 'modals.wizard.settings.title',
        note: 'modals.wizard.settings.subtitle',
      };
    }
    switch (s.step()) {
      case 'goal':
        return {
          mood: 'greeting',
          title: `modals.wizard.hello.${s.data?.remoteName === remote ? 'created' : 'default'}`,
          note: 'modals.wizard.hello.subtitle',
          params: { remote },
        };
      case 'question':
        return {
          mood: 'telling',
          title: `modals.wizard.questions.${s.question()}.title`,
          note: `modals.wizard.about.${s.question()}.same`,
        };
      case 'where': {
        const about = s.whereAbout();
        return {
          mood: 'telling',
          title: 'modals.wizard.where.heading',
          note: about ? `modals.wizard.about.where.${about}` : undefined,
        };
      }
      case 'when':
        return {
          mood: 'telling',
          title: 'modals.wizard.when.heading',
          note: 'modals.wizard.when.subtitle',
        };
      case 'review':
        return {
          mood: s.preview().state === 'running' ? 'searching' : 'telling',
          title: 'modals.wizard.review.heading',
        };
      case 'working': {
        const firstRun = s.plan()?.firstRunResync && s.workingJob();
        return {
          mood: 'searching',
          title: `modals.wizard.working.${firstRun ? 'firstRun' : 'saving'}`,
          note: firstRun ? 'modals.wizard.working.canClose' : undefined,
        };
      }
      case 'done':
        if (s.undoState() === 'removed') {
          return {
            mood: 'attentive',
            title: 'modals.wizard.undo.removedTitle',
            note: 'modals.wizard.undo.removed',
          };
        }
        return {
          mood: s.doneKey() === 'twoWayFailed' ? 'lost' : 'pleased',
          title: 'modals.wizard.done.title',
          note: `modals.wizard.done.${s.doneKey()}`,
          params: {
            path: s.result()?.execution?.mountPoint || s.localLabel(),
            name: s.shareName() || remote,
            port: s.servePort(),
          },
        };
    }
  });

  ngOnInit(): void {
    this.state.init();
  }
}
