import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  OnInit,
  afterRenderEffect,
  computed,
  inject,
  viewChild,
} from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatDialog, MatDialogRef } from '@angular/material/dialog';
import { MatIconModule } from '@angular/material/icon';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { TranslatePipe } from '@ngx-translate/core';
import { FormatEtaPipe } from 'src/app/shared/pipes/format-eta.pipe';
import { FormatFileSizePipe } from 'src/app/shared/pipes/format-file-size.pipe';
import { MascotMood } from 'src/app/shared/components/mascot/mascot.component';
import { TiaSaysComponent } from 'src/app/shared/components/tia-says/tia-says.component';
import { WizardState } from './wizard.state';
import { WizardGoalStepComponent } from './steps/goal-step.component';
import { WizardQuestionStepComponent } from './steps/question-step.component';
import { WizardWhereStepComponent } from './steps/where-step.component';
import { WizardChainStepComponent } from './steps/chain-step.component';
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
  host: { '(document:keydown.escape)': 'onEscape($event)' },
  imports: [
    MatButtonModule,
    MatIconModule,
    MatProgressBarModule,
    TranslatePipe,
    FormatEtaPipe,
    FormatFileSizePipe,
    TiaSaysComponent,
    WizardGoalStepComponent,
    WizardQuestionStepComponent,
    WizardWhereStepComponent,
    WizardChainStepComponent,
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
  private readonly dialog = inject(MatDialog);
  private readonly dialogRef = inject(MatDialogRef);
  private readonly heading = viewChild<ElementRef<HTMLElement>>('heading');
  private lastScreen: string | null = null;

  /** The bar says how far along the questions are; it has nothing to say when the list is empty. */
  protected readonly showsProgress = computed(() => {
    const s = this.state;
    return (
      !s.isLoading() &&
      !s.loadFailed() &&
      s.remotes().length > 0 &&
      s.step() !== 'done' &&
      // A job of a workflow is one of several rounds, so there is no end to be near to.
      !s.jobOnly() &&
      !(s.isChain() && s.hasNewJobs())
    );
  });

  /** Only the steps that go somewhere have buttons; the first screen's cards are its buttons. */
  protected readonly hasFooter = computed(() => {
    const s = this.state;
    if (s.isLoading() || s.loadFailed() || !s.remotes().length) return false;
    if (s.step() === 'goal' && s.addingJob()) return true;
    return ['question', 'where', 'chain', 'when', 'review'].includes(s.step());
  });

  /** What the user wrote stays in sight while the wizard asks and sums up. */
  protected readonly wishText = computed(() => {
    const s = this.state;
    return !s.isLoading() && this.hasFooter() && s.step() !== 'goal' ? s.wish()?.text : undefined;
  });

  /** Tia changes sides from one screen to the next. */
  protected readonly side = computed(() =>
    ['question', 'chain', 'when'].includes(this.state.step()) ? 'left' : 'right'
  );

  /** What Tia says on this screen; nothing until the clouds are loaded. */
  protected readonly guide = computed<WizardGuide | null>(() => {
    const s = this.state;
    const remote = s.remoteName();
    if (s.isLoading()) return null;
    if (s.loadFailed()) return { mood: 'lost', title: 'modals.wizard.loadFailed' };
    if (!s.remotes().length) return { mood: 'telling', title: 'modals.wizard.noRemotes' };
    switch (s.step()) {
      case 'goal': {
        const hello = s.jobOnly()
          ? 'job'
          : s.folder
            ? 'folder'
            : s.data?.created && s.data.remoteName === remote
              ? 'created'
              : 'default';
        return {
          mood: s.addingJob() ? 'telling' : 'greeting',
          title: `modals.wizard.hello.${hello}`,
          note: 'modals.wizard.hello.subtitle',
          params: { remote, folder: s.folder },
        };
      }
      case 'question':
        return {
          mood: 'telling',
          title: `modals.wizard.questions.${s.question()}.title`,
          note: s.asksTheRest()
            ? 'modals.wizard.wish.rest'
            : `modals.wizard.about.${s.question()}.same`,
        };
      case 'where': {
        const about = s.whereAbout();
        return {
          mood: 'telling',
          title: 'modals.wizard.where.heading',
          note: about ? `modals.wizard.about.where.${about}` : undefined,
        };
      }
      case 'chain':
        return {
          mood: 'telling',
          title: 'modals.wizard.chain.heading',
          note: 'modals.wizard.chain.subtitle',
        };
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
        if (s.doneKey() === 'twoWayFailed') {
          return { mood: 'lost', title: 'modals.wizard.done.twoWayFailed' };
        }
        return {
          mood: 'pleased',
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

  /** Which screen is open, told apart from new data on the same one; null while it loads. */
  protected readonly screen = computed(() => {
    const s = this.state;
    if (s.isLoading()) return null;
    if (s.loadFailed()) return 'failed';
    switch (s.step()) {
      case 'question':
        return `question:${s.question()}`;
      case 'done':
        return s.undoState() === 'removed' ? 'removed' : 'done';
      default:
        return s.step();
    }
  });

  constructor() {
    // The button that led to a screen is gone with the old one, and focus with it: go on from the
    // new heading. The dialog itself places focus when it opens.
    afterRenderEffect(() => {
      const screen = this.screen();
      const heading = this.heading();
      if (!screen || !heading || screen === this.lastScreen) return;
      if (this.lastScreen) heading.nativeElement.focus();
      this.lastScreen = screen;
    });
  }

  ngOnInit(): void {
    this.state.init();
  }

  /** One step back, like the back gesture of a phone: the answers are not lost to one key. */
  protected onEscape(event: Event): void {
    // A wizard in a window of its own is not in the list of dialogs.
    const top = this.dialog.openDialogs.at(-1);
    if (event.defaultPrevented || (top && top !== this.dialogRef)) return;
    if (this.hasFooter()) this.state.back();
    else this.state.close();
  }
}
