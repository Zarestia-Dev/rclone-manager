import { inject, Injectable } from '@angular/core';
import { TranslateService } from '@ngx-translate/core';
import {
  Automation,
  DiskUsage,
  getOperationDef,
  JOB_STATUS,
  JobInfo,
  JobStatus,
  OPERATION_REGISTRY,
  OperationDefinition,
  Entry,
  PillTone,
  PrimaryActionType,
  QuickRun,
  Remote,
  SettingMetadata,
  tabOfOperation,
} from '@app/types';
import { WorkflowDefinition } from 'src/app/flow/workflow/types/workflow.types';
import { RemoteFacadeService } from 'src/app/services/facade/remote-facade.service';
import { QuickRunService } from 'src/app/services/flow/quick-run.service';
import { WorkflowEngineService } from 'src/app/services/flow/workflow-engine.service';
import { WorkflowStorageService } from 'src/app/services/flow/workflow-storage.service';
import { AppNavigationService } from 'src/app/services/ui/app-navigation.service';
import { IconService } from 'src/app/services/ui/icon.service';
import { ModalService } from 'src/app/services/ui/modal.service';
import { NautilusService } from 'src/app/services/ui/nautilus.service';
import { NavigationDispatcherService } from 'src/app/services/ui/navigation-dispatcher.service';
import { AwayRun } from 'src/app/services/ui/tia-away.service';
import { TiaProblem, TiaProblemsService } from 'src/app/services/ui/tia-problems.service';
import { DownloadService } from 'src/app/services/operations/download.service';
import { JobManagementService } from 'src/app/services/operations/job-management.service';
import { isMobile } from 'src/app/services/infrastructure/platform/api-client.service';
import { PathService } from 'src/app/services/infrastructure/platform/path.service';
import { FileViewerService } from 'src/app/services/ui/file-viewer.service';
import { ExistingSetup, goalTone, WizardGoal } from 'src/app/shared/utils/wizard.util';
import { FormatEtaPipe } from 'src/app/shared/pipes/format-eta.pipe';
import { FormatFileSizePipe } from 'src/app/shared/pipes/format-file-size.pipe';
import { MAIN_SHORTCUTS } from 'src/app/shared/models/shortcut-definitions';
import { TiaCommand } from './tia-commands.service';
import { MachineDisk } from './tia-disks.service';
import { TiaFileSearchService } from './tia-file-search.service';
import { TiaPlanService } from './tia-plan.service';

/** A button beside a result. */
export interface TiaAction {
  readonly icon: string;
  readonly label: string;
  readonly tone?: PillTone;
  readonly busy?: boolean;
  /** Leads to another place, so the panel closes first; otherwise its effect shows in the row. */
  readonly leaves: boolean;
  readonly run: () => unknown;
}

export interface TiaResult {
  readonly id: string;
  readonly icon: string;
  readonly tone?: PillTone;
  readonly title: string;
  readonly detail?: string;
  /** How far it is while it runs. Read where it is shown, so that no search runs again for it. */
  readonly progress?: () => string;
  /** Answers what the query means, not its words, so no words are marked in it. */
  readonly wish?: boolean;
  /** The keys that do the same from anywhere; none on a phone. */
  readonly shortcut?: string;
  readonly actions?: readonly TiaAction[];
  /** As in TiaAction, for `open`. */
  readonly leaves: boolean;
  /** Goes to what was found. It never starts or changes anything by itself. */
  readonly open: () => unknown;
}

/** What the wizard can do, in words. */
export interface GoalWords {
  readonly goal: WizardGoal;
  readonly title: string;
  readonly description: string;
}

const ENDED: Readonly<Record<Exclude<JobStatus, 'Running'>, string>> = {
  Completed: 'fileBrowser.operations.completed',
  Failed: 'fileBrowser.operations.failed',
  Stopped: 'fileBrowser.operations.cancelled',
};

/** Shows the things of the app as results: what they are, where they lead and what can be done. */
@Injectable()
export class TiaResultsService {
  private readonly translate = inject(TranslateService);
  private readonly remotes = inject(RemoteFacadeService);
  private readonly quickRuns = inject(QuickRunService);
  private readonly workflows = inject(WorkflowStorageService);
  private readonly workflowEngine = inject(WorkflowEngineService);
  private readonly navigation = inject(AppNavigationService);
  private readonly dispatcher = inject(NavigationDispatcherService);
  private readonly nautilus = inject(NautilusService);
  private readonly modal = inject(ModalService);
  private readonly icons = inject(IconService);
  private readonly files = inject(TiaFileSearchService);
  private readonly fileViewer = inject(FileViewerService);
  private readonly downloads = inject(DownloadService);
  private readonly paths = inject(PathService);
  private readonly problems = inject(TiaProblemsService);
  private readonly fileSize = inject(FormatFileSizePipe);
  private readonly plans = inject(TiaPlanService);
  private readonly jobs = inject(JobManagementService);
  private readonly eta = inject(FormatEtaPipe);

  /** An automation as the profile, Quick Run or workflow it belongs to, with its times. */
  automationResult(automation: Automation): TiaResult | null {
    const { id, args, remoteName, profileName: name, automationType, status } = automation;
    let result: TiaResult | null = null;
    if (args.source === 'workflow') {
      const workflow = this.workflows.workflows().find(one => one.id === id);
      result = workflow ? this.workflowResult(workflow) : null;
    } else if (automationType) {
      const kind = args.source === 'quickrun' ? 'quick_run' : 'profile';
      result = this.setupResult({ kind, id, name, remoteName, operationType: automationType });
    }
    if (!result) return null;
    const next = status === 'enabled' && this.plans.relative(automation.nextRun);
    const last = this.plans.relative(automation.lastRun);
    const times = [
      status !== 'enabled' && this.text(`automation.status.${status}`),
      next && this.translate.instant('automation.card.nextRun', { time: next }),
      automation.watchEnabled && this.text('automation.card.onChange'),
      automation.autoStart && this.text('automation.card.onAppStart'),
      last && this.translate.instant('automation.card.lastRun', { time: last }),
    ];
    return { ...result, detail: times.filter(Boolean).join(' · '), wish: true };
  }

  spaceText({ total, used, free, loading, error, notSupported }: DiskUsage): string {
    if (notSupported) return this.text('detailShared.diskUsage.notSupported');
    if (error) return this.text('detailShared.diskUsage.errorLoading');
    if (loading) return this.text('fileBrowser.properties.checking');
    const size = (bytes: number): string => this.fileSize.transform(bytes);
    if (free !== undefined && total) {
      const params = { free: size(free), total: size(total) };
      return this.translate.instant('modals.tia.ask.free', params);
    }
    // Some clouds have no limit, or do not tell it.
    return this.translate.instant('modals.tia.ask.used', { used: size(used ?? 0) });
  }

  diskResult({ path, label, free, total }: MachineDisk): TiaResult {
    const { remote, remainder } = this.paths.splitLocalPath(path);
    return {
      id: `disk:${path}`,
      icon: 'hard-drive',
      title: this.text(label),
      detail: this.spaceText({ free, total }),
      wish: true,
      leaves: true,
      open: () => this.nautilus.newNautilusWindow(remote, remainder || null),
    };
  }

  lastRun(job: JobInfo | null, operation: OperationDefinition | undefined): string {
    if (!job) return operation?.isSyncType ? this.text('modals.tia.ask.noneLast') : '';
    if (job.status === JOB_STATUS.Running) return this.progress(job);
    return [this.text(ENDED[job.status]), this.plans.relative(job.end_time ?? job.start_time)]
      .filter(Boolean)
      .join(' · ');
  }

  /** A sentence to try: it goes into the box, where it can be changed. */
  exampleResult(text: string): TiaResult {
    return {
      id: `example:${text}`,
      icon: 'message',
      title: text,
      wish: true,
      leaves: false,
      open: () => this.plans.query.set(text),
    };
  }

  problemResult(problem: TiaProblem): TiaResult {
    return {
      id: `problem:${problem.id}`,
      icon: 'circle-exclamation',
      tone: 'warn',
      title: problem.name,
      // The group and the name say that it failed; only a reason adds to it.
      detail:
        problem.reason ??
        (problem.reasonKey ? this.translate.instant(problem.text, problem.params) : undefined),
      leaves: true,
      open: problem.details,
      actions: [
        {
          icon: problem.icon,
          label: this.text(problem.action),
          leaves: problem.leaves,
          run: () => this.problems.follow(problem),
        },
      ],
    };
  }

  awayResult({ key, name, times, at, failed, details }: AwayRun): TiaResult {
    return {
      id: `away:${key}`,
      icon: failed ? 'circle-exclamation' : 'check-circle',
      tone: failed ? 'warn' : 'primary',
      title: name,
      detail: [this.plans.relative(at), times > 1 && `×${times}`].filter(Boolean).join(' · '),
      leaves: true,
      open: details,
    };
  }

  remoteResult(remote: Remote): TiaResult {
    return {
      id: `remote:${remote.name}`,
      icon: this.icons.getIconName(remote.type),
      title: remote.name,
      detail: remote.type,
      leaves: true,
      open: () => this.dispatcher.navigateToRemote(remote.name),
      actions: [
        ...(this.nautilus.shownRemote() === remote.name
          ? []
          : [
              {
                icon: 'folder-open',
                label: this.text('overviews.remoteCard.browse'),
                leaves: true,
                run: () => this.nautilus.newNautilusWindow(remote.name, null),
              },
            ]),
        {
          icon: 'search',
          label: this.translate.instant('modals.tia.searchFilesIn', { remote: remote.name }),
          leaves: false,
          run: () => this.files.enter(remote.name),
        },
      ],
    };
  }

  startFileSearch(remote: string, query: string): TiaResult {
    return {
      id: `files:${remote}`,
      icon: 'search',
      title: this.translate.instant('modals.tia.searchFilesIn', { remote }),
      leaves: false,
      open: (): Promise<void> => {
        if (this.files.remote() !== remote) this.files.enter(remote);
        return this.files.start(query);
      },
    };
  }

  fileResult(remote: string, root: string, file: Entry, canLink: boolean): TiaResult {
    const folder = this.paths.getParentPath(file.Path, 'posix');
    const browse = (path: string): Promise<void> =>
      this.nautilus.newNautilusWindow(remote, path || null);
    return {
      id: `file:${file.Path}:${file.ID}`,
      icon: this.icons.getIconForEntry(file),
      tone: file.IsDir ? 'accent' : undefined,
      title: file.Name,
      detail: `${root}${folder}`,
      // A file opens on top of the panel, so the next one can be looked at after it.
      leaves: file.IsDir,
      open: () => (file.IsDir ? browse(file.Path) : this.fileViewer.open([file], 0, root, false)),
      actions: [
        {
          icon: 'folder-open',
          label: this.text('modals.tia.showInFolder'),
          leaves: true,
          run: () => browse(folder),
        },
        {
          icon: 'download',
          label: this.text(
            file.IsDir ? 'nautilus.contextMenu.downloadZip' : 'nautilus.contextMenu.download'
          ),
          leaves: false,
          // The service reports a failure to the user itself.
          run: () => this.downloads.download(root, file, false).catch(() => undefined),
        },
        ...(canLink
          ? [
              {
                icon: 'link',
                label: this.text('nautilus.contextMenu.copyPublicLink'),
                leaves: false,
                run: () => this.remotes.copyPublicLink(root, file.Path),
              },
            ]
          : []),
      ],
    };
  }

  profileResult(
    remote: Remote,
    operation: OperationDefinition & { readonly key: PrimaryActionType },
    label: string,
    profile: string
  ): TiaResult {
    const type = operation.key;
    const running = profile in (remote.status[type].activeProfiles ?? {});
    const inProgress = this.remotes.actionInProgress()[remote.name] ?? [];
    const busy = inProgress.some(a => a.operationType === type && a.profileName === profile);
    return {
      id: `profile:${remote.name}:${type}:${profile}`,
      icon: operation.icon,
      tone: operation.tone,
      title: profile,
      detail: `${label} · ${remote.name}`,
      progress: running
        ? (): string => this.progress(this.jobs.getLatestJobForRemote(remote.name, profile, type))
        : undefined,
      leaves: true,
      open: () =>
        this.dispatcher.navigateToRemote(remote.name, tabOfOperation(type), {
          operationType: type,
          name: profile,
        }),
      actions: [
        this.runAction(operation, running, busy, () =>
          running
            ? this.remotes.stopJob(remote.name, type, undefined, profile)
            : this.remotes.startJob(remote.name, type, profile)
        ),
      ],
    };
  }

  /** How much is done and how long the rest takes; empty as long as rclone does not know. */
  private progress(job: JobInfo | null): string {
    if (job?.status !== JOB_STATUS.Running || !job.stats.totalBytes) return '';
    const { bytes, totalBytes, eta } = job.stats;
    const done = `${this.fileSize.transform(bytes)} / ${this.fileSize.transform(totalBytes)}`;
    if (!(eta > 0)) return done;
    const params = { time: this.eta.transform(eta) };
    return `${done} · ${this.translate.instant('fileBrowser.operations.timeLeft', params)}`;
  }

  /** The button that starts what a result stands for, or stops it while it runs. */
  private runAction(
    operation: OperationDefinition | undefined,
    running: boolean,
    busy: boolean,
    toggle: () => Promise<unknown>
  ): TiaAction {
    return {
      icon: running ? (operation?.stopIcon ?? 'stop') : 'play',
      label: this.text(
        (running ? operation?.stopTooltip : operation?.startTooltip) ??
          (running ? 'actions.stop' : 'actions.start')
      ),
      tone: running ? 'warn' : operation?.tone,
      busy,
      leaves: false,
      // The services report a failure to the user themselves.
      run: () => toggle().catch(error => console.error('[Tia] Action failed:', error)),
    };
  }

  quickRunResult({ id, name, remoteName, operationType }: QuickRun): TiaResult {
    const operation = getOperationDef(operationType);
    const running = this.quickRuns.runningIds().has(id);
    const missing = this.remotes.isRemoteMissing(remoteName);
    return {
      id: `quickRun:${id}`,
      icon: operation?.icon ?? 'quick-run',
      tone: operation?.tone,
      title: name,
      detail: `${this.text(operation?.typeLabel)} · ${remoteName}`,
      progress: running
        ? (): string => this.progress(this.jobs.getLatestJobForQuickRun(id))
        : undefined,
      leaves: true,
      open: () => this.dispatcher.navigateToQuickRun(id),
      actions: missing
        ? undefined
        : [
            this.runAction(operation, running, id in this.quickRuns.actionInProgress(), () =>
              running ? this.quickRuns.stop(id) : this.quickRuns.start(id)
            ),
          ],
    };
  }

  /** A setup of the wizard as the Quick Run or the profile it is; null once it is gone. */
  setupResult({
    kind,
    id,
    name,
    remoteName,
    operationType,
  }: Pick<
    ExistingSetup,
    'kind' | 'id' | 'name' | 'remoteName' | 'operationType'
  >): TiaResult | null {
    if (kind === 'quick_run') {
      const quickRun = this.quickRuns.quickRuns().find(one => one.id === id);
      return quickRun ? this.quickRunResult(quickRun) : null;
    }
    const remote = this.remotes.getRemote(remoteName);
    const operation = OPERATION_REGISTRY.find(({ key }) => key === operationType);
    return remote && operation
      ? this.profileResult(remote, operation, this.text(operation.typeLabel), name)
      : null;
  }

  workflowResult(workflow: WorkflowDefinition): TiaResult {
    const running = this.workflowEngine.isRunning(workflow.id);
    return {
      id: `workflow:${workflow.id}`,
      icon: 'workflow',
      title: workflow.name,
      detail: workflow.description,
      leaves: true,
      open: () => this.dispatcher.navigateToWorkflow(workflow.id),
      actions: [
        this.runAction(undefined, running, false, () =>
          running
            ? this.workflowEngine.stopWorkflow(workflow.id)
            : this.workflowEngine.executeWorkflow(workflow)
        ),
      ],
    };
  }

  goalResult(
    { goal, title, description }: GoalWords,
    wish: boolean,
    remote = this.navigation.remoteHere()
  ): TiaResult {
    return {
      id: `goal:${goal.id}`,
      icon: goal.icon,
      tone: goalTone(goal),
      title,
      detail: [remote, description].filter(Boolean).join(' · '),
      wish,
      leaves: false,
      open: () => this.plans.setup.set({ goal: goal.id, remoteName: remote ?? undefined }),
    };
  }

  /** Adds the cloud a wish needs, and goes on with the wish in the wizard. */
  addForGoal(
    goal: WizardGoal,
    provider?: { readonly name: string; readonly description: string }
  ): TiaResult {
    return {
      id: 'goal:add',
      icon: provider ? this.icons.getIconName(provider.name) : 'plus',
      title: provider
        ? this.translate.instant('modals.tia.addFirst', { provider: provider.description })
        : this.text('modals.remoteConfig.title.add'),
      detail: this.translate.instant('modals.tia.addThen', {
        goal: this.text(`modals.wizard.goals.${goal.id}.title`),
      }),
      wish: true,
      leaves: true,
      open: () =>
        this.modal.openRemoteConfig({
          remoteType: provider?.name,
          wizardResume: { goal: goal.id },
        }),
    };
  }

  settingResult(
    fullKey: string,
    category: string,
    title: string,
    page: string,
    meta: SettingMetadata
  ): TiaResult {
    return {
      id: `setting:${fullKey}`,
      icon: 'gear',
      title,
      detail: [this.text(page), this.text(meta.metadata?.description)].filter(Boolean).join(' · '),
      leaves: true,
      open: () =>
        this.modal.openPreferences(category === 'nautilus' ? 'nautilus' : undefined, title),
    };
  }

  commandResult({ id, icon, label, run }: TiaCommand): TiaResult {
    return {
      id: `command:${id}`,
      icon,
      title: this.text(label),
      shortcut: isMobile()
        ? undefined
        : MAIN_SHORTCUTS.find(shortcut => shortcut.actionId === id)?.keys,
      leaves: true,
      open: run,
    };
  }

  private text(key: string | undefined): string {
    return key ? this.translate.instant(key) : '';
  }
}
