import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { MatIconModule } from '@angular/material/icon';
import { MatSlideToggleModule } from '@angular/material/slide-toggle';
import { TranslatePipe } from '@ngx-translate/core';
import { getOperationDef } from '@app/types';
import { WizardState } from '../wizard.state';

/** Which jobs the workflow runs, in which order, and what happens when one of them fails. */
@Component({
  selector: 'app-wizard-chain-section',
  imports: [MatIconModule, MatSlideToggleModule, TranslatePipe],
  templateUrl: './chain-section.component.html',
  styleUrls: ['./chain-section.component.scss', '../wizard-shared.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class WizardChainSectionComponent {
  protected readonly state = inject(WizardState);
  protected readonly definitionOf = getOperationDef;
}
