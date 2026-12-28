import { TitleCasePipe } from '@angular/common';
import {
  Component,
  inject,
  computed,
  input,
  model,
  output,
  linkedSignal,
  signal,
  effect,
  untracked,
  ChangeDetectionStrategy,
} from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { TranslateService, TranslatePipe } from '@ngx-translate/core';
import { MatIconModule } from '@angular/material/icon';
import { MatDividerModule } from '@angular/material/divider';
import { MatButtonModule } from '@angular/material/button';
import { MatTabsModule } from '@angular/material/tabs';
import { FormatTimePipe } from '@app/pipes';
import { CdkMenuModule } from '@angular/cdk/menu';
import { extractProfileSource, extractProfileDest, getRcloneCfg } from 'src/app/shared/utils';
import {
  CompletedTransfer,
  GlobalStats,
  DEFAULT_JOB_STATS,
  DEFAULT_PROFILE_NAME,
  JobInfo,
  JobMonitorConfig,
  JobReportKey,
  OperationControlConfig,
  PathDisplayConfig,
  PillTone,
  OPERATION_TONE,
  PrimaryActionType,
  OperationTab,
  RemoteStatus,
  RemoteOperationState,
  RemoteServeState,
  RemoteAction,
  RemoteSettings,
  RemoteSettingsSection,
  ServeListItem,
  SettingsPanelConfig,
  SyncOperationViewModel,
  SyncOperationType,
  TransferActivityPanelConfig,
  TransferFile,
  REMOTE_CONFIG_KEYS,
  OPERATION_METADATA,
  ACTION_ANIMATION_CLASS,
  AppConfig,
  BisyncConfig,
  ProfileConfig,
  StartJobEvent,
  StopJobEvent,
  OpenInFilesEvent,
  ALL_PRIMARY_ACTIONS,
  SYNC_TYPES,
  STANDARD_MODAL_SIZE,
  MODE_DEFAULTS,
  QuickRun,
  Remote,
  createDefaultRemoteFeatures,
  createDefaultRemoteStatus,
  findInFlightAction,
  Automation,
  RepairSheetType,
  profileOf,
  quickRunIdOf,
  isSourceOnlyOperation,
  operationHas,
} from '@app/types';
import { findProfileKey } from 'src/app/services/remote/utils/remote-config.utils';
import { BackendTranslationService } from 'src/app/services/i18n/backend-translation.service';
import { MatDialog } from '@angular/material/dialog';
import {
  FILE_REPORT_OPERATIONS,
  JOB_REPORT_KEYS,
  jobReportOf,
  withFileReport,
  withReport,
} from '../../../../shared/utils/job-report.util';
import { JobMonitorComponent } from '../../../../shared/detail-shared/job-monitor/job-monitor.component';
import { OperationControlComponent } from '../../../../shared/detail-shared/operation-control/operation-control.component';
import { SettingsPanelComponent } from '../../../../shared/detail-shared/settings-panel/settings-panel.component';
import { ServeCardComponent } from '../../../../shared/components/serve-card/serve-card.component';
import { IconService } from 'src/app/services/ui/icon.service';
import { JobManagementService } from 'src/app/services/operations/job-management.service';
import { AUTOMATIC_DRIVE, mountDriveLetter } from 'src/app/shared/utils/path.utils';
import { QuickRunService } from 'src/app/services/flow/quick-run.service';
import { AutomationService } from 'src/app/services/operations/automation.service';
import { BackendService } from 'src/app/services/infrastructure/system/backend.service';
import { RemoteFacadeService } from 'src/app/services/facade/remote-facade.service';
import { LocalStorageService } from 'src/app/services/ui/state/local-storage.service';
import { VfsControlPanelComponent } from '../../../../shared/detail-shared/vfs-control/vfs-control-panel.component';
import { formatCronHumanReadable } from 'src/app/services/i18n/cron-locale.mapper';
import {
  ItemOrderVisibilityModalComponent,
  ItemOrderVisibilityResult,
  buildActionOrderItems,
} from 'src/app/features/modals/item-order-visibility-modal/item-order-visibility-modal.component';

import { AlertBannerComponent } from '../../../../shared/components/alert-banner/alert-banner.component';
import { ModalService } from 'src/app/services/ui/modal.service';
import { UiStateService } from 'src/app/services/ui/state/ui-state.service';
import { AppSettingsService } from 'src/app/services/settings/app-settings.service';
import { SystemHealthService } from 'src/app/services/infrastructure/maintenance/system-health.service';

import { PillDirective } from '../../../../shared/directives/pill.directive';
/** Names a dry run was saved under before `dry_run`, rclone's own name; the backend renames them. */
const LEGACY_DRY_RUN = ['dryRun', 'DryRun'] as const;

/** Whether options ask for a dry run, under any name it was saved under. */
function dryRunOf(options: unknown): boolean {
  const saved = (options ?? {}) as Record<string, unknown>;
  return !!(saved['dry_run'] ?? saved['dryRun'] ?? saved['DryRun']);
}

/** `options` with the dry run as `dry_run` (left out when `value` is undefined), and no older name. */
function withDryRun(options: unknown, value: boolean | undefined): Record<string, unknown> {
  const next = { ...((options ?? {}) as Record<string, unknown>) };
  for (const key of LEGACY_DRY_RUN) delete next[key];
  delete next['dry_run'];
  if (value !== undefined) next['dry_run'] = value;
  return next;
}

@Component({
  selector: 'app-app-detail',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    TitleCasePipe,
    MatIconModule,
    MatDividerModule,
    MatButtonModule,
    MatTabsModule,
    CdkMenuModule,
    AlertBannerComponent,
    OperationControlComponent,
    JobMonitorComponent,
    SettingsPanelComponent,
    VfsControlPanelComponent,
    ServeCardComponent,
    TranslatePipe,
    PillDirective,
  ],
  providers: [FormatTimePipe],
  templateUrl: './app-detail.component.html',
  styleUrls: ['./app-detail.component.scss'],
})
export class AppDetailComponent {
  protected readonly profileOf = profileOf;

  // --- Inputs ---
  readonly mode = input<'remote' | 'quickRun'>('remote');
  readonly quickRun = input<QuickRun | null>(null);
  readonly mainOperationType = input<OperationTab>('mount');
  readonly selectedSyncOperation = model<SyncOperationType>('sync');
  readonly remoteSettings = input<RemoteSettings>({});

  // --- Outputs ---
  readonly openRemoteConfigModal = output<{
    editTarget?: string;
    initialSection?: string;
    targetProfile?: string;
    remoteType?: string;
    autoAddProfile?: boolean;
  }>();
  readonly openInFiles = output<OpenInFilesEvent>();
  readonly startJob = output<StartJobEvent>();
  readonly stopJob = output<StopJobEvent>();
  readonly openRemoteDetail = output<string>();

  // --- Services ---
  private readonly remoteFacade = inject(RemoteFacadeService);
  private readonly jobService = inject(JobManagementService);
  private readonly quickRunService = inject(QuickRunService);
  protected readonly iconService = inject(IconService);
  private readonly translate = inject(TranslateService);
  private readonly backendTranslation = inject(BackendTranslationService);
  private readonly formatTime = inject(FormatTimePipe);
  private readonly localStorage = inject(LocalStorageService);
  private readonly dialog = inject(MatDialog);
  private readonly modalService = inject(ModalService);
  private readonly automationService = inject(AutomationService);
  private readonly backendService = inject(BackendService);
  private readonly appSettingsService = inject(AppSettingsService);
  private readonly systemHealth = inject(SystemHealthService);
  private readonly uiState = inject(UiStateService);

  readonly mountWarningDismissed = signal(false);

  readonly isMissingRemote = computed<boolean>(() => {
    if (this.mode() !== 'quickRun') return false;
    const qr = this.quickRun();
    if (!qr?.remoteName) return false;
    return this.remoteFacade.isRemoteMissing(qr.remoteName);
  });

  onRecreateRemote(name: string): void {
    this.modalService.openRemoteConfig({ remoteName: name });
  }

  onEditQuickRun(): void {
    const qr = this.quickRun();
    if (qr) {
      this.quickRunService.openEditor(qr);
    }
  }

  async dismissMountPluginWarning(): Promise<void> {
    this.mountWarningDismissed.set(true);
    await this.appSettingsService.saveSetting('runtime', 'mount_warn', false);
  }

  onInstallMountPlugin(): void {
    this.systemHealth.showRepairSheet({ type: RepairSheetType.MOUNT_PLUGIN });
  }

  // Reactive i18n: force recomputation of translate.instant() calls on lang change.
  private readonly _lang = toSignal(this.translate.onLangChange, { initialValue: null });

  private readonly selectedRemoteName = computed(() => this.selectedRemote().name);

  private readonly _selectedProfiles = linkedSignal<Record<string, string>>(() => {
    return this.localStorage.getScoped<Record<string, string>>(
      `remote.${this.selectedRemoteName()}`,
      'selectedProfiles',
      {}
    );
  });

  readonly selectedProfile = computed(() => {
    const op = this.currentOpType();
    const profiles = this.profiles();
    const current = this._selectedProfiles()[op];

    if (current && profiles.some(p => p.name === current)) {
      return current;
    }

    return profiles[0]?.name ?? DEFAULT_PROFILE_NAME;
  });

  protected readonly selectedRemote = computed<Remote>(() => {
    if (this.mode() === 'quickRun') {
      const qr = this.quickRun();
      const remoteName = qr?.remoteName ?? '';
      const found = this.remoteFacade.getRemote(remoteName);
      if (found) return found;
      return {
        name: remoteName || 'Remote',
        type: 'alias',
        config: { name: remoteName || 'Remote', type: 'alias' },
        status: createDefaultRemoteStatus(),
        features: createDefaultRemoteFeatures(),
        primaryActions: [],
        syncActions: [],
      };
    }
    const remote = this.remoteFacade.selectedRemote();
    if (!remote) throw new Error('[AppDetail] Selected remote is required');
    return remote;
  });

  readonly actionInProgress = computed(
    () => this.remoteFacade.actionInProgress()[this.selectedRemote().name] ?? []
  );

  // --- Derived: Operation Type ---
  readonly isOperationsType = computed<boolean>(() => {
    if (this.mode() === 'quickRun') {
      const qr = this.quickRun();
      if (!qr) return false;
      return qr.operationType !== 'mount' && qr.operationType !== 'serve';
    }
    return this.mainOperationType() === 'operations';
  });

  readonly isQuickRunRunning = computed(() => {
    const qr = this.quickRun();
    if (!qr) return false;
    return this.quickRunService.runningIds().has(qr.id);
  });

  readonly currentOpType = computed<PrimaryActionType>(() => {
    if (this.mode() === 'quickRun') {
      const qr = this.quickRun();
      if (qr) return qr.operationType;
    }
    const op = this.isOperationsType()
      ? this.selectedSyncOperation()
      : (this.mainOperationType() as PrimaryActionType);
    return ALL_PRIMARY_ACTIONS.includes(op) ? op : 'mount';
  });

  readonly showMountPluginWarning = computed(() => {
    if (this.currentOpType() !== 'mount') return false;
    if (this.mountWarningDismissed()) return false;
    if (!this.systemHealth.mountPluginMissing()) return false;

    const warnOption = this.appSettingsService.options()?.['runtime.mount_warn'];
    return warnOption !== undefined ? !!warnOption.value : true;
  });

  readonly currentOpMetadata = computed(() => {
    const type = this.currentOpType();
    return (
      OPERATION_METADATA[type] ?? {
        label: 'dashboard.appDetail.syncSettings',
        icon: 'refresh',
        tone: 'primary',
        supportsVfs: false,
        supportsProfiles: false,
      }
    );
  });

  readonly operationActiveState = computed(() => {
    if (this.mode() === 'quickRun') {
      return this.isQuickRunRunning();
    }
    return this.isOperationActive(this.currentOpType());
  });

  /** The colour role of the selected operation; the root sets it as the tone scope. */
  readonly operationColor = computed<PillTone>(() => this.currentOpMetadata()?.tone ?? 'primary');

  readonly iconAnimationClass = computed(() =>
    this.operationActiveState() ? (ACTION_ANIMATION_CLASS[this.currentOpType()] ?? '') : ''
  );

  /** The operation whose state the icon container shows: a running mount, serve or sync-type job. */
  private readonly iconContainerOperation = computed((): string | null => {
    if (this.mode() === 'quickRun') return this.isQuickRunRunning() ? this.currentOpType() : null;
    const remote = this.selectedRemote();
    if (remote.status.mount.active) return 'mount';
    if (remote.status.serve.active) return 'serve';
    if (!this.isOperationsType() || !this.operationActiveState()) return null;
    return this.selectedSyncOperation();
  });

  protected readonly iconContainerTone = computed((): PillTone | null => {
    const op = this.iconContainerOperation();
    return op ? (OPERATION_TONE[op] ?? null) : null;
  });

  protected readonly operationTone = OPERATION_TONE;

  // --- Derived: Sync Operations ---
  readonly primarySyncOps = computed<SyncOperationType[]>(() => {
    const remote = this.selectedRemote();
    const syncTypesSet: ReadonlySet<string> = new Set(SYNC_TYPES);
    const custom = (remote.syncActions ?? []).filter((a: string): a is SyncOperationType =>
      syncTypesSet.has(a)
    );
    if (custom.length > 0) {
      return custom.slice(0, 3);
    }
    return MODE_DEFAULTS.operations as SyncOperationType[];
  });

  readonly moreSyncOps = computed<SyncOperationType[]>(() => {
    const primary = this.primarySyncOps();
    return SYNC_TYPES.filter(type => !primary.includes(type));
  });

  readonly syncOperations = computed<SyncOperationViewModel[]>(() =>
    SYNC_TYPES.map(type => ({
      type,
      ...OPERATION_METADATA[type],
      isActive: this.isOperationActive(type),
    }))
  );

  readonly isMoreSelected = computed(() =>
    this.moreSyncOps().includes(this.selectedSyncOperation())
  );

  readonly isAnyMoreRunning = computed(() => {
    const moreSet = new Set(this.moreSyncOps());
    return this.syncOperations().some(op => moreSet.has(op.type) && op.isActive);
  });

  readonly moreButtonLabel = computed(() =>
    this.translate.instant('modals.actionSelection.moreButton')
  );

  readonly moreButtonTooltip = computed(() => {
    const base = this.translate.instant('modals.actionSelection.moreButtonTooltip');
    if (!this.isMoreSelected()) return base;
    const meta = OPERATION_METADATA[this.selectedSyncOperation()];
    const label = meta?.typeLabel ? this.translate.instant(meta.typeLabel) : '';
    return label ? `${base} · ${label}` : base;
  });

  // --- Derived: Profiles ---
  readonly profiles = computed<{ name: string; label: string }[]>(() => {
    this._lang();
    const profileMap = this.getProfileConfigMap(this.currentOpType());
    const names = profileMap ? Object.keys(profileMap).sort() : [];
    return names.length > 0
      ? names.map(name => ({ name, label: name }))
      : [
          {
            name: DEFAULT_PROFILE_NAME,
            label: this.translate.instant('dashboard.appDetail.default'),
          },
        ];
  });

  readonly enrichedProfiles = computed(() => {
    return this.profiles().map(p => {
      const automation = this.findAutomation(p.name);
      const isActive = this.isOperationActive(this.currentOpType(), p.name);
      const hasSchedule = !!automation?.cronExpression;
      const hasWatcher = !!automation?.watchEnabled;
      const isMonitored =
        automation?.status !== 'disabled' &&
        automation?.status !== 'stopping' &&
        (hasSchedule || hasWatcher);
      return {
        ...p,
        isActive,
        hasSchedule,
        hasWatcher,
        status: isActive ? 'running' : isMonitored ? 'scheduled' : 'idle',
      };
    });
  });

  readonly showProfileSelector = computed(() => this.profiles().length > 1);

  // --- Derived: Job / Serve State ---
  readonly filteredRunningServes = computed(
    () => (this.selectedRemote().status.serve?.serves ?? []) as ServeListItem[]
  );

  readonly activeGroupJob = computed<JobInfo | null>(() => {
    if (this.mode() === 'quickRun') {
      const qr = this.quickRun();
      if (!qr) return null;
      return this.jobService.getLatestJobForQuickRun(qr.id);
    }
    return this.jobService.getLatestJobForRemote(
      this.selectedRemote().name,
      this.selectedProfile(),
      this.currentOpType()
    );
  });

  readonly isDryRun = computed(() =>
    this.getDryRunState(this.currentOpType(), this.selectedProfile())
  );

  /** The reports the selected profile or Quick Run asks rclone for. */
  readonly activeReports = computed<readonly JobReportKey[]>(() => {
    if (!FILE_REPORT_OPERATIONS.has(this.currentOpType())) return [];
    const rclone =
      this.mode() === 'quickRun'
        ? this.quickRun()?.config?.rclone
        : this.getProfileConfigMap<ProfileConfig>(this.currentOpType())?.[this.selectedProfile()]
            ?.rclone;
    return JOB_REPORT_KEYS.filter(key => rclone?.[key] === true);
  });
  readonly isFileReport = computed(() => this.activeReports().length > 0);

  readonly isResync = computed(() => {
    if (this.currentOpType() !== 'bisync') return false;
    if (this.mode() === 'quickRun') {
      return !!this.quickRun()?.config?.rclone?.['resync'];
    }
    const profiles = this.getProfileConfigMap<BisyncConfig>('bisync');
    return !!profiles?.[this.selectedProfile()]?.rclone?.resync;
  });

  // --- Derived: Live Data (from service) ---
  /** The shown job's stats with its file rows, which the job list leaves out of a finished job. */
  private readonly detailedStats = this.jobService.detailedStats(this.activeGroupJob);
  readonly jobStats = computed<GlobalStats>(() => this.detailedStats() ?? DEFAULT_JOB_STATS);

  readonly activeTransfers = computed<TransferFile[]>(() => {
    return this.jobStats().transferring ?? [];
  });

  readonly completedTransfers = computed<CompletedTransfer[]>(() => {
    return this.jobStats().completed ?? [];
  });

  // --- Derived: Timing ---
  readonly resolvedStartTime = computed<Date | undefined>(() => {
    const statsStart = parseDateValue(this.jobStats().startTime);
    const jobStart = parseDateValue(this.activeGroupJob()?.start_time);
    if (statsStart && jobStart) return statsStart >= jobStart ? statsStart : jobStart;
    return statsStart ?? jobStart;
  });

  readonly resolvedEndTime = computed<Date | undefined>(() =>
    parseDateValue(this.activeGroupJob()?.end_time)
  );

  readonly resolvedElapsedSeconds = computed<number>(() => {
    const elapsed = this.jobStats().elapsedTime;
    if (elapsed > 0) return elapsed;
    const startTime = this.resolvedStartTime();
    if (!startTime) return 0;
    const endTime = this.resolvedEndTime() ?? new Date();
    return Math.max(0, Math.floor((endTime.getTime() - startTime.getTime()) / 1000));
  });

  // --- Derived: Profile settings and runtime automations ---
  readonly currentAppConfig = computed<AppConfig | undefined>(() => {
    if (this.mode() === 'quickRun') {
      return this.quickRun()?.config?.app;
    }
    const configs = this.getProfileConfigMap<ProfileConfig>(this.currentOpType());
    const profile = this.selectedProfile();
    return configs?.[profile]?.app ?? (configs ? Object.values(configs)[0]?.app : undefined);
  });

  readonly selectedCronSchedule = computed(() => {
    this._lang();
    const automation = this.matchingAutomation();
    const cronExpression = automation?.cronExpression;
    if (!cronExpression) return null;

    const humanReadable = formatCronHumanReadable(cronExpression, this.translate.getCurrentLang());
    return { profileName: automation.profileName, cronExpression, humanReadable };
  });

  readonly selectedWatcher = computed(() => {
    const automation = this.matchingAutomation();
    if (!automation?.watchEnabled) return null;
    return {
      profileName: automation.profileName,
      watchDelay: automation.watchDelay,
      watchChangedOnly: automation.watchChangedOnly,
    };
  });

  /** Why the last run of the profile's automation failed, translated; null unless it failed. */
  readonly automationError = computed(() => {
    const automation = this.matchingAutomation();
    return automation?.status === 'failed'
      ? this.backendTranslation.translateBackendMessage(automation.lastError) || null
      : null;
  });

  readonly isAutoStartEnabled = computed(() => {
    return !!this.currentAppConfig()?.autoStart;
  });

  readonly hasActiveAutomations = computed(() => {
    return !!this.selectedCronSchedule() || !!this.selectedWatcher() || this.isAutoStartEnabled();
  });

  readonly matchingAutomation = computed(() => this.findAutomation(this.selectedProfile()));

  private findAutomation(profile: string): Automation | undefined {
    if (this.mode() === 'quickRun') {
      const qrId = this.quickRun()?.id;
      return this.automationService.automations().find(a => a.id === qrId);
    }
    const remote = this.selectedRemote()?.name;
    const op = this.currentOpType();
    const backend = this.backendService.activeBackend();
    return this.automationService
      .automations()
      .find(
        a =>
          a.backendName === backend &&
          a.args.source === 'automation' &&
          a.remoteName === remote &&
          a.profileName === profile &&
          a.automationType === op
      );
  }

  readonly isAutomationDisabled = computed(() => {
    return this.matchingAutomation()?.status === 'disabled';
  });

  readonly isAutomationStopping = computed(() => {
    return this.matchingAutomation()?.status === 'stopping';
  });

  /** The tone of a disabled or stopping automation; null while it runs as usual. */
  readonly automationStateTone = computed<PillTone | null>(() => {
    if (this.isAutomationDisabled()) return 'dim';
    return this.isAutomationStopping() ? 'orange' : null;
  });

  readonly isTogglingAutomation = signal<boolean>(false);

  readonly nextRunFormatted = computed<string | null>(() => {
    this._lang();
    const auto = this.matchingAutomation();
    if (auto?.status === 'disabled') {
      return null;
    }
    if (auto?.status === 'stopping') {
      return this.translate.instant('automation.nextRun.stopping');
    }
    if (auto?.nextRun) {
      return new Date(auto.nextRun).toLocaleString();
    }
    return null;
  });

  async onToggleAutomation(event?: Event): Promise<void> {
    event?.stopPropagation();
    const auto = this.matchingAutomation();
    if (!auto || this.isAutomationStopping() || this.isTogglingAutomation()) return;
    this.isTogglingAutomation.set(true);
    try {
      await this.automationService.toggleAutomation(auto.id);
    } catch {
      // The service already reported the failure.
    } finally {
      this.isTogglingAutomation.set(false);
    }
  }

  // --- Derived: Settings Sections ---
  readonly operationSettingsSections = computed<RemoteSettingsSection[]>(() => {
    this._lang();
    const metadata = this.currentOpMetadata();
    if (!metadata) return [];
    return this.buildSettingsSections(
      this.currentOpType(),
      this.translate.instant(metadata.label),
      metadata.icon,
      'operation'
    );
  });

  readonly sharedSettingsSections = computed<RemoteSettingsSection[]>(() => {
    const sections: RemoteSettingsSection[] = [];
    const metadata = this.currentOpMetadata();

    if (metadata?.supportsVfs) {
      const m = OPERATION_METADATA['vfs'];
      sections.push(
        ...this.buildSettingsSections('vfs', this.translate.instant(m.label), m.icon, 'shared')
      );
    }

    const sharedTypes = ['filter', 'backend', 'runtimeRemote'] as const;
    for (const type of sharedTypes) {
      const m = OPERATION_METADATA[type];
      const icon =
        type === 'runtimeRemote'
          ? this.iconService.getIconName(this.selectedRemote().type)
          : m.icon;
      sections.push(
        ...this.buildSettingsSections(type, this.translate.instant(m.label), icon, 'shared')
      );
    }

    return sections;
  });

  readonly operationSettingsHeading = computed(() => {
    const metadata = this.currentOpMetadata();
    if (!metadata) return '';
    const opLabel = this.translate.instant('modals.remoteConfig.steps.' + this.currentOpType());
    if (this.operationSettingsSections().length > 1) {
      return this.translate.instant('dashboard.appDetail.profilesLabel', { op: opLabel });
    }
    return (
      opLabel + ' ' + this.translate.instant('dashboard.appDetail.settingsLabel', { op: '' }).trim()
    );
  });

  readonly operationSettingsDescription = computed(() => {
    const desc = this.currentOpMetadata()?.description;
    return desc ? this.translate.instant(desc) : '';
  });

  private readonly settingsPanelConfigMap = computed(() => {
    const settings = this.remoteSettings();
    const allSections = [...this.operationSettingsSections(), ...this.sharedSettingsSections()];
    return new Map(allSections.map(s => [s.key, this.buildPanelConfig(s, settings)]));
  });

  getSettingsPanelConfig(section: RemoteSettingsSection): SettingsPanelConfig {
    return this.settingsPanelConfigMap().get(section.key) ?? { section, settings: {} };
  }

  // --- Derived: Control Configs ---
  readonly controlConfigs = computed<OperationControlConfig[]>(() => {
    this._lang();
    if (this.mode() === 'quickRun') {
      const qr = this.quickRun();
      if (!qr) return [];
      const type = qr.operationType;
      const ctrl = this.buildControlConfig(
        type,
        (qr.config ?? {}) as unknown as ProfileConfig,
        qr.name
      );
      if (qr.description) {
        ctrl.operationDescription = qr.description;
      }
      return [ctrl];
    }
    const type = this.currentOpType();
    const metadata = this.currentOpMetadata();
    if (!metadata) return [];

    const profiles = this.getProfileConfigMap<ProfileConfig>(type);
    const entries = profiles ? Object.entries(profiles) : [];

    const all =
      entries.length > 0
        ? entries.map(([name, cfg]) => this.buildControlConfig(type, cfg, name))
        : [this.buildControlConfig(type, {}, undefined)];

    const selected = this.selectedProfile();
    if (!this.showProfileSelector() || all.length <= 1) return all;
    return all.filter(c => c.profileName === selected);
  });

  readonly quickRunSettingsConfig = computed<SettingsPanelConfig>(() => {
    const qr = this.quickRun();
    const settings = (qr?.config ?? {}) as unknown as Record<string, unknown>;
    return {
      section: {
        key: 'quickRun',
        title: this.translate.instant('flow.quickRun.detail.configuration'),
        icon: 'tune',
      },
      settings,
      rcloneValueLabels:
        qr?.operationType === 'mount'
          ? this.automaticMountValueLabels(settings, undefined, qr.id)
          : undefined,
      buttonLabel: 'common.edit',
    };
  });

  // --- Derived: Job monitor ---
  readonly transferActivityConfig = computed<TransferActivityPanelConfig>(() => ({
    activeTransfers: this.activeTransfers(),
    activeChecks: this.jobStats().checking ?? [],
    completedTransfers: this.completedTransfers(),
    remoteName: this.selectedRemote().name,
    showHistory: this.completedTransfers().length > 0,
    jobType: this.currentOpType(),
    report: jobReportOf(this.activeGroupJob()),
  }));

  readonly jobMonitorConfig = computed<JobMonitorConfig>(() => {
    const job = this.activeGroupJob();
    const metadata = this.currentOpMetadata();
    const jobType = this.currentOpType();
    const elapsedSeconds = this.resolvedElapsedSeconds();
    return {
      jobType,
      title: metadata?.typeLabel
        ? this.translate.instant(metadata.typeLabel)
        : jobType.charAt(0).toUpperCase() + jobType.slice(1),
      icon: metadata?.icon ?? 'chart',
      jobId: job?.jobid,
      status: job?.status,
      running: this.operationActiveState(),
      dryRun: job?.dry_run,
      error: job?.stats?.lastError || job?.error || undefined,
      startTime: this.resolvedStartTime(),
      endTime: this.resolvedEndTime(),
      duration: elapsedSeconds > 0 ? this.formatTime.transform(elapsedSeconds) : undefined,
      stats: this.jobStats(),
      activity: this.transferActivityConfig(),
    };
  });

  /**
   * Opens the profile another part of the app asked for: the operation it belongs to on the
   * operations tab, then its card. The request is taken once; this page is created after the
   * request when the main menu was not open, so it is read when it appears, too.
   */
  constructor() {
    effect(() => {
      const request = this.uiState.profileRequest();
      if (
        !request ||
        this.mode() !== 'remote' ||
        request.remoteName !== this.selectedRemoteName()
      ) {
        return;
      }
      untracked(() => {
        const op = request.operationType;
        if (this.isOperationsType() && (SYNC_TYPES as readonly string[]).includes(op)) {
          this.onSyncOpSelect(op as SyncOperationType);
        }
        if (this.currentOpType() === op) this.onProfileSelect(request.profile);
        this.uiState.clearProfileRequest();
      });
    });
  }

  // --- Public Methods ---

  onProfileSelect(name: string): void {
    const op = this.currentOpType();
    const updatedMap = { ...this._selectedProfiles(), [op]: name };
    this._selectedProfiles.set(updatedMap);
    this.localStorage.setScoped(
      `remote.${this.selectedRemoteName()}`,
      'selectedProfiles',
      updatedMap
    );
  }

  onSyncOpSelect(type: SyncOperationType): void {
    this.selectedSyncOperation.set(type);
    this.localStorage.setScoped(
      `remote.${this.selectedRemote().name}`,
      'selectedSyncOperation',
      type
    );
  }

  onAddProfile(): void {
    this.openRemoteConfigModal.emit({
      editTarget: this.currentOpType(),
      autoAddProfile: true,
      remoteType: this.selectedRemote().type,
    });
  }

  triggerOpenInFiles(path: string, profileName?: string, operationType?: PrimaryActionType): void {
    this.openInFiles.emit({
      remoteName: this.selectedRemote().name,
      path,
      profileName,
      operationType,
    });
  }

  onEditSettings(event: { section: string; settings: RemoteSettings }): void {
    const [type, profileName] = event.section.split(':');
    this.openRemoteConfigModal.emit({
      editTarget: type,
      targetProfile: profileName,
      remoteType: this.selectedRemote().type,
    });
  }

  onConfigureActions(): void {
    const remote = this.selectedRemote();
    if (!remote) return;

    const currentPrimary = remote.syncActions?.length
      ? remote.syncActions
      : (MODE_DEFAULTS.operations as PrimaryActionType[]);
    const items = buildActionOrderItems(currentPrimary, SYNC_TYPES);
    const defaultItems = buildActionOrderItems(
      MODE_DEFAULTS.operations as PrimaryActionType[],
      SYNC_TYPES
    );

    this.dialog
      .open(ItemOrderVisibilityModalComponent, {
        ...STANDARD_MODAL_SIZE,
        disableClose: true,
        data: {
          title: 'modals.actionSelection.title',
          description: 'modals.actionSelection.description',
          descriptionParams: { name: remote.name, max: 3 },
          mode: 'star',
          maxVisible: 3,
          items,
          defaultItems,
        },
        panelClass: 'mobile-sheet-dialog',
      })
      .afterClosed()
      .subscribe((result: ItemOrderVisibilityResult<PrimaryActionType> | undefined) => {
        if (!result) return;
        this.remoteFacade
          .updateRemoteSettings(remote.name, {
            syncActions: result.isReset ? [] : (result.orderedVisibleIds as PrimaryActionType[]),
          })
          .catch(error => console.error('Failed to update sync actions:', error));
      });
  }

  async onResetStats(): Promise<void> {
    const groupName = this.activeGroupJob()?.group;
    if (!groupName) return;
    try {
      await this.jobService.resetGroupStats(groupName);
    } catch (error) {
      console.error('Failed to reset group stats:', error);
    }
  }

  onOpenJobDetail(): void {
    const job = this.activeGroupJob();
    if (job) this.modalService.openJobDetail(job);
  }

  async onDeleteJob(): Promise<void> {
    const job = this.activeGroupJob();
    if (!job) return;
    try {
      await this.jobService.deleteJob(job.jobid);
    } catch (error) {
      console.error('Failed to delete job:', error);
    }
  }

  /**
   * Turns the dry run of the shown profile or Quick Run on or off. Bisync keeps it with its own
   * options, the other operations with the backend options (rclone's global flags), as the
   * profile editor does.
   */
  async toggleDryRun(): Promise<void> {
    const opType = this.currentOpType();
    const profile = this.selectedProfile();
    const newValue = !this.getDryRunState(opType, profile);

    if (this.mode() === 'quickRun') {
      await this.updateQuickRunRclone(rclone => {
        for (const key of ['dry_run', ...LEGACY_DRY_RUN]) delete rclone[key];
        if (opType === 'bisync') rclone['dry_run'] = newValue;
        else rclone['backend'] = withDryRun(rclone['backend'], newValue);
      });
      return;
    }

    const remoteName = this.selectedRemote().name;

    if (opType === 'bisync') {
      const profiles = this.getProfileConfigMap<BisyncConfig>('bisync') ?? {};
      const existing = profiles[profile];
      await this.remoteFacade.updateRemoteSettings(remoteName, {
        bisyncConfigs: {
          ...profiles,
          [profile]: { ...existing, rclone: withDryRun(existing?.rclone, newValue) },
        },
      });
      return;
    }

    if (operationHas(opType, 'backendProfile')) {
      const profiles = this.getProfileConfigMap<ProfileConfig>(opType) ?? {};
      const cfg = profiles[profile];
      const backendProfileName = cfg?.app?.backendProfile || DEFAULT_PROFILE_NAME;
      const backendConfigs =
        (this.remoteSettings()['backendConfigs'] as Record<string, Record<string, unknown>>) ?? {};
      const key = findProfileKey(backendConfigs, backendProfileName) ?? backendProfileName;

      await this.remoteFacade.updateRemoteSettings(remoteName, {
        backendConfigs: { ...backendConfigs, [key]: withDryRun(backendConfigs[key], newValue) },
      });
    }
  }

  /** Turns file reports on, with the combined report, or every report off. */
  toggleFileReport(): Promise<void> {
    const on = !this.isFileReport();
    return this.changeReportOptions(rclone => withFileReport(rclone, on));
  }

  /** Turns one report on or off. */
  toggleReport(key: JobReportKey): Promise<void> {
    const on = !this.activeReports().includes(key);
    return this.changeReportOptions(rclone => withReport(rclone, key, on));
  }

  /** Writes new rclone options to the selected profile or Quick Run. */
  private async changeReportOptions(
    change: (rclone: Record<string, unknown> | undefined) => Record<string, unknown>
  ): Promise<void> {
    const opType = this.currentOpType();
    if (!FILE_REPORT_OPERATIONS.has(opType)) return;

    if (this.mode() === 'quickRun') {
      const qr = this.quickRun();
      if (qr) {
        await this.quickRunService.save({
          ...qr,
          config: { ...qr.config, rclone: change(qr.config?.rclone) },
        });
      }
      return;
    }

    const configKey = REMOTE_CONFIG_KEYS[opType as keyof typeof REMOTE_CONFIG_KEYS];
    const profile = this.selectedProfile();
    const profiles = this.getProfileConfigMap<ProfileConfig>(opType) ?? {};
    const existing = profiles[profile];
    await this.remoteFacade.updateRemoteSettings(this.selectedRemote().name, {
      [configKey]: { ...profiles, [profile]: { ...existing, rclone: change(existing?.rclone) } },
    } as Partial<RemoteSettings>);
  }

  async toggleResync(): Promise<void> {
    if (this.currentOpType() !== 'bisync') return;

    if (this.mode() === 'quickRun') {
      await this.updateQuickRunRclone(rclone => {
        rclone['resync'] = !rclone['resync'];
      });
      return;
    }

    const profile = this.selectedProfile();
    const profiles = this.getProfileConfigMap<BisyncConfig>('bisync') ?? {};
    const existing = profiles[profile];

    await this.remoteFacade.updateRemoteSettings(this.selectedRemote().name, {
      bisyncConfigs: {
        ...profiles,
        [profile]: {
          ...existing,
          rclone: { ...existing?.rclone, resync: !existing?.rclone?.resync },
        },
      },
    });
  }

  private async updateQuickRunRclone(
    mutator: (rclone: Record<string, unknown>) => void
  ): Promise<void> {
    const qr = this.quickRun();
    if (!qr) return;
    const rclone = { ...(qr.config?.rclone ?? {}) };
    mutator(rclone);
    await this.quickRunService.save({
      ...qr,
      config: { ...qr.config, rclone },
    });
  }

  // --- Private Helpers ---

  private getOpState(
    type: SyncOperationType | 'mount' | 'serve'
  ): RemoteOperationState | RemoteServeState | null {
    return (this.selectedRemote().status[type as keyof Omit<RemoteStatus, 'diskUsage'>] ?? null) as
      RemoteOperationState | RemoteServeState | null;
  }

  private isOperationActive(type: string, profileName?: string): boolean {
    const state = this.getOpState(type as SyncOperationType | 'mount' | 'serve');
    if (!state) return false;
    if (type === 'serve') {
      const s = state as RemoteServeState;
      return profileName
        ? (s.serves?.some(sv => profileOf(sv) === profileName) ?? false)
        : !!s.active;
    }
    const op = state as RemoteOperationState;
    return profileName ? !!op.activeProfiles?.[profileName] : !!op.active;
  }

  private getProfileConfigMap<T = unknown>(type: string): Record<string, T> | undefined {
    const configKey = REMOTE_CONFIG_KEYS[type as keyof typeof REMOTE_CONFIG_KEYS];
    if (!configKey) return undefined;
    return this.remoteSettings()[configKey as keyof RemoteSettings] as
      Record<string, T> | undefined;
  }

  private getDryRunState(opType: string, profile: string): boolean {
    if (this.mode() === 'quickRun') {
      const rclone = (this.quickRun()?.config?.rclone ?? {}) as Record<string, unknown>;
      if (opType === 'bisync') return dryRunOf(rclone);
      return dryRunOf(rclone['backend'] ?? rclone);
    }
    if (opType === 'bisync') {
      return dryRunOf(this.getProfileConfigMap<BisyncConfig>('bisync')?.[profile]?.rclone);
    }
    if (operationHas(opType, 'backendProfile')) {
      const backendProfileName = this.currentAppConfig()?.backendProfile || DEFAULT_PROFILE_NAME;
      const backendConfigs =
        (this.remoteSettings()['backendConfigs'] as Record<string, Record<string, unknown>>) ?? {};
      const key = findProfileKey(backendConfigs, backendProfileName);
      return dryRunOf(key === undefined ? undefined : backendConfigs[key]);
    }
    return false;
  }

  private buildSettingsSections(
    type: string,
    titlePrefix: string,
    icon: string,
    group: 'operation' | 'shared'
  ): RemoteSettingsSection[] {
    const profiles = this.getProfileConfigMap(type);
    const names = profiles ? Object.keys(profiles).sort() : [];
    return names.length > 0
      ? names.map(name => ({
          key: `${type}:${name}`,
          title: `${titlePrefix} (${name})`,
          icon,
          group,
        }))
      : [{ key: type, title: titlePrefix, icon, group }];
  }

  private buildPanelConfig(
    section: RemoteSettingsSection,
    settings: RemoteSettings
  ): SettingsPanelConfig {
    const [key, profileName] = section.key.split(':');
    // Note: `settings` is passed in (not read from this.remoteSettings()) so
    // the panel config can be computed once for all sections via the
    // settingsPanelConfigMap computed. We replicate the getProfileConfigMap
    // lookup against the passed-in settings here.
    const configKey = REMOTE_CONFIG_KEYS[
      key as keyof typeof REMOTE_CONFIG_KEYS
    ] as keyof RemoteSettings;
    const profiles = settings[configKey] as Record<string, unknown> | undefined;

    let specificSettings: Record<string, unknown>;
    if (profileName) {
      specificSettings = (profiles?.[profileName] as Record<string, unknown>) ?? {};
    } else if (profiles && (SYNC_TYPES as string[]).includes(key)) {
      const defaultKey = findProfileKey(profiles, DEFAULT_PROFILE_NAME);
      specificSettings = ((defaultKey !== undefined ? profiles[defaultKey] : undefined) ??
        Object.values(profiles)[0] ??
        {}) as Record<string, unknown>;
    } else {
      specificSettings = (profiles as Record<string, unknown>) ?? {};
    }

    return {
      section,
      settings: specificSettings,
      rcloneValueLabels:
        key === 'mount' ? this.automaticMountValueLabels(specificSettings, profileName) : undefined,
    };
  }

  private assignedMountDrive(profileName?: string, quickRunId?: string): string | undefined {
    const mountPoint = quickRunId
      ? this.remoteFacade.mountedRemotes().find(mount => quickRunIdOf(mount) === quickRunId)
          ?.mount_point
      : this.selectedRemote().status.mount.activeProfiles?.[profileName ?? DEFAULT_PROFILE_NAME];
    return mountDriveLetter(mountPoint);
  }

  private automaticMountValueLabels(
    settings: Record<string, unknown>,
    profileName?: string,
    quickRunId?: string
  ): ReadonlyMap<string, string> | undefined {
    const rclone = getRcloneCfg(settings);
    const flat = rclone?.['mountPoint'] === AUTOMATIC_DRIVE;
    const nested =
      (rclone?.['mount'] as Record<string, unknown> | undefined)?.['mountPoint'] ===
      AUTOMATIC_DRIVE;
    if (!flat && !nested) return undefined;

    this._lang();
    const automatic = this.translate.instant('wizards.appOperation.mountAutomaticDrive');
    const drive = this.assignedMountDrive(profileName, quickRunId);
    const label = drive ? `${automatic} · ${drive}` : automatic;
    const labels = new Map<string, string>();
    if (flat) labels.set('mountPoint', label);
    if (nested) labels.set('mount.mountPoint', label);
    return labels;
  }

  private buildControlConfig(
    type: PrimaryActionType,
    config: ProfileConfig,
    profileName?: string
  ): OperationControlConfig {
    const metadata = OPERATION_METADATA[type];
    const isActive =
      this.mode() === 'quickRun'
        ? this.isQuickRunRunning()
        : this.isOperationActive(type, profileName);
    const actionMatch = findInFlightAction(this.actionInProgress(), type, profileName);
    const qr = this.mode() === 'quickRun' ? this.quickRun() : null;
    const quickRunAction = qr ? this.quickRunService.actionInProgress()[qr.id] : undefined;
    const actionType = quickRunAction || actionMatch?.type;
    const isLoading = !!actionType;
    const t = (key: string, params?: object): string => this.translate.instant(key, params);
    const opLabel = t(metadata.typeLabel || metadata.label);
    const isMount = type === 'mount';

    const rawRclone = (config.rclone || {}) as Record<string, unknown>;
    const opData = (rawRclone[type] as Record<string, unknown> | undefined) ?? rawRclone;
    const resolvedSource = (extractProfileSource(opData) ?? extractProfileSource(rawRclone)) as
      string | undefined;
    const isSafMount =
      isMount &&
      (opData['mountType'] === 'saf' ||
        rawRclone['mountType'] === 'saf' ||
        String(opData['mountPoint'] ?? rawRclone['mountPoint'] ?? '').startsWith('saf://'));
    const rawDest = isSafMount
      ? `saf://${this.selectedRemote().name}`
      : ((extractProfileDest(opData) ?? extractProfileDest(rawRclone)) as string | undefined);
    const isAutomaticMount = isMount && rawDest === AUTOMATIC_DRIVE;
    const resolvedDest = isAutomaticMount
      ? isActive
        ? this.assignedMountDrive(profileName, qr?.id)
        : undefined
      : rawDest;

    const pathConfig: PathDisplayConfig =
      type === 'serve'
        ? {
            source: resolvedSource ?? t('dashboard.appDetail.notConfigured'),
            destination: `${((opData['type'] as string) ?? (rawRclone['type'] as string) ?? 'http').toUpperCase()} at ${(opData['addr'] as string) ?? (rawRclone['addr'] as string) ?? t('dashboard.appDetail.default')}`,
            sourceLabel: t('dashboard.appDetail.serving'),
            destinationLabel: t('dashboard.appDetail.accessibleVia'),
            showOpenButtons: true,
            hasSource: !!resolvedSource,
            hasDestination: false,
            isDestinationActive: isActive,
          }
        : {
            source: resolvedSource ?? t('dashboard.appDetail.notConfigured'),
            destination: this.normalizeSinglePath(
              resolvedDest ??
                t(
                  isAutomaticMount
                    ? 'wizards.appOperation.mountAutomaticDrive'
                    : 'dashboard.appDetail.notConfigured'
                )
            ),
            showOpenButtons: true,
            isDestinationActive: !isMount || (isActive && (!isAutomaticMount || !!resolvedDest)),
            actionInProgress: (actionType as RemoteAction) ?? undefined,
            hasSource: !!resolvedSource,
            hasDestination: !!resolvedDest,
            hideDestination: isSourceOnlyOperation(type),
          };

    return {
      operationType: type,
      isActive,
      isLoading,
      tone: metadata.tone,
      pathConfig,
      primaryButtonLabel: isLoading
        ? t(isMount ? 'dashboard.appDetail.mount' : 'dashboard.appDetail.starting', { op: opLabel })
        : t(isMount ? 'dashboard.appDetail.mount' : 'dashboard.appDetail.start', { op: opLabel }),
      secondaryButtonLabel: isLoading
        ? t(isMount ? 'dashboard.appDetail.unmounting' : 'dashboard.appDetail.stopping', {
            op: opLabel,
          })
        : t(isMount ? 'dashboard.appDetail.unmount' : 'dashboard.appDetail.stop', { op: opLabel }),
      primaryIcon: metadata.icon,
      secondaryIcon: isMount ? 'eject' : 'stop',
      actionInProgress: (actionType as RemoteAction) ?? undefined,
      operationDescription: metadata.description ? t(metadata.description) : undefined,
      profileName,
    };
  }

  private normalizeSinglePath(path: string | string[]): string {
    return Array.isArray(path) ? path[0] || '' : path;
  }
}

function parseDateValue(value?: string | null): Date | undefined {
  if (!value) return undefined;
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? undefined : parsed;
}
