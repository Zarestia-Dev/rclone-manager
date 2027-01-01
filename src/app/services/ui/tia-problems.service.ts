import { computed, effect, inject, Injectable, signal, untracked } from '@angular/core';
import { TranslateService } from '@ngx-translate/core';
import {
  Automation,
  DEFAULT_PROFILE_NAME,
  getExecutionOrigin,
  JOB_STATUS,
  JobInfo,
  JobStatus,
  getOperationDef,
  JobActionType,
  OPERATION_REGISTRY,
  PrimaryActionType,
  Remote,
  RepairSheetType,
  tabOfOperation,
} from '@app/types';
import { RemoteFacadeService } from '../facade/remote-facade.service';
import { QuickRunService } from '../flow/quick-run.service';
import { WorkflowEngineService } from '../flow/workflow-engine.service';
import { WorkflowStorageService } from '../flow/workflow-storage.service';
import { BackendTranslationService } from '../i18n/backend-translation.service';
import { formatDate } from '../i18n/locale-format';
import { AndroidPermissionsService } from '../infrastructure/platform/android-permissions.service';
import { SystemHealthService } from '../infrastructure/maintenance/system-health.service';
import { BackendService } from '../infrastructure/system/backend.service';
import { AutomationService } from '../operations/automation.service';
import { JobManagementService, profileKey } from '../operations/job-management.service';
import { AppSettingsService } from '../settings/app-settings.service';
import { ModalService, RemoteConfigModalOptions } from './modal.service';
import { NavigationDispatcherService } from './navigation-dispatcher.service';
import { LocalStorageService } from './state/local-storage.service';
import { UiStateService } from './state/ui-state.service';
import { TiaGuideService } from './tia-guide.service';
import { TiaTip } from './tia-tips.service';

/** Something that failed, with the button that leads to the fix. */
export interface TiaProblem extends TiaTip {
  /** The run that failed; a later failure of the same thing is another run. */
  readonly run: string;
  /** What failed, as the user knows it. */
  readonly name: string;
  /** What the reason is; empty when the app has no words for it. */
  readonly reasonKey: string;
  /** The whole error, in the user's language. */
  readonly cause: string;
  /** The fix is somewhere else; otherwise it runs again where the user is. */
  readonly leaves: boolean;
  readonly details: () => unknown;
}

/** How the last run of something ended. */
interface Outcome {
  readonly at: string;
  readonly status: JobStatus;
  readonly error?: unknown;
  /** Shows more about it; missing when it was refused before there was anything to show. */
  readonly details?: () => unknown;
  /** A job ran, so the page of its remote lists the failure. */
  readonly listed?: boolean;
  /** Runs what was due at this time but never started, because the app was closed. */
  readonly missed?: () => Promise<unknown>;
}

/** Something that is set up here and can run. */
interface Target {
  /** `profileKey` of a profile, or the id of a Quick Run or a workflow. */
  readonly key: string;
  readonly name: string;
  readonly running: boolean;
  /** A mount or a serve: it has worked as soon as it runs. */
  readonly staysOpen: boolean;
  /** The remote to look at when its sign-in ran out and the error names none. */
  readonly remote?: Remote;
  /** Goes to where it is in the app. */
  readonly show: () => unknown;
  readonly runAgain: () => Promise<unknown>;
  /** Opens its settings; a workflow is changed where its details are. */
  readonly edit?: () => unknown;
}

interface Failure extends Target, Outcome {
  /** The key, apart for each backend. */
  readonly id: string;
}

const TOLD_KEY = 'tia.toldProblems';

const SIGN_IN_TEXT = 'modals.tia.problems.signIn';
const SIGN_IN_ERROR = 'backendErrors.remote.authExpired';
const STORAGE_ERROR = 'backendErrors.file.noStorageAccess';
/** Errors that stay until the settings of what failed change. */
const SETTINGS_ERRORS =
  /^backendErrors\.(mount\.|serve\.|operations\.|remote\.not(Found|InConfig)$|file\.(driveRoot|invalidPath|notFound)$)/;
/** Mount errors that are fixed outside the app: a program to install, an open file to close. */
const OUTSIDE_ERRORS =
  /^backendErrors\.mount\.(winfspMissing|fuseMissing|macfuseMissing|deviceBusy)$/;
/** The field of the settings that an error is about. */
const ERROR_FIELDS: readonly (readonly [RegExp, string])[] = [
  [
    /^backendErrors\.(file\.notFound|remote\.notFound|operations\.(singleSourceOnly|directoriesOnly|sourcePathInvalid))$/,
    '[data-tia="source"]',
  ],
  [
    /^backendErrors\.(mount\.|file\.(driveRoot|invalidPath)$|operations\.(destination|sourceOverlaps|overlapping))/,
    '[data-tia="dest"]',
  ],
  [/^backendErrors\.operations\.backupDirOverlaps$/, '[data-option="backup_dir"]'],
  [/^backendErrors\.operations\.bisyncAborted$/, '[data-option="resync"]'],
  [/^backendErrors\.serve\.(addressAlreadyInUse|privilegedPort)$/, '[data-option="addr"]'],
];

/**
 * What went wrong and has not worked since, for Tia to tell. Everything is read from the live
 * stores: a problem goes away by itself once it runs again or what failed is deleted.
 */
@Injectable({ providedIn: 'root' })
export class TiaProblemsService {
  private readonly translate = inject(TranslateService);
  private readonly backendTranslation = inject(BackendTranslationService);
  private readonly backend = inject(BackendService);
  private readonly storage = inject(LocalStorageService);
  private readonly jobs = inject(JobManagementService);
  private readonly automations = inject(AutomationService);
  private readonly remotes = inject(RemoteFacadeService);
  private readonly quickRuns = inject(QuickRunService);
  private readonly workflows = inject(WorkflowStorageService);
  private readonly workflowEngine = inject(WorkflowEngineService);
  private readonly modal = inject(ModalService);
  private readonly dispatcher = inject(NavigationDispatcherService);
  private readonly ui = inject(UiStateService);
  private readonly androidPermissions = inject(AndroidPermissionsService);
  private readonly guide = inject(TiaGuideService);
  private readonly settings = inject(AppSettingsService);
  private readonly systemHealth = inject(SystemHealthService);

  /** Problems the user closed, with the reason they had: the same one is not told again. */
  private readonly told = signal(this.storage.get<Record<string, string>>(TOLD_KEY, {}));
  /** The failed runs whose fix was opened: what is left is to run them again. */
  private readonly attended = signal<ReadonlySet<string>>(new Set());
  private readonly happy = signal(false);

  /** Everything that can fail. */
  private readonly targets = computed<readonly Target[]>(() => {
    const remotes = this.remotes.orderedRemotes();
    const profiles = remotes.flatMap(remote =>
      OPERATION_REGISTRY.flatMap(({ key: type }) => {
        const { configuredProfiles = [], activeProfiles = {} } = remote.status[type];
        return configuredProfiles.map(profile => ({
          key: profileKey(remote.name, type, profile),
          name: profileTitle(this.translate, remote.name, type, profile),
          running: profile in activeProfiles,
          staysOpen: staysOpen(type),
          remote,
          show: (): unknown =>
            this.dispatcher.navigateToRemote(remote.name, tabOfOperation(type), {
              operationType: type,
              name: profile,
            }),
          runAgain: (): Promise<unknown> => this.remotes.startJob(remote.name, type, profile),
          edit: (): unknown =>
            this.editRemote(remote, { editTarget: type, targetProfile: profile }),
        }));
      })
    );
    const runningIds = this.quickRuns.runningIds();
    const quickRuns = this.quickRuns.quickRuns().flatMap(quickRun => {
      const { id, name, operationType } = quickRun;
      const remote = remotes.find(r => r.name === quickRun.remoteName);
      if (!remote) return [];
      return {
        key: id,
        name,
        running: runningIds.has(id),
        staysOpen: staysOpen(operationType),
        remote,
        show: (): unknown => this.dispatcher.navigateToQuickRun(id),
        runAgain: (): Promise<unknown> => this.quickRuns.start(id),
        edit: (): unknown => this.quickRuns.openEditor(quickRun),
      };
    });
    const workflows = this.workflows.workflows().map(workflow => ({
      key: workflow.id,
      name: workflow.name,
      // A run that goes on has no outcome yet.
      running: false,
      staysOpen: false,
      show: (): unknown => this.dispatcher.navigateToWorkflow(workflow.id),
      runAgain: (): Promise<unknown> => this.workflowEngine.executeWorkflow(workflow),
    }));
    return [...profiles, ...quickRuns, ...workflows];
  });

  /** By the key of the target. */
  private readonly outcomes = computed<ReadonlyMap<string, Outcome>>(() => {
    const outcomes = new Map<string, Outcome>();
    // The newest job comes first.
    for (const job of this.jobs.jobs()) {
      const key = jobTarget(job);
      if (!key || outcomes.has(key)) continue;
      outcomes.set(key, {
        at: job.start_time,
        status: job.status,
        error: job.error,
        details: () => this.modal.openJobDetail(job),
        listed: true,
      });
    }
    /** A failure without a job, unless a job knows more about it or came after it. */
    const add = (key: string, failure: Omit<Outcome, 'status'>): void => {
      const known = outcomes.get(key);
      if (known?.status === JOB_STATUS.Running) return;
      if (known && Date.parse(known.at) > Date.parse(failure.at)) return;
      outcomes.set(key, { ...failure, status: JOB_STATUS.Failed });
    };
    for (const automation of this.automations.automations()) {
      const key = automationTarget(automation);
      if (automation.missedRun && automation.backendName === this.backend.activeBackend()) {
        // A workflow tells of its runs itself, but not of one there never was.
        add(key ?? automation.id, {
          at: automation.missedRun,
          missed: () => this.automations.runAutomation(automation.id),
          details: () => this.dispatcher.navigateToAutomation(automation),
        });
        continue;
      }
      if (automation.status !== 'failed' || !automation.lastRun || !key) continue;
      if (automation.backendName !== this.backend.activeBackend()) continue;
      // The job it started has the details of the same failure.
      if (outcomes.get(key)?.status === JOB_STATUS.Failed) continue;
      add(key, {
        at: automation.lastRun,
        error: automation.lastError,
        details: () => this.dispatcher.navigateToAutomation(automation),
      });
    }
    for (const [key, refused] of this.jobs.refusedStarts()) add(key, refused);
    for (const { id } of this.workflows.workflows()) {
      const run = this.workflowEngine.runView(id);
      if (!run || run.dryRun || (run.state !== 'failed' && run.state !== 'completed')) continue;
      if (Date.parse(outcomes.get(id)?.at ?? '') > Date.parse(run.startedAt)) continue;
      outcomes.set(id, {
        at: run.startedAt,
        status: run.state === 'failed' ? JOB_STATUS.Failed : JOB_STATUS.Completed,
        error: run.message,
      });
    }
    return outcomes;
  });

  private readonly failures = computed<readonly Failure[]>(() => {
    const outcomes = this.outcomes();
    return this.targets()
      .flatMap(target => {
        const outcome = outcomes.get(target.key);
        return !target.running && outcome?.status === JOB_STATUS.Failed
          ? [{ ...target, ...outcome, id: this.idOf(target) }]
          : [];
      })
      .sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
  });

  /** A problem for each failure, in the same order. */
  private readonly each = computed<readonly TiaProblem[]>(() =>
    this.failures().map(failure => this.toProblem(failure))
  );
  /**
   * Everything that failed when it last ran, the latest first. What waits for the same sign-in is
   * one problem: one sign-in mends it all.
   */
  readonly problems = computed<readonly TiaProblem[]>(() => {
    const each = this.each();
    return each.flatMap((problem, index) => {
      const same = each.filter(other => isSameSignIn(problem, other));
      if (same.length < 2) return [problem];
      if (each.indexOf(same[0]) !== index) return [];
      const name = same.map(other => other.name).join(', ');
      return [{ ...problem, name, params: { ...problem.params, name } }];
    });
  });
  /** The one to tell now. */
  readonly current = computed(() => {
    if (this.settings.mascotTalk() === 'nothing') return null;
    const told = this.told();
    const each = this.each();
    const index = this.failures().findIndex(
      (failure, i) => told[failure.id] !== each[i].reasonKey && !this.isOnScreen(failure, each[i])
    );
    const problem = each[index];
    if (!problem) return null;
    return this.problems().find(other => isSameSignIn(problem, other)) ?? problem;
  });
  /** Something that failed has worked since; until the next problem. */
  readonly solved = this.happy.asReadonly();

  constructor() {
    const failed = new Set<string>();
    effect(() => {
      const outcomes = this.outcomes();
      const working = new Set(
        this.targets()
          .filter(
            ({ key, running, staysOpen }) =>
              (running && staysOpen) || outcomes.get(key)?.status === JOB_STATUS.Completed
          )
          .map(target => this.idOf(target))
      );
      const failing = this.failures().map(({ id }) => id);
      if (failing.some(id => !failed.has(id))) this.happy.set(false);
      else if ([...failed].some(id => working.has(id))) this.happy.set(true);
      failing.forEach(id => failed.add(id));
      working.forEach(id => failed.delete(id));

      const told = Object.entries(untracked(this.told));
      const open = told.filter(([id]) => !working.has(id));
      if (open.length < told.length) this.saveTold(Object.fromEntries(open));
    });
  }

  /** Goes where the fix is, or runs it again. */
  follow(problem: TiaProblem): void {
    if (problem.leaves) {
      const runs = this.each()
        .filter(other => isSameSignIn(problem, other))
        .map(({ run }) => run);
      this.attended.update(attended => new Set([...attended, problem.run, ...runs]));
    }
    if (problem.guide) this.guide.show(problem.guide);
    void problem.open();
  }

  /** All of them: a dead connection fails everything at once, and one balloon says enough. */
  dismiss(): void {
    this.saveTold({
      ...this.told(),
      ...Object.fromEntries(this.each().map(({ id, reasonKey }) => [id, reasonKey])),
    });
  }

  /** The page that is open shows it already, with everything Tia could offer. */
  private isOnScreen({ remote, error, listed }: Failure, { leaves }: TiaProblem): boolean {
    if (!remote || remote.name !== this.ui.selectedRemoteName()) return false;
    if (this.ui.selectedMainView() === 'main_menu' && this.ui.currentTab() !== 'general') {
      return false;
    }
    const signIn = this.remotes.remoteToSignIn(this.errorText(error));
    if (signIn) {
      return this.remotes.remoteToSignIn(remote.status.diskUsage.errorMessage) === signIn;
    }
    return !!listed && !leaves;
  }

  private saveTold(told: Record<string, string>): void {
    this.told.set(told);
    this.storage.set(TOLD_KEY, told);
  }

  private idOf({ key }: Target): string {
    return `${this.backend.activeBackend()}/${key}`;
  }

  private toProblem(failure: Failure): TiaProblem {
    const { id, name, missed } = failure;
    const run = `${id} ${failure.at}`;
    const reasonKey = this.reasonKey(failure.error);
    const cause = failure.error
      ? this.backendTranslation.translateBackendMessage(failure.error)
      : '';
    const base = {
      id,
      run,
      name,
      details: failure.details ?? failure.show,
      reasonKey,
      cause,
      // The app has words for it, or there is no other place that says it.
      reason: reasonKey || !failure.details ? cause || undefined : undefined,
      text: 'modals.tia.problems.failed',
      params: { name } as Record<string, unknown>,
    };
    const again = {
      icon: 'refresh',
      action: 'common.retry',
      leaves: false,
      open: (): Promise<void> => attempt(failure.runAgain),
    };
    if (missed) {
      const time = formatDate(this.translate.getCurrentLang() ?? 'en-US', failure.at, 'compact');
      return {
        ...base,
        ...again,
        text: 'modals.tia.problems.missed',
        // Closing it is about this one time.
        reasonKey: `missed ${failure.at}`,
        reason: this.translate.instant('modals.tia.problems.missedAt', { time }),
        icon: 'play',
        action: 'automation.actions.run',
        open: () => attempt(missed),
      };
    }
    if (reasonKey === STORAGE_ERROR && !this.androidPermissions.allFilesAccessGranted()) {
      return {
        ...base,
        icon: 'folder',
        action: 'banners.storage.allow',
        leaves: true,
        open: () => this.androidPermissions.requestAllFilesAccess(),
      };
    }
    if (this.attended().has(run) || reasonKey === STORAGE_ERROR) {
      return { ...base, ...again, reason: undefined, text: 'modals.tia.problems.tryAgain' };
    }
    const settings = { icon: 'pen', action: 'detailShared.settings.edit', leaves: true };
    if (reasonKey === SIGN_IN_ERROR) {
      const remote = this.remotes.remoteToSignIn(this.errorText(failure.error));
      if (remote) {
        return {
          ...base,
          reason: undefined,
          text: SIGN_IN_TEXT,
          params: { name, remote },
          icon: 'key',
          action: 'modals.tia.problems.signInAgain',
          leaves: true,
          open: () => this.remotes.signInAgain(remote),
        };
      }
      const { remote: owner } = failure;
      if (owner) {
        return {
          ...base,
          ...settings,
          open: () => this.editRemote(owner, { editTarget: 'remote' }),
        };
      }
    }
    if (this.systemHealth.canInstallFor(reasonKey)) {
      return {
        ...base,
        icon: 'download',
        action: 'modals.wizard.review.mountPlugin.install',
        leaves: true,
        open: () => this.systemHealth.showRepairSheet({ type: RepairSheetType.MOUNT_PLUGIN }),
      };
    }
    if (failure.edit && SETTINGS_ERRORS.test(reasonKey) && !OUTSIDE_ERRORS.test(reasonKey)) {
      const target = ERROR_FIELDS.find(([errors]) => errors.test(reasonKey))?.[1];
      return {
        ...base,
        ...settings,
        guide: target ? { target, text: cause, path: this.errorPath(failure.error) } : undefined,
        open: failure.edit,
      };
    }
    return { ...base, ...again };
  }

  private editRemote({ name, type }: Remote, options: RemoteConfigModalOptions): unknown {
    return this.modal.openRemoteConfig({ remoteName: name, remoteType: type, ...options });
  }

  /** Empty when the app has no words of its own for the error. */
  private reasonKey(error: unknown): string {
    return this.backendTranslation.parseLocalizedError(this.errorText(error))?.key ?? '';
  }

  /** The path the error names. */
  private errorPath(error: unknown): string | undefined {
    const path = this.backendTranslation.parseLocalizedError(this.errorText(error))?.params?.[
      'path'
    ];
    return typeof path === 'string' ? path : undefined;
  }

  private errorText(error: unknown): string | null | undefined {
    return error instanceof Error ? error.message : (error as string | null | undefined);
  }
}

/** Both wait for the user to sign in to the same remote. */
const isSameSignIn = (a: TiaProblem, b: TiaProblem): boolean =>
  a.text === SIGN_IN_TEXT &&
  b.text === SIGN_IN_TEXT &&
  a.params?.['remote'] === b.params?.['remote'];

/** The services report a failed start themselves. */
async function attempt(start: () => Promise<unknown>): Promise<void> {
  try {
    await start();
  } catch (error) {
    console.error('[Tia] Could not run it again:', error);
  }
}

const staysOpen = (type: PrimaryActionType): boolean => type === 'mount' || type === 'serve';

/** A profile as the user knows it. Most are never named by them, so the default one says what it does. */
export function profileTitle(
  translate: TranslateService,
  remote: string,
  type: JobActionType,
  profile: string
): string {
  const label = getOperationDef(type)?.typeLabel;
  return `${remote} · ${profile === DEFAULT_PROFILE_NAME && label ? translate.instant(label) : profile}`;
}

/** The key of what a job ran; none for a step of a workflow, which reports as a whole. */
export function jobTarget(job: JobInfo): string | null {
  if (job.parent_job_id || job.dry_run || getExecutionOrigin(job) === 'filemanager') return null;
  const { starter } = job;
  if (starter?.kind === 'profile') return profileKey(job.remote_name, job.job_type, starter.name);
  return starter?.kind === 'quick_run' && !starter.workflow ? starter.id : null;
}

function automationTarget({
  id,
  args,
  remoteName,
  automationType,
  profileName,
}: Automation): string | null {
  if (args.source === 'workflow') return null;
  if (args.source === 'quickrun') return id;
  return automationType && profileKey(remoteName, automationType, profileName);
}
