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
import { MascotMood } from 'src/app/shared/components/mascot/mascot.component';
import { AlertBannerComponent } from 'src/app/shared/components/alert-banner/alert-banner.component';
import { PillDirective } from 'src/app/shared/directives/pill.directive';
import { FormatEtaPipe } from 'src/app/shared/pipes/format-eta.pipe';
import { FormatFileSizePipe } from 'src/app/shared/pipes/format-file-size.pipe';
import { WizardChainSectionComponent } from './sections/chain-section.component';
import { WizardDoneSectionComponent } from './sections/done-section.component';
import { WizardGoalSectionComponent } from './sections/goal-section.component';
import { WizardReviewSectionComponent } from './sections/review-section.component';
import { WizardWhenSectionComponent } from './sections/when-section.component';
import { WizardWhereSectionComponent } from './sections/where-section.component';
import { WizardChain } from './wizard-chain';
import { WizardDone } from './wizard-done';
import { WizardDryRun } from './wizard-dry-run';
import { WizardShare } from './wizard-share';
import { WizardSetupRowComponent } from './setup-row/setup-row.component';
import { WizardState } from './wizard.state';
import { WizardWhen } from './wizard-when';

/** What Tia says about a screen: translation keys that share their parameters. */
interface WizardGuide {
  readonly mood: MascotMood;
  readonly title: string;
  readonly note?: string;
  readonly params?: Record<string, unknown>;
}

/**
 * Sets something up inside Tia's panel. One page holds everything about it: a question appears only
 * where an answer is needed, every answer stays there to be changed, and the summary below follows.
 * What the sections share lives in `WizardState`.
 */
@Component({
  selector: 'app-wizard-card',
  host: { '(document:keydown.escape)': 'onEscape($event)' },
  imports: [
    MatButtonModule,
    MatIconModule,
    MatProgressBarModule,
    TranslatePipe,
    PillDirective,
    AlertBannerComponent,
    FormatEtaPipe,
    FormatFileSizePipe,
    WizardSetupRowComponent,
    WizardGoalSectionComponent,
    WizardWhereSectionComponent,
    WizardChainSectionComponent,
    WizardWhenSectionComponent,
    WizardReviewSectionComponent,
    WizardDoneSectionComponent,
  ],
  providers: [WizardState, WizardChain, WizardDone, WizardWhen, WizardShare, WizardDryRun],
  templateUrl: './wizard-card.component.html',
  styleUrls: ['./wizard-card.component.scss', './wizard-shared.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class WizardCardComponent implements OnInit {
  protected readonly state = inject(WizardState);
  private readonly done = inject(WizardDone);
  private readonly dialog = inject(MatDialog);
  private readonly dialogRef = inject(MatDialogRef);
  private readonly heading = viewChild<ElementRef<HTMLElement>>('heading');
  private lastScreen: string | null = null;

  private readonly isReady = computed(
    () => !this.state.isLoading() && !this.state.loadFailed() && this.state.remotes().length > 0
  );

  protected readonly canGoBack = computed(() => {
    const s = this.state;
    return this.isReady() && (['form', 'chain'].includes(s.step()) || s.addingJob());
  });

  /** The first screen's cards are its buttons, and a setup with an open question has none yet. */
  protected readonly hasFooter = computed(() => {
    const s = this.state;
    return this.isReady() && (s.step() === 'chain' || (s.step() === 'form' && !s.question()));
  });

  /** What Tia says on this screen. */
  protected readonly guide = computed<WizardGuide>(() => {
    const s = this.state;
    const remote = s.remoteName();
    if (s.isLoading()) return { mood: 'searching', title: 'common.loading' };
    if (s.loadFailed()) return { mood: 'lost', title: 'modals.wizard.loadFailed' };
    if (!s.remotes().length) return { mood: 'telling', title: 'modals.wizard.noRemotes' };
    switch (s.step()) {
      case 'goal': {
        const hello = s.jobOnly()
          ? 'job'
          : s.folder
            ? 'folder'
            : s.data?.created && s.data.remoteName === remote
              ? s.connectionError() || s.checkingConnection()
                ? 'added'
                : 'created'
              : 'default';
        return {
          mood: s.addingJob() ? 'telling' : 'greeting',
          title: `modals.wizard.hello.${hello}`,
          note: s.checkingConnection()
            ? 'modals.wizard.connection.checking'
            : 'modals.wizard.hello.subtitle',
          params: { remote, folder: s.folder },
        };
      }
      case 'form':
        return {
          mood: s.dryRun.state().state === 'running' ? 'searching' : 'telling',
          title: `modals.wizard.goals.${s.goalId()}.title`,
          note: s.wish() ? 'modals.tia.plan.said' : undefined,
          params: { text: s.wish()?.text },
        };
      case 'chain':
        return {
          mood: 'telling',
          title: 'modals.wizard.chain.heading',
          note: 'modals.wizard.chain.subtitle',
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
        if (this.done.undoState() === 'removed') {
          return {
            mood: 'attentive',
            title: 'modals.wizard.undo.removedTitle',
            note: 'modals.wizard.undo.removed',
          };
        }
        if (this.done.doneKey() === 'twoWayFailed') {
          return { mood: 'lost', title: 'modals.wizard.done.twoWayFailed' };
        }
        return {
          mood: 'pleased',
          title: 'modals.wizard.done.title',
          note: `modals.wizard.done.${this.done.doneKey()}`,
          params: {
            path: s.result()?.execution?.mountPoint || s.localLabel(),
            name: s.share.name() || remote,
            port: s.servePort(),
          },
        };
    }
  });
  readonly mood = computed(() => this.guide().mood);

  /** Which screen is open, told apart from new data on the same one; null while it loads. */
  protected readonly screen = computed(() => {
    const s = this.state;
    if (s.isLoading()) return null;
    if (s.loadFailed()) return 'failed';
    return s.step() === 'done' && this.done.undoState() === 'removed' ? 'removed' : s.step();
  });

  protected readonly answerOf = ({
    options,
    answer,
  }: ReturnType<WizardState['questions']>[number]): { readonly icon: string } | undefined =>
    options.find(({ id }) => id === answer);

  constructor() {
    // The button that led to a screen is gone with the old one, and focus with it: go on from the
    // new heading.
    afterRenderEffect(() => {
      const screen = this.screen();
      const heading = this.heading();
      if (!screen || !heading || screen === this.lastScreen) return;
      this.lastScreen = screen;
      heading.nativeElement.focus();
    });
  }

  ngOnInit(): void {
    void this.state.init();
  }

  /** One step back, like the back gesture of a phone: the answers are not lost to one key. */
  protected onEscape(event: Event): void {
    if (event.defaultPrevented || this.dialog.openDialogs.at(-1) !== this.dialogRef) return;
    if (this.canGoBack()) this.state.back();
    else this.state.close();
  }
}
