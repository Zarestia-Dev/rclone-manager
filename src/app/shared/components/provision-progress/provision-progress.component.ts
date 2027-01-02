import { Component, input, computed, ChangeDetectionStrategy } from '@angular/core';
import { MatIconModule } from '@angular/material/icon';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { TranslatePipe } from '@ngx-translate/core';
import { FormatFileSizePipe, FormatNumberPipe } from '@app/pipes';
import { ProvisionProgressPayload } from '@app/types';
import { percent } from 'src/app/shared/utils/job-monitor.util';

@Component({
  selector: 'app-provision-progress',
  imports: [
    FormatNumberPipe,
    MatIconModule,
    MatProgressBarModule,
    TranslatePipe,
    FormatFileSizePipe,
  ],
  templateUrl: './provision-progress.component.html',
  styleUrls: ['./provision-progress.component.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ProvisionProgressComponent {
  readonly progress = input<ProvisionProgressPayload | null>(null);

  readonly percentage = computed(() => {
    const prog = this.progress();
    return prog?.totalBytes ? percent(prog.downloadedBytes, prog.totalBytes) : null;
  });
}
