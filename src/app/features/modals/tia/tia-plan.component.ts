import { AlertBannerComponent } from 'src/app/shared/components/alert-banner/alert-banner.component';
import {
  ChangeDetectionStrategy,
  Component,
  computed,
  ElementRef,
  inject,
  input,
  linkedSignal,
  output,
} from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { TranslatePipe } from '@ngx-translate/core';
import { isMobile } from 'src/app/services/infrastructure/platform/api-client.service';
import { PillDirective } from 'src/app/shared/directives/pill.directive';
import { PlanChoice, PlanRow, TiaExisting, TiaPlan, TiaPlanService } from './tia-plan.service';
import { FormatFileSizePipe } from 'src/app/shared/pipes/format-file-size.pipe';
import { TiaAdviceService } from './tia-advice.service';
import { TiaAction, TiaResultsService } from './tia-results.service';

/** The card for a sentence: what Tia made of it, each part to correct, and the way on. */
@Component({
  selector: 'app-tia-plan',
  imports: [
    AlertBannerComponent,
    MatButtonModule,
    MatIconModule,
    TranslatePipe,
    PillDirective,
    FormatFileSizePipe,
  ],
  templateUrl: './tia-plan.component.html',
  styleUrl: './tia-plan.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class TiaPlanComponent {
  protected readonly plans = inject(TiaPlanService);
  protected readonly advice = inject(TiaAdviceService).advice;
  private readonly results = inject(TiaResultsService);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);

  /** What the sentence asks for, or the setup that does it already. */
  readonly plan = input<TiaPlan | null>(null);
  readonly existing = input<TiaExisting | null>(null);
  /** Leads out of the panel. */
  readonly leave = output<() => unknown>();
  /** Enter, from the search box, goes on; a phone's keyboard has no such key to name. */
  protected readonly showsEnter = !isMobile();

  /** The row whose other meanings are shown; another sentence closes it. */
  private readonly openRow = linkedSignal<string, string | null>({
    source: () => this.plans.query(),
    computation: () => null,
  });

  /** The setup that is there, as the search shows it: to open, and to run. */
  protected readonly found = computed(() => {
    const existing = this.existing();
    return existing && this.results.setupResult(existing.setup);
  });

  protected isOpen({ id, missing }: PlanRow): boolean {
    return !!missing || this.openRow() === id;
  }

  protected toggle({ id }: PlanRow): void {
    this.openRow.update(open => (open === id ? null : id));
  }

  protected choose({ id }: PlanRow, choice: PlanChoice): void {
    choice.choose();
    this.openRow.set(null);
    // The choices are gone, and the focus was on one of them.
    this.host.nativeElement.querySelector<HTMLElement>(`[data-row="${id}"]`)?.focus();
  }

  protected run(action: TiaAction): void {
    void action.run();
  }

  protected follow(plan: TiaPlan): void {
    if (plan.leaves) this.leave.emit(plan.open);
    else plan.open();
  }

  /** What Enter does in the search box: on with the plan, or to what is missing in it. */
  goOn(): void {
    const plan = this.plan();
    const open = this.found()?.open;
    if (plan?.starts) {
      // Nothing is started without a press of its button.
      this.host.nativeElement.querySelector<HTMLElement>('.start')?.focus();
    } else if (plan?.blocked) {
      this.host.nativeElement.querySelector<HTMLElement>('.choices.missing button')?.focus();
    } else if (plan) {
      this.follow(plan);
    } else if (open) {
      this.leave.emit(open);
    }
  }
}
