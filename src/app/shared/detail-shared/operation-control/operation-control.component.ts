import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  inject,
  input,
  output,
  signal,
} from '@angular/core';
import { CdkMenuModule } from '@angular/cdk/menu';
import { MatButtonModule } from '@angular/material/button';
import { MatCardModule } from '@angular/material/card';
import { MatIconModule } from '@angular/material/icon';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { MatSlideToggleModule } from '@angular/material/slide-toggle';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import {
  DEFAULT_PROFILE_NAME,
  JobReportKey,
  LocalDiskUsage,
  OPERATION_ICONS,
  OperationControlConfig,
  PrimaryActionType,
  SYNC_TYPES,
} from '@app/types';
import { FormatFileSizePipe } from '@app/pipes';
import { SystemInfoService } from 'src/app/services/infrastructure/system/system-info.service';
import { SettingRowComponent } from '../../components/setting-row/setting-row.component';
import { PersistentMenuCheckboxDirective } from '../../directives/persistent-menu-item.directive';
import { percent } from '../../utils/job-monitor.util';
import { FILE_REPORT_OPERATIONS, JOB_REPORT_KEYS } from '../../utils/job-report.util';
import { PathDisplayComponent } from '../path-display/path-display.component';

/** One profile or Quick Run: what it works on, how the next run behaves, and its start button. */
@Component({
  selector: 'app-operation-control',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    CdkMenuModule,
    MatButtonModule,
    MatCardModule,
    MatIconModule,
    MatProgressBarModule,
    MatSlideToggleModule,
    PathDisplayComponent,
    PersistentMenuCheckboxDirective,
    SettingRowComponent,
    TranslatePipe,
    FormatFileSizePipe,
  ],
  templateUrl: './operation-control.component.html',
  styleUrl: './operation-control.component.scss',
})
export class OperationControlComponent {
  readonly config = input.required<OperationControlConfig>();
  readonly dryRun = input(false);
  readonly resync = input(false);
  /** The reports the profile or Quick Run asks for. */
  readonly reports = input<readonly JobReportKey[]>([]);
  readonly startJob = output<PrimaryActionType>();
  readonly stopJob = output<PrimaryActionType>();
  readonly openPath = output<string>();
  readonly configure = output<void>();
  readonly toggleDryRun = output<void>();
  readonly toggleResync = output<void>();
  readonly reportsChange = output<JobReportKey[]>();

  private readonly systemInfo = inject(SystemInfoService);
  private readonly translate = inject(TranslateService);

  protected readonly reportKeys = JOB_REPORT_KEYS;
  /** What is ticked in the open menu. */
  protected readonly picked = signal<readonly JobReportKey[]>([]);
  protected readonly name = computed(() => this.config().profileName || DEFAULT_PROFILE_NAME);
  protected readonly operationIcon = computed(
    () => OPERATION_ICONS[this.config().operationType] ?? 'refresh'
  );
  protected readonly hasRunOptions = computed(() =>
    (SYNC_TYPES as string[]).includes(this.config().operationType)
  );
  protected readonly canReport = computed(() =>
    FILE_REPORT_OPERATIONS.has(this.config().operationType)
  );
  protected readonly reportSummary = computed(() => {
    this.translate.currentLang();
    return this.reports()
      .map(key => this.translate.instant('shared.transferActivity.report.tabs.' + key))
      .join(', ');
  });
  /** The options are read when a run starts, so they cannot change during one. */
  protected readonly locked = computed(() => this.config().isActive || this.config().isLoading);

  protected readonly diskUsage = signal<LocalDiskUsage | null>(null);
  protected readonly diskUsagePercentage = computed(() => {
    const usage = this.diskUsage();
    return usage ? percent(usage.used, usage.total) : 0;
  });
  private readonly mountPoint = computed(() => {
    const { operationType, isActive, pathConfig } = this.config();
    return operationType === 'mount' && isActive && pathConfig.canOpenDestination
      ? pathConfig.destination
      : undefined;
  });

  constructor() {
    effect(onCleanup => {
      const mountPoint = this.mountPoint();
      this.diskUsage.set(null);
      if (!mountPoint) return;
      let current = true;
      onCleanup(() => (current = false));
      this.systemInfo.getLocalDiskUsage(mountPoint).then(
        usage => current && this.diskUsage.set(usage),
        // Not every mount reports its size; the line is left out then.
        () => undefined
      );
    });
  }

  protected togglePicked(key: JobReportKey): void {
    this.picked.update(picked =>
      picked.includes(key) ? picked.filter(other => other !== key) : [...picked, key]
    );
  }

  /** Saves once, when the menu closes, not for every report ticked in it. */
  protected saveReports(): void {
    const inOrder = (keys: readonly JobReportKey[]): JobReportKey[] =>
      JOB_REPORT_KEYS.filter(key => keys.includes(key));
    const reports = inOrder(this.picked());
    if (reports.join() !== inOrder(this.reports()).join()) this.reportsChange.emit(reports);
  }
}
