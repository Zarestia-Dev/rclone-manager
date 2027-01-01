import { Injectable, computed, effect, inject, signal, untracked } from '@angular/core';
import { FormControl, FormGroup } from '@angular/forms';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { Subject, debounceTime, distinctUntilChanged, firstValueFrom, merge } from 'rxjs';
import { MatDialogRef } from '@angular/material/dialog';
import { TranslateService } from '@ngx-translate/core';
import { getOperationDef, tabOfOperation } from '@app/types';
import type { PillTone, PrimaryActionType, QuickRunInput } from '@app/types';
import { generatePrefixedId } from 'src/app/shared/utils';
import * as pathUtils from 'src/app/shared/utils/path.utils';
import { RemoteFacadeService } from 'src/app/services/facade/remote-facade.service';
import { NavigationHistoryService } from 'src/app/services/ui/navigation-history.service';
import { NavigationDispatcherService } from 'src/app/services/ui/navigation-dispatcher.service';
import { UiStateService } from 'src/app/services/ui/state/ui-state.service';
import { QuickRunService } from 'src/app/services/flow/quick-run.service';
import { findUniqueName } from 'src/app/services/remote/utils/unique-name.util';
import { WorkflowStateService } from 'src/app/services/flow/workflow-state.service';
import {
  WizardApplyResult,
  WizardEnvironment,
  WizardService,
} from 'src/app/services/flow/wizard.service';
import {
  ModalService,
  RemoteConfigModalOptions,
  WizardResume,
} from 'src/app/services/ui/modal.service';
import { TiaAdviceService } from '../tia/tia-advice.service';
import { TiaPlanService } from '../tia/tia-plan.service';
import { WizardChain } from './wizard-chain';
import { WizardDryRun } from './wizard-dry-run';
import { WizardShare } from './wizard-share';
import { WizardWhen } from './wizard-when';
import { BackendTranslationService } from 'src/app/services/i18n/backend-translation.service';
import { NotificationService } from 'src/app/services/ui/notification.service';
import {
  CHAIN_SCHEDULE_OPTIONS,
  EffectTone,
  WishCloud,
  WishJob,
  WizardWish,
  WIZARD_GOALS,
  WIZARD_QUESTIONS,
  WizardAnswers,
  WizardFacts,
  WizardGoal,
  WizardGoalId,
  ExistingSetup,
  FLOW_DIRECTION,
  FLOW_ICON,
  MANUAL_SCHEDULE,
  WizardQuestionId,
  WizardDestination,
  WizardDestinationSetting,
  WizardTargets,
  baseName,
  buildPlanQuickRun,
  desktopAppProvider,
  displayFolder,
  displayName,
  effectiveSchedule,
  findSameSetup,
  findWishedSetup,
  fsPath,
  getGoal,
  hasScheduleStep,
  isChainable,
  isDrivePath,
  JOB_GOALS,
  knowsWhere,
  nextQuestion,
  planAdvice,
  planDetails,
  planEffects,
  portOfAddr,
  readsLocalFolder,
  recommendedOption,
  resolveDestination,
  resolvePlan,
  safeAnswers,
  shareUrls,
  sharesWithLogin,
} from 'src/app/shared/utils/wizard.util';

/** What the card shows: the goals, one setup with everything about it, jobs in a row, or how it went. */
type WizardScreen = 'goal' | 'form' | 'chain' | 'working' | 'done';

/** Wait this long after the last key before the folder is measured. */
const MEASURE_PAUSE_MS = 500;

/** What can be done with a folder of this computer. */
const LOCAL_FOLDER_GOALS: readonly WizardGoalId[] = ['backup', 'devices', 'download', 'explore'];

/** What someone who has just added a first cloud comes for. */
const FIRST_GOALS: readonly WizardGoalId[] = ['access', 'backup'];

/** The order the review lists effects in: what can lose files, then what is new, then what is safe. */
const EFFECT_RANK: Readonly<Record<EffectTone, number>> = { warn: 0, info: 1, safe: 2 };

const EFFECT_TONE: Readonly<Record<EffectTone, PillTone>> = {
  safe: 'primary',
  info: 'accent',
  warn: 'warn',
};

/**
 * Everything the setup card knows while it is open: the answers, the folders, the schedule, the
 * dry run and the result. The card provides it, its sections read and change it.
 */
@Injectable()
export class WizardState {
  private readonly dialogRef = inject(MatDialogRef<unknown>);
  private readonly plans = inject(TiaPlanService);
  readonly data = untracked(this.plans.setup);
  /** The workspace it was opened from. */
  readonly when = inject(WizardWhen);
  readonly share = inject(WizardShare);
  readonly dryRun = inject(WizardDryRun);
  readonly chain = inject(WizardChain);
  private readonly measures = inject(TiaAdviceService);
  private readonly view = untracked(inject(UiStateService).activeWorkspace);
  private readonly service = inject(WizardService);
  private readonly remoteFacade = inject(RemoteFacadeService);
  private readonly navigation = inject(NavigationDispatcherService);
  private readonly quickRunService = inject(QuickRunService);
  private readonly modalService = inject(ModalService);
  private readonly notifications = inject(NotificationService);
  private readonly history = inject(NavigationHistoryService);
  private readonly canvas = inject(WorkflowStateService);
  private readonly translate = inject(TranslateService);
  private readonly backendTranslation = inject(BackendTranslationService);

  /** The wizard adds a job to the workflow that is open in the editor. */
  readonly forOpenWorkflow = this.data?.workflow === 'open';
  /** A new job for the workflow that is put together here. */
  readonly addingJob = signal(false);
  /** Only a job of a workflow is set up, so only what can be one is offered. */
  readonly jobOnly = computed(() => this.forOpenWorkflow || this.addingJob());
  /** The folder the wizard was opened for, by its name. */
  readonly folder = baseName(this.data?.localPath ?? this.data?.remotePath ?? '');

  /** A workflow has no use for the file browser, and who comes from a folder has just seen it. */
  readonly offersBrowsing = computed(() => !this.jobOnly() && !this.folder);
  /** What fits the place the wizard was opened from. */
  readonly goals = computed(() =>
    WIZARD_GOALS.filter(({ id }) => {
      if (this.jobOnly()) return JOB_GOALS.includes(id);
      if (this.data?.localPath) return LOCAL_FOLDER_GOALS.includes(id);
      if (id !== 'chain') return true;
      // Jobs in a row are for those who have some, or who came for a workflow.
      return !this.folder && (this.view === 'flow' || this.chain.available().length > 0);
    })
  );
  /**
   * A mount point is checked for what is already in it. Any other folder may hold files: a two-way
   * copy starts with the folder the user has.
   */
  readonly inspectOp = computed(() => (this.plan()?.flow === 'stream' ? 'mount' : null));

  /** The wizard opened by itself because a cloud was just added, not because the user asked for it. */
  readonly openedAfterCloud = !!this.data?.created && !this.data.goal;

  /** Why the cloud that was just added cannot be read; null while it can. */
  readonly connectionError = signal<string | null>(null);
  readonly checkingConnection = signal(false);

  /** The first few goals are for everyone; the others wait behind a button. */
  readonly showsAllGoals = signal(false);
  readonly hasMoreGoals = computed(
    () => !this.showsAllGoals() && this.shownGoals().length < this.goals().length
  );
  readonly shownGoals = computed(() => {
    const goals = this.goals();
    const first = goals.filter(({ id }) => FIRST_GOALS.includes(id));
    return this.showsAllGoals() || this.jobOnly() || this.folder || !first.length ? goals : first;
  });

  // ── Environment ──────────────────────────────────────────────────────────
  readonly env = signal<WizardEnvironment | null>(null);
  readonly isLoading = signal(true);
  readonly loadFailed = signal(false);
  readonly remoteName = signal('');
  readonly remotes = computed(() => this.env()?.remotes ?? []);
  readonly remoteType = computed(
    () => this.remotes().find(r => r.name === this.remoteName())?.type ?? ''
  );
  readonly otherRemotes = computed(() => this.remotes().filter(r => r.name !== this.remoteName()));
  readonly otherRemoteNames = computed(() => this.otherRemotes().map(r => r.name));
  readonly otherRemoteType = computed(
    () => this.remotes().find(r => r.name === this.targetRemote())?.type ?? ''
  );
  /** "Google Drive" when the provider has a desktop app the user may know from Windows. */
  readonly appBrand = computed(() => desktopAppProvider(this.remoteType()));
  /**
   * The words for the machine that holds the local folder: a server is named, anything else is
   * "this device", because it may be a Mac, a PC, a phone or a tablet.
   */
  readonly localPlace = computed(() => (this.env()?.isRemoteHost ? 'server' : 'thisDevice'));
  /** The picture of that machine: a phone is not a monitor, and not the mobile data switch. */
  readonly localPlaceIcon = computed(() => {
    const env = this.env();
    return env?.isRemoteHost ? 'server' : env?.isAndroid ? 'smartphone' : 'desktop';
  });

  /** Who connects to a share, for the review's picture: icon and `modals.wizard.places.<key>`. */
  readonly sharePlace = computed(() => {
    switch (this.plan()?.serveType) {
      case 'dlna':
        return { icon: 'tv', key: 'tv' };
      case 'http':
        return { icon: 'globe', key: 'browser' };
      default:
        return { icon: 'desktop', key: 'device' };
    }
  });

  // ── Answers ──────────────────────────────────────────────────────────────
  readonly step = signal<WizardScreen>('goal');
  readonly goalId = signal<WizardGoalId | null>(null);
  readonly answers = signal<WizardAnswers>({});
  readonly goal = computed<WizardGoal | null>(() => {
    const id = this.goalId();
    return id ? getGoal(id) : null;
  });
  readonly question = computed<WizardQuestionId | null>(() => {
    const goal = this.goal();
    return goal ? nextQuestion(goal, this.answers()) : null;
  });
  /** Every question of the goal with its answer so far; an answer can be changed at any time. */
  readonly questions = computed(() =>
    (this.goal()?.questions ?? []).map(id => ({
      id,
      answer: this.answers()[id],
      recommended: recommendedOption(id),
      options: WIZARD_QUESTIONS[id].filter(
        option => this.offersBrowsing() || option.id !== 'browse'
      ),
    }))
  );
  /** The goal puts jobs that are there in a workflow, instead of making a new one. */
  readonly isChain = computed(() => this.goalId() === 'chain');
  readonly plan = computed(() => {
    const id = this.goalId();
    return id ? resolvePlan(id, this.answers()) : null;
  });

  /** The share asks for a user name and a password, and listens on a port the wizard chooses. */
  readonly sharesLogin = computed(() => sharesWithLogin(this.plan()?.serveType));

  // ── Where ────────────────────────────────────────────────────────────────
  readonly localPath = signal('');
  readonly remotePath = signal('');
  /** The two path fields edit these groups, in the shape the operation forms keep. */
  readonly localGroup = new FormGroup({
    type: new FormControl('local'),
    path: new FormControl(''),
    remote: new FormControl(''),
  });
  /** Where a move between clouds goes; its type names the other cloud. */
  readonly targetGroup = new FormGroup({
    type: new FormControl(''),
    path: new FormControl(''),
    remote: new FormControl(''),
  });
  readonly cloudGroup = new FormGroup({
    type: new FormControl('currentRemote'),
    path: new FormControl(''),
    remote: new FormControl(''),
  });
  /** The cloud folder follows the local one until the user chooses it. */
  private remotePathChosen = false;
  /** Folders the wizard proposes for the cloud; they are measured after the same pause as typing. */
  private readonly suggestedRemotePath = new Subject<string>();
  /** Told apart so that a slow suggestion of an earlier step does not fill the next one. */
  private whereToken = 0;
  /** The goal, the cloud and the kind of work the folders were asked for. */
  private whereFor = '';
  readonly targetRemote = signal('');
  readonly targetPath = signal('');
  readonly startOnLogin = signal(true);
  /** The user's own choice for this setup; the settings decide without one. */
  private readonly chosenDestination = signal<WizardDestination | null>(
    this.data?.workflow ? 'workflow' : null
  );
  /** Where this setup can be kept: only a job that ends can be part of a workflow. */
  readonly destinations = computed<readonly WizardDestination[]>(() => {
    const p = this.plan();
    // The first run of a two-way copy differs from the next ones, which a workflow cannot do.
    const joins =
      !!p?.operationType && isChainable({ operationType: p.operationType }) && !p.firstRunResync;
    return joins ? ['profile', 'quick_run', 'workflow'] : ['profile', 'quick_run'];
  });
  /** Where the result is kept: the settings choose, the summary can change it for this run. */
  readonly destination = computed<WizardDestination>(() => {
    const chosen = this.jobOnly() ? 'workflow' : this.chosenDestination();
    return chosen && this.destinations().includes(chosen)
      ? chosen
      : resolveDestination(this.destinationSetting(), this.view);
  });

  // ── Its name ─────────────────────────────────────────────────────────────
  /** What the user typed; the wizard's own suggestion without it. */
  readonly ownName = signal('');
  /** Says what it does, for which cloud and for which folder. */
  readonly suggestedName = computed(() => {
    const p = this.plan();
    if (!p) return '';
    const folder = baseName(this.localIsSource() ? this.localPath() : this.remotePath());
    return this.service.suggestName(p.goal, this.remoteName(), folder);
  });
  private readonly name = computed(() => {
    const own = this.ownName().trim();
    const taken = this.quickRunService.quickRuns().map(({ name }) => name);
    return own ? findUniqueName(own, taken) : this.suggestedName();
  });

  // ── A wish written to Tia ────────────────────────────────────────────────
  /** What the user wrote to Tia, as long as the wizard is about it. */
  readonly wish = signal<WizardWish | null>(this.data?.wish ?? null);
  /** The job of it that is set up now. */
  private readonly wished = signal<WishJob | null>(null);
  /** The jobs of it that come after that one. */
  private waiting: readonly WishJob[] = [];
  /** Everything but the open question was written. */
  readonly asksTheRest = computed(() => {
    const job = this.wished();
    return !!job && knowsWhere({ ...job, answers: this.answers() });
  });

  // ── The wizard's own settings ──────────────────────────────────────────────
  readonly afterRemote = signal(true);
  private readonly destinationSetting = signal<WizardDestinationSetting>('auto');

  // ── When ─────────────────────────────────────────────────────────────────
  readonly scheduleOptions = computed(() => this.plan()?.scheduleOptions ?? CHAIN_SCHEDULE_OPTIONS);
  readonly hasWhen = computed(() => {
    if (this.isChain()) return true;
    const p = this.plan();
    // A workflow has times of its own, for all its jobs.
    return !!p && hasScheduleStep(p) && this.destination() !== 'workflow';
  });
  /** Watching sees the local folder only: a two-way copy needs a schedule for the cloud's side. */
  readonly needsCloudSchedule = computed(
    () => this.plan()?.flow === 'twoWay' && this.when.watch() && !this.when.cronOn()
  );
  /** The app itself keeps the time and watches the folder, so it has to be open for it. */
  readonly needsOpenApp = computed(
    () => !!this.env()?.isApp && (this.when.watch() || this.when.cronOn())
  );
  /** What the summary lists: one line per trigger that is on, or that it runs only when started. */
  readonly scheduleLines = computed(() => {
    const p = this.plan();
    const s = this.when.schedule();
    const lines: { key: string; icon: string; when?: string }[] = [];
    if (s.watch) lines.push({ key: 'watch', icon: 'bolt' });
    if (s.cron) lines.push({ key: 'cron', icon: 'calendar', when: this.when.cronText() || s.cron });
    if (s.startup) {
      lines.push({ key: p?.flow === 'stream' ? 'startupMount' : 'startup', icon: 'power-off' });
    }
    if (!lines.length) return [{ key: 'manual', icon: 'play' }];
    if (this.needsOpenApp()) lines.push({ key: 'appOpen', icon: 'circle-info' });
    return lines;
  });
  /** A folder for it is being looked for, so none has to be chosen yet. */
  readonly isSuggesting = signal(false);
  readonly homeFolders = signal<string[] | null>(null);
  readonly usesSaf = computed(
    () =>
      this.plan()?.flow === 'stream' &&
      this.service.presets(this.remoteType()).mount?.['mountType'] === 'saf'
  );
  readonly showsLocal = computed(() => !!this.plan()?.needsLocal && !this.usesSaf());
  /** A mount on Windows can go to a drive letter, which is where its cloud is easiest to find. */
  readonly usesDriveLetter = computed(
    () => this.plan()?.flow === 'stream' && !this.usesSaf() && !!this.env()?.canUseDriveLetter
  );
  /** The Windows mount target is a drive (a letter or the automatic one), not a folder. */
  readonly localIsDrive = computed(() => this.usesDriveLetter() && isDrivePath(this.localPath()));
  /** Show it as a network drive, and the name File Explorer gives the drive. */
  readonly mountNetworkMode = new FormControl(false);
  readonly mountVolumeName = new FormControl('');
  /** The local folder for a sentence; the automatic drive has no letter yet. */
  readonly localLabel = computed(() =>
    this.localPath() === pathUtils.AUTOMATIC_DRIVE
      ? this.translate.instant('modals.wizard.places.automaticDrive')
      : this.localPath()
  );
  /** The one thing worth knowing before choosing the folders: `about.where.<key>`. */
  readonly whereAbout = computed(() => {
    const p = this.plan();
    if (p?.flow === 'stream') {
      if (this.usesSaf()) return null;
      return this.usesDriveLetter() ? 'streamWindows' : 'stream';
    }
    if (p?.flow === 'twoWay') return 'twoWay';
    return p?.flow === 'upload' && p.operationType === 'sync' ? 'mirror' : null;
  });
  /** The user picks the local folder of a copy, a check and the two-way folder; a mount gets a suggested one. */
  readonly localIsSource = computed(() => {
    const flow = this.plan()?.flow;
    return flow === 'upload' || flow === 'compare' || this.goalId() === 'devices';
  });
  /** `modals.wizard.where.local.<key>`: what the local folder is for. */
  readonly localWhereKey = computed(() => {
    if (this.goalId() === 'devices') return 'devices';
    return this.usesDriveLetter() ? 'streamWindows' : (this.plan()?.flow ?? '');
  });
  /** The last folder of the local path, to mark the home folder chip it matches. */
  readonly localFolderName = computed(() => baseName(this.localPath()));
  readonly whereValid = computed(() => {
    const p = this.plan();
    if (!p) return false;
    if (this.showsLocal() && !this.localPath().trim()) return false;
    if (p.needsSecondRemote && !this.targetRemote()) return false;
    if (this.sharesLogin()) {
      if (!this.share.user().trim() || !this.share.password()) return false;
      if (!this.share.portValid() || this.share.portBusy()) return false;
    }
    return true;
  });

  /** Everything it takes to set it up is there. */
  readonly isComplete = computed(() => this.whereValid() && (!this.hasWhen() || this.when.valid()));

  /** What keeps it from being started: `modals.tia.plan.asks.<key>`, as Tia's plan says it. */
  readonly missing = computed(() => {
    const p = this.plan();
    if (!p || this.isSuggesting()) return null;
    if (this.sharesLogin() && (!this.share.user().trim() || !this.share.password())) return 'login';
    const hasFolders =
      (!this.showsLocal() || this.localPath().trim()) &&
      (!p.needsSecondRemote || this.targetRemote());
    return hasFolders ? null : 'where';
  });

  // ── Facts ────────────────────────────────────────────────────────────────
  readonly cloud = signal<{ used?: number; free?: number }>({});
  readonly localFree = signal<number | undefined>(undefined);
  readonly remoteFolderSize = signal<number | undefined>(undefined);
  readonly localFolderSize = signal<number | undefined>(undefined);
  /** The files should come from a local folder that is not there. */
  readonly localMissing = signal(false);
  readonly facts = computed<WizardFacts>(() => ({
    cloudUsed: this.cloud().used,
    cloudFree: this.cloud().free,
    localFree: this.localFree() ?? this.env()?.homeFree,
    remoteFolderSize: this.remotePath() ? this.remoteFolderSize() : this.cloud().used,
    localFolderSize: this.localFolderSize(),
  }));
  readonly advice = computed(() => {
    const p = this.plan();
    return p ? planAdvice(p, this.facts()) : null;
  });
  /** The settings the user would not otherwise see, from the values about to be saved. */
  readonly details = computed(() => {
    const p = this.plan();
    if (!p) return [];
    return planDetails(p, {
      presets: this.service.presets(this.remoteType()),
      targets: this.targets(),
      network: this.share.network(),
    });
  });
  /** What to type on the other device: the port rclone reports once the share is running. */
  readonly shareLinks = computed(() => {
    if (!this.sharesLogin() || !this.result()?.execution) return [];
    return shareUrls(this.share.network(), this.servePort());
  });
  /** The port rclone reports once the share is running; until then, the one that was chosen. */
  readonly servePort = computed(
    () => portOfAddr(this.result()?.execution?.serveAddr) ?? this.share.port()
  );

  /** What it does to the files, the effect that can lose something first; the rest keep their order. */
  readonly effects = computed(() => {
    const p = this.plan();
    if (!p) return [];
    return [...planEffects(p, { shareReadOnly: this.share.readOnly() })]
      .sort((a, b) => EFFECT_RANK[a.tone] - EFFECT_RANK[b.tone])
      .map(effect => ({ ...effect, tone: EFFECT_TONE[effect.tone] }));
  });
  /** What can cost the user files, to be read before it is started. */
  readonly warnings = computed(() => this.effects().filter(({ tone }) => tone === 'warn'));
  readonly operationLabel = computed(() => {
    if (this.isChain()) return 'flow.tabs.workflow';
    const op = this.plan()?.operationType;
    return op ? (getOperationDef(op)?.actionLabel ?? op) : '';
  });
  /** The warning: a mount is planned and the mount plugin is missing. */
  readonly needsMountPlugin = computed(
    () => this.plan()?.flow === 'stream' && this.service.mountPluginMissing()
  );
  /** The warning stops the wizard unless the user turned the plugin check off. */
  readonly blockedByMountPlugin = computed(
    () => this.needsMountPlugin() && !this.service.mountPluginCheckSkipped()
  );
  readonly offersStartOnLogin = computed(() => {
    const env = this.env();
    return (
      (this.when.startup() || this.needsOpenApp()) &&
      this.destination() !== 'workflow' &&
      !!env?.canStartOnLogin &&
      !env.startsOnLogin
    );
  });
  readonly startOnLoginLabel = computed(
    () => `modals.wizard.review.${this.env()?.isPhone ? 'startOnBoot' : 'startOnLogin'}`
  );
  /** The folder inside the cloud as the user knows it (`Photos › 2024`), empty for the whole cloud. */
  readonly cloudFolder = computed(() => displayFolder(this.remotePath()));
  readonly targetFolder = computed(() => displayFolder(this.targetPath()));
  /** Names for sentences: never the `remote:path` form, which only rclone understands. */
  readonly cloudLabel = computed(() => displayName(this.remoteName(), this.cloudFolder()));
  readonly targetLabel = computed(() => displayName(this.targetRemote(), this.targetFolder()));

  /** The wording of a mount: into the Files app, to a drive, to a drive Windows names, or a folder. */
  streamKey(): string {
    if (this.usesSaf()) return 'streamSaf';
    if (!this.localIsDrive()) return 'stream';
    return this.localPath() === pathUtils.AUTOMATIC_DRIVE ? 'streamAutoDrive' : 'streamDrive';
  }

  /** `modals.wizard.review.summary.<key>`: one sentence that says what was set up. */
  readonly summaryKey = computed(() => {
    const p = this.plan();
    if (!p) return '';
    switch (p.flow) {
      case 'upload':
      case 'cloudToCloud':
        return `${p.flow}_${p.operationType}`;
      case 'share':
        return `share_${p.serveType}`;
      case 'stream':
        return this.streamKey();
      default:
        return p.flow;
    }
  });
  // ── Preview and result ───────────────────────────────────────────────────
  readonly workingExecuteId = signal<string | null>(null);
  readonly workingJob = computed(() => {
    const id = this.workingExecuteId();
    return id ? this.service.job(id) : undefined;
  });
  readonly result = signal<WizardApplyResult | null>(null);
  /** Why it could not be set up, in words; without a reason it was not saved. */
  readonly applyError = signal<{ reason?: string; canInstall?: boolean } | null>(null);
  // ── What is already set up ───────────────────────────────────────────────
  /**
   * A setup that already does what is about to be set up. Not for a job of a workflow: it
   * is a node of its own, and opening the setup would leave the workflow.
   */
  readonly sameSetup = computed(() => {
    const p = this.plan();
    return p && this.whereValid() && !this.jobOnly()
      ? findSameSetup(this.plans.setups(), p, this.targets())
      : null;
  });

  // ── Jobs in a row ────────────────────────────────────────────────────────
  /** The job that was added last, to go back to its review. */
  private addedJob: {
    readonly key: string;
    readonly goal: WizardGoalId;
    readonly answers: WizardAnswers;
    readonly adding: boolean;
  } | null = null;

  /** Describes one more job for the workflow, from the first question on. */
  newJob(): void {
    this.addedJob = null;
    this.whereFor = '';
    this.addingJob.set(true);
    this.goalId.set(null);
    this.step.set('goal');
  }

  /** Puts the job that was described in the open workflow, or in the one that is made here. */
  async addJob(): Promise<void> {
    const input = this.buildInput();
    const goal = this.goalId();
    if (!input || !goal || !this.isComplete()) return;
    const { name, remoteName, operationType } = input;
    const options = input.config.rclone;
    if (this.forOpenWorkflow) {
      await this.closeFirst();
      this.canvas.appendJob(operationType, name, {
        remoteName,
        config: { app: {}, rclone: options },
      });
      return;
    }
    const key = generatePrefixedId('job');
    this.addedJob = { key, goal, answers: this.answers(), adding: this.addingJob() };
    this.chain.addNew({ key, kind: 'new', name, remoteName, operationType, options });
    if (this.waiting.length) await this.nextWished();
    else this.showChain();
  }

  private showChain(): void {
    this.addingJob.set(false);
    this.goalId.set('chain');
    this.answers.set({});
    this.step.set('chain');
  }

  /** Saves the workflow and shows it in its editor, where it can be changed and started. */
  async createChain(): Promise<void> {
    if (!this.when.valid()) return;
    this.step.set('working');
    try {
      const id = await this.service.createChain(
        this.chain.jobs(),
        this.when.schedule(),
        this.chain.goesOn(),
        this.chain.notifies()
      );
      if (this.offersStartOnLogin() && this.startOnLogin()) await this.service.startWithDevice();
      await this.closeFirst();
      this.navigation.navigateToWorkflow(id);
    } catch (error) {
      this.notifications.showError(error);
      this.step.set('chain');
    }
  }

  /** The review's picture takes the colour role of its operation, like the cards of the dashboard. */
  readonly operationTone = computed<PillTone>(() => {
    const op = this.plan()?.operationType;
    return (op && getOperationDef(op)?.tone) || 'dim';
  });
  readonly operationIcon = computed(() => {
    const p = this.plan();
    const op = p?.operationType;
    return (op && getOperationDef(op)?.icon) || (p ? FLOW_ICON[p.flow] : 'search');
  });
  /** `modals.wizard.review.flow.<key>`: what the picture shows, in a few words. */
  readonly flowCaption = computed(() => {
    const flow = this.plan()?.flow;
    return flow === 'cloudCompare' ? 'compare' : (flow ?? '');
  });
  /** Which way the review's picture points: one way, both ways, a link (a mount) or none (a check). */
  readonly flowDirection = computed(() => FLOW_DIRECTION[this.plan()?.flow ?? 'browse']);

  constructor() {
    // Past the first screen, the back gesture of a phone goes back instead of closing the panel and
    // losing the answers.
    this.history.layerWhile(
      () => this.step() !== 'goal' || !!this.addingJob(),
      () => this.back()
    );
    // What a dry run found is about the setup as it was.
    const subject = computed(() => JSON.stringify([this.plan(), this.targets()]));
    let previewed = '';
    effect(() => {
      const now = subject();
      if (now === previewed) return;
      previewed = now;
      untracked(() => this.dryRun.cancel());
    });
    // The signals follow what the fields hold at once; the measurements wait for a pause in typing.
    const local = this.localGroup.controls.path;
    const cloud = this.cloudGroup.controls.path;
    local.valueChanges
      .pipe(takeUntilDestroyed())
      .subscribe(path => this.onLocalChanged(path ?? ''));
    local.valueChanges
      .pipe(debounceTime(MEASURE_PAUSE_MS), distinctUntilChanged(), takeUntilDestroyed())
      .subscribe(path => this.measureLocal(path ?? ''));
    cloud.valueChanges
      .pipe(takeUntilDestroyed())
      .subscribe(path => this.onCloudChanged(path ?? ''));
    this.targetGroup.valueChanges
      .pipe(takeUntilDestroyed())
      .subscribe(() => this.onTargetChanged());
    // No `distinctUntilChanged`: coming back to the step starts from a blank measurement.
    merge(cloud.valueChanges, this.suggestedRemotePath)
      .pipe(debounceTime(MEASURE_PAUSE_MS), takeUntilDestroyed())
      .subscribe(path => this.measureRemote(path ?? ''));
  }

  async init(): Promise<void> {
    const starts = !!this.data?.start;
    // Nobody was asked about this.
    if (starts) this.startOnLogin.set(false);
    await Promise.all([
      this.load(),
      this.service.settings().then(settings => {
        this.afterRemote.set(settings.afterRemote);
        this.destinationSetting.set(settings.destination);
      }),
    ]);
    if (
      starts &&
      this.step() === 'form' &&
      this.isComplete() &&
      !this.localMissing() &&
      !this.blockedByMountPlugin()
    ) {
      await this.apply();
    }
  }

  async load(): Promise<void> {
    this.isLoading.set(true);
    this.loadFailed.set(false);
    try {
      const env = await this.service.loadEnvironment();
      this.env.set(env);
      const resume = this.data?.resume;
      const wanted = resume?.remoteName ?? this.data?.remoteName;
      const names = env.remotes.map(r => r.name);
      this.selectRemote(wanted && names.includes(wanted) ? wanted : (names[0] ?? ''));
      // A server that does not answer takes long to say so; nobody waits for it.
      if (this.data?.created) void this.checkConnection();
      await this.plans.setupsReady;
      const goal = this.data?.goal;
      const wish = this.wish();
      if (wish) await this.fulfil(wish);
      else if (resume && this.remoteName() === resume.remoteName) this.carryOn(resume);
      else if (goal && (wanted || names.length === 1 || goal === 'chain')) this.chooseGoal(goal);
    } catch (error) {
      this.loadFailed.set(true);
      this.notifications.showError(error);
    } finally {
      this.isLoading.set(false);
    }
  }

  /** A cloud is saved without being tried, so a wrong address or password shows only here. */
  async checkConnection(): Promise<void> {
    this.checkingConnection.set(true);
    try {
      await this.service.checkConnection(this.remoteName());
      this.connectionError.set(null);
    } catch (error) {
      this.connectionError.set(this.backendTranslation.translateBackendMessage(error));
    } finally {
      this.checkingConnection.set(false);
    }
  }

  async fixConnection(): Promise<void> {
    const remoteName = this.remoteName();
    const remoteType = this.remoteType();
    await this.closeFirst();
    this.modalService.openRemoteConfig({ remoteName, remoteType, editTarget: 'remote' });
  }

  /** Looks through the files, which needs nothing set up. */
  browse(): void {
    this.goalId.set('explore');
    this.answers.set({ explore: 'browse' });
    void this.openInFiles();
  }

  async showSetup(setup: ExistingSetup): Promise<void> {
    await this.closeFirst();
    if (setup.kind === 'quick_run' && setup.id) {
      this.navigation.navigateToQuickRun(setup.id);
      return;
    }
    this.openProfile(setup.remoteName, setup.operationType, setup.name);
  }

  /** The remote's page in the main menu, on the tab of the operation and with the profile open. */
  openProfile(remoteName: string, op: PrimaryActionType, profile: string): void {
    this.navigation.navigateToRemote(remoteName, tabOfOperation(op), {
      operationType: op,
      name: profile,
    });
  }

  /** Goes on from the choices of a wizard that was closed to add the remote this one opened with. */
  private carryOn(resume: WizardResume): void {
    const goal = getGoal(resume.goal);
    if (nextQuestion(goal, resume.answers) !== null) return;
    this.chooseGoal(goal.id);
    for (const q of goal.questions) this.answer(resume.answers[q] ?? '');
  }

  /** Fills the wizard in with what the user wrote, up to the first thing it does not say. */
  private async fulfil(wish: WizardWish): Promise<void> {
    const jobs = wish.jobs.map(job => ({
      ...job,
      cloud: this.findCloud(job.cloud),
      target: this.findCloud(job.target),
    }));
    if (jobs.length === 1) return this.begin(jobs[0]);
    this.when.reset(wish.schedule);
    this.chain.goesOn.set(wish.goOn);
    this.chain.notifies.set(wish.notify);
    this.waiting = jobs;
    return this.nextWished();
  }

  /** A cloud of a wish by the name it has now; one that was missing is the one just added. */
  private findCloud(cloud: WishCloud | undefined): WishCloud | undefined {
    if (!cloud) return undefined;
    const { created, remoteName: added } = this.data ?? {};
    const remote = this.remotes().find(({ name, type }) =>
      cloud.remote
        ? name === cloud.remote
        : cloud.provider
          ? type === cloud.provider
          : created && name === added
    );
    return remote && { remote: remote.name, path: cloud.path, folder: cloud.folder };
  }

  /** Goes on with the next job of a wish for a workflow; after the last one, shows them all. */
  private async nextWished(): Promise<void> {
    const [job, ...rest] = this.waiting;
    this.waiting = rest;
    if (!job) {
      this.wished.set(null);
      this.addedJob = null;
      this.showChain();
      return;
    }
    const there = findWishedSetup(this.chain.rest(), job);
    if (there) {
      this.chain.add(there.key);
      return this.nextWished();
    }
    this.addingJob.set(true);
    return this.begin(job);
  }

  private async begin(job: WishJob): Promise<void> {
    this.wished.set(job);
    this.whereFor = '';
    if (job.cloud?.remote) this.selectRemote(job.cloud.remote);
    this.goalId.set(job.goal);
    this.answers.set(job.answers);
    this.step.set('form');
    if (this.question() === null) await this.proceed();
  }

  /** A job of a workflow that was written down to its folders goes into it without a stop. */
  private async passWhere(): Promise<void> {
    if (this.step() !== 'form' || !this.asksTheRest() || !this.whereValid()) return;
    // A folder that is not there has to be chosen first.
    await this.checkLocal(this.localPath());
    if (this.step() === 'form' && this.addingJob() && !this.localMissing()) await this.addJob();
  }

  /** Back to the box of the panel, with the text to change. */
  writeToTia(): void {
    const wish = this.wish();
    if (wish) this.plans.query.set(wish.text);
    this.plans.setup.set(null);
  }

  selectRemote(name: string): void {
    this.remoteName.set(name);
    this.cloud.set({});
    if (!name) return;
    void (async (): Promise<void> => {
      const usage = await this.service.cloudUsage(name);
      if (this.remoteName() === name) this.cloud.set(usage);
    })();
  }

  // ── Navigation ───────────────────────────────────────────────────────────

  chooseGoal(id: WizardGoalId): void {
    this.wished.set(null);
    if (!this.waiting.length) this.wish.set(null);
    this.goalId.set(id);
    // The safe answer is there from the start, so the first thing asked is which files.
    this.answers.set(safeAnswers(id));
    this.dryRun.cancel();
    if (id === 'chain') {
      // Who comes back to the list finds it as it was.
      if (!this.chain.jobs().length) this.when.reset(MANUAL_SCHEDULE);
      this.showChain();
      return;
    }
    this.step.set('form');
    if (this.question() === null) void this.proceed();
  }

  answer(option: string, q = this.question()): void {
    if (!q) return;
    this.answers.update(a => ({ ...a, [q]: option }));
    // One sentence, one answer: the jobs that wait would ask the same.
    this.waiting = this.waiting.map(job =>
      getGoal(job.goal).questions.includes(q)
        ? { ...job, answers: { [q]: option, ...job.answers } }
        : job
    );
    if (this.question() === null) void this.proceed();
  }

  /** Every question is answered: browsing opens the file browser, the rest needs folders. */
  private proceed(): Promise<void> {
    return this.plan()?.flow === 'browse' ? this.openInFiles() : this.enterWhere();
  }

  /** Keeps this one setup somewhere else than the settings say. */
  chooseDestination(destination: WizardDestination): void {
    this.chosenDestination.set(destination);
  }

  setAfterRemote(value: boolean): void {
    this.afterRemote.set(value);
    void this.service.saveAfterRemote(value).catch(error => this.notifications.showError(error));
  }

  back(): void {
    switch (this.step()) {
      case 'working':
        // Nothing to go back to while it saves.
        return;
      case 'done':
        this.startOver();
        return;
      case 'goal':
        if (this.addingJob()) void this.nextWished();
        return;
      case 'chain': {
        const added = this.addedJob;
        if (!added || !this.chain.has(added.key)) {
          if (this.wish()) this.writeToTia();
          else this.step.set('goal');
          return;
        }
        this.chain.remove(added.key);
        this.addingJob.set(added.adding);
        this.goalId.set(added.goal);
        this.answers.set(added.answers);
        this.step.set('form');
        return;
      }
      case 'form':
        this.dryRun.cancel();
        // The sentence is where this came from, and where it can be changed.
        if (this.wish()) this.writeToTia();
        else this.step.set('goal');
    }
  }

  private async enterWhere(): Promise<void> {
    const p = this.plan();
    if (!p) return;
    const remote = this.remoteName();
    // Who changes an answer finds the folders as they were.
    const whereFor = [p.goal, p.flow, remote].join(' ');
    if (whereFor === this.whereFor) return this.passWhere();
    this.whereFor = whereFor;
    const token = ++this.whereToken;
    this.isSuggesting.set(false);
    this.remotePathChosen = false;
    this.ownName.set('');
    this.localGroup.reset({ type: 'local', path: '', remote: '' }, { emitEvent: false });
    this.cloudGroup.reset({ type: 'currentRemote', path: '', remote: '' }, { emitEvent: false });
    this.localPath.set('');
    this.localMissing.set(false);
    this.remotePath.set('');
    this.localFree.set(undefined);
    this.localFolderSize.set(undefined);
    this.remoteFolderSize.set(undefined);
    const wished = this.wished();
    const added = wished?.target?.remote ?? (this.data?.resume ? this.data.remoteName : undefined);
    const target =
      this.otherRemotes().find(r => r.name === added)?.name ?? this.otherRemotes()[0]?.name ?? '';
    // A copy goes into a folder named after the cloud it comes from; a check compares what exists.
    const targetFolder = wished?.target?.path ?? (p.flow === 'cloudCompare' ? '' : remote);
    this.targetGroup.reset(
      { type: target ? `otherRemote:${target}` : '', path: targetFolder, remote: target },
      { emitEvent: false }
    );
    this.targetRemote.set(target);
    this.targetPath.set(targetFolder);
    this.share.reset(remote, p);
    this.mountNetworkMode.reset(
      this.service.presets(this.remoteType()).mount?.['network_mode'] === true
    );
    this.mountVolumeName.reset('');
    // The times that were chosen for a workflow hold for its next job too.
    const written = wished && this.wish()?.schedule;
    if (!this.addingJob()) {
      this.when.reset(written ? effectiveSchedule(p, written) : p.schedule);
    }
    const { localPath, remotePath, remoteName } = this.data ?? {};
    if (localPath && this.showsLocal() && p.flow !== 'stream') this.setLocalPath(localPath);
    if (remotePath && remote === remoteName) this.setRemotePath(remotePath);
    if (wished?.localPath && this.showsLocal() && p.flow !== 'stream') {
      this.setLocalPath(wished.localPath);
    }
    if (wished?.cloud?.path !== undefined) this.setRemotePath(wished.cloud.path);

    const home = this.env()?.home;
    if (this.localIsSource() && home && this.homeFolders() === null) {
      void this.service.localFolders(home).then(list => this.homeFolders.set(list));
    }

    if (this.showsLocal() && !this.localIsSource()) {
      const kind = p.flow === 'stream' ? 'mount' : 'copy';
      this.isSuggesting.set(true);
      const suggested = await this.service.defaultLocalPath(remote, kind);
      if (token !== this.whereToken) return;
      if (suggested && !this.localPath()) this.setLocalPath(suggested);
      this.isSuggesting.set(false);
    }
    await this.passWhere();
  }

  // ── Folders ──────────────────────────────────────────────────────────────

  private onTargetChanged(): void {
    const { type, path } = this.targetGroup.getRawValue();
    this.targetRemote.set(pathUtils.getRemoteNameFromValue(type ?? '', this.remoteName()) || '');
    this.targetPath.set(path ?? '');
  }

  /** A folder chosen by the wizard itself (a suggestion), written into the field. */
  setLocalPath(path: string): void {
    this.localGroup.controls.path.setValue(path);
  }

  private async checkLocal(path: string): Promise<void> {
    if (!path || !readsLocalFolder(this.plan()?.flow)) return;
    const missing = await this.service.isLocalFolderMissing(path);
    if (this.localPath() === path) this.localMissing.set(missing);
  }

  private onLocalChanged(path: string): void {
    this.localPath.set(path);
    this.localMissing.set(false);
    this.localFree.set(undefined);
    this.localFolderSize.set(undefined);
    if (!this.remotePathChosen && this.localIsSource()) this.suggestRemotePath(baseName(path));
  }

  private measureLocal(path: string): void {
    // A drive holds the cloud, not files of this device: there is nothing to measure.
    if (!path || (this.usesDriveLetter() && isDrivePath(path))) return;
    void this.checkLocal(path);
    void (async (): Promise<void> => {
      const free = await this.service.localFree(path);
      if (this.localPath() === path) this.localFree.set(free);
    })();
    if (this.plan()?.flow === 'upload') {
      void (async (): Promise<void> => {
        const size = await this.measures.folderSize(path);
        if (this.localPath() === path) this.localFolderSize.set(size);
      })();
    }
  }

  /** Makes a Windows mount in a new folder inside the folder the user picks. */
  async selectMountParent(): Promise<void> {
    const previous = this.localPath();
    const selected = await this.service.pickFolder();
    if (!selected || this.localPath() !== previous) return;
    const target = pathUtils.windowsMountFolderTarget(
      selected,
      previous,
      this.remoteName(),
      this.mountVolumeName.value
    );
    if (!target) {
      this.notifications.showWarning(
        this.translate.instant('wizards.appOperation.mountFolderLocalDrive')
      );
      return;
    }
    this.setLocalPath(target);
  }

  chooseHomeFolder(name: string): void {
    const home = this.env()?.home;
    if (!home) return;
    this.setLocalPath(pathUtils.joinLocalPath(home, name));
  }

  /** The cloud folder the wizard proposes: it follows the local one until the user picks their own. */
  private suggestRemotePath(path: string): void {
    this.remotePath.set(path);
    this.cloudGroup.controls.path.setValue(path, { emitEvent: false });
    this.remoteFolderSize.set(undefined);
    this.suggestedRemotePath.next(path);
  }

  setRemotePath(path: string): void {
    this.cloudGroup.controls.path.setValue(path);
  }

  /** The user typed or picked a cloud folder. */
  private onCloudChanged(path: string): void {
    this.remotePathChosen = true;
    this.remotePath.set(path);
    this.remoteFolderSize.set(undefined);
  }

  private measureRemote(path: string): void {
    const flow = this.plan()?.flow;
    if (!path || (flow !== 'download' && flow !== 'twoWay')) return;
    const fs = fsPath(this.remoteName(), path);
    void (async (): Promise<void> => {
      const size = await this.measures.folderSize(fs);
      if (this.remotePath() === path) this.remoteFolderSize.set(size);
    })();
  }

  // ── Review ───────────────────────────────────────────────────────────────

  private targets(): WizardTargets {
    return {
      remoteName: this.remoteName(),
      remotePath: this.remotePath(),
      localPath: this.localPath().trim(),
      targetRemote: this.targetRemote() || undefined,
      targetPath: this.targetPath(),
      files: this.wished()?.files,
      shareUser: this.share.user().trim(),
      sharePassword: this.share.password(),
      sharePort: this.share.port(),
      shareReadOnly: this.share.readOnly(),
      shareName: this.share.name(),
      mountNetworkMode: this.usesDriveLetter() ? this.mountNetworkMode.value === true : undefined,
      mountVolumeName: this.usesDriveLetter() ? (this.mountVolumeName.value ?? '') : undefined,
    };
  }

  private buildInput(): QuickRunInput | null {
    const p = this.plan();
    if (!p) return null;
    return buildPlanQuickRun(
      p,
      this.targets(),
      this.name(),
      this.service.presets(this.remoteType()),
      this.when.schedule()
    );
  }

  /** Shows what it would do, without doing it. */
  async runPreview(): Promise<void> {
    const input = this.buildInput();
    if (input) await this.dryRun.run(input);
  }

  /** Saves the setup, and starts it unless the user only wants it saved. */
  async apply(start = true): Promise<void> {
    const p = this.plan();
    const input = this.buildInput();
    const destination = this.destination();
    if (!p || !input || destination === 'workflow' || !this.isComplete()) return;
    this.step.set('working');
    this.applyError.set(null);
    this.workingExecuteId.set(null);
    try {
      const result = await this.service.apply(input, p, {
        destination,
        start,
        startWithDevice: this.offersStartOnLogin() && this.startOnLogin(),
        onStarted: id => this.workingExecuteId.set(id),
      });
      this.result.set(result);
      if (!result) this.applyError.set({});
      this.step.set(result ? 'done' : 'form');
      if (result) void this.plans.loadSetups();
    } catch (error) {
      this.applyError.set({
        reason: this.backendTranslation.translateBackendMessage(error),
        canInstall: this.service.canInstallFor(error),
      });
      this.step.set('form');
    }
  }

  /** Runs the first two-way copy again after it failed; what was saved stays as it is. */
  async retryFirstRun(): Promise<void> {
    const p = this.plan();
    const result = this.result();
    if (!p?.operationType || !result) return;
    this.step.set('working');
    this.workingExecuteId.set(null);
    try {
      const saved = { remoteName: this.remoteName(), operationType: p.operationType };
      const onStarted = (id: string): void => this.workingExecuteId.set(id);
      this.result.set(await this.service.run(saved, p, result, onStarted));
    } catch (error) {
      this.notifications.showError(error);
    }
    this.step.set('done');
  }

  /**
   * Opens the editor where this would be kept, with everything the wizard filled in and nothing
   * saved yet: the remote's profile editor for a profile, the Quick Run editor otherwise.
   */
  async openAdvanced(): Promise<void> {
    const input = this.buildInput();
    if (!input) return;
    if (this.destination() === 'profile') {
      const profile = await this.service.planProfile(input);
      if (profile) {
        this.close();
        this.modalService.openRemoteConfig({
          remoteName: input.remoteName,
          remoteType: this.remoteType(),
          editTarget: input.operationType,
          targetProfile: profile.name,
          initialProfile: {
            type: input.operationType,
            name: profile.name,
            settings: profile.settings,
            ...(profile.replacedDefault !== undefined && { replacesDefault: true }),
          },
        });
        return;
      }
    }
    this.close();
    this.modalService.openQuickRunEditor({
      cloneData: input,
      initialOpType: input.operationType,
      initialRemoteName: input.remoteName,
    });
  }

  // ── Done ─────────────────────────────────────────────────────────────────

  /** The cloud and folder the file browser opens on; null where the result is not a place to browse. */
  readonly browseTarget = computed(() => {
    const p = this.plan();
    if (!p) return null;
    switch (p.flow) {
      case 'compare':
      case 'cloudCompare':
        return null;
      case 'cloudToCloud':
        return { remote: this.targetRemote(), path: this.targetPath() };
      default:
        return { remote: this.remoteName(), path: this.remotePath() };
    }
  });

  async openInFiles(): Promise<void> {
    const target = this.browseTarget();
    if (!target) return;
    // The browser takes a full `remote:path` (a bare folder name reads as a folder on this computer).
    const path = target.path ? fsPath(target.remote, target.path) : undefined;
    await this.closeFirst();
    await this.remoteFacade.openRemoteInFiles(target.remote, path);
  }

  startOver(): void {
    this.wish.set(null);
    this.wished.set(null);
    this.whereFor = '';
    this.goalId.set(null);
    this.answers.set({});
    this.result.set(null);
    this.dryRun.cancel();
    this.step.set('goal');
  }

  addRemote(): void {
    const goal = this.goalId();
    const wish = this.wish();
    let resume: RemoteConfigModalOptions['wizardResume'] = 'start';
    if (wish) {
      const current = wish.jobs.length - this.waiting.length - 1;
      const target = this.wished()?.target ?? {};
      // The new cloud takes the place that is open in the job that is set up now.
      const jobs = wish.jobs.map((job, index) =>
        index === current ? { ...job, answers: this.answers(), target } : job
      );
      resume = { wish: { ...wish, jobs } };
    } else if (goal && this.remotes().length) {
      resume = { remoteName: this.remoteName(), goal, answers: this.answers() };
    }
    this.close();
    this.modalService.openRemoteConfig({ wizardResume: resume });
  }

  installMountPlugin(): void {
    this.service.installMountPlugin();
  }

  close(): void {
    this.dialogRef.close();
  }

  /** Before the app goes somewhere: a dialog gives focus back to the old place when it is closed. */
  async closeFirst(): Promise<void> {
    const closed = firstValueFrom(this.dialogRef.afterClosed());
    this.close();
    await closed;
  }
}
