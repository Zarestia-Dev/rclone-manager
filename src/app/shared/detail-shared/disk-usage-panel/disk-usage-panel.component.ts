import { Component, input, output, computed, inject, ChangeDetectionStrategy } from '@angular/core';
import { NgClass, NgStyle } from '@angular/common';
import { TranslatePipe } from '@ngx-translate/core';
import { MatCardModule } from '@angular/material/card';
import { MatIconModule } from '@angular/material/icon';
import { MatButtonModule } from '@angular/material/button';
import { DiskUsage, DiskUsageSeverity, PillTone } from '@app/types';
import { FormatFileSizePipe } from '@app/pipes';
import { BackendTranslationService } from 'src/app/services/i18n/backend-translation.service';

import { PillDirective } from '../../directives/pill.directive';
import { percent } from 'src/app/shared/utils/job-monitor.util';

@Component({
  selector: 'app-disk-usage-panel',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    NgClass,
    NgStyle,
    MatCardModule,
    MatIconModule,
    MatButtonModule,
    FormatFileSizePipe,
    TranslatePipe,
    PillDirective,
  ],
  styleUrls: ['./disk-usage-panel.component.scss'],
  templateUrl: './disk-usage-panel.component.html',
})
export class DiskUsagePanelComponent {
  private readonly backendTranslation = inject(BackendTranslationService);

  protected readonly usageTone: Readonly<Record<DiskUsageSeverity, PillTone>> = {
    healthy: 'primary',
    warning: 'yellow',
    high: 'orange',
    critical: 'warn',
  };

  readonly config = input.required<DiskUsage>();
  /** The remote to sign in to again, when that is what the error asks for. */
  readonly signInRemote = input<string | null>(null);
  readonly retry = output<void>();
  readonly signIn = output<string>();

  readonly usagePercentage = computed(() => {
    const { used = 0, total = 0 } = this.config();
    return percent(used, total);
  });
  readonly usagePercentageLabel = computed(() => `${Math.round(this.usagePercentage())}%`);
  readonly usageSeverity = computed<DiskUsageSeverity>(() => {
    const pct = this.usagePercentage();
    if (pct >= 90) return 'critical';
    if (pct >= 80) return 'high';
    if (pct >= 60) return 'warning';
    return 'healthy';
  });
  readonly formattedErrorMessage = computed(() => {
    const msg = this.config().errorMessage;
    return msg ? this.backendTranslation.translateBackendMessage(msg) : '';
  });
}
