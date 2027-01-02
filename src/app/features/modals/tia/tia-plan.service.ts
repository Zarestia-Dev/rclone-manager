import { computed, effect, inject, Injectable, linkedSignal, signal } from '@angular/core';
import { TranslateService } from '@ngx-translate/core';
import { Automation, PillTone, PrimaryActionType } from '@app/types';
import { RemoteFacadeService } from 'src/app/services/facade/remote-facade.service';
import { WizardService } from 'src/app/services/flow/wizard.service';
import { describeCron } from 'src/app/services/i18n/cron-locale.mapper';
import { isServerMode } from 'src/app/services/infrastructure/platform/api-client.service';
import { AutomationService } from 'src/app/services/operations/automation.service';
import { AppNavigationService } from 'src/app/services/ui/app-navigation.service';
import { IconService } from 'src/app/services/ui/icon.service';
import { TiaTipsService } from 'src/app/services/ui/tia-tips.service';
import { ModalService, WizardModalOptions } from 'src/app/services/ui/modal.service';
import { joinLocalPath } from 'src/app/shared/utils/path.utils';
import { relativeTimeText } from 'src/app/shared/utils/relative-time.util';
import {
  baseName,
  DAILY_CRON,
  displayFolder,
  displayName,
  ExistingSetup,
  findWishedSetup,
  flowOfGoal,
  getGoal,
  goalTone,
  isChainable,
  MANUAL_SCHEDULE,
  openQuestions,
  planEffects,
  readsLocalFolder,
  recommendedOption,
  resolvePlan,
  runsByItself,
  safeAnswers,
  WishCloud,
  WishJob,
  wishedSchedule,
  WIZARD_GOALS,
  WIZARD_QUESTIONS,
  WizardAnswers,
  WizardEffect,
  WizardGoalId,
  WizardPlan,
  WizardQuestionId,
  WizardSchedule,
  WizardTargets,
  WizardWish,
} from 'src/app/shared/utils/wizard.util';
import { TiaDialogSearchService } from './tia-dialog-search.service';
import {
  countMentions,
  ReadJob,
  readSpeed,
  readWish,
  ReadWish,
  WishContext,
  WishWords,
} from './tia-wish.util';

/** Another meaning a part of the sentence can be given with a click. */
export interface PlanChoice {
  readonly label: string;
  readonly icon?: string;
  readonly selected?: boolean;
  readonly choose: () => void;
}

/** A part of the sentence and what Tia takes it for. */
export interface PlanRow {
  readonly id: string;
  /** The user's own words; none for what they left out. */
  readonly said?: string;
  readonly icon: string;
  readonly title: string;
  readonly detail?: string;
  /** Something the plan cannot do as it was written. */
  readonly unclear?: boolean;
  /** Nothing is known yet, so the choices are shown at once. */
  readonly missing?: boolean;
  /** None for what cannot be changed here. */
  readonly choices: readonly PlanChoice[];
}

/** A step of a workflow. */
export interface PlanStep {
  readonly icon: string;
  readonly tone: PillTone;
  readonly title: string;
  readonly detail?: string;
  /** What the wizard still asks about it, beyond what a step before it asks; none means it is ready. */
  readonly questions: readonly string[];
}

export interface TiaPlan {
  readonly goals: readonly WizardGoalId[];
  readonly icon: string;
  readonly tone: PillTone;
  readonly title: string;
  readonly note: string;
  readonly steps: readonly PlanStep[];
  readonly rows: readonly PlanRow[];
  /** What is left to do before it is set up. */
  readonly status: string;
  readonly button: string;
  /** Something has to be chosen here first. */
  readonly blocked: boolean;
  /** Nothing is open, so it can be started from the card. */
  readonly starts: boolean;
  /** What can cost files once it is started. */
  readonly warnings: readonly WizardEffect[];
  /** `open` leads out of the panel. */
  readonly leaves: boolean;
  readonly start: () => void;
  /** Shows the setup, filled in, or adds the cloud it needs first. */
  readonly open: () => unknown;
}

/** A job with nothing left to ask, as the wizard would set it up. */
export interface ReadySetup {
  readonly plan: WizardPlan;
  readonly targets: WizardTargets;
  readonly schedule: WizardSchedule;
}

/** The sentence asks for something that is there. */
export interface TiaExisting {
  readonly goals: readonly WizardGoalId[];
  readonly setup: ExistingSetup;
  /** When it runs. */
  readonly schedule: string;
  readonly from: string;
  readonly to: string;
  readonly lastRun?: { readonly text: string; readonly failed: boolean };
  readonly nextRun?: string;
}

/** Times of the day to pick from; anything else is set in the wizard. */
const EVENING_HOURS = [18, 20, 22];
/** Folders of the home folder to pick from; the folder picker shows them all. */
const FOLDER_CHOICES = 8;

/** The parts of a plan the user corrected, by the words they correct. */
interface Changes {
  readonly time?: WizardSchedule;
  readonly folder?: string;
  readonly cloud?: string;
  readonly target?: string;
  readonly answers?: WizardAnswers;
}

type Side = 'cloud' | 'target';

const STARTS_FROM_CARD: readonly PrimaryActionType[] = ['copy', 'check', 'mount'];

const planWarnings = (plan: WizardPlan | undefined): readonly WizardEffect[] =>
  plan ? planEffects(plan).filter(({ tone }) => tone === 'warn') : [];

/** The folder is looked for once the user pauses in the middle of its path. */
const CHECK_PAUSE_MS = 300;

/** A group of word lists, not one text. */
export const WORDS_GROUP = 'modals.tia.words';
/** What people say for the speed limit. */
const SPEED_WORDS = 'modals.tia.called.bandwidth_limit';

/**
 * What Tia makes of a sentence: a plan of jobs with every part it understood, to check and correct
 * before the wizard opens with it. The reading itself is `readWish`; here it meets the remotes,
 * folders, setups and times that are really there.
 */
@Injectable()
export class TiaPlanService {
  private readonly translate = inject(TranslateService);
  private readonly remotes = inject(RemoteFacadeService);
  private readonly wizard = inject(WizardService);
  private readonly automations = inject(AutomationService);
  private readonly navigation = inject(AppNavigationService);
  private readonly dialogs = inject(TiaDialogSearchService);
  private readonly modal = inject(ModalService);
  private readonly icons = inject(IconService);
  private readonly tips = inject(TiaTipsService);

  /** What the box of the panel holds. */
  readonly query = signal('');
  /** What is set up in the panel now; the search is there without it. */
  readonly setup = signal<WizardModalOptions | null>(null);
  private readonly home = signal<WishContext['home']>(undefined);
  readonly setups = signal<readonly ExistingSetup[]>([]);
  /** The first reading of them, for who opens together with this panel. */
  readonly setupsReady: Promise<void>;

  /** Folders of this device that were looked for, and whether they are missing. */
  private readonly missingFolders = signal<ReadonlyMap<string, boolean>>(new Map());

  constructor() {
    void this.loadHome();
    effect(onCleanup => {
      const paths = this.sourceFolders().filter(path => !this.missingFolders().has(path));
      if (!paths.length) return;
      const timer = setTimeout(() => void this.lookFor(paths), CHECK_PAUSE_MS);
      onCleanup(() => clearTimeout(timer));
    });
    this.setupsReady = this.loadSetups();
  }

  async loadSetups(): Promise<void> {
    try {
      const names = this.remotes.orderedRemotes().map(({ name }) => name);
      this.setups.set(await this.wizard.loadSetups(names));
    } catch (error) {
      // Without them Tia offers to set up what may be there already, which the wizard notices.
      console.debug('[Tia] Could not read the existing setups:', error);
    }
  }

  private async loadHome(): Promise<void> {
    const path = await this.wizard.home();
    if (path) this.home.set({ path, folders: await this.wizard.localFolders(path) });
  }

  private async lookFor(paths: readonly string[]): Promise<void> {
    const found = await Promise.all(
      paths.map(async path => [path, await this.wizard.isLocalFolderMissing(path)] as const)
    );
    this.missingFolders.update(known => new Map([...known, ...found]));
  }

  // ── Reading ──────────────────────────────────────────────────────────────

  private readonly context = computed<WishContext>(() => ({
    lang: this.translate.currentLang() ?? undefined,
    goals: Object.fromEntries(
      WIZARD_GOALS.map(({ id }) => [id, this.text(`modals.tia.wishes.${id}`)])
    ),
    words: this.translate.instant(WORDS_GROUP) as WishWords,
    remotes: this.remotes.orderedVisibleRemotes(),
    providers: this.dialogs.providers(),
    home: this.home(),
    here: this.navigation.folderHere() ?? undefined,
    remoteHere: this.navigation.remoteHere() ?? undefined,
  }));

  readonly read = computed<ReadWish | null>(() =>
    this.query().trim() ? readWish(this.query(), this.context()) : null
  );

  /** A speed limit in the sentence; rclone has one for everything it transfers. */
  readonly speed = computed(() => readSpeed(this.query(), this.text(SPEED_WORDS)));

  /** What the parts of the sentence are called in it. */
  private readonly parts = computed(() => {
    const read = this.read();
    return JSON.stringify(
      read && [read.time?.said, read.jobs.map(({ goal, said }) => [goal, said])]
    );
  });
  /** A corrected part stays as it is while its words do; other words are another part. */
  private readonly changes = linkedSignal<string, Changes>({
    source: this.parts,
    computation: () => ({}),
  });
  /** The user wants another setup beside the one that is there. */
  private readonly again = linkedSignal<string, boolean>({
    source: () => this.query(),
    computation: () => false,
  });

  private change(changes: Changes): void {
    this.changes.update(earlier => ({ ...earlier, ...changes }));
  }

  /** The jobs of the sentence with the corrections in them. */
  private readonly jobs = computed<readonly ReadJob[]>(() => {
    const { folder, cloud, target, answers = {} } = this.changes();
    return (this.read()?.jobs ?? []).map(job => ({
      ...job,
      answers: { ...safeAnswers(job.goal), ...job.answers, ...answersFor(job, answers) },
      localPath: folder ?? job.localPath,
      cloud: cloud && cloud !== job.cloud?.remote ? { remote: cloud } : job.cloud,
      target: target && target !== job.target?.remote ? { remote: target } : job.target,
    }));
  });

  /** The folders files are read from, which have to be there. */
  private readonly sourceFolders = computed(() => [
    ...new Set(this.jobs().flatMap(job => (this.isSource(job) && job.localPath) || [])),
  ]);

  private isSource(job: WishJob): boolean {
    return readsLocalFolder(flowOfGoal(job.goal, job.answers));
  }

  private isMissing(job: WishJob): boolean {
    return this.isSource(job) && !!this.missingFolders().get(job.localPath ?? '');
  }

  /** When it runs: as corrected, as written, or as the wizard would suggest it. */
  private readonly schedule = computed<WizardSchedule>(() => {
    const [job, ...more] = this.jobs();
    const suggested = (): WizardSchedule | undefined => {
      if (!job || more.length) return undefined;
      const recommended = getGoal(job.goal).questions.map(q => [q, recommendedOption(q)]);
      return resolvePlan(job.goal, { ...Object.fromEntries(recommended), ...job.answers })
        ?.schedule;
    };
    return this.changes().time ?? this.read()?.time?.schedule ?? suggested() ?? MANUAL_SCHEDULE;
  });

  // ── What is there already ────────────────────────────────────────────────

  readonly existing = computed<TiaExisting | null>(() => {
    const [job, ...more] = this.jobs();
    if (!job || more.length || this.again()) return null;
    const setup = findWishedSetup(this.setups(), job);
    if (!setup) return null;
    const automation = this.automationOf(setup);
    // Another time is another wish.
    const time = this.changes().time ?? this.read()?.time?.schedule;
    // "Now" is no other time: the setup can be run from here.
    const schedule = this.scheduleOf(setup);
    if (time && runsByItself(time) && !isSameTime(schedule, time)) return null;
    const { local, cloud, target } = setup.route;
    const cloudPlace = this.placeName(cloud);
    const places = target ? [cloudPlace, this.placeName(target)] : [local, cloudPlace];
    const [from, to] = setup.route.flow === 'download' ? places.reverse() : places;
    const ago = this.relative(automation?.lastRun);
    const next = automation?.status === 'enabled' && this.relative(automation.nextRun);
    return {
      goals: [job.goal],
      setup,
      from,
      to,
      schedule: this.scheduleText(schedule),
      lastRun: ago
        ? {
            text: this.text('automation.card.lastRun', { time: ago }),
            failed: automation?.status === 'failed',
          }
        : undefined,
      nextRun: next ? this.text('automation.card.nextRun', { time: next }) : undefined,
    };
  });

  /** Sets it up once more although it is there. */
  setUpAgain(): void {
    this.again.set(true);
  }

  private automationOf(setup: ExistingSetup): Automation | undefined {
    return this.automations
      .automations()
      .find(({ id, remoteName, profileName, automationType, args }) =>
        setup.kind === 'quick_run'
          ? id === setup.id
          : args.source !== 'quickrun' &&
            remoteName === setup.remoteName &&
            profileName === setup.name &&
            automationType === setup.operationType
      );
  }

  /** When something that is there runs. */
  scheduleOf(setup: ExistingSetup): WizardSchedule {
    const automation = this.automationOf(setup);
    return {
      ...MANUAL_SCHEDULE,
      cron: automation?.cronExpression ?? null,
      watch: !!automation?.watchEnabled,
      startup: !!automation?.autoStart,
    };
  }

  // ── Starting from the card ───────────────────────────────────────────────

  /**
   * What the card can set up by itself: one copy, check or mount with everything known. What deletes
   * files has a dry run in the full setup, a share has a login, and what leaves out something that
   * was asked has to be seen first.
   */
  readonly ready = computed<ReadySetup | null>(() => {
    const [job, ...more] = this.jobs();
    const read = this.read();
    if (!job || !read || more.length || this.existing()) return null;
    if (read.gaps.some(({ reason }) => reason !== 'noFolder') || this.speed()) return null;
    if (openQuestions(job).length || this.missingSide()) return null;
    const plan = resolvePlan(job.goal, job.answers);
    if (!plan?.operationType || !job.cloud?.remote) return null;
    if (!STARTS_FROM_CARD.includes(plan.operationType)) return null;
    const isMount = plan.flow === 'stream';
    if (isMount && this.wizard.mountPluginMissing()) return null;
    // The wizard finds a place for a mount; a place that was written is checked there.
    if (isMount ? job.localPath : plan.needsLocal && !job.localPath) return null;
    // Until it is looked for, nobody knows whether the folder is there.
    if (this.isSource(job) && this.missingFolders().get(job.localPath ?? '') !== false) return null;
    return {
      plan,
      schedule: this.schedule(),
      targets: {
        remoteName: job.cloud.remote,
        remotePath: this.pathIn(job, 'cloud'),
        localPath: job.localPath ?? '',
        targetRemote: job.target?.remote,
        targetPath: this.pathIn(job, 'target'),
        files: job.files,
      },
    };
  });

  // ── The plan ─────────────────────────────────────────────────────────────

  readonly plan = computed<TiaPlan | null>(() => {
    const read = this.read();
    const jobs = this.jobs();
    if (!read || !jobs.length || this.existing()) return null;
    const goal = getGoal(jobs[0].goal);
    const isChain = jobs.length > 1;
    const steps = isChain ? this.steps(read) : [];
    const missing = this.missingSide();
    // A side with nothing to choose from needs a cloud that is not there yet.
    const adds = missing && !missing.choices.length;
    // The wizard stops at a folder that is not there, so the folders are still a question.
    const asked = isChain ? steps.flatMap(step => step.questions) : openQuestions(jobs[0]);
    const questions =
      !asked.includes('where') && jobs.some(job => this.isMissing(job))
        ? [...asked, 'where' as const]
        : asked;
    const provider =
      missing?.cloud?.provider &&
      this.dialogs.providers().find(({ name }) => name === missing.cloud?.provider);
    return {
      goals: jobs.map(job => job.goal),
      icon: isChain ? 'workflow' : goal.icon,
      tone: isChain ? 'purple' : goalTone(goal),
      title: isChain
        ? this.text('modals.tia.plan.steps.title', { count: steps.length })
        : this.titleOf(jobs[0]),
      note: this.text(isChain ? 'modals.tia.plan.steps.note' : 'modals.tia.plan.understood'),
      steps,
      rows: this.rows(read, isChain),
      status: adds
        ? this.text('modals.tia.addThen', {
            goal: isChain
              ? this.text('modals.tia.plan.steps.title', { count: steps.length })
              : this.text(`modals.wizard.goals.${goal.id}.title`),
          })
        : missing
          ? this.text('modals.tia.plan.pick')
          : this.questionText(questions),
      button: adds
        ? provider
          ? this.text('modals.tia.addFirst', { provider: provider.description })
          : this.text('modals.remoteConfig.title.add')
        : this.text(
            this.ready()
              ? 'modals.tia.plan.allSettings'
              : questions.length || isChain
                ? 'common.continue'
                : 'modals.tia.plan.toSummary'
          ),
      blocked: !!missing && !adds,
      starts: !!this.ready(),
      warnings: planWarnings(this.ready()?.plan),
      leaves: !!adds,
      start: (): void => {
        this.tips.markSeen('write');
        this.setUp(true);
      },
      open: (): unknown => {
        // Whoever wrote a sentence once needs no tip about it.
        this.tips.markSeen('write');
        return adds ? this.addCloud(missing.side) : this.setUp();
      },
    };
  });

  /** The goal between two clouds is called a move, also when the files are only copied. */
  private titleOf({ goal, answers, cloud, target }: WishJob): string {
    return goal === 'migrate' && answers.keepOld === 'keep' && cloud?.remote && target?.remote
      ? this.text('modals.wizard.review.summary.cloudToCloud_copy', {
          cloud: cloud.remote,
          target: target.remote,
        })
      : this.text(`modals.wizard.goals.${goal}.title`);
  }

  private questionText(questions: readonly string[]): string {
    if (!questions.length) return this.text('modals.tia.plan.ready');
    return questions.length === 1
      ? this.text(`modals.tia.plan.asks.${questions[0]}`)
      : this.text('modals.tia.plan.questions', { count: questions.length });
  }

  /** The first cloud that is not there: nobody named it, or it has to be added. */
  private missingSide(): {
    side: Side;
    cloud?: WishCloud;
    choices: readonly PlanChoice[];
  } | null {
    for (const job of this.jobs()) {
      for (const side of this.sidesOf(job)) {
        const cloud = job[side];
        if (cloud?.remote) continue;
        // A cloud that was named is added; one of the others is a choice of its own.
        return { side, cloud, choices: cloud?.provider ? [] : this.cloudChoices(job, side) };
      }
    }
    return null;
  }

  private sidesOf(job: WishJob): Side[] {
    const flow = flowOfGoal(job.goal, job.answers);
    return flow === 'cloudToCloud' || flow === 'cloudCompare' ? ['cloud', 'target'] : ['cloud'];
  }

  private rows(read: ReadWish, isChain: boolean): PlanRow[] {
    const [job] = this.jobs();
    const time = this.timeRow(read);
    const speed = this.speed();
    const isAboutSpeed = (said: string): boolean =>
      !!speed && countMentions(said, this.text(SPEED_WORDS)) > 0;
    const gaps = read.gaps
      // The folder's own row says it, or the question of its step.
      .filter(({ reason, said }) => reason !== 'noFolder' && !isAboutSpeed(said))
      .map(({ said, reason }): PlanRow => ({
        id: `gap:${reason}:${said}`,
        said,
        icon: 'circle-exclamation',
        title: this.text(`modals.tia.plan.gaps.${reason}`),
        unclear: true,
        choices: [],
      }));
    if (speed) {
      gaps.push({
        id: 'gap:speed',
        said: speed.said,
        icon: 'circle-exclamation',
        title: this.text('modals.tia.plan.gaps.speed'),
        unclear: true,
        choices: [],
      });
    }
    // The folders and clouds of a workflow are in its steps; only one that is missing is asked.
    const missing = isChain ? this.jobs().find(({ cloud }) => !cloud) : undefined;
    const parts = isChain
      ? missing
        ? [this.cloudRow(missing, 'cloud')]
        : []
      : [...this.folderRow(job), ...this.sidesOf(job).map(side => this.cloudRow(job, side))];
    const goesOn: PlanRow[] =
      isChain && read.goOn
        ? [
            {
              id: 'goOn',
              icon: 'check-circle',
              title: this.text('modals.wizard.chain.goOn'),
              choices: [],
            },
          ]
        : [];
    const gone = isChain
      ? this.jobs()
          .filter(one => this.isMissing(one))
          .map((one, index): PlanRow => ({
            id: `noFolder:${index}`,
            said: one.said.folder,
            icon: 'folder',
            title: one.localPath ?? '',
            detail: this.text('modals.tia.plan.gaps.noFolder'),
            unclear: true,
            choices: [],
          }))
      : [];
    return [
      ...(time ? [time] : []),
      ...parts,
      ...this.filesRow(),
      ...gone,
      ...goesOn,
      ...this.questionRows(read),
      ...gaps,
    ];
  }

  /** The kinds of files it takes. */
  private filesRow(): PlanRow[] {
    const files = this.jobs().find(job => job.files)?.files;
    if (!files) return [];
    const types = files.types.join(', ');
    const key = files.mode === 'only' ? 'filesOnly' : 'filesExcept';
    return [
      {
        id: 'files',
        said: types,
        icon: 'filter',
        title: `${this.text(`modals.wizard.details.${key}`)} ${types}`,
        choices: [],
      },
    ];
  }

  /** What the wizard would ask, to answer right here; one answer counts for every job. */
  private questionRows(read: ReadWish): PlanRow[] {
    const questions = new Set(
      read.jobs.flatMap(({ goal, answers }) =>
        getGoal(goal).questions.filter(question => answers[question] === undefined)
      )
    );
    return [...questions].map(question => {
      const answer = this.jobs().find(({ goal }) => getGoal(goal).questions.includes(question))
        ?.answers[question];
      const options = WIZARD_QUESTIONS[question];
      const words = `modals.wizard.options.${question}`;
      return {
        id: question,
        icon: options.find(({ id }) => id === answer)?.icon ?? 'question',
        title: this.text(
          answer ? `${words}.${answer}.title` : `modals.wizard.questions.${question}.title`
        ),
        detail: answer && this.text(`${words}.${answer}.description`),
        missing: !answer,
        choices: options.map(({ id, icon }) => ({
          label: this.text(`${words}.${id}.title`),
          icon,
          selected: id === answer,
          choose: (): void =>
            this.change({ answers: { ...this.changes().answers, [question]: id } }),
        })),
      };
    });
  }

  // ── When ─────────────────────────────────────────────────────────────────

  /** Only for what can run at a time: a mount or a share is there or not. */
  private timeRow(read: ReadWish): PlanRow | null {
    const jobs = this.jobs();
    if (jobs.length === 1 && flowOfGoal(jobs[0].goal, jobs[0].answers) === 'stream') {
      return this.mountTimeRow(read);
    }
    const daily = { ...MANUAL_SCHEDULE, cron: DAILY_CRON };
    if (!wishedSchedule(jobs, daily)) return null;
    const now = this.schedule();
    const runsAlone = now.watch || !!now.cron;
    const watching = { ...MANUAL_SCHEDULE, watch: true };
    const cron = parseDailyCron(now.cron);
    const problem = this.changes().time ? undefined : read.time?.problem;
    const choice = (label: string, schedule: WizardSchedule): PlanChoice => ({
      label,
      selected: isSameTime(schedule, now),
      choose: () => this.change({ time: schedule }),
    });
    return {
      id: 'time',
      said: read.time?.said,
      icon: 'clock',
      title: this.scheduleText(now),
      // The app itself keeps the time, unless it is the server.
      detail: problem
        ? this.text(`modals.tia.plan.gaps.${problem}`)
        : runsAlone && !isServerMode()
          ? this.text('modals.wizard.review.schedule.appOpen')
          : undefined,
      unclear: !!problem,
      choices: [
        ...EVENING_HOURS.map(hour =>
          choice(this.clock(hour), {
            ...MANUAL_SCHEDULE,
            cron: `0 ${hour} ${cron?.days ?? '* * *'}`,
          })
        ),
        ...(wishedSchedule(jobs, watching)
          ? [choice(this.text('modals.wizard.when.watch.title'), watching)]
          : []),
        choice(this.text('modals.wizard.review.schedule.manual'), MANUAL_SCHEDULE),
      ],
    };
  }

  /** A mount has no time of day: it is made with the app, or by hand. */
  private mountTimeRow(read: ReadWish): PlanRow {
    const { startup } = this.schedule();
    const key = (on: boolean): string =>
      `modals.wizard.review.schedule.${on ? 'startupMount' : 'manual'}`;
    return {
      id: 'time',
      said: read.time?.said,
      icon: 'power-off',
      title: this.text(key(startup)),
      choices: [true, false].map(on => ({
        label: this.text(key(on)),
        selected: on === startup,
        choose: (): void => this.change({ time: { ...MANUAL_SCHEDULE, startup: on } }),
      })),
    };
  }

  private clock(hour: number): string {
    return new Intl.DateTimeFormat(this.translate.currentLang() ?? undefined, {
      hour: 'numeric',
      minute: '2-digit',
    }).format(new Date(2000, 0, 1, hour));
  }

  scheduleText({ cron, watch, startup }: WizardSchedule): string {
    const parts = [
      watch && this.text('modals.wizard.when.watch.title'),
      cron && (describeCron(cron, this.translate.currentLang()).text || cron),
      startup && this.text('modals.wizard.when.startup.title'),
    ].filter(Boolean);
    return parts.length ? parts.join(' · ') : this.text('modals.wizard.review.schedule.manual');
  }

  /** "In 3 hours", "yesterday", in the language of the app. */
  relative(time: string | null | undefined): string | null {
    const lang = this.translate.currentLang() ?? undefined;
    return relativeTimeText(time ?? null, new Intl.RelativeTimeFormat(lang, { numeric: 'auto' }));
  }

  // ── Where ────────────────────────────────────────────────────────────────

  private folderRow(job: ReadJob): PlanRow[] {
    const flow = flowOfGoal(job.goal, job.answers);
    const isSource = flow === 'upload' || flow === 'twoWay' || flow === 'compare';
    if (!isSource && !job.localPath) return [];
    const { path: home = '', folders = [] } = this.home() ?? {};
    const choices = folders.slice(0, FOLDER_CHOICES).map((name): PlanChoice => {
      const path = joinLocalPath(home, name);
      return {
        label: name,
        icon: 'folder',
        selected: path === job.localPath,
        choose: () => this.change({ folder: path }),
      };
    });
    return [
      {
        id: 'folder',
        said: job.said.folder,
        icon: 'folder',
        title: job.localPath ?? this.text('modals.tia.plan.whichFolder'),
        detail: this.isMissing(job)
          ? this.text('modals.tia.plan.gaps.noFolder')
          : job.localPath
            ? this.text(
                `modals.wizard.places.${this.wizard.isRemoteHost() ? 'server' : 'thisDevice'}`
              )
            : job.said.folder && this.text('modals.tia.plan.gaps.noFolder'),
        unclear: this.isMissing(job) || (!job.localPath && !!job.said.folder),
        missing: !job.localPath,
        choices: [
          ...choices,
          {
            label: this.text('modals.tia.plan.otherFolder'),
            choose: () => void this.pickFolder(job.localPath),
          },
        ],
      },
    ];
  }

  private async pickFolder(from: string | undefined): Promise<void> {
    const folder = await this.wizard.pickFolder(from);
    if (folder) this.change({ folder });
  }

  private cloudRow(job: ReadJob, side: Side): PlanRow {
    const cloud = job[side];
    const type =
      cloud?.provider ?? this.context().remotes.find(({ name }) => name === cloud?.remote)?.type;
    const provider = this.dialogs.providers().find(({ name }) => name === type);
    const row = { id: side, said: job.said[side], choices: this.cloudChoices(job, side) };
    if (!cloud?.remote) {
      return {
        ...row,
        icon: provider ? this.icons.getIconName(provider.name) : 'cloud',
        title: provider?.description ?? this.text('modals.wizard.remoteLabel'),
        missing: !provider,
      };
    }
    return {
      ...row,
      icon: this.icons.getIconName(type),
      title: this.placeName({ remote: cloud.remote, path: this.pathIn(job, side) }),
      detail: cloud.folder
        ? `${this.text('modals.tia.plan.said', { text: cloud.folder })} ${this.text('modals.tia.plan.whichFolder')}`
        : provider?.description,
    };
  }

  /** The folder in the cloud, as written or as the wizard names it after what goes there. */
  private pathIn(job: WishJob, side: Side): string {
    const path = job[side]?.path;
    if (path !== undefined) return path;
    const flow = flowOfGoal(job.goal, job.answers);
    if (side === 'target') return flow === 'cloudToCloud' ? (job.cloud?.remote ?? '') : '';
    const isNamedAfter = flow === 'upload' || flow === 'twoWay' || flow === 'compare';
    return isNamedAfter ? baseName(job.localPath ?? '') : '';
  }

  private placeName({ remote, path }: { remote: string; path: string }): string {
    return displayName(remote, displayFolder(path));
  }

  private cloudChoices(job: WishJob, side: Side): PlanChoice[] {
    const other = this.sidesOf(job).find(one => one !== side);
    return this.context()
      .remotes.filter(({ name }) => !other || name !== job[other]?.remote)
      .map(({ name, type }) => ({
        label: name,
        icon: this.icons.getIconName(type),
        selected: name === job[side]?.remote,
        choose: () => this.change({ [side]: name }),
      }));
  }

  // ── Workflows ────────────────────────────────────────────────────────────

  private steps(read: ReadWish): PlanStep[] {
    let free = this.setups().filter(isChainable);
    // One answer counts for every job that has the question; the folders are its own.
    const asked = new Set<string>();
    const steps = this.jobs().map((job): PlanStep => {
      const goal = getGoal(job.goal);
      const step = {
        icon: goal.icon,
        tone: goalTone(goal),
        title: this.text(`modals.wizard.goals.${goal.id}.title`),
      };
      const there = findWishedSetup(free, job);
      if (there) {
        free = free.filter(setup => setup !== there);
        const detail = this.text('modals.tia.plan.steps.uses', { name: there.name });
        return { ...step, detail, questions: [] };
      }
      const places = [
        job.localPath,
        ...this.sidesOf(job).map(
          side =>
            job[side]?.remote &&
            this.placeName({ remote: job[side].remote, path: this.pathIn(job, side) })
        ),
      ].filter(Boolean);
      const questions = openQuestions(job).filter(q => q === 'where' || !asked.has(q));
      questions.forEach(q => asked.add(q));
      const isDownload = flowOfGoal(job.goal, job.answers) === 'download';
      return {
        ...step,
        detail: (isDownload ? places.reverse() : places).join(' → '),
        questions,
      };
    });
    return read.notify
      ? [
          ...steps,
          {
            icon: 'bell',
            tone: 'accent',
            title: this.text('modals.wizard.chain.notify'),
            questions: [],
          },
        ]
      : steps;
  }

  // ── Going on ─────────────────────────────────────────────────────────────

  private wish(open?: Side): WizardWish {
    return {
      text: this.query().trim(),
      jobs: this.jobs().map(({ goal, answers, localPath, cloud, target, files }) => ({
        goal,
        answers,
        ...(files && { files }),
        localPath,
        // The cloud that is added next takes the place nobody named one for.
        cloud: cloud ?? (open === 'cloud' ? {} : undefined),
        target: target ?? (open === 'target' ? {} : undefined),
      })),
      schedule: this.schedule(),
      goOn: !!this.read()?.goOn,
      notify: !!this.read()?.notify,
    };
  }

  /** Shows everything about it in this panel, or starts it when the card left nothing open. */
  private setUp(start = false): void {
    const wish = this.wish();
    this.setup.set({ wish, start, remoteName: wish.jobs[0].cloud?.remote });
  }

  private addCloud(side: Side): unknown {
    const wish = this.wish(side);
    const remoteType = wish.jobs.flatMap(job => job[side]?.provider ?? [])[0];
    return this.modal.openRemoteConfig({ remoteType, wizardResume: { wish } });
  }

  // ── Sentences to try ─────────────────────────────────────────────────────

  /** Only sentences that work here: with a folder, a cloud and an open folder that are there. */
  readonly examples = computed<readonly string[]>(() => {
    const context = this.context();
    const { here, remoteHere, remotes } = context;
    const names = remotes.map(({ name }) => name);
    const remote = names.find(name => name === remoteHere) ?? names[0];
    const other = names.find(name => !here || !('remote' in here) || name !== here.remote);
    return (
      [
        ['backup', remote],
        ['here', here && other],
        ['chain', remote],
        ['tv', remote],
      ] as const
    ).flatMap(([key, name]) => {
      if (!name) return [];
      const text = this.text(`modals.tia.plan.examples.${key}`, { remote: name });
      const read = readWish(text, context);
      return read && !read.gaps.length ? [text] : [];
    });
  });

  private text(key: string, params?: Record<string, unknown>): string {
    return this.translate.instant(key, params);
  }
}

/** The answers a job has a question for. */
const answersFor = ({ goal }: WishJob, answers: WizardAnswers): WizardAnswers =>
  Object.fromEntries(
    Object.entries(answers).filter(([question]) =>
      getGoal(goal).questions.includes(question as WizardQuestionId)
    )
  );

const isSameTime = (a: WizardSchedule, b: WizardSchedule): boolean =>
  a.cron === b.cron && a.watch === b.watch && a.startup === b.startup;

/** The days of a schedule that runs at one time of the day; null for any other. */
function parseDailyCron(cron: string | null): { days: string } | null {
  const [minute, hour, ...days] = cron?.split(' ') ?? [];
  return /^\d+$/.test(minute ?? '') && /^[\d,]+$/.test(hour ?? '')
    ? { days: days.join(' ') }
    : null;
}
