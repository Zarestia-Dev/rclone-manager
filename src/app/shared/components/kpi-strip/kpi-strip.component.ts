import { NgTemplateOutlet } from '@angular/common';
import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { TranslatePipe } from '@ngx-translate/core';
import { FormatFileSizePipe, FormatNumberPipe, FormatTimePipe } from '@app/pipes';
import { MonitorKpi, sparkline } from '../../utils/job-monitor.util';

const SPARK_WIDTH = 240;
const SPARK_HEIGHT = 34;

/** The row of figures under a card's header. */
@Component({
  selector: 'app-kpi-strip',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    FormatFileSizePipe,
    FormatNumberPipe,
    FormatTimePipe,
    MatProgressBarModule,
    NgTemplateOutlet,
    TranslatePipe,
  ],
  templateUrl: './kpi-strip.component.html',
  styleUrl: './kpi-strip.component.scss',
})
export class KpiStripComponent {
  readonly kpis = input.required<readonly MonitorKpi[]>();
  /** The samples a figure with a `sparkline` draws, oldest first. */
  readonly speedHistory = input<readonly number[]>([]);

  protected readonly spark = computed(() =>
    sparkline(this.speedHistory(), SPARK_WIDTH, SPARK_HEIGHT)
  );
  protected readonly sparkWidth = SPARK_WIDTH;
  protected readonly sparkHeight = SPARK_HEIGHT;
}
