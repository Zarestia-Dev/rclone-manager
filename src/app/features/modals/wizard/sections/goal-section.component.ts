import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { MatCheckboxModule } from '@angular/material/checkbox';
import { TranslatePipe } from '@ngx-translate/core';
import { PillDirective } from 'src/app/shared/directives/pill.directive';
import { goalTone } from 'src/app/shared/utils/wizard.util';
import { WizardState } from '../wizard.state';
import { IconService } from 'src/app/services/ui/icon.service';

@Component({
  selector: 'app-wizard-goal-section',
  imports: [MatButtonModule, MatIconModule, MatCheckboxModule, TranslatePipe, PillDirective],
  templateUrl: './goal-section.component.html',
  styleUrls: ['./goal-section.component.scss', '../wizard-shared.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class WizardGoalSectionComponent {
  protected readonly state = inject(WizardState);
  protected readonly iconService = inject(IconService);

  /** The cards: each goal with the colour and the words it has on this device and cloud. */
  protected readonly cards = computed(() => {
    const phone = !!this.state.env()?.isAndroid;
    const app = this.state.appBrand();
    return this.state.shownGoals().map(goal => {
      const key = `modals.wizard.goals.${goal.id}`;
      const access = goal.id === 'access';
      const checks = goal.id === 'explore' && !this.state.offersBrowsing();
      return {
        goal,
        tone: goalTone(goal),
        title:
          access && phone ? `${key}.titlePhone` : checks ? `${key}.titleCheck` : `${key}.title`,
        description:
          access && phone
            ? `${key}.descriptionPhone`
            : access && app
              ? `${key}.descriptionApp`
              : checks
                ? `${key}.descriptionCheck`
                : `${key}.description`,
        params: { app },
      };
    });
  });
}
