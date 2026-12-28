import { ChangeDetectionStrategy, Component, computed, inject, input, model } from '@angular/core';
import { TranslatePipe } from '@ngx-translate/core';
import { MatExpansionModule } from '@angular/material/expansion';
import { MatIconModule } from '@angular/material/icon';

import { availableOverviewOrigins, matchesOriginFilter, PANEL_TONE } from '@app/types';
import { AutomationCardComponent } from '../../detail-shared/automation-card/automation-card.component';
import { AutomationService } from '../../../services/operations/automation.service';
import { NavigationDispatcherService } from '../../../services/ui/navigation-dispatcher.service';
import { OriginFilterService } from '../../../services/ui/state/origin-filter.service';
import { OriginFilterBarComponent } from '../origin-filter-bar/origin-filter-bar.component';

import { PillDirective } from '../../directives/pill.directive';
@Component({
  selector: 'app-automations-overview-panel',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    MatExpansionModule,
    MatIconModule,
    TranslatePipe,
    AutomationCardComponent,
    OriginFilterBarComponent,
    PillDirective,
  ],
  templateUrl: './automations-overview-panel.component.html',
  styleUrl: '../../../styles/_overview-card-panel.scss',
})
export class AutomationsOverviewPanelComponent {
  /** The colour role of the panel's icon and count pill. */
  protected readonly tone = PANEL_TONE.automations;
  readonly expanded = model<boolean>(false);

  readonly showFilterChips = input<boolean>(false);

  private readonly automationService = inject(AutomationService);
  protected readonly navigationDispatcher = inject(NavigationDispatcherService);

  protected readonly originFilters = inject(OriginFilterService);

  readonly availableOrigins = computed(() =>
    availableOverviewOrigins(
      this.automationService.automations().map(automation => ({
        origin: automation.args?.source,
      }))
    )
  );

  /** Chips off (the app overview): everything shows, whatever the panel was left on elsewhere. */
  readonly selectedOriginFilter = computed(() =>
    this.showFilterChips() ? this.originFilters.get('automations', this.availableOrigins()) : 'all'
  );

  readonly allAutomations = computed(() => {
    const filter = this.selectedOriginFilter();
    return this.automationService
      .automations()
      .filter(automation => matchesOriginFilter({ origin: automation.args?.source }, filter));
  });

  /** Every automation, whatever the chip: the header counts what is set up, not what the chip shows. */
  readonly totalCount = computed(() => this.automationService.automations().length);
  /** What is turned on: it runs now or will by itself, also one that waits for the next app start. */
  readonly activeCount = computed(
    () =>
      this.automationService
        .automations()
        .filter(({ status }) => status !== 'disabled' && status !== 'stopping').length
  );

  /** Items the origin chip hides. */
  readonly hiddenCount = computed(() => this.totalCount() - this.allAutomations().length);
}
