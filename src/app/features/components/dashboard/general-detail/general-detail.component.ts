import {
  Component,
  inject,
  input,
  signal,
  computed,
  output,
  resource,
  DestroyRef,
  ChangeDetectionStrategy,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { MatExpansionModule } from '@angular/material/expansion';
import { MatCardModule } from '@angular/material/card';
import { TitleCasePipe } from '@angular/common';
import {
  DiskUsage,
  JobsPanelConfig,
  PrimaryActionType,
  SettingsPanelConfig,
  StopJobEvent,
  StartJobEvent,
  RemoteStatus,
  RemoteOperationState,
  RemoteServeState,
  ActionViewModel,
  ACTION_CONFIGS,
  STANDARD_MODAL_SIZE,
  MODE_DEFAULTS,
  OPERATION_META,
  OpenInFilesEvent,
  isOperationActionInProgress,
  availableOverviewOrigins,
  matchesOriginFilter,
  isEnvironmentRemote,
  sharedClientIdNotice,
} from '@app/types';
import { DiskUsagePanelComponent } from '../../../../shared/detail-shared/disk-usage-panel/disk-usage-panel.component';
import { JobsPanelComponent } from '../../../../shared/detail-shared/jobs-panel/jobs-panel.component';
import { SettingsPanelComponent } from '../../../../shared/detail-shared/settings-panel/settings-panel.component';
import { OriginFilterBarComponent } from '../../../../shared/overviews-shared/origin-filter-bar/origin-filter-bar.component';
import { AutomationCardComponent } from '../../../../shared/detail-shared/automation-card/automation-card.component';
import { ModalService } from 'src/app/services/ui/modal.service';
import { IconService } from 'src/app/services/ui/icon.service';
import { AutomationService } from 'src/app/services/operations/automation.service';
import { WorkflowStorageService } from 'src/app/services/flow/workflow-storage.service';
import { RemoteFacadeService } from 'src/app/services/facade/remote-facade.service';
import { PathService } from 'src/app/services/infrastructure/platform/path.service';
import { TranslatePipe } from '@ngx-translate/core';
import { MatDialog } from '@angular/material/dialog';
import {
  ItemOrderVisibilityModalComponent,
  ItemOrderVisibilityResult,
  buildActionOrderItems,
} from 'src/app/features/modals/item-order-visibility-modal/item-order-visibility-modal.component';

import { QuickRunCardComponent } from '../../../../flow/quick-run/quick-run-card/quick-run-card.component';
import { QuickRunService } from 'src/app/services/flow/quick-run.service';
import { QuickRun } from '@app/types';
import { STATUS_INDICATOR_META } from 'src/app/shared/overviews-shared/remote-card/remote-card.types';

import { PillDirective } from '../../../../shared/directives/pill.directive';
import { AlertBannerComponent } from '../../../../shared/components/alert-banner/alert-banner.component';
@Component({
  selector: 'app-general-detail',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    TitleCasePipe,
    MatCardModule,
    MatIconModule,
    MatButtonModule,
    MatExpansionModule,
    SettingsPanelComponent,
    DiskUsagePanelComponent,
    JobsPanelComponent,
    TranslatePipe,
    AutomationCardComponent,
    OriginFilterBarComponent,
    QuickRunCardComponent,
    PillDirective,
    AlertBannerComponent,
  ],
  templateUrl: './general-detail.component.html',
  styleUrl: './general-detail.component.scss',
})
export class GeneralDetailComponent {
  protected readonly statusIndicatorMeta = STATUS_INDICATOR_META;
  protected readonly iconService = inject(IconService);
  private readonly automationService = inject(AutomationService);
  private readonly remoteFacade = inject(RemoteFacadeService);
  private readonly quickRunService = inject(QuickRunService);
  private readonly workflowStorage = inject(WorkflowStorageService);
  private readonly pathService = inject(PathService);
  private readonly dialog = inject(MatDialog);
  private readonly modalService = inject(ModalService);
  private readonly destroyRef = inject(DestroyRef);

  // Inputs
  readonly showStatusIndicators = input<boolean>(true);
  readonly showQuickRuns = input<boolean>(false);

  // State
  protected readonly selectedRemote = computed(() => {
    const remote = this.remoteFacade.selectedRemote();
    if (!remote) throw new Error('[GeneralDetail] Selected remote is required');
    return remote;
  });

  protected readonly sharedClientId = computed(() =>
    sharedClientIdNotice(this.selectedRemote().config)
  );

  readonly openRemoteConfigModal = output<{
    editTarget?: string;
  }>();
  readonly stopJob = output<StopJobEvent>();
  readonly startJob = output<StartJobEvent>();
  readonly deleteJob = output<number>();
  readonly retryDiskUsage = output<void>();
  readonly selectQuickRun = output<QuickRun>();

  // State
  private readonly allAutomations = this.automationService.automations;

  readonly remoteQuickRuns = computed(() =>
    this.quickRunService.quickRuns().filter(qr => qr.remoteName === this.selectedRemote().name)
  );

  onSelectQuickRunById(id: string): void {
    const qr = this.remoteQuickRuns().find(q => q.id === id);
    if (qr) {
      this.selectQuickRun.emit(qr);
    }
  }

  onStartQuickRun(qr: QuickRun): void {
    void this.quickRunService.start(qr.id);
  }

  onStopQuickRun(qr: QuickRun): void {
    void this.quickRunService.stop(qr.id);
  }

  onEditQuickRun(qr: QuickRun): void {
    this.quickRunService.openEditor(qr);
  }

  onCreateQuickRunForRemote(): void {
    this.quickRunService.openEditor(undefined, undefined, this.selectedRemote().name);
  }

  openWizard(): void {
    this.modalService.openWizard({ remoteName: this.selectedRemote().name });
  }

  onOpenQuickRunInFiles(event: OpenInFilesEvent | string, qr?: QuickRun): void {
    if (typeof event === 'string' && qr) {
      void this.remoteFacade.openRemoteInFiles(qr.remoteName, event, undefined, qr.operationType);
    } else if (typeof event !== 'string') {
      void this.remoteFacade.openRemoteInFiles(
        event.remoteName,
        event.path,
        event.profileName,
        event.operationType
      );
    }
  }

  // Derivations
  /**
   * Every job that reads or writes this remote. A job names one remote only, and the file
   * browser names it the way rclone writes it (`drive:`), so its paths are checked as well.
   */
  readonly jobs = computed(() => {
    const name = this.selectedRemote().name;
    const onRemote = (fs: string): boolean =>
      !this.pathService.isLocalPath(fs) && this.pathService.getRemoteNameFromFs(fs) === name;
    return this.remoteFacade
      .jobs()
      .filter(job => [job.remote_name, job.destination, job.source].flat().some(onRemote));
  });
  /**
   * This remote's automations, plus the workflows that mention it. A workflow has no remote of its
   * own, so the backend, which reads the workflows, says which ones use this remote.
   */
  private readonly scopedAutomations = computed(() => {
    const remote = this.selectedRemote();
    if (!remote) return [];
    const workflows = this.remoteWorkflowIds();
    return this.allAutomations().filter(
      automation =>
        automation.remoteName === remote.name ||
        (automation.args?.source === 'workflow' && workflows.has(automation.id))
    );
  });

  readonly automationOrigins = computed(() =>
    availableOverviewOrigins(
      this.scopedAutomations().map(automation => ({ origin: automation.args?.source }))
    )
  );

  readonly automationOriginFilter = signal('all');

  readonly selectedAutomationOrigin = computed(() => {
    const filter = this.automationOriginFilter();
    return this.automationOrigins().some(origin => origin === filter) ? filter : 'all';
  });

  readonly remoteAutomations = computed(() => {
    const filter = this.selectedAutomationOrigin();
    return this.scopedAutomations().filter(automation =>
      matchesOriginFilter({ origin: automation.args?.source }, filter)
    );
  });

  readonly hasAutomations = computed(() => this.scopedAutomations().length > 0);

  readonly viewActionConfigs = computed<ActionViewModel[]>(() => {
    const remote = this.selectedRemote();
    const selectedActions =
      remote.primaryActions && remote.primaryActions.length > 0
        ? remote.primaryActions
        : MODE_DEFAULTS['general'];

    const actions = this.remoteFacade.actionInProgress()[remote.name] ?? [];

    const models: ActionViewModel[] = [];
    selectedActions.forEach((key, index) => {
      const config = ACTION_CONFIGS.find(c => c.key === key);
      const meta = OPERATION_META[key];
      if (!config || !meta) return;

      const position = index + 1;
      const isActive = config.getActiveState(remote);
      const tooltip = isActive ? meta.stopTooltip : meta.startTooltip;
      const icon = isActive ? meta.stopIcon : meta.startIcon;

      const isLoading = isOperationActionInProgress(actions, key);

      models.push({
        key: config.key,
        label: key === 'mount' && isActive ? tooltip : config.label,
        icon,
        isSelected: true,
        isActive,
        position,
        canInteract: !isLoading,
        isLoading,
        tooltip,
      });
    });
    return models;
  });

  readonly remoteConfigurationPanelConfig = computed<SettingsPanelConfig>(() => ({
    section: {
      key: 'remote-config',
      title: 'dashboard.generalDetail.remoteConfiguration',
      icon: 'wrench',
    },
    settings: this.selectedRemote().config,
    buttonLabel: 'dashboard.generalDetail.editConfiguration',
    readOnlyNote: isEnvironmentRemote(this.selectedRemote().config)
      ? 'detailShared.settings.environmentRemote'
      : undefined,
  }));

  readonly diskUsageConfig = computed<DiskUsage>(() => this.selectedRemote().status.diskUsage);
  protected readonly signInRemote = computed(() =>
    this.remoteFacade.remoteToSignIn(this.diskUsageConfig().errorMessage)
  );

  readonly jobsPanelConfig = computed<JobsPanelConfig>(() => ({
    jobs: this.jobs(),
  }));

  private readonly selectedRemoteName = computed(() => this.selectedRemote().name);

  /** The workflows that mention this remote; asked again when workflows or Quick Runs change. */
  private readonly remoteWorkflows = resource({
    params: () => ({
      remote: this.selectedRemoteName(),
      workflows: this.workflowStorage.workflows(),
      quickRuns: this.quickRunService.quickRuns(),
    }),
    loader: ({ params }) => this.workflowStorage.listWorkflowsUsingRemote(params.remote),
  });
  private readonly remoteWorkflowIds = computed(
    () =>
      new Set((this.remoteWorkflows.hasValue() ? this.remoteWorkflows.value() : []).map(w => w.id))
  );

  // --- Actions ---

  onChipClick(vc: ActionViewModel): void {
    if (vc.isLoading || !vc.canInteract) return;
    this.onToggleAction(vc.key);
  }

  onToggleAction(actionKey: PrimaryActionType): void {
    const remote = this.selectedRemote();
    const status = remote.status[actionKey as keyof Omit<RemoteStatus, 'diskUsage'>] as
      RemoteOperationState | RemoteServeState | undefined;
    const isActive = !!status?.active;

    if (isActive) {
      const activeProfiles = status?.activeProfiles;
      const profileName = activeProfiles ? (Object.keys(activeProfiles)[0] ?? '') : '';
      if (!profileName) return;
      this.stopJob.emit({
        type: actionKey,
        remoteName: remote.name,
        profileName,
      });
    } else {
      const configured = status?.configuredProfiles as string[] | undefined;
      if (!configured || configured.length === 0) return;
      if (configured.length === 1) {
        this.startJob.emit({
          type: actionKey,
          remoteName: remote.name,
          profileName: configured[0],
        });
      }
    }
  }

  protected async signInAgain(remote: string): Promise<void> {
    await this.remoteFacade.signInAgain(remote);
    this.retryDiskUsage.emit();
  }

  onEditRemoteConfiguration(): void {
    this.openRemoteConfigModal.emit({
      editTarget: 'remote',
    });
  }

  onConfigureActions(): void {
    const remote = this.selectedRemote();
    if (!remote) return;

    const currentPrimary = remote.primaryActions?.length
      ? remote.primaryActions
      : (MODE_DEFAULTS.general as PrimaryActionType[]);
    const items = buildActionOrderItems(currentPrimary);
    const defaultItems = buildActionOrderItems(MODE_DEFAULTS.general as PrimaryActionType[]);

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
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(async (result: ItemOrderVisibilityResult<PrimaryActionType> | undefined) => {
        if (!result) return;
        try {
          await this.remoteFacade.updateRemoteSettings(remote.name, {
            primaryActions: result.isReset ? [] : (result.orderedVisibleIds as PrimaryActionType[]),
          });
        } catch (error) {
          console.error('Failed to update primary actions:', error);
        }
      });
  }

  // --- Automation Helpers ---

  onOpenAutomationInFiles(path: string): void {
    const { remote: remoteName, path: relativePath } = this.pathService.splitFsPath(path);
    void this.remoteFacade.openRemoteInFiles(remoteName, relativePath);
  }
}
