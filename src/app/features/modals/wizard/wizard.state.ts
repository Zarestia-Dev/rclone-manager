import { DestroyRef, Injectable, computed, effect, inject, signal, untracked } from '@angular/core';
import { FormControl, FormGroup } from '@angular/forms';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { Subject, debounceTime, distinctUntilChanged, firstValueFrom, merge } from 'rxjs';
import { MAT_DIALOG_DATA, MatDialogRef } from '@angular/material/dialog';
import { TranslateService } from '@ngx-translate/core';
import { getOperationDef, tabOfOperation } from '@app/types';
import type {
  CronValidationResponse,
  PillTone,
  PrimaryActionType,
  QuickRunInput,
} from '@app/types';
import { generatePrefixedId } from 'src/app/shared/utils';
import * as pathUtils from 'src/app/shared/utils/path.utils';
import { describeCron } from 'src/app/services/i18n/cron-locale.mapper';
import { RemoteFacadeService } from 'src/app/services/facade/remote-facade.service';
import { NavigationHistoryService } from 'src/app/services/ui/navigation-history.service';
import { NavigationDispatcherService } from 'src/app/services/ui/navigation-dispatcher.service';
import { TiaGuideService } from 'src/app/services/ui/tia-guide.service';
import { QuickRunService } from 'src/app/services/flow/quick-run.service';
import { findUniqueName } from 'src/app/services/remote/utils/unique-name.util';
import { WorkflowStateService } from 'src/app/services/flow/workflow-state.service';
import {
  WizardApplyResult,
  SetupIdentity,
  WizardEnvironment,
  WizardService,
} from 'src/app/services/flow/wizard.service';
import {
  ModalService,
  RemoteConfigModalOptions,
  WizardModalData,
  WizardResume,
} from 'src/app/services/ui/modal.service';
import { BackendTranslationService } from 'src/app/services/i18n/backend-translation.service';
import { NotificationService } from 'src/app/services/ui/notification.service';
import {
  CHAIN_SCHEDULE_OPTIONS,
  DAILY_CRON,
  DEFAULT_SHARE_PORT,
  DEFAULT_STARTUP_DELAY,
  DEFAULT_WATCH_DELAY,
  EffectTone,
  AUTOMATIC_DRIVE,
  WishCloud,
  WishJob,
  WizardWish,
  WIZARD_GOALS,
  WIZARD_QUESTIONS,
  WizardAnswers,
  WizardFacts,
  WizardGoal,
  WizardGoalId,
  WizardNetwork,
  ExistingSetup,
  FLOW_DIRECTION,
  FLOW_ICON,
  MANUAL_SCHEDULE,
  NewJob,
  WizardOption,
  WizardQuestionId,
  WizardSchedule,
  WizardDestination,
  WizardDestinationSetting,
  WizardTargets,
  PreviewKind,
  PreviewResult,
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
  isValidSharePort,
  JOB_GOALS,
  knowsWhere,
  nextQuestion,
  planAdvice,
  planDetails,
  portOfAddr,
  planEffects,
  recommendedOption,
  resolveDestination,
  resolvePlan,
  shareUrls,
  sharesWithLogin,
} from 'src/app/shared/utils/wizard.util';

type WizardScreen =
  'goal' | 'question' | 'where' | 'chain' | 'when' | 'review' | 'working' | 'done';

/** A status, not an operation, so these roles are not read from the operation registry. */
const PREVIEW_STYLE: Readonly<Record<PreviewKind, { tone: PillTone; icon: string }>> = {
  delete: { tone: 'warn', icon: 'trash' },
  add: { tone: 'accent', icon: 'plus' },
  replace: { tone: 'orange', icon: 'pen' },
  copy: { tone: 'accent', icon: 'copy' },
  error: { tone: 'warn', icon: 'circle-exclamation' },
  untouched: { tone: 'dim', icon: 'shield' },
};

/** Wait this long after the last key before the folder is measured. */
const MEASURE_PAUSE_MS = 500;

/** Files of the delete list shown before the rest are only counted. */
const PREVIEW_LIST = 50;

/** What can be done with a folder of this computer. */
const LOCAL_FOLDER_GOALS: readonly WizardGoalId[] = ['backup', 'devices', 'download', 'explore'];

type PreviewState =
  | { readonly state: 'idle' }
  | { readonly state: 'running'; readonly executeId?: string }
  | { readonly state: 'done'; readonly result: PreviewResult }
  | { readonly state: 'failed' };

/** The order the review lists effects in: what can lose files, then what is new, then what is safe. */
const EFFECT_RANK: Readonly<Record<EffectTone, number>> = { warn: 0, info: 1, safe: 2 };

const EFFECT_TONE: Readonly<Record<EffectTone, PillTone>> = {
  safe: 'primary',
  info: 'accent',
  warn: 'warn',
};

/**
 * Everything the wizard knows while it is open: the answers, the folders, the schedule, the dry
 * run and the result. The dialog provides it, the steps read and change it.
 */
@Injectable()
export class WizardState {
  private readonly dialogRef = inject(MatDialogRef<unknown>);
  readonly data = inject<WizardModalData | null>(MAT_DIALOG_DATA, {
    optional: true,
  });
  private readonly service = inject(WizardService);
  private readonly remoteFacade = inject(RemoteFacadeService);
  private readonly navigation = inject(NavigationDispatcherService);
  private readonly quickRunService = inject(QuickRunService);
  private readonly modalService = inject(ModalService);
  private readonly notifications = inject(NotificationService);
  private readonly history = inject(NavigationHistoryService);
  private readonly guide = inject(TiaGuideService);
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
      return !this.folder && (this.data?.view === 'flow' || this.chainable().length > 0);
    })
  );
  /**
   * A mount point is checked for what is already in it. Any other folder may hold files: a two-way
   * copy starts with the folder the user has.
   */
  readonly inspectOp = computed(() => (this.plan()?.flow === 'stream' ? 'mount' : null));

  /** The wizard opened by itself because a cloud was just added, not because the user asked for it. */
  readonly openedAfterCloud = !!this.data?.created && !this.data.goal;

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
  readonly questionOptions = computed<readonly WizardOption[]>(() => {
    const q = this.question();
    if (!q) return [];
    return WIZARD_QUESTIONS[q].filter(({ id }) => this.offersBrowsing() || id !== 'browse');
  });
  readonly questionNumber = computed(() => {
    const goal = this.goal();
    const q = this.question();
    return goal && q ? goal.questions.indexOf(q) + 1 : 0;
  });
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
  readonly shareUser = signal('');
  readonly sharePassword = signal('');
  readonly sharePort = signal(DEFAULT_SHARE_PORT);
  /** Devices that connect to a WebDAV share can only look, unless this is turned off. */
  readonly shareReadOnly = signal(true);
  readonly shareName = signal('');
  /** This machine's addresses, for a share; null when they are not known. */
  readonly network = signal<WizardNetwork | null>(null);
  readonly sharePortValid = computed(() => isValidSharePort(this.sharePort()));
  /** Another program already listens on the port; unknown counts as free. */
  readonly sharePortBusy = signal(false);
  /** A free port to offer when the chosen one is taken. */
  readonly freePortSuggestion = signal<number | null>(null);
  private portToken = 0;
  private portTimer: ReturnType<typeof setTimeout> | undefined;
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
  /** Where the result is kept: the settings choose, the review step can change it for this run. */
  readonly destination = computed<WizardDestination>(() => {
    const chosen = this.jobOnly() ? 'workflow' : this.chosenDestination();
    return chosen && this.destinations().includes(chosen)
      ? chosen
      : resolveDestination(this.destinationSetting(), this.data?.view);
  });

  // ── Its name ─────────────────────────────────────────────────────────────
  /** What the user typed; the wizard's own suggestion without it. */
  readonly ownName = signal('');
  /** Says what it does, for which cloud and for which folder. */
  readonly suggestedName = computed(() => {
    const p = this.plan();
    if (!p) return '';
    const title = this.translate.instant(`modals.wizard.runNames.${p.goal}`, {
      remote: this.remoteName(),
    });
    const folder = baseName(this.localIsSource() ? this.localPath() : this.remotePath());
    return this.quickRunService.generateUniqueQuickRunName(folder ? `${title} (${folder})` : title);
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
  /** Everything but the open question was written, so there is no more to come after it. */
  readonly asksTheRest = computed(() => {
    const job = this.wished();
    return !!job && knowsWhere({ ...job, answers: this.answers() });
  });
  /** Tia's panel opens in the app's window, which a wizard in a window of its own cannot reach. */
  readonly canWriteToTia = !this.modalService.isDialogStandalone();

  // ── The wizard's own settings ──────────────────────────────────────────────
  readonly afterRemote = signal(true);
  private readonly destinationSetting = signal<WizardDestinationSetting>('auto');

  // ── When ─────────────────────────────────────────────────────────────────
  readonly scheduleStartup = signal(false);
  readonly scheduleWatch = signal(false);
  readonly scheduleCronOn = signal(false);
  readonly scheduleCron = signal(DAILY_CRON);
  readonly cronValid = signal(true);
  readonly scheduleWatchDelay = signal(DEFAULT_WATCH_DELAY);
  readonly scheduleStartupDelay = signal(DEFAULT_STARTUP_DELAY);
  readonly scheduleOptions = computed(() => this.plan()?.scheduleOptions ?? CHAIN_SCHEDULE_OPTIONS);
  readonly hasWhen = computed(() => {
    if (this.isChain()) return true;
    const p = this.plan();
    // A workflow has times of its own, for all its jobs.
    return !!p && hasScheduleStep(p) && this.destination() !== 'workflow';
  });
  readonly schedule = computed<WizardSchedule>(() => ({
    startup: this.scheduleStartup(),
    watch: this.scheduleWatch(),
    cron: this.scheduleCronOn() ? this.scheduleCron().trim() || null : null,
    watchDelay: this.scheduleWatchDelay(),
    startupDelay: this.scheduleStartupDelay(),
  }));
  readonly scheduleValid = computed(
    () => !this.scheduleCronOn() || (this.cronValid() && !!this.scheduleCron().trim())
  );
  /** The schedule in words, in the language of the interface. */
  readonly cronText = computed(
    () => describeCron(this.scheduleCron().trim(), this.translate.currentLang()).text
  );
  /** Watching sees the local folder only: a two-way copy needs a schedule for the cloud's side. */
  readonly needsCloudSchedule = computed(
    () => this.plan()?.flow === 'twoWay' && this.scheduleWatch() && !this.scheduleCronOn()
  );
  /** The app itself keeps the time and watches the folder, so it has to be open for it. */
  readonly needsOpenApp = computed(
    () => !!this.env()?.isApp && (this.scheduleWatch() || this.scheduleCronOn())
  );
  /** What the review lists: one line per trigger that is on, or that it runs only when started. */
  readonly scheduleLines = computed(() => {
    const p = this.plan();
    const s = this.schedule();
    const lines: { key: string; icon: string; when?: string }[] = [];
    if (s.watch) lines.push({ key: 'watch', icon: 'bolt' });
    if (s.cron) lines.push({ key: 'cron', icon: 'calendar', when: this.cronText() || s.cron });
    if (s.startup) {
      lines.push({ key: p?.flow === 'stream' ? 'startupMount' : 'startup', icon: 'power-off' });
    }
    if (!lines.length) return [{ key: 'manual', icon: 'play' }];
    if (this.needsOpenApp()) lines.push({ key: 'appOpen', icon: 'circle-info' });
    return lines;
  });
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
    this.localPath() === AUTOMATIC_DRIVE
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
      if (!this.shareUser().trim() || !this.sharePassword()) return false;
      if (!this.sharePortValid() || this.sharePortBusy()) return false;
    }
    return true;
  });

  // ── Facts ────────────────────────────────────────────────────────────────
  readonly cloud = signal<{ used?: number; free?: number }>({});
  readonly localFree = signal<number | undefined>(undefined);
  readonly remoteFolderSize = signal<number | undefined>(undefined);
  readonly localFolderSize = signal<number | undefined>(undefined);
  readonly facts = computed<WizardFacts>(() => ({
    cloudUsed: this.cloud().used,
    cloudFree: this.cloud().free,
    localFree: this.localFree() ?? this.env()?.homeFree,
    remoteFolderSize: this.remotePath() ? this.remoteFolderSize() : this.cloud().used,
    localFolderSize: this.localFolderSize(),
  }));
  readonly recommended = computed(() => {
    const q = this.question();
    return q ? recommendedOption(q) : undefined;
  });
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
      network: this.network(),
    });
  });
  /** What to type on the other device: the port rclone reports once the share is running. */
  readonly shareLinks = computed(() => {
    if (!this.sharesLogin() || !this.result()?.execution) return [];
    return shareUrls(this.network(), this.servePort());
  });
  /** The port rclone reports once the share is running; until then, the one that was chosen. */
  readonly servePort = computed(
    () => portOfAddr(this.result()?.execution?.serveAddr) ?? this.sharePort()
  );

  /** What it does to the files, the effect that can lose something first; the rest keep their order. */
  readonly effects = computed(() => {
    const p = this.plan();
    if (!p) return [];
    return [...planEffects(p, { shareReadOnly: this.shareReadOnly() })]
      .sort((a, b) => EFFECT_RANK[a.tone] - EFFECT_RANK[b.tone])
      .map(effect => ({ ...effect, tone: EFFECT_TONE[effect.tone] }));
  });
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
      (this.scheduleStartup() || this.needsOpenApp()) &&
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
  private streamKey(): string {
    if (this.usesSaf()) return 'streamSaf';
    if (!this.localIsDrive()) return 'stream';
    return this.localPath() === AUTOMATIC_DRIVE ? 'streamAutoDrive' : 'streamDrive';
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
  readonly stepNumber = computed(() => {
    const questions = this.goal()?.questions.length ?? 0;
    switch (this.step()) {
      case 'goal':
        return 1;
      case 'question':
        return 1 + this.questionNumber();
      case 'where':
      case 'chain':
        return 2 + questions;
      case 'when':
        return 3 + questions;
      default:
        return 3 + questions + (this.hasWhen() ? 1 : 0);
    }
  });
  readonly stepTotal = computed(() =>
    // The workflow opens in its editor, so it needs no review.
    this.isChain() ? 3 : 3 + (this.goal()?.questions.length ?? 0) + (this.hasWhen() ? 1 : 0)
  );

  // ── The back button of the system ────────────────────────────────────────

  /**
   * How many steps the user has gone forward from the first screen. Each one is a history entry,
   * so the back gesture of a phone (or the back button of a mouse) goes one step back instead of
   * closing the whole wizard and losing the answers.
   */
  readonly depth = computed(() => {
    const answered = Object.keys(this.answers()).length;
    // A new job of a workflow starts over on top of the list of its jobs.
    const open = this.addingJob() ? 2 : 0;
    switch (this.step()) {
      case 'goal':
        return open;
      case 'question':
      case 'where':
      case 'chain':
        return 1 + answered + open;
      case 'when':
        return 2 + answered + open;
      case 'review':
      case 'working':
        return 2 + answered + (this.hasWhen() ? 1 : 0) + open;
      default:
        return 1 + open;
    }
  });
  private readonly layers: (() => void)[] = [];

  private syncLayers(): void {
    const wanted = this.depth();
    while (this.layers.length < wanted) {
      this.layers.push(this.history.openLayer(() => this.onLayerClosed()));
    }
    while (this.layers.length > wanted) this.layers.pop()?.();
  }

  /** The system took the top history entry away: go back the step it stood for. */
  private onLayerClosed(): void {
    this.layers.pop();
    this.back();
    // Registering a layer while the history restores itself would be too early.
    queueMicrotask(() => this.syncLayers());
  }

  // ── Preview and result ───────────────────────────────────────────────────
  readonly preview = signal<PreviewState>({ state: 'idle' });
  readonly previewResult = computed(() => {
    const p = this.preview();
    return p.state === 'done' ? p.result : null;
  });
  /** Files a sync would delete: the one outcome the user must see before going on. */
  readonly previewDeleted = computed(() => {
    const group = this.previewResult()?.groups.find(g => g.kind === 'delete');
    return group
      ? {
          files: group.files.slice(0, PREVIEW_LIST),
          more: Math.max(group.files.length - PREVIEW_LIST, 0),
        }
      : null;
  });
  readonly previewStyle = PREVIEW_STYLE;
  readonly previewJob = computed(() => {
    const p = this.preview();
    return p.state === 'running' && p.executeId ? this.service.job(p.executeId) : undefined;
  });
  readonly workingExecuteId = signal<string | null>(null);
  readonly workingJob = computed(() => {
    const id = this.workingExecuteId();
    return id ? this.service.job(id) : undefined;
  });
  readonly result = signal<WizardApplyResult | null>(null);
  readonly applyFailed = signal(false);
  // ── What is already set up ───────────────────────────────────────────────
  /** Read to tell the user that a setup already does what the review is about to set up. */
  readonly setups = signal<ExistingSetup[]>([]);
  /**
   * A setup that already does what the review is about to set up. Not for a job of a workflow: it
   * is a node of its own, and opening the setup would leave the workflow.
   */
  readonly sameSetup = computed(() => {
    const p = this.plan();
    return p && this.step() === 'review' && !this.jobOnly()
      ? findSameSetup(this.setups(), p, this.targets())
      : null;
  });

  // ── Jobs in a row ────────────────────────────────────────────────────────
  /** The jobs that can be put in a workflow. */
  readonly chainable = computed(() => this.setups().filter(isChainable));
  /** The jobs that were described here, for this workflow only. */
  private readonly newJobs = signal<readonly NewJob[]>([]);
  readonly hasNewJobs = computed(() => this.newJobs().length > 0);
  /** The job that was added last, to go back to its review. */
  private addedJob: {
    readonly key: string;
    readonly goal: WizardGoalId;
    readonly answers: WizardAnswers;
    readonly adding: boolean;
  } | null = null;
  private readonly chainKeys = signal<readonly string[]>([]);
  /** The jobs that were picked, in the order they run. */
  readonly chain = computed(() =>
    this.chainKeys().flatMap(
      key => [...this.newJobs(), ...this.chainable()].find(job => job.key === key) ?? []
    )
  );
  readonly chainRest = computed(() =>
    this.chainable().filter(({ key }) => !this.chainKeys().includes(key))
  );
  /** The next job runs even if the one before it failed. */
  readonly chainGoesOn = signal(false);
  readonly chainNotifies = signal(true);

  /** A profile goes into the workflow with its options as they are now. */
  readonly chainCopiesProfile = computed(() => this.chain().some(({ kind }) => kind === 'profile'));

  addToChain(key: string): void {
    this.chainKeys.update(keys => [...keys, key]);
  }

  removeFromChain(key: string): void {
    this.chainKeys.update(keys => keys.filter(other => other !== key));
    this.newJobs.update(jobs => jobs.filter(job => job.key !== key));
    if (this.addedJob?.key === key) this.addedJob = null;
  }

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
    if (!input || !goal) return;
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
    this.newJobs.update(jobs => [
      ...jobs,
      { key, kind: 'new', name, remoteName, operationType, options },
    ]);
    this.addToChain(key);
    if (this.waiting.length) await this.nextWished();
    else this.showChain();
  }

  private showChain(): void {
    this.addingJob.set(false);
    this.goalId.set('chain');
    this.answers.set({});
    this.step.set('chain');
  }

  /** Puts a job one place earlier. */
  moveUp(index: number): void {
    this.chainKeys.update(keys => {
      const next = [...keys];
      next.splice(index - 1, 0, ...next.splice(index, 1));
      return next;
    });
  }

  /** Saves the workflow and shows it in its editor, where it can be changed and started. */
  async createChain(): Promise<void> {
    if (!this.scheduleValid()) return;
    this.step.set('working');
    try {
      const id = await this.service.createChain(
        this.chain(),
        this.schedule(),
        this.chainGoesOn(),
        this.chainNotifies()
      );
      if (this.offersStartOnLogin() && this.startOnLogin()) await this.service.startWithDevice();
      await this.closeFirst();
      this.navigation.navigateToWorkflow(id);
    } catch (error) {
      this.notifications.showError(error);
      this.step.set('when');
    }
  }

  /** Taking back what was set up: working, gone, or not possible. */
  readonly undoState = signal<'idle' | 'working' | 'removed' | 'failed'>('idle');
  /** Why it could not be taken back, in the words of the app's language; empty when it is not known. */
  readonly undoReason = signal('');

  /** Why the first sync stopped, as rclone reported it; null when it did not fail or said nothing. */
  readonly failureReason = computed(() => {
    const id = this.result()?.execution?.executeId;
    if (this.doneKey() !== 'twoWayFailed' || !id) return null;
    const error = this.service.job(id)?.error?.trim();
    return error ? this.backendTranslation.translateBackendMessage(error) : null;
  });

  /** `modals.wizard.done.<key>` */
  readonly doneKey = computed(() => {
    const p = this.plan();
    const result = this.result();
    if (!p) return 'started';
    // Its first run is a part of setting it up, so it is never only saved.
    if (p.flow === 'twoWay') return result?.firstRunDone ? 'twoWayReady' : 'twoWayFailed';
    const { watch, cron, startup } = this.schedule();
    const planned = watch || cron || startup;
    if (!result?.execution) return planned ? 'savedPlanned' : 'saved';
    switch (p.flow) {
      case 'stream':
        return this.streamKey();
      case 'compare':
      case 'cloudCompare':
        return 'checkStarted';
      case 'share':
        if (p.serveType === 'dlna') return 'shareDlna';
        if (!this.shareLinks().length) return 'noAddress';
        return p.serveType === 'http' ? 'shareHttp' : 'shareWebdav';
      default:
        return planned ? 'startedPlanned' : 'started';
    }
  });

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
    effect(() => {
      this.depth();
      untracked(() => this.syncLayers());
    });
    inject(DestroyRef).onDestroy(() => {
      while (this.layers.length) this.layers.pop()?.();
      clearTimeout(this.portTimer);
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

  init(): void {
    void this.load();
    void this.service.settings().then(settings => {
      this.afterRemote.set(settings.afterRemote);
      this.destinationSetting.set(settings.destination);
    });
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
      await this.refreshSetups(names);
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

  private async refreshSetups(names = this.remotes().map(r => r.name)): Promise<void> {
    try {
      this.setups.set(await this.service.loadSetups(names));
    } catch (error) {
      // The list is a convenience; the wizard works without it.
      console.debug('[Wizard] Could not read the existing setups:', error);
    }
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
  private openProfile(remoteName: string, op: PrimaryActionType, profile: string): void {
    this.navigation.navigateToRemote(remoteName, tabOfOperation(op), {
      operationType: op,
      name: profile,
    });
  }

  /** Asks in the app's confirmation dialog before something that was set up is taken back. */
  private confirmRemoval(setup: SetupIdentity): Promise<boolean> {
    return this.notifications.confirmModal(
      this.translate.instant('modals.wizard.undo.title'),
      this.translate.instant('modals.wizard.undo.confirm', { name: setup.name }),
      'modals.wizard.undo.remove',
      'common.cancel',
      { icon: 'trash', color: 'warn' }
    );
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
    this.resetSchedule(wish.schedule);
    this.chainGoesOn.set(wish.goOn);
    this.chainNotifies.set(wish.notify);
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
    const there = findWishedSetup(this.chainRest(), job);
    if (there) {
      this.addToChain(there.key);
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
    this.step.set('question');
    if (this.question() === null) await this.proceed();
  }

  /** Past the folders of a wish that names them all: to its summary, or into its workflow. */
  private async passWhere(): Promise<void> {
    if (this.step() !== 'where' || !this.asksTheRest() || !this.whereValid()) return;
    if (this.addingJob()) await this.addJob();
    else this.step.set('review');
  }

  /** Back to Tia, with the text to change. */
  async writeToTia(): Promise<void> {
    const query = this.wish()?.text ?? '';
    await this.closeFirst();
    this.modalService.openTia({ query });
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
    this.answers.set({});
    this.preview.set({ state: 'idle' });
    if (id === 'chain') {
      // Who comes back to the list finds it as it was.
      if (!this.chain().length) this.resetSchedule(MANUAL_SCHEDULE);
      this.showChain();
      return;
    }
    this.step.set('question');
    // A goal without questions goes straight on.
    if (this.question() === null) void this.proceed();
  }

  answer(option: string): void {
    const q = this.question();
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

  /** Every question is answered: browsing opens the file browser, the rest asks where. */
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
        // Nothing to go back to while it saves; the layer the gesture used is put back.
        return;
      case 'done':
        this.startOver();
        return;
      case 'goal':
        if (this.addingJob()) void this.nextWished();
        return;
      case 'chain': {
        const added = this.addedJob;
        if (!added) {
          this.step.set('goal');
          return;
        }
        this.removeFromChain(added.key);
        this.addingJob.set(added.adding);
        this.goalId.set(added.goal);
        this.answers.set(added.answers);
        this.step.set('review');
        return;
      }
      case 'question': {
        const goal = this.goal();
        const answered = goal?.questions.filter(q => this.answers()[q] !== undefined) ?? [];
        if (!answered.length) {
          this.step.set('goal');
          return;
        }
        this.dropAnswer(answered[answered.length - 1]);
        return;
      }
      case 'where': {
        const goal = this.goal();
        const last = goal?.questions[goal.questions.length - 1];
        if (!last) {
          this.step.set('goal');
          return;
        }
        this.dropAnswer(last);
        this.step.set('question');
        return;
      }
      case 'when':
        this.step.set(this.isChain() ? 'chain' : 'where');
        return;
      case 'review':
        this.preview.set({ state: 'idle' });
        this.step.set(this.hasWhen() ? 'when' : 'where');
        return;
      default:
        this.step.set('goal');
    }
  }

  private dropAnswer(q: WizardQuestionId): void {
    this.answers.update(a => {
      const next = { ...a };
      delete next[q];
      return next;
    });
  }

  private async enterWhere(): Promise<void> {
    const p = this.plan();
    if (!p) return;
    const remote = this.remoteName();
    this.step.set('where');
    // Who went back to change an answer finds the folders as they were.
    const whereFor = [p.goal, p.flow, remote].join(' ');
    if (whereFor === this.whereFor) return this.passWhere();
    this.whereFor = whereFor;
    const token = ++this.whereToken;
    this.remotePathChosen = false;
    this.ownName.set('');
    this.localGroup.reset({ type: 'local', path: '', remote: '' }, { emitEvent: false });
    this.cloudGroup.reset({ type: 'currentRemote', path: '', remote: '' }, { emitEvent: false });
    this.localPath.set('');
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
    this.shareUser.set(remote.replace(/[^a-zA-Z0-9_-]/g, '-'));
    this.sharePassword.set('');
    this.sharePort.set(DEFAULT_SHARE_PORT);
    this.checkSharePort(true);
    this.shareReadOnly.set(true);
    this.mountNetworkMode.reset(
      this.service.presets(this.remoteType()).mount?.['network_mode'] === true
    );
    this.mountVolumeName.reset('');
    this.shareName.set(remote);
    this.network.set(null);
    if (p.flow === 'share') void this.service.network().then(network => this.network.set(network));
    // The times that were chosen for a workflow hold for its next job too.
    const written = wished && this.wish()?.schedule;
    if (!this.addingJob()) {
      this.resetSchedule(written ? effectiveSchedule(p, written) : p.schedule);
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
      const suggested = await this.service.defaultLocalPath(remote, kind);
      if (token !== this.whereToken) return;
      if (suggested && !this.localPath()) this.setLocalPath(suggested);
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

  private onLocalChanged(path: string): void {
    this.localPath.set(path);
    this.localFree.set(undefined);
    this.localFolderSize.set(undefined);
    if (!this.remotePathChosen && this.localIsSource()) this.suggestRemotePath(baseName(path));
  }

  private measureLocal(path: string): void {
    // A drive holds the cloud, not files of this device: there is nothing to measure.
    if (!path || (this.usesDriveLetter() && isDrivePath(path))) return;
    void (async (): Promise<void> => {
      const free = await this.service.localFree(path);
      if (this.localPath() === path) this.localFree.set(free);
    })();
    if (this.plan()?.flow === 'upload') {
      void (async (): Promise<void> => {
        const size = await this.service.folderSize(path);
        if (this.localPath() === path) this.localFolderSize.set(size);
      })();
    }
  }

  /** Makes a Windows mount in a new folder inside the folder the user picks. */
  async selectMountParent(): Promise<void> {
    const previous = this.localPath();
    try {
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
    } catch (error) {
      // Closing the picker is not a failure.
      console.debug('[Wizard] No mount folder picked:', error);
    }
  }

  chooseHomeFolder(name: string): void {
    const home = this.env()?.home;
    if (!home) return;
    const separator = home.includes('\\') && !home.includes('/') ? '\\' : '/';
    this.setLocalPath(`${home.replace(/[\\/]+$/, '')}${separator}${name}`);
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
      const size = await this.service.folderSize(fs);
      if (this.remotePath() === path) this.remoteFolderSize.set(size);
    })();
  }

  // ── Review ───────────────────────────────────────────────────────────────

  /** From the folders to the schedule, or straight to the review when nothing can be scheduled. */
  afterWhere(): void {
    if (!this.whereValid()) return;
    this.preview.set({ state: 'idle' });
    // Tia showed the times of a wish before the wizard opened.
    this.step.set(this.hasWhen() && !this.wished() ? 'when' : 'review');
  }

  toReview(): void {
    if (!this.scheduleValid()) return;
    this.preview.set({ state: 'idle' });
    this.step.set('review');
  }

  private resetSchedule(schedule: WizardSchedule): void {
    this.scheduleStartup.set(schedule.startup);
    this.scheduleWatch.set(schedule.watch);
    this.scheduleCronOn.set(!!schedule.cron);
    this.scheduleCron.set(schedule.cron ?? DAILY_CRON);
    this.cronValid.set(true);
    this.scheduleWatchDelay.set(schedule.watchDelay);
    this.scheduleStartupDelay.set(schedule.startupDelay);
  }

  /** A delay is whole seconds, zero or more; anything else keeps the value it had. */
  setDelay(target: 'watch' | 'startup', value: unknown): void {
    const seconds = Number(value);
    if (!Number.isFinite(seconds) || seconds < 0) return;
    (target === 'watch' ? this.scheduleWatchDelay : this.scheduleStartupDelay).set(
      Math.floor(seconds)
    );
  }

  /** A port is a whole number; anything else keeps the value it had. */
  setSharePort(value: unknown): void {
    const port = Number(value);
    if (!Number.isFinite(port)) return;
    this.sharePort.set(Math.floor(port));
    this.checkSharePort();
  }

  /**
   * Asks whether the port is free once typing pauses. A port the user typed that is taken gets a
   * warning and a free one to pick; the wizard's own default quietly moves to a free port instead.
   */
  private checkSharePort(automatic = false): void {
    clearTimeout(this.portTimer);
    const token = ++this.portToken;
    const port = this.sharePort();
    this.sharePortBusy.set(false);
    this.freePortSuggestion.set(null);
    if (!this.sharesLogin() || !isValidSharePort(port)) return;
    this.portTimer = setTimeout(
      async () => {
        const free = await this.service.portFree(port);
        if (token !== this.portToken || free !== false) return;
        const next = await this.service.nextFreePort(port + 1);
        if (token !== this.portToken) return;
        if (automatic && next !== null) {
          this.sharePort.set(next);
          return;
        }
        this.sharePortBusy.set(true);
        this.freePortSuggestion.set(next);
      },
      automatic ? 0 : MEASURE_PAUSE_MS
    );
  }

  useFreePort(): void {
    const port = this.freePortSuggestion();
    if (port !== null) this.setSharePort(port);
  }

  /** Switches one way to start the operation on or off. */
  toggleSchedule(option: 'watch' | 'cron' | 'startup'): void {
    const flag = {
      watch: this.scheduleWatch,
      cron: this.scheduleCronOn,
      startup: this.scheduleStartup,
    }[option];
    flag.update(on => !on);
  }

  onCronChange(cron: string | null): void {
    this.scheduleCron.set(cron ?? '');
  }

  onCronValidation(result: CronValidationResponse): void {
    this.cronValid.set(result.isValid);
  }

  private targets(): WizardTargets {
    return {
      remoteName: this.remoteName(),
      remotePath: this.remotePath(),
      localPath: this.localPath().trim(),
      targetRemote: this.targetRemote() || undefined,
      targetPath: this.targetPath(),
      shareUser: this.shareUser().trim(),
      sharePassword: this.sharePassword(),
      sharePort: this.sharePort(),
      shareReadOnly: this.shareReadOnly(),
      shareName: this.shareName(),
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
      this.schedule()
    );
  }

  async runPreview(): Promise<void> {
    const input = this.buildInput();
    if (!input) return;
    this.preview.set({ state: 'running' });
    try {
      const result = await this.service.preview(
        input,
        this.translate.instant('modals.wizard.preview.runName', { name: input.name }),
        executeId => this.preview.set({ state: 'running', executeId })
      );
      if (this.preview().state === 'running') {
        this.preview.set(result ? { state: 'done', result } : { state: 'failed' });
      }
    } catch (error) {
      console.error('[Wizard] The dry run failed:', error);
      if (this.preview().state === 'running') this.preview.set({ state: 'failed' });
    }
  }

  async cancelPreview(): Promise<void> {
    const p = this.preview();
    this.preview.set({ state: 'idle' });
    if (p.state === 'running' && p.executeId) await this.service.cancel(p.executeId);
  }

  /** Saves the setup, and starts it unless the user only wants it saved. */
  async apply(start = true): Promise<void> {
    const p = this.plan();
    const input = this.buildInput();
    const destination = this.destination();
    if (!p || !input || destination === 'workflow') return;
    this.step.set('working');
    this.applyFailed.set(false);
    this.undoState.set('idle');
    this.workingExecuteId.set(null);
    try {
      const result = await this.service.apply(input, p, {
        destination,
        start,
        startWithDevice: this.offersStartOnLogin() && this.startOnLogin(),
        onStarted: id => this.workingExecuteId.set(id),
      });
      this.result.set(result);
      this.applyFailed.set(!result);
      this.step.set(result ? 'done' : 'review');
      if (result) void this.refreshSetups();
    } catch (error) {
      this.applyFailed.set(true);
      this.notifications.showError(error);
      this.step.set('review');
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

  /** The local folder the result lives in, which the file manager can open. */
  readonly openablePath = computed(() => {
    const p = this.plan();
    const env = this.env();
    // What was only saved has put nothing in the folder yet.
    if (!p || env?.isRemoteHost || !this.result()?.execution) return null;
    // A mount in the Files app has no folder of its own: the app opens its documents root.
    if (p.flow === 'stream' && this.usesSaf()) {
      return `saf://${this.remoteName()}`;
    }
    if (env?.isAndroid) return null;
    if (p.flow === 'stream') {
      const folder = this.localPath() === AUTOMATIC_DRIVE ? '' : this.localPath();
      return this.result()?.execution?.mountPoint || folder || null;
    }
    if (p.flow === 'download' || p.flow === 'twoWay') return this.localPath() || null;
    return null;
  });

  async openFolder(): Promise<void> {
    const path = this.openablePath();
    if (path) await this.service.openFolder(path);
  }

  /** Opens the page the result lives on: its profile in the main menu or its Quick Run. */
  async showWhere(): Promise<void> {
    const result = this.result();
    const p = this.plan();
    if (!result || !p?.operationType) return;
    await this.closeFirst();
    if (result.destination === 'profile') {
      this.openProfile(this.remoteName(), p.operationType, result.name);
    } else if (result.quickRun) {
      this.navigation.navigateToQuickRun(result.quickRun.id);
    }
    const { name } = result;
    this.guide.show({
      target: '[data-tia="run"]',
      text: this.translate.instant('modals.tia.guide.made', { name }),
    });
  }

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

  /** What the cloud button opens, in words: `drive › Docs`; empty where there is nothing to browse. */
  readonly browseLabel = computed(() => {
    const target = this.browseTarget();
    return target ? displayName(target.remote, displayFolder(target.path)) : '';
  });

  /** The action the done screen leads with: the folder, else the run, else where it is kept. */
  readonly doneMain = computed<'folder' | 'run' | 'where'>(() =>
    this.openablePath() ? 'folder' : this.resultJob() ? 'run' : 'where'
  );

  /** The run the wizard started, for flows that run once and have a result to look at. */
  readonly resultJob = computed(() => {
    const id = this.result()?.execution?.executeId;
    const flow = this.plan()?.flow;
    if (!id || flow === 'stream' || flow === 'share') return undefined;
    return this.service.job(id);
  });

  openRun(): void {
    const job = this.resultJob();
    if (!job) return;
    this.close();
    this.modalService.openJobDetail(job);
  }

  async openInFiles(): Promise<void> {
    const target = this.browseTarget();
    if (!target) return;
    // The browser takes a full `remote:path` (a bare folder name reads as a folder on this computer).
    const path = target.path ? fsPath(target.remote, target.path) : undefined;
    if (this.modalService.isDialogStandalone()) {
      // The wizard has a window of its own, and the browser opens in one too.
      await this.remoteFacade.openRemoteInFiles(target.remote, path);
      this.close();
      return;
    }
    await this.closeFirst();
    await this.remoteFacade.openRemoteInFiles(target.remote, path);
  }

  /** Stops what the wizard set up and deletes it; the user's files are not touched. */
  async undo(): Promise<void> {
    const result = this.result();
    const operationType = this.plan()?.operationType;
    if (!result || !operationType) return;
    const identity: SetupIdentity = {
      kind: result.quickRun ? 'quick_run' : 'profile',
      id: result.quickRun?.id,
      name: result.name,
      remoteName: this.remoteName(),
    };
    if (!(await this.confirmRemoval(identity))) return;
    this.undoState.set('working');
    this.undoReason.set('');
    try {
      await this.service.undo(result, this.remoteName(), operationType);
      this.undoState.set('removed');
      void this.refreshSetups();
    } catch (error) {
      console.error('[Wizard] Could not remove the setup:', error);
      this.undoReason.set(this.backendTranslation.translateBackendMessage(error));
      this.undoState.set('failed');
    }
  }

  startOver(): void {
    this.wish.set(null);
    this.wished.set(null);
    this.undoState.set('idle');
    this.whereFor = '';
    this.goalId.set(null);
    this.answers.set({});
    this.result.set(null);
    this.preview.set({ state: 'idle' });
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

  /**
   * Before the app goes somewhere: the wizard has an entry in the history, and closing it goes
   * back to where the wizard was opened.
   */
  private async closeFirst(): Promise<void> {
    const closed = firstValueFrom(this.dialogRef.afterClosed());
    this.close();
    await closed;
  }
}
