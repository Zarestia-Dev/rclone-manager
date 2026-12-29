import { CdkMenuModule } from '@angular/cdk/menu';
import { DOCUMENT } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  input,
  linkedSignal,
  resource,
  signal,
} from '@angular/core';
import { takeUntilDestroyed, toObservable } from '@angular/core/rxjs-interop';
import { FormsModule } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MatCardModule } from '@angular/material/card';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatSelectModule } from '@angular/material/select';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import { EMPTY, exhaustMap, filter, switchMap, timer } from 'rxjs';
import { FormatEtaPipe, FormatFileSizePipe } from '@app/pipes';
import { HasStarter, JOB_STATUS, PillTone, profileOf, quickRunIdOf } from '@app/types';
import { BackendTranslationService } from 'src/app/services/i18n/backend-translation.service';
import { translateRcloneOption } from 'src/app/services/i18n/rclone-option-translation';
import { RcloneStatusService } from 'src/app/services/infrastructure/maintenance/rclone-status.service';
import { FileSystemService } from 'src/app/services/operations/file-system.service';
import { MountManagementService } from 'src/app/services/operations/mount-management.service';
import { ServeManagementService } from 'src/app/services/operations/serve-management.service';
import { VfsQueueItem, VfsService, VfsStats } from 'src/app/services/operations/vfs.service';
import { FlagConfigService } from 'src/app/services/remote/flag-config.service';
import { RcloneValueMapperService } from 'src/app/services/remote/rclone-value-mapper.service';
import { NotificationService } from 'src/app/services/ui/notification.service';
import { AlertBannerComponent } from '../../components/alert-banner/alert-banner.component';
import { KpiStripComponent } from '../../components/kpi-strip/kpi-strip.component';
import { SearchContainerComponent } from '../../components/search-container/search-container.component';
import { SettingRowComponent } from '../../components/setting-row/setting-row.component';
import { StripTab, TabStripComponent } from '../../components/tab-strip/tab-strip.component';
import { PillDirective } from '../../directives/pill.directive';
import { ActivityProgressComponent } from '../transfer-activity-panel/activity-progress.component';
import { splitPath } from '../transfer-activity-panel/activity.utils';
import { MonitorKpi, percent } from '../../utils/job-monitor.util';
import {
  bytesLeft,
  HOLD_EXPIRY,
  isIndexedVfs,
  queueRows,
  QueueState,
  UPLOAD_NOW_EXPIRY,
  vfsNames,
} from '../../utils/vfs.util';

const POLL_MS = 3000;

type VfsTab = 'uploads' | 'cache' | 'settings';

interface VfsSnapshot {
  name: string;
  stats: VfsStats;
  queue: VfsQueueItem[];
}

interface VfsSetting {
  key: string;
  title: string;
  value: string;
  changed: boolean;
}

/** What the VFSes behind a remote's mounts and serves hold: waiting uploads, cache, settings. */
@Component({
  selector: 'app-vfs-control-panel',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    ActivityProgressComponent,
    KpiStripComponent,
    SearchContainerComponent,
    SettingRowComponent,
    AlertBannerComponent,
    CdkMenuModule,
    FormatEtaPipe,
    FormatFileSizePipe,
    FormsModule,
    MatButtonModule,
    MatCardModule,
    MatFormFieldModule,
    MatIconModule,
    MatInputModule,
    MatSelectModule,
    PillDirective,
    TabStripComponent,
    TranslatePipe,
  ],
  templateUrl: './vfs-control-panel.component.html',
  styleUrl: './vfs-control-panel.component.scss',
})
export class VfsControlPanelComponent {
  readonly remoteName = input.required<string>();
  /** Only the VFSes of these are shown: a mount's cache has no place under a serve. */
  readonly operation = input.required<'mount' | 'serve'>();
  readonly profile = input.required<string>();
  /** Set for a Quick Run, which has no profile. */
  readonly quickRunId = input<string>();

  private readonly vfs = inject(VfsService);
  private readonly mounts = inject(MountManagementService);
  private readonly serves = inject(ServeManagementService);
  private readonly status = inject(RcloneStatusService);
  private readonly flags = inject(FlagConfigService);
  private readonly mapper = inject(RcloneValueMapperService);
  private readonly fileSystem = inject(FileSystemService);
  private readonly notifications = inject(NotificationService);
  private readonly backendTranslation = inject(BackendTranslationService);
  private readonly translate = inject(TranslateService);
  private readonly document = inject(DOCUMENT);

  private readonly paths = computed(
    () =>
      this.operation() === 'mount'
        ? (this.mounts.mountsByRemote()[this.remoteName()] ?? [])
            .filter(mount => this.isShown(mount))
            .map(mount => mount.fs)
        : (this.serves.servesByRemote()[this.remoteName()] ?? [])
            .filter(serve => this.isShown(serve))
            .map(serve => serve.params.fs),
    { equal: (a, b) => a.join('\n') === b.join('\n') }
  );
  protected readonly listed = resource({
    params: () => (this.paths().length > 0 ? this.paths() : undefined),
    loader: async ({ params }) => vfsNames(params, (await this.vfs.listVfs()).vfses),
  });
  protected readonly names = computed(() => (this.listed.hasValue() ? this.listed.value() : []));
  /** The VFS on show; it stays picked while others come and go. */
  protected readonly selected = linkedSignal<string[], string | undefined>({
    source: this.names,
    computation: (names, previous) =>
      previous?.value && names.includes(previous.value) ? previous.value : names[0],
  });
  protected readonly indexed = computed(() => isIndexedVfs(this.selected() ?? ''));

  private readonly loaded = signal<VfsSnapshot | null>(null);
  protected readonly snapshot = computed(() => {
    const loaded = this.loaded();
    return loaded?.name === this.selected() ? loaded : null;
  });
  protected readonly loadError = linkedSignal({
    source: this.selected,
    computation: (): string => '',
  });
  private loadId = 0;

  private readonly queue = computed(() => {
    const snapshot = this.snapshot();
    return snapshot
      ? queueRows(snapshot.queue, this.status.jobStats().transferring ?? [], snapshot.stats.fs)
      : [];
  });
  protected readonly rows = computed(() =>
    this.queue().map(row => ({
      ...row,
      ...splitPath(row.name),
      progress: row.transfer && {
        ...row.transfer,
        status: JOB_STATUS.Running,
        isPreparing: false,
      },
    }))
  );
  protected readonly waiting = computed(() => this.queue().filter(row => !row.uploading));

  protected readonly kpis = computed<MonitorKpi[]>(() => {
    const cache = this.snapshot()?.stats.diskCache;
    if (!cache) return [];
    const limit = Number(this.snapshot()?.stats.opt['CacheMaxSize']);
    const speed = this.queue().reduce((sum, row) => sum + (row.transfer?.speed ?? 0), 0);
    return [
      {
        key: 'cache',
        labelKey: 'shared.vfsControl.tabs.cache',
        format: 'bytes',
        value: cache.bytesUsed,
        // Without a limit rclone reports -1.
        ...(limit > 0 && {
          progress: percent(cache.bytesUsed, limit),
          subs: [{ key: 'shared.vfsControl.cache.limit', value: limit, format: 'bytes' as const }],
        }),
      },
      {
        key: 'files',
        labelKey: 'shared.vfsControl.cache.files',
        format: 'count',
        value: cache.files,
      },
      {
        key: 'left',
        labelKey: 'shared.vfsControl.queue.toUpload',
        format: 'bytes',
        value: bytesLeft(this.queue()),
        subs: speed > 0 ? [{ value: speed, format: 'rate' }] : [],
      },
      {
        key: 'errors',
        labelKey: 'shared.monitor.kpi.errors',
        format: 'count',
        value: cache.erroredFiles,
        tone: cache.erroredFiles > 0 ? 'warn' : undefined,
      },
    ];
  });

  protected readonly tab = signal<VfsTab>('uploads');
  protected readonly tabs = computed<StripTab<VfsTab>[]>(() => [
    { id: 'uploads', labelKey: 'shared.vfsControl.tabs.uploads', count: this.rows().length },
    { id: 'cache', labelKey: 'shared.vfsControl.tabs.cache' },
    { id: 'settings', labelKey: 'shared.vfsControl.tabs.settings' },
  ]);

  protected readonly stateTones: Readonly<Record<QueueState, PillTone>> = {
    uploading: 'primary',
    due: 'dim',
    scheduled: 'dim',
    retrying: 'orange',
    held: 'yellow',
  };
  protected readonly delays = [
    { labelKey: 'shared.vfsControl.queue.delay.tenMinutes', expiry: 600 },
    { labelKey: 'shared.vfsControl.queue.delay.oneHour', expiry: 3600 },
    { labelKey: 'shared.vfsControl.queue.delay.hold', expiry: HOLD_EXPIRY },
  ];
  protected readonly uploadNowExpiry = UPLOAD_NOW_EXPIRY;

  protected readonly folders = computed(() => {
    const cache = this.snapshot()?.stats.diskCache;
    if (!cache) return [];
    return [
      { labelKey: 'shared.vfsControl.cache.location', path: cache.path },
      { labelKey: 'shared.vfsControl.cache.metaLocation', path: cache.pathMeta },
    ].map(folder => ({ ...folder, ...this.fileSystem.openAction(folder.path) }));
  });
  private readonly options = resource({
    loader: async () => (await this.flags.loadConfigFields(['vfs'])).vfs ?? [],
  });
  protected readonly settingsSearch = signal('');
  protected readonly searchVisible = signal(false);
  private readonly settings = computed<VfsSetting[]>(() => {
    this.translate.currentLang();
    const fields = new Map(
      (this.options.hasValue() ? this.options.value() : []).map(field => [field.FieldName, field])
    );
    return Object.entries(this.snapshot()?.stats.opt ?? {}).map(([key, value]) => {
      const field = fields.get(key);
      const choice = typeof value === 'number' ? field?.Examples?.[value]?.Value : undefined;
      return {
        key,
        title: translateRcloneOption(field?.Name ?? key, 'title', key, id =>
          this.translate.instant(id)
        ),
        value:
          typeof value === 'boolean'
            ? this.translate.instant(value ? 'common.yes' : 'common.no')
            : (choice ?? (this.mapper.machineToHuman(value, field?.Type ?? '') || '-')),
        // rclone applies the umask to file modes, so they never equal their default.
        changed: !!field && field.Type !== 'FileMode' && value !== field.Default,
      };
    });
  });
  /** What was changed comes first; a default is rarely what someone looks for. */
  protected readonly shownSettings = computed(() => {
    const term = this.settingsSearch().trim().toLowerCase();
    // The poll interval has a field of its own when it can be changed.
    const ownField = this.pollIntervalInput() === null ? '' : 'PollInterval';
    return this.settings()
      .filter(
        ({ key, title, value }) =>
          key !== ownField && [key, title, value].some(text => text.toLowerCase().includes(term))
      )
      .sort((a, b) => Number(b.changed) - Number(a.changed));
  });

  private readonly pollInterval = resource({
    params: () => (this.indexed() ? undefined : this.selected()),
    // rclone answers with an error when the remote cannot be polled for changes.
    loader: ({ params }) =>
      this.vfs.getPollInterval(params).then(
        ({ interval }) => interval.string,
        () => null
      ),
  });
  /** The interval being edited, or null when this remote has none. */
  protected readonly pollIntervalInput = linkedSignal<string | null>(() =>
    this.pollInterval.hasValue() ? this.pollInterval.value() : null
  );
  protected readonly pollIntervalChanged = computed(() => {
    const value = this.pollIntervalInput()?.trim();
    return !!value && this.pollInterval.hasValue() && value !== this.pollInterval.value();
  });
  protected readonly busy = signal(false);

  constructor() {
    toObservable(this.selected)
      .pipe(
        switchMap(name =>
          name && !isIndexedVfs(name)
            ? timer(0, POLL_MS).pipe(
                filter(tick => tick === 0 || !this.document.hidden),
                exhaustMap(() => this.load(name))
              )
            : EMPTY
        ),
        takeUntilDestroyed()
      )
      .subscribe();
  }

  /** A profile also shows what no profile or Quick Run started, which has no page of its own. */
  private isShown(item: HasStarter): boolean {
    const quickRunId = this.quickRunId();
    if (quickRunId) return quickRunIdOf(item) === quickRunId;
    const profile = profileOf(item);
    return profile ? profile === this.profile() : !quickRunIdOf(item);
  }

  private async load(name: string): Promise<void> {
    const id = ++this.loadId;
    try {
      const [stats, { queue }] = await Promise.all([
        this.vfs.getStats(name),
        this.vfs.getQueue(name),
      ]);
      if (id !== this.loadId || name !== this.selected()) return;
      this.loaded.set({ name, stats, queue: queue ?? [] });
      this.loadError.set('');
    } catch (error) {
      if (id === this.loadId && name === this.selected()) this.loadError.set(this.errorText(error));
    }
  }

  protected setExpiry(item: VfsQueueItem, expiry: number): Promise<void> {
    return this.run(async name => {
      await this.vfs.setQueueExpiry(name, item.id, expiry, false);
    });
  }

  protected uploadAll(): Promise<void> {
    return this.run(async name => {
      for (const row of this.waiting()) {
        await this.vfs.setQueueExpiry(name, row.id, UPLOAD_NOW_EXPIRY, false);
      }
    });
  }

  protected toggleSearch(): void {
    this.searchVisible.update(visible => !visible);
    if (!this.searchVisible()) this.settingsSearch.set('');
  }

  protected refreshListings(): Promise<void> {
    return this.run(async name => {
      // rclone reports a folder it could not read in the result, not as an error.
      const { result } = await this.vfs.refresh(name, '', true);
      const failure = Object.values(result).find(outcome => outcome !== 'OK');
      if (failure) throw new Error(failure);
      return this.translate.instant('shared.vfsControl.listings.refreshed');
    });
  }

  protected clearListings(): Promise<void> {
    return this.run(async name => {
      await this.vfs.forget(name);
      return this.translate.instant('shared.vfsControl.listings.cleared');
    });
  }

  protected savePollInterval(): Promise<void> {
    if (!this.pollIntervalChanged()) return Promise.resolve();
    return this.run(async name => {
      const { interval } = await this.vfs.setPollInterval(
        name,
        this.pollIntervalInput()?.trim() ?? ''
      );
      if (name !== this.selected()) return;
      this.pollInterval.set(interval.string);
      return this.translate.instant('shared.vfsControl.settings.pollIntervalSet', {
        interval: interval.string,
      });
    });
  }

  protected openFolder(path: string): void {
    void this.fileSystem.openInFiles(path);
  }

  /** Runs one action on the VFS on show, says how it went and reads the new state. */
  private async run(action: (name: string) => Promise<string | void>): Promise<void> {
    const name = this.selected();
    if (!name || this.indexed() || this.busy()) return;
    this.busy.set(true);
    try {
      const message = await action(name);
      if (message) this.notifications.showSuccess(message);
      if (name === this.selected()) await this.load(name);
    } catch (error) {
      this.notifications.showError(
        this.translate.instant('shared.vfsControl.actionFailed', { error: this.errorText(error) })
      );
    } finally {
      this.busy.set(false);
    }
  }

  protected errorText(error: unknown): string {
    return this.backendTranslation.translateBackendMessage(
      error instanceof Error ? error.message : error
    );
  }
}
