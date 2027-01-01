import { NgTemplateOutlet } from '@angular/common';
import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { MatIconModule } from '@angular/material/icon';
import { MatSlideToggleModule } from '@angular/material/slide-toggle';
import { FormsModule } from '@angular/forms';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import { AlertBannerComponent } from 'src/app/shared/components/alert-banner/alert-banner.component';
import { CronInputComponent } from 'src/app/shared/remote-config/cron-input/cron-input.component';
import { NumberInputComponent } from 'src/app/shared/components/number-input/number-input.component';
import { SettingRowComponent } from 'src/app/shared/components/setting-row/setting-row.component';
import { WizardSetupRowComponent } from '../setup-row/setup-row.component';
import { WizardState } from '../wizard.state';

@Component({
  selector: 'app-wizard-when-section',
  imports: [
    NgTemplateOutlet,
    MatIconModule,
    MatSlideToggleModule,
    FormsModule,
    TranslatePipe,
    AlertBannerComponent,
    CronInputComponent,
    NumberInputComponent,
    SettingRowComponent,
    WizardSetupRowComponent,
  ],
  templateUrl: './when-section.component.html',
  styleUrls: ['./when-section.component.scss', '../wizard-shared.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class WizardWhenSectionComponent {
  protected readonly state = inject(WizardState);
  private readonly translate = inject(TranslateService);

  protected readonly summary = computed(() =>
    this.state
      .scheduleLines()
      .filter(({ key }) => key !== 'appOpen')
      .map(({ key, when }) =>
        this.translate.instant(`modals.wizard.review.schedule.${key}`, { when })
      )
      .join(' ')
  );
}
