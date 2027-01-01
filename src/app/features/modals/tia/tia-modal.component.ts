import {
  afterRenderEffect,
  ChangeDetectionStrategy,
  Component,
  computed,
  DestroyRef,
  effect,
  ElementRef,
  inject,
  linkedSignal,
  signal,
  viewChild,
} from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MAT_DIALOG_DATA, MatDialogRef } from '@angular/material/dialog';
import { MatIconModule } from '@angular/material/icon';
import { TranslatePipe } from '@ngx-translate/core';
import { isMobile } from 'src/app/services/infrastructure/platform/api-client.service';
import { TiaPanelData } from 'src/app/services/ui/modal.service';
import { MascotComponent, MascotMood } from 'src/app/shared/components/mascot/mascot.component';
import { HighlightComponent } from 'src/app/shared/components/highlight/highlight.component';
import { FormatEtaPipe } from 'src/app/shared/pipes/format-eta.pipe';
import { FormatFileSizePipe } from 'src/app/shared/pipes/format-file-size.pipe';
import { PillDirective } from 'src/app/shared/directives/pill.directive';
import { WizardCardComponent } from '../wizard/wizard-card.component';
import { TiaChangeComponent } from './tia-change.component';
import { TiaChangeService } from './tia-change.service';
import { TiaCommandsService } from './tia-commands.service';
import { TiaDialogSearchService } from './tia-dialog-search.service';
import { TiaDisksService } from './tia-disks.service';
import { TiaFileSearchService } from './tia-file-search.service';
import { TiaPlanComponent } from './tia-plan.component';
import { TiaPlanService } from './tia-plan.service';
import { TiaAdviceService } from './tia-advice.service';
import { TiaSearchService } from './tia-search.service';
import { TiaAction, TiaResult, TiaResultsService } from './tia-results.service';

/** A pause this long means the typing is over: Tia stops reading along and shows how it went. */
const TYPING_PAUSE_MS = 500;

/** From this many words on (or letters, without spaces) it is a sentence, not a name to look for. */
const SENTENCE = /^\S+(?:\s+\S+){2,}$|[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]{8}/u;

/**
 * Tia's search panel: one box that finds anything in the app, or a file in one remote, with what can
 * be done beside it.
 */
@Component({
  selector: 'app-tia-modal',
  imports: [
    MatButtonModule,
    MatIconModule,
    TranslatePipe,
    HighlightComponent,
    MascotComponent,
    PillDirective,
    TiaPlanComponent,
    TiaChangeComponent,
    WizardCardComponent,
  ],
  providers: [
    TiaFileSearchService,
    TiaCommandsService,
    TiaDialogSearchService,
    TiaPlanService,
    TiaChangeService,
    TiaAdviceService,
    TiaResultsService,
    TiaDisksService,
    TiaSearchService,
    FormatFileSizePipe,
    FormatEtaPipe,
  ],
  templateUrl: './tia-modal.component.html',
  styleUrl: './tia-modal.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    '(keydown.arrowdown)': 'move($event, 1)',
    '(keydown.arrowup)': 'move($event, -1)',
  },
})
export class TiaModalComponent {
  private readonly dialogRef = inject<MatDialogRef<TiaModalComponent>>(MatDialogRef);
  private readonly search = inject(TiaSearchService);
  readonly files = inject(TiaFileSearchService);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly input = viewChild<ElementRef<HTMLInputElement>>('searchInput');

  private readonly plans = inject(TiaPlanService);
  private readonly changes = inject(TiaChangeService);
  protected readonly setup = this.plans.setup;
  private readonly setupCard = viewChild(WizardCardComponent);
  private readonly card = viewChild(TiaPlanComponent);
  private readonly changeCard = viewChild(TiaChangeComponent);

  readonly query = this.plans.query;
  readonly typing = signal(false);
  private typingTimer: ReturnType<typeof setTimeout> | undefined;

  private readonly found = computed(() => {
    const query = this.query().trim();
    const remote = this.files.remote();
    if (remote) return this.search.findFiles(remote, query);
    return query ? this.search.find(query) : this.search.suggestions();
  });
  /** Something has the very name that was typed, or the text is the name of a file. */
  private readonly isName = computed(
    () => !!this.files.remote() || this.found().some(({ named }) => named)
  );
  /** What a sentence is taken for: a change, a plan, or something that is there. */
  private readonly meant = computed(() => {
    if (this.isName()) return null;
    const change = this.changes.change();
    if (change) return { change };
    // "Is my cloud backup ok" asks for what runs.
    const isAsked = (): boolean =>
      this.found().some(({ asked }) => asked) || !!this.search.reply(this.query(), this.found());
    if (this.plans.read()?.vague && isAsked()) return null;
    const plan = this.plans.plan();
    const existing = this.plans.existing();
    return plan || existing ? { plan, existing } : null;
  });
  /** A card comes only once the typing pauses, and then stays: half a sentence is no wish yet. */
  private readonly showsCard = linkedSignal<{ ready: boolean; typing: boolean }, boolean>({
    source: () => ({ ready: !!this.meant(), typing: this.typing() }),
    computation: ({ ready, typing }, before) => ready && (!typing || !!before?.value),
  });
  private readonly shown = computed(() => (this.showsCard() ? this.meant() : null));
  readonly change = computed(() => this.shown()?.change ?? null);
  readonly plan = computed(() => this.shown()?.plan ?? null);
  /** The sentence asks for something that is set up already. */
  readonly existing = computed(() => this.shown()?.existing ?? null);

  /** The card of a plan stands in place of the first result. */
  readonly hasCard = computed(() => !!(this.change() || this.plan() || this.existing()));

  /** Nothing in the app answers; only a search for a file could. */
  readonly onlyOffers = computed(
    () =>
      !this.files.remote() &&
      !this.hasCard() &&
      !this.lost() &&
      !this.reply() &&
      !!this.groups().length &&
      this.groups().every(({ offer }) => offer)
  );

  /** What Tia says itself: nothing failed, nothing runs. */
  readonly reply = computed(() =>
    this.isName() || this.hasCard() ? null : this.search.reply(this.query(), this.found())
  );

  /** A sentence that means nothing Tia knows. */
  readonly lost = computed(
    () =>
      !this.files.remote() &&
      SENTENCE.test((this.found()[0]?.searched ?? this.query()).trim()) &&
      !this.reply() &&
      !this.hasCard() &&
      this.found().every(({ offer }) => offer)
  );

  readonly groups = computed(() => {
    // It is done, or about to be: other searches would only distract.
    if (this.change()) return [];
    const goals = this.plan()?.goals ?? this.existing()?.goals;
    if (goals) return this.search.besidePlan(this.found(), goals);
    if (this.lost()) return [...this.found(), this.search.allGoals()];
    return this.search.onlyAnswers(this.found());
  });

  /** The result Enter opens while the focus is in the search box. */
  readonly firstId = computed(() =>
    this.hasCard() ? undefined : this.groups()[0]?.results[0]?.id
  );

  /** The last search ended without an answer. */
  readonly nothingFound = computed(() => {
    if (this.hasCard() || this.reply()) return false;
    if (this.groups().length || !this.query().trim()) return false;
    return !this.files.remote() || this.files.search()?.status === 'done';
  });

  /** What a screen reader is told once the typing is over, when it is not a plan. */
  protected readonly news = computed(() => {
    if (this.nothingFound() || this.onlyOffers()) return 'shared.codeEditor.noResults';
    if (this.lost()) return 'modals.tia.plan.lost.title';
    return this.existing() ? 'modals.tia.plan.exists.title' : (this.reply() ?? '');
  });

  readonly mood = computed<MascotMood>(() => {
    const setupCard = this.setupCard();
    if (setupCard) return setupCard.mood();
    if (this.files.running()) return 'searching';
    if (!this.query().trim()) return 'attentive';
    if (this.typing()) return 'searching';
    if (this.hasCard()) return 'found';
    if (this.reply()) return 'pleased';
    if (
      this.nothingFound() ||
      this.onlyOffers() ||
      this.lost() ||
      this.files.search()?.status === 'failed'
    ) {
      return 'lost';
    }
    return this.groups()[0]?.offer ? 'attentive' : 'found';
  });

  constructor() {
    inject(DestroyRef).onDestroy(() => clearTimeout(this.typingTimer));
    const handedOver = inject<TiaPanelData | null>(MAT_DIALOG_DATA);
    this.setup.set(handedOver?.setup ?? null);
    if (handedOver?.query !== undefined) {
      this.query.set(handedOver.query);
      if (handedOver.remote) {
        this.files.enter(handedOver.remote);
        void this.files.start(handedOver.query);
      }
    }
    // A click beside the panel, or one Escape, must not throw away a setup that is half done.
    effect(() => {
      this.dialogRef.disableClose = !!this.setup();
    });
    // Starting or stopping a file search takes away the button that did it, and its focus with it.
    afterRenderEffect(() => {
      const remote = this.files.remote();
      const search = this.files.search();
      // An example that was tried is gone from the list, and it is now in the box to be changed.
      this.query();
      // The button that made a change, or took it back, is gone.
      this.changes.state();
      if (document.activeElement !== document.body) return;
      // On a phone the keyboard covers the list, so it comes only for the name of a file.
      if (isMobile() && (!remote || search)) return;
      const box = this.input()?.nativeElement;
      if (!box) return;
      box.focus();
      // The name of a remote found the remote; what is typed next is the name of a file.
      if (remote) box.select();
    });
  }

  close(): void {
    this.dialogRef.close();
  }

  onInput(value: string): void {
    this.query.set(value);
    // What was found, or is being looked for, answers the text it was started with.
    this.files.stop();
    this.typing.set(true);
    clearTimeout(this.typingTimer);
    this.typingTimer = setTimeout(() => this.typing.set(false), TYPING_PAUSE_MS);
  }

  openFirst(event: Event): void {
    // The Enter that accepts an input method's suggestion is not meant for the results.
    if ((event as KeyboardEvent).isComposing) return;
    event.preventDefault();
    // The card has not been seen yet: show it, and let the next Enter go on with it.
    const isUnseen = !!this.meant() && !this.hasCard();
    this.typing.set(false);
    if (isUnseen) return;
    if (this.hasCard()) {
      (this.changeCard() ?? this.card())?.goOn();
      return;
    }
    const first = this.groups()[0]?.results[0];
    if (first) this.open(first);
  }

  open(result: TiaResult): void {
    this.go(result.leaves, result.open);
  }

  runAction(action: TiaAction): void {
    this.go(action.leaves, action.run);
  }

  /** Backspace in the empty box goes back from a remote to the whole app. */
  leaveRemote(): void {
    if (!this.query()) this.files.leave();
  }

  /** Up and Down go through the results; above the first one is the search box. */
  move(event: Event, step: 1 | -1): void {
    // In a setup the arrows belong to its fields.
    if (this.setup()) return;
    event.preventDefault();
    const rows = Array.from(
      this.host.nativeElement.querySelectorAll<HTMLElement>('.plan-row:enabled, .result-main')
    );
    const row = (event.target as HTMLElement)
      .closest('.result, .row')
      ?.querySelector('.result-main, .plan-row');
    const next = rows.indexOf(row as HTMLElement) + step;
    if (next < 0) this.input()?.nativeElement.focus();
    else rows[next]?.focus();
  }

  protected go(leaves: boolean, run: () => unknown): void {
    if (!leaves) {
      void run();
      return;
    }
    // Once the panel is gone, so what opens next gets the focus and keeps it.
    this.dialogRef.afterClosed().subscribe(() => void run());
    this.dialogRef.close();
  }
}
