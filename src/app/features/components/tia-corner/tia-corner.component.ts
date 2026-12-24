import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  ElementRef,
  inject,
  Signal,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import { takeUntilDestroyed, toObservable } from '@angular/core/rxjs-interop';
import { CdkMenuModule } from '@angular/cdk/menu';
import { MatButtonModule } from '@angular/material/button';
import { MatDialog } from '@angular/material/dialog';
import { MatIconModule } from '@angular/material/icon';
import { TranslatePipe } from '@ngx-translate/core';
import { delay, filter, switchMap, take } from 'rxjs';
import { RemoteFacadeService } from 'src/app/services/facade/remote-facade.service';
import { JobManagementService } from 'src/app/services/operations/job-management.service';
import { AppSettingsService } from 'src/app/services/settings/app-settings.service';
import { ModalService } from 'src/app/services/ui/modal.service';
import { NotificationService } from 'src/app/services/ui/notification.service';
import { TiaAwayService } from 'src/app/services/ui/tia-away.service';
import { TiaProblem, TiaProblemsService } from 'src/app/services/ui/tia-problems.service';
import { TiaTip, TiaTipsService } from 'src/app/services/ui/tia-tips.service';
import { MascotComponent, MascotMood } from 'src/app/shared/components/mascot/mascot.component';

/** Lets the window settle before Tia speaks. */
const TIP_DELAY_MS = 3000;

/** Something that Tia speaks for. */
interface Voice {
  readonly current: Signal<TiaTip | null>;
  follow(message: TiaTip): void;
  dismiss(): void;
}

/**
 * Tia in the corner of a workspace: a click opens its search, and a balloon tells what went wrong,
 * with the way to fix it, or else its tips.
 */
@Component({
  selector: 'app-tia-corner',
  imports: [CdkMenuModule, MatButtonModule, MatIconModule, TranslatePipe, MascotComponent],
  templateUrl: './tia-corner.component.html',
  styleUrl: './tia-corner.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '(keydown.escape)': 'onEscape($event)' },
})
export class TiaCornerComponent {
  private readonly modal = inject(ModalService);
  readonly tips = inject(TiaTipsService);
  readonly problems = inject(TiaProblemsService);
  readonly away = inject(TiaAwayService);
  readonly talk = inject(AppSettingsService).mascotTalk;
  /** The most urgent first; the balloon is for one of them at a time. */
  private readonly voices: readonly Voice[] = [this.problems, this.away, this.tips];
  private readonly mascotButton = viewChild.required<ElementRef<HTMLButtonElement>>('mascotButton');

  private readonly mascot = viewChild(MascotComponent);
  private readonly settled = signal(false);

  /** Tia speaks here only while it is here, not in a dialog or still on its way back. */
  private readonly isHere = computed(() => !!this.mascot()?.settled());
  readonly voice = computed(() =>
    this.isHere() ? this.voices.find(voice => voice.current()) : undefined
  );
  readonly message = computed(() => this.voice()?.current() ?? null);
  readonly problem = computed(() =>
    this.voice() === this.problems ? this.problems.current() : null
  );
  readonly mood = computed<MascotMood>(() => {
    if (this.problem()) return 'lost';
    if (this.message()) return 'telling';
    return this.problems.solved() || this.tips.pleased() ? 'pleased' : 'idle';
  });

  constructor() {
    const dialog = inject(MatDialog);
    toObservable(inject(RemoteFacadeService).loading)
      .pipe(
        filter(loading => !loading),
        take(1),
        delay(TIP_DELAY_MS),
        // Never over something the user is busy with.
        switchMap(() => dialog.afterAllClosed),
        take(1),
        takeUntilDestroyed()
      )
      .subscribe(() => this.settled.set(true));
    // A new tip comes with the place it is about, never over what is more urgent.
    effect(() => {
      this.tips.place();
      if (!this.settled()) return;
      untracked(() => {
        if (this.isHere() && !this.problems.current() && !this.away.current()) this.tips.offer();
      });
    });
    inject(JobManagementService)
      .finished$.pipe(takeUntilDestroyed())
      .subscribe(() => this.mascot()?.cheer());
    // The balloon says what the message at the bottom does, with the way to fix it. A second
    // failure in the same words changes nothing in the balloon, so there the message stays.
    const notifications = inject(NotificationService);
    const newProblem = computed(() => {
      const problem = this.problem();
      return problem && `${problem.id} ${problem.text} ${problem.cause}`;
    });
    effect(() => {
      if (!newProblem()) return;
      const cause = untracked(this.problem)?.cause;
      if (cause) notifications.withdraw(cause);
    });
  }

  openTia(): void {
    this.modal.openTia();
  }

  follow(message: TiaTip): void {
    this.closeFor(voice => voice.follow(message));
  }

  showDetails(problem: TiaProblem): void {
    this.leaveBalloon();
    void problem.details();
  }

  onEscape(event: Event): void {
    if (!this.message()) return;
    event.stopPropagation();
    this.dismiss();
  }

  dismiss(): void {
    this.closeFor(voice => voice.dismiss());
  }

  quieten(talk: 'problems' | 'nothing'): void {
    this.leaveBalloon();
    this.away.dismiss();
    this.tips.quieten(talk);
  }

  /** What went on while the user was away is over with any answer: a problem says enough by itself. */
  private closeFor(answer: (voice: Voice) => void): void {
    const voice = this.voice();
    this.leaveBalloon();
    this.away.dismiss();
    if (voice) answer(voice);
  }

  /** The button that closes the balloon goes with it; the focus moves on to Tia. */
  private leaveBalloon(): void {
    this.mascotButton().nativeElement.focus({ preventScroll: true });
  }
}
