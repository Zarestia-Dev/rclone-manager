import * as pathUtils from 'src/app/shared/utils/path.utils';
import { Component, inject, ChangeDetectionStrategy, computed } from '@angular/core';
import { MatDialogRef, MAT_DIALOG_DATA } from '@angular/material/dialog';
import { MatIconModule } from '@angular/material/icon';
import { MatButtonModule } from '@angular/material/button';
import { MatCardModule } from '@angular/material/card';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import {
  JobInfo,
  JobMonitorConfig,
  OPERATION_METADATA,
  PathDisplayConfig,
  TransferActivityPanelConfig,
  NON_JOB_OPS,
  getStarterOrigin,
  Starter,
  canRetryJob,
} from '@app/types';
import { jobReportOf } from 'src/app/shared/utils/job-report.util';
import { normalizeJobStats } from 'src/app/shared/utils/job-query.util';
import { FormatTimePipe, FormatDatePipe } from '@app/pipes';
import { BackendTranslationService } from 'src/app/services/i18n/backend-translation.service';
import { MonitorKpi, STATUS_PILLS } from 'src/app/shared/utils/job-monitor.util';
import { KpiStripComponent } from '../../../shared/components/kpi-strip/kpi-strip.component';
import { AlertBannerComponent } from '../../../shared/components/alert-banner/alert-banner.component';
import { CopyToClipboardDirective } from '../../../shared/directives/copy-to-clipboard.directive';
import { JobMonitorComponent } from '../../../shared/detail-shared/job-monitor/job-monitor.component';
import { PathDisplayComponent } from '../../../shared/detail-shared/path-display/path-display.component';
import { JobManagementService } from 'src/app/services/operations/job-management.service';
import { FileSystemService } from 'src/app/services/operations/file-system.service';
import { ModalService } from 'src/app/services/ui/modal.service';
import { EscapeCloseDirective } from '../../../shared/directives/escape-close.directive';

import { PillDirective } from '../../../shared/directives/pill.directive';
/** The row that names what started a job; none for work nothing started. */
function describeStarter(starter: Starter | undefined): { label: string; name: string } | null {
  switch (starter?.kind) {
    case 'profile':
      return { label: 'modals.jobDetail.fields.profile', name: starter.name };
    case 'quick_run':
      return { label: 'modals.jobDetail.fields.quickRun', name: starter.name };
    case 'workflow':
      return { label: 'modals.jobDetail.fields.workflow', name: starter.workflowName };
    case undefined:
      return null;
  }
}

@Component({
  selector: 'app-job-detail-modal',
  imports: [
    MatIconModule,
    MatButtonModule,
    TranslatePipe,
    KpiStripComponent,
    MatCardModule,
    FormatTimePipe,
    FormatDatePipe,
    JobMonitorComponent,
    PathDisplayComponent,
    AlertBannerComponent,
    CopyToClipboardDirective,
    PillDirective,
  ],
  providers: [FormatTimePipe],
  hostDirectives: [EscapeCloseDirective],
  templateUrl: './job-detail-modal.component.html',
  styleUrls: ['./job-detail-modal.component.scss', '../../../styles/_shared-modal.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class JobDetailModalComponent {
  private readonly dialogRef = inject(MatDialogRef<JobDetailModalComponent>);
  readonly initialData: Partial<JobInfo> & { jobid: number } = inject(MAT_DIALOG_DATA);
  private readonly jobService = inject(JobManagementService);
  private readonly fileSystemService = inject(FileSystemService);
  private readonly translate = inject(TranslateService);
  private readonly formatTime = inject(FormatTimePipe);
  private readonly backendTranslation = inject(BackendTranslationService);
  private readonly modalService = inject(ModalService);

  readonly jobData = computed<JobInfo>(() => {
    return (
      this.jobService.getJob(
        this.initialData.execute_id ?? '',
        this.initialData.jobid,
        this.initialData.backend_name
      ) ??
      ({
        jobid: this.initialData.jobid,
        execute_id: this.initialData.execute_id ?? '',
        job_type: this.initialData.job_type ?? 'sync',
        source: this.initialData.source ?? [],
        destination: this.initialData.destination ?? '',
        start_time: this.initialData.start_time ?? new Date().toISOString(),
        status: this.initialData.status ?? 'Running',
        remote_name: this.initialData.remote_name ?? '',
        group: this.initialData.group ?? '',
        backend_name: this.initialData.backend_name ?? 'Local',
        stats: normalizeJobStats(this.initialData.stats),
      } as JobInfo)
    );
  });

  readonly pathDisplayConfig = computed<PathDisplayConfig>(() => {
    const job = this.jobData();
    const isMountOp = job.job_type === 'mount';
    return {
      source: job.source,
      destination: job.destination,
      sourceLabel: isMountOp
        ? this.translate.instant('modals.jobDetail.fields.remoteSource')
        : undefined,
      destinationLabel: isMountOp
        ? this.translate.instant('modals.jobDetail.fields.mountPoint')
        : undefined,
      canOpenSource: true,
      canOpenDestination: true,
    };
  });

  /** The job's stats with its file rows, which the job list leaves out of a finished job. */
  private readonly stats = this.jobService.detailedStats(this.jobData);

  readonly transferActivityConfig = computed<TransferActivityPanelConfig>(() => {
    const job = this.jobData();
    const stats = this.stats();

    return {
      activeTransfers: stats?.transferring ?? [],
      activeChecks: stats?.checking ?? [],
      completedTransfers: stats?.completed ?? [],
      remoteName: pathUtils.formatPathDisplay(job.source) || job.backend_name || 'Rclone',
      showHistory: true,
      jobType: job.job_type,
      report: jobReportOf(job),
    };
  });

  readonly jobStatus = computed(() => this.jobData().status.toLowerCase());
  readonly canRetry = computed(() => canRetryJob(this.jobData()));
  readonly tone = computed(() => OPERATION_METADATA[this.jobData().job_type]?.tone ?? null);
  readonly statusPill = computed(() => STATUS_PILLS[this.jobData().status]);
  readonly showStatistics = computed(
    () => !(NON_JOB_OPS as readonly string[]).includes(this.jobData().job_type)
  );

  /** What went wrong, for the operations that have no monitor to show it. */
  readonly lastError = computed(() => {
    if (this.showStatistics()) return null;
    const error = this.jobData().stats?.lastError || this.jobData().error;
    return error ? this.backendTranslation.translateBackendMessage(error) || null : null;
  });
  readonly durationSeconds = computed(() => {
    const job = this.jobData();
    if (job.start_time && job.end_time) {
      const start = Date.parse(job.start_time);
      const end = Date.parse(job.end_time);
      if (!isNaN(start) && !isNaN(end) && end >= start) return (end - start) / 1000;
    }
    return job.stats?.transferTime ?? job.stats?.elapsedTime ?? 0;
  });

  readonly jobMonitorConfig = computed<JobMonitorConfig>(() => {
    const job = this.jobData();
    const operation = OPERATION_METADATA[job.job_type];
    const seconds = this.durationSeconds();
    return {
      jobType: job.job_type,
      title: operation?.typeLabel
        ? this.translate.instant(operation.typeLabel)
        : job.job_type.charAt(0).toUpperCase() + job.job_type.slice(1),
      icon: operation?.icon ?? 'jobs',
      jobId: job.jobid,
      status: job.status,
      running: this.jobStatus() === 'running',
      dryRun: job.dry_run,
      error: job.stats?.lastError || job.error || undefined,
      startTime: job.start_time,
      endTime: job.end_time ?? undefined,
      duration: seconds > 0 ? this.formatTime.transform(seconds) : undefined,
      stats: job.stats,
      activity: this.transferActivityConfig(),
    };
  });

  /** What the run did besides moving files; the monitor above has the rest. */
  readonly counters = computed<MonitorKpi[]>(() => {
    const stats = this.jobData().stats;
    const count = (key: string, value: number, bytes = 0): MonitorKpi => ({
      key,
      labelKey: `modals.jobDetail.fields.${key}`,
      format: 'count',
      value,
      subs: bytes > 0 ? [{ value: bytes, format: 'bytes' }] : [],
    });
    return [
      count('listed', stats.listed),
      count('deleted', stats.deletes + stats.deletedDirs),
      count('renamed', stats.renames),
      count('updatedDirs', stats.updatedDirs ?? 0),
      count('serverSideCopies', stats.serverSideCopies, stats.serverSideCopyBytes),
      count('serverSideMoves', stats.serverSideMoves, stats.serverSideMoveBytes),
    ];
  });

  readonly identifiers = computed(() => {
    const job = this.jobData();
    return {
      executeId: job.execute_id || null,
      group: job.group ?? null,
      backend: job.backend_name ?? 'Local',
      origin: getStarterOrigin(job) ?? job.origin ?? null,
      starter: describeStarter(job.starter),
      // A Quick Run a workflow node ran is started by both: the workflow gets its own row.
      viaWorkflow:
        job.starter?.kind === 'quick_run' ? (job.starter.workflow?.workflowName ?? null) : null,
    };
  });

  close(): void {
    this.dialogRef.close();
  }

  async onResetStats(): Promise<void> {
    const group = this.jobData().group;
    if (!group) return;
    try {
      await this.jobService.resetGroupStats(group);
    } catch (error) {
      console.error('Failed to reset job stats:', error);
    }
  }

  onViewLogs(): void {
    const { remote_name, jobid, execute_id } = this.jobData();
    // A job started in the file browser names its remote as `drive:`; the log says `drive`.
    this.modalService.openLogs(pathUtils.normalizeRemoteName(remote_name), jobid, execute_id);
  }

  /** Runs the job again; the new run shows in the job lists, so this one closes. */
  async onRetry(): Promise<void> {
    try {
      await this.jobService.retryJob(this.jobData().jobid);
      this.close();
    } catch (error) {
      console.error('Failed to retry job:', error);
    }
  }

  async onDeleteJob(): Promise<void> {
    try {
      await this.jobService.deleteJob(this.jobData().jobid);
      this.close();
    } catch (error) {
      console.error('Failed to delete job:', error);
    }
  }

  async onOpenPath(path: string): Promise<void> {
    await this.fileSystemService.openInFiles(path);
  }
}
