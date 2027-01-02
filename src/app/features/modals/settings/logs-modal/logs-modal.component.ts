import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  Injector,
  OnInit,
  afterNextRender,
  afterRenderEffect,
  computed,
  inject,
  signal,
  viewChild,
} from '@angular/core';
import { FormsModule } from '@angular/forms';
import { MAT_DIALOG_DATA, MatDialogRef } from '@angular/material/dialog';
import { MatIconModule } from '@angular/material/icon';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatInputModule } from '@angular/material/input';
import { MatButtonModule } from '@angular/material/button';
import { OpenAction, RemoteLogEntry } from '@app/types';
import { FormatDatePipe } from '@app/pipes';
import { LoggingService } from 'src/app/services/infrastructure/platform/logging.service';
import { DebugService } from 'src/app/services/infrastructure/system/debug.service';
import { BackendService } from 'src/app/services/infrastructure/system/backend.service';
import { FileSystemService } from 'src/app/services/operations/file-system.service';
import { BackendTranslationService } from 'src/app/services/i18n/backend-translation.service';
import { NotificationService } from 'src/app/services/ui/notification.service';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import { EscapeCloseDirective } from '../../../../shared/directives/escape-close.directive';
import { PillDirective } from '../../../../shared/directives/pill.directive';
import { LogEntryComponent } from './log-entry.component';

/** How many entries are on screen at first, and how many more each time someone nears the top. */
const PAGE_SIZE = 200;

@Component({
  selector: 'app-logs-modal',
  hostDirectives: [EscapeCloseDirective],
  imports: [
    MatIconModule,
    MatFormFieldModule,
    MatInputModule,
    FormsModule,
    MatButtonModule,
    TranslatePipe,
    FormatDatePipe,
    PillDirective,
    LogEntryComponent,
  ],
  templateUrl: './logs-modal.component.html',
  styleUrls: ['./logs-modal.component.scss', '../../../../styles/_shared-modal.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class LogsModalComponent implements OnInit {
  private readonly dialogRef = inject(MatDialogRef<LogsModalComponent>);
  public readonly data = inject(MAT_DIALOG_DATA) as {
    remoteName: string;
    jobid?: number;
    executeId?: string;
  };
  private readonly injector = inject(Injector);
  private readonly notifications = inject(NotificationService);
  private readonly loggingService = inject(LoggingService);
  private readonly backendTranslation = inject(BackendTranslationService);
  private readonly translate = inject(TranslateService);
  private readonly debugService = inject(DebugService);
  private readonly fileSystemService = inject(FileSystemService);
  private readonly backendService = inject(BackendService);

  readonly logs = signal<RemoteLogEntry[]>([]);
  readonly loading = signal(false);
  readonly errorsOnly = signal(false);
  readonly searchText = signal('');
  /** Shows only the entries of this job; null shows all of the remote's. */
  readonly jobid = signal(this.data.jobid ?? null);
  /** Holds rclone's own log file. A remote engine writes its log on its own computer. */
  readonly logsFolder = signal<{ path: string; action: OpenAction } | null>(null);

  /** Read only by a search, so that a log without one is not turned into text. */
  private readonly searchableLogs = computed(() =>
    this.logs().map(log => ({
      log,
      haystack: `${this.backendTranslation.translateBackendMessage(log.message)} ${
        log.context ? JSON.stringify(log.context) : ''
      }`.toLowerCase(),
    }))
  );

  /** The entries of the job and search; the error count is taken from these. */
  private readonly matchingLogs = computed(() => {
    const search = this.searchText().toLowerCase();
    const jobid = this.jobid();
    const found = search
      ? this.searchableLogs()
          .filter(({ haystack }) => haystack.includes(search))
          .map(({ log }) => log)
      : this.logs();
    return jobid === null ? found : found.filter(log => this.isOfJob(log, jobid));
  });

  /** rclone counts its jobs from 1 again after a restart: the run's own id tells them apart. */
  private isOfJob({ context }: RemoteLogEntry, jobid: number): boolean {
    const { executeId } = this.data;
    return (
      context?.['jobid'] === jobid &&
      (!executeId || !context['executeId'] || context['executeId'] === executeId)
    );
  }

  private readonly errors = computed(() => this.matchingLogs().filter(l => l.level === 'error'));
  readonly errorCount = computed(() => this.errors().length);

  private readonly shownLogs = computed(() =>
    this.errorsOnly() ? this.errors() : this.matchingLogs()
  );
  /** Opening a long log would take seconds if all of its entries were drawn at once. */
  private readonly limit = signal(PAGE_SIZE);

  /** A day is named where it starts, and not at all when everything is from today. */
  readonly rows = computed(() => {
    let day = new Date().toDateString();
    return this.shownLogs()
      .slice(-this.limit())
      .map(log => {
        const previous = day;
        day = new Date(log.timestamp).toDateString();
        return { log, newDay: day !== previous };
      });
  });

  private readonly scroller = viewChild.required<ElementRef<HTMLElement>>('logScroller');
  readonly atEnd = signal(true);

  constructor() {
    // A filter changes the height without a scroll event.
    afterRenderEffect(() => {
      this.rows();
      this.updateAtEnd();
    });
  }

  ngOnInit(): void {
    this.loadLogs();
    if (this.backendService.isLocalBackend()) void this.findLogsFolder();
  }

  private async findLogsFolder(): Promise<void> {
    try {
      const { logsDir: path } = await this.debugService.getDebugInfo();
      this.logsFolder.set({ path, action: this.fileSystemService.openAction(path) });
    } catch (error) {
      console.error('Failed to read the logs folder:', error);
    }
  }

  async openLogsFolder(path: string): Promise<void> {
    try {
      await this.fileSystemService.openInFiles(path);
    } catch {
      // openInFiles has already shown the error.
    }
  }

  async loadLogs(): Promise<void> {
    this.loading.set(true);
    try {
      const logs = await this.loggingService.getRemoteLogs(this.data.remoteName);
      // Someone reading further up stays there.
      const area = this.scroller().nativeElement;
      const atEnd = this.isAtEnd(area);
      this.logs.set(logs);
      if (atEnd) {
        afterNextRender(() => (area.scrollTop = area.scrollHeight), { injector: this.injector });
      }
    } catch {
      this.notifications.showError(this.translate.instant('modals.logs.fetchError'));
    } finally {
      this.loading.set(false);
    }
  }

  async clearLogs(): Promise<void> {
    const confirmed = await this.notifications.confirmModal(
      this.translate.instant('modals.logs.clearAll'),
      this.translate.instant('modals.logs.clearConfirm', { name: this.data.remoteName }),
      'common.clear',
      'common.cancel',
      { icon: 'trash', color: 'warn' }
    );
    if (!confirmed) return;
    try {
      await this.loggingService.clearRemoteLogs(this.data.remoteName);
      this.logs.set([]);
    } catch {
      this.notifications.showError(this.translate.instant('modals.logs.clearError'));
    }
  }

  scrollToBottom(): void {
    const area = this.scroller().nativeElement;
    area.scrollTo({ top: area.scrollHeight, behavior: 'smooth' });
  }

  onScroll(): void {
    this.updateAtEnd();
    const area = this.scroller().nativeElement;
    if (area.scrollTop > area.clientHeight || this.shownLogs().length <= this.limit()) return;
    // The older entries come in above: what someone is reading stays where it is.
    const fromEnd = area.scrollHeight - area.scrollTop;
    this.limit.update(limit => limit + PAGE_SIZE);
    afterNextRender(() => (area.scrollTop = area.scrollHeight - fromEnd), {
      injector: this.injector,
    });
  }

  updateAtEnd(): void {
    this.atEnd.set(this.isAtEnd(this.scroller().nativeElement));
  }

  private isAtEnd(area: HTMLElement): boolean {
    return area.scrollHeight - area.scrollTop - area.clientHeight < 40;
  }

  close(): void {
    this.dialogRef.close();
  }
}
