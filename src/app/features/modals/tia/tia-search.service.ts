import { computed, inject, Injectable } from '@angular/core';
import { TranslateService } from '@ngx-translate/core';
import {
  ALL_PRIMARY_ACTIONS,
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
import { scoreSearch, SearchTarget } from 'src/app/services/remote/utils/remote-config.utils';
import { AppSettingsService } from 'src/app/services/settings/app-settings.service';
import { AppNavigationService } from 'src/app/services/ui/app-navigation.service';
import { IconService } from 'src/app/services/ui/icon.service';
import { ModalService } from 'src/app/services/ui/modal.service';
import { NautilusService } from 'src/app/services/ui/nautilus.service';
import { NavigationDispatcherService } from 'src/app/services/ui/navigation-dispatcher.service';
import { AwayRun, TiaAwayService } from 'src/app/services/ui/tia-away.service';
import { TiaProblem, TiaProblemsService } from 'src/app/services/ui/tia-problems.service';
import { TiaTipsService } from 'src/app/services/ui/tia-tips.service';
import { AutomationService } from 'src/app/services/operations/automation.service';
import { DownloadService } from 'src/app/services/operations/download.service';
import { JobManagementService } from 'src/app/services/operations/job-management.service';
import { isMobile } from 'src/app/services/infrastructure/platform/api-client.service';
import { PathService } from 'src/app/services/infrastructure/platform/path.service';
import { RemoteManagementService } from 'src/app/services/remote/remote-management.service';
import { FileViewerService } from 'src/app/services/ui/file-viewer.service';
import {
  ExistingSetup,
  goalTone,
  WIZARD_GOALS,
  WizardGoal,
  WizardGoalId,
} from 'src/app/shared/utils/wizard.util';
import { isRcloneBinary, tokenize, VERB_MAP } from 'src/app/shared/utils/cli-parser.util';
import { FormatEtaPipe } from 'src/app/shared/pipes/format-eta.pipe';
import { FormatFileSizePipe } from 'src/app/shared/pipes/format-file-size.pipe';
import { MAIN_SHORTCUTS } from 'src/app/shared/models/shortcut-definitions';
import { TiaCommand, TiaCommandsService } from './tia-commands.service';
import { TiaDialogSearchService } from './tia-dialog-search.service';
import { TiaFileSearchService } from './tia-file-search.service';
import { TiaPlanService, WORDS_GROUP } from './tia-plan.service';
import { countMentions, findPlace, mentions, readFind, without, WishWords } from './tia-wish.util';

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

export interface TiaGroup {
  /** Translation key. */
  readonly title: string;
  readonly results: readonly TiaResult[];
  /** How many matched; more than `results` holds when the list was cut. */
  readonly total: number;
  /** Nothing found yet, only searches to start. */
  readonly offer?: true;
  /** Answers a question about what goes on in the app. */
  readonly asked?: true;
  /** Holds something with the name that was typed. */
  readonly named?: boolean;
  /** The words that were looked for, where they are not all that was typed. */
  readonly searched?: string;
  /** How well the best answer fits. */
  readonly best?: number;
}

/** Builds a result; only the ones that are shown are built. */
type Build = () => TiaResult;

export interface Candidate {
  readonly target: SearchTarget;
  /** What else people say for it, as `a, b, c`: "update" for the About page. */
  readonly called?: string;
  readonly build: Build;
}

type Ranked = TiaGroup & { readonly best: number };

const RESULTS_PER_GROUP = 6;
const SUGGESTED_REMOTES = 4;
/** What a name scores that holds the query (see `scoreSearch`). */
const NAME_SCORE = 60;
/** What people say for a command or a setting counts more than a title, and less than a name. */
const CALLED_SCORE = 55;
/** From here on an answer holds the words that were typed, not only parts of them. */
const WORDS_SCORE = 45;
/** What answers a question about what goes on: "why did my backup fail", "show me the logs". */
const ASKED_GROUPS = {
  failed: 'modals.tia.problems.title',
  running: 'fileBrowser.operations.running',
  next: 'generalOverview.panels.automations',
  last: 'generalOverview.jobs.recentJobs',
  space: 'detailShared.diskUsage.title',
  logs: 'home.options.viewLogs',
  trash: 'home.options.emptyTrash',
  edit: 'dashboard.generalDetail.remoteConfiguration',
};
type Asked = keyof typeof ASKED_GROUPS;
/** Asked about a job by its name, how its last run ended is an answer too. */
const ABOUT_RUNS: readonly Asked[] = ['failed', 'running', 'last'];
const ENDED: Readonly<Record<Exclude<JobStatus, 'Running'>, string>> = {
  Completed: 'fileBrowser.operations.completed',
  Failed: 'fileBrowser.operations.failed',
  Stopped: 'fileBrowser.operations.cancelled',
};
/** What else people say for a command (by its id without `app.`) or a setting. */
const CALLED_GROUP = 'modals.tia.called';
/** What a question is answered with when there is nothing to list. */
const NOTHING: Readonly<Partial<Record<Asked | 'thanks', string>>> = {
  thanks: 'modals.tia.ask.welcome',
  failed: 'modals.tia.ask.noneFailed',
  running: 'modals.tia.ask.noneRunning',
  next: 'generalOverview.automations.noScheduled',
  last: 'modals.tia.ask.noneLast',
  trash: 'modals.tia.ask.noTrash',
};
/** The last letters of a longer word, which change with the sentence in many languages. */
const ENDING =
  /(?<=\p{L}{2})['’]\p{L}{1,4}(?!\p{L})|(?<=\p{L}{4})\p{L}{2}(?!\p{L})|(?<=(?<!\p{L})\p{L}{3,4})\p{L}(?!\p{L})/gu;
/** The results of the wizard, among which the plan of a sentence is not listed again. */
const WIZARD_GROUP = 'modals.wizard.title';
const OTHER_GOALS = 3;

/** What a wish scores for one word that speaks for a goal, and for each further one. */
const WISH_SCORE = 20;
const WISH_STEP = 15;

/** The preference pages a setting can be shown on, with their names. */
const SETTING_PAGES: Readonly<Record<string, string>> = {
  general: 'modals.preferences.tabs.general',
  core: 'modals.preferences.tabs.core',
  developer: 'modals.preferences.tabs.developer',
  nautilus: 'modals.preferences.fileBrowserTitle',
  // Shown with Tia's own settings.
  wizard: 'modals.preferences.tabs.general',
};

/**
 * Finds things in the app for Tia: remotes, their profiles, Quick Runs, workflows, preferences,
 * commands and what the dialogs hold, what the wizard can do for a wish in the user's own words,
 * and what a file search found. Everything is read from the live stores, so called from a
 * `computed` the results keep up with what runs.
 */
@Injectable()
export class TiaSearchService {
  private readonly translate = inject(TranslateService);
  private readonly remotes = inject(RemoteFacadeService);
  private readonly quickRuns = inject(QuickRunService);
  private readonly workflows = inject(WorkflowStorageService);
  private readonly workflowEngine = inject(WorkflowEngineService);
  private readonly settings = inject(AppSettingsService);
  private readonly navigation = inject(AppNavigationService);
  private readonly dispatcher = inject(NavigationDispatcherService);
  private readonly nautilus = inject(NautilusService);
  private readonly modal = inject(ModalService);
  private readonly icons = inject(IconService);
  private readonly files = inject(TiaFileSearchService);
  private readonly fileViewer = inject(FileViewerService);
  private readonly downloads = inject(DownloadService);
  private readonly paths = inject(PathService);
  private readonly remoteManagement = inject(RemoteManagementService);
  private readonly tips = inject(TiaTipsService);
  private readonly problems = inject(TiaProblemsService);
  private readonly away = inject(TiaAwayService);
  private readonly automations = inject(AutomationService);
  private readonly fileSize = inject(FormatFileSizePipe);
  private readonly commands = inject(TiaCommandsService);
  private readonly dialogs = inject(TiaDialogSearchService);
  private readonly plans = inject(TiaPlanService);
  private readonly jobs = inject(JobManagementService);
  private readonly eta = inject(FormatEtaPipe);

  /**
   * What answers the query, the group with the best answer first. A question that finds nothing as
   * it is, or only parts of its words ("how do I change the theme", "start holiday"), is looked for
   * by the words that carry its meaning.
   */
  find(query: string): TiaGroup[] {
    const command = this.pastedCommand(query);
    if (command) return [command];
    const asked = this.askedJobs(query);
    const found = this.search(query).filter(({ title }) => !asked.some(one => one.title === title));
    const file = this.askedFile(query);
    if (file) return [...asked, ...found.filter(({ offer }) => !offer), file];
    if (asked.length) return [...asked, ...found];
    if (found.every(({ offer }) => offer) && this.asks(query, 'thanks')) return [];

    const best = (groups: readonly TiaGroup[]): number =>
      Math.max(0, ...groups.map(({ best = 0 }) => best));
    const plain = without(query, this.text('modals.tia.ask.skip'));
    if (best(found) >= WORDS_SCORE || !plain || plain === query.trim()) return found;
    const search = (searched: string): TiaGroup[] =>
      this.search(searched).map(group => ({ ...group, searched }));
    const words = search(plain);
    // "Temayı", "тему": the names in the app are written without the ending.
    const stems = search(plain.replace(ENDING, ''));
    const plainer = best(stems) > best(words) ? stems : words;
    return best(found) && best(plainer) <= best(found) ? found : plainer;
  }

  /** An rclone command from a guide or a terminal: the Quick Run editor can read it. */
  private pastedCommand(query: string): TiaGroup | null {
    const words = tokenize(query);
    const verbAt = words.findIndex(isRcloneBinary) + 1;
    const verb = verbAt > 0 && words[verbAt];
    // "rclone sync settings" is a search; a command names a path.
    if (!verb || !Object.hasOwn(VERB_MAP, verb)) return null;
    const paths = words.slice(verbAt + 1).filter(word => /[:/\\]/.test(word));
    if (!paths.length) return null;
    const remote = this.remotes
      .orderedVisibleRemotes()
      .find(({ name }) => paths.some(path => path.startsWith(`${name}:`)));
    const result = (): TiaResult => ({
      id: 'pastedCommand',
      icon: 'terminal',
      title: this.text('flow.quickRun.new'),
      detail: this.text('wizards.cliImport.title'),
      wish: true,
      leaves: true,
      open: () =>
        this.modal.openQuickRunEditor({
          cliCommand: query.trim(),
          initialOpType: ALL_PRIMARY_ACTIONS.find(type => type === VERB_MAP[verb].verb),
          initialRemoteName: remote?.name,
        }),
    });
    return { ...group('modals.tia.commands', [result]), named: true };
  }

  /** What a question is about; none when there is nothing to list. */
  private askedJobs(query: string): TiaGroup[] {
    const groups: Readonly<Record<Asked, () => TiaGroup>> = {
      failed: () => this.problemGroup(),
      running: () => this.runningGroup(this.namedRemote(query)),
      next: () => group(ASKED_GROUPS.next, this.nextRuns(query)),
      last: () =>
        group(
          ASKED_GROUPS.last,
          this.away.lastRuns().map(run => () => this.awayResult(run))
        ),
      space: () => group(ASKED_GROUPS.space, this.spaceLeft(query)),
      logs: () => group(ASKED_GROUPS.logs, this.logs(query)),
      trash: () => group(ASKED_GROUPS.trash, this.trash(query)),
      edit: () => group(ASKED_GROUPS.edit, this.connection(query)),
    };
    const about = (Object.keys(groups) as Asked[]).filter(topic => this.asks(query, topic));
    const lists = about.map(topic => groups[topic]());
    if (about.some(topic => ABOUT_RUNS.includes(topic))) {
      const listed = lists.flatMap(({ results }) => results.map(({ title }) => title));
      const isListed = (name: string): boolean => listed.some(title => mentions(title, name));
      lists.push(...this.namedSetups(name => mentions(query, name) && !isListed(name)));
    }
    return lists.filter(({ total }) => total > 0).map(list => ({ ...list, asked: true as const }));
  }

  private asks(query: string, about: Asked | 'thanks'): boolean {
    return countMentions(query, this.text(`modals.tia.ask.${about}`)) > 0;
  }

  /** What Tia says when a question has no list to show; null when something else answers it. */
  reply(query: string, found: readonly TiaGroup[]): string | null {
    // A flag that has a word of the question in its title does not answer it.
    if (found.some(group => isAnswer(group) && (group.best ?? Infinity) >= CALLED_SCORE))
      return null;
    const asked = (Object.keys(NOTHING) as (keyof typeof NOTHING)[]).find(about =>
      this.asks(query, about)
    );
    // Whether a remote has a trash is asked from rclone the first time.
    const isChecking = ({ name }: Remote): boolean =>
      !!this.remoteManagement.getFeaturesSignal(name)().loading;
    if (asked === 'trash' && this.askedRemotes(query).some(isChecking)) {
      return 'modals.about.checking';
    }
    return (asked && NOTHING[asked]) ?? null;
  }

  /** What runs by itself, the next one first; only the ones the question names, if it names any. */
  private nextRuns(query: string): Build[] {
    const automations = this.automations.automations();
    const named = automations.filter(({ profileName }) => mentions(query, profileName));
    const due = ({ status, nextRun }: Automation): number =>
      (status === 'enabled' && Date.parse(nextRun ?? '')) || Infinity;
    return (named.length ? named : [...automations])
      .sort((a, b) => (due(a) < due(b) ? -1 : Number(due(a) > due(b))))
      .flatMap(automation => {
        const result = this.automationResult(automation);
        return result ? [(): TiaResult => result] : [];
      });
  }

  /** An automation as the profile, Quick Run or workflow it belongs to, with its times. */
  private automationResult(automation: Automation): TiaResult | null {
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

  /** The remotes a question is about: the one it names, or all of them. */
  private askedRemotes(query: string): Remote[] {
    const remotes = this.byPlace(this.remotes.orderedVisibleRemotes());
    const named = this.namedRemote(query);
    return remotes.filter(({ name }) => !named || name === named);
  }

  private namedRemote(query: string): string | undefined {
    const remotes = this.remotes.orderedVisibleRemotes();
    return findPlace(query, remotes, this.dialogs.providers()).remote?.name;
  }

  /** How to change a remote; none is meant when none is named, as in "edit my workflow". */
  private connection(query: string): Build[] {
    const remote = this.remotes.getRemote(this.namedRemote(query) ?? null);
    const page = remote && this.dialogs.connectionPage(remote);
    return page ? [(): TiaResult => ({ ...page, wish: true })] : [];
  }

  /** How full the clouds are. */
  private spaceLeft(query: string): Build[] {
    return this.askedRemotes(query).map(remote => (): TiaResult => {
      const detail = this.spaceText(remote.status.diskUsage);
      return { ...this.remoteResult(remote), detail, wish: true };
    });
  }

  private logs(query: string): Build[] {
    return this.askedRemotes(query).map(remote => (): TiaResult => ({
      ...this.remoteResult(remote),
      id: `logs:${remote.name}`,
      wish: true,
      open: () => this.modal.openLogs(remote.name),
    }));
  }

  /** The remotes with a trash; the app asks before it empties one. */
  private trash(query: string): Build[] {
    return this.askedRemotes(query)
      .filter(remote => this.remotes.canEmptyTrash(remote))
      .map(remote => (): TiaResult => ({
        ...this.remoteResult(remote),
        id: `trash:${remote.name}`,
        wish: true,
        open: () => this.remotes.emptyTrash(remote),
      }));
  }

  private spaceText({ total, used, free, loading, error, notSupported }: DiskUsage): string {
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

  private askedFile(query: string): TiaGroup | null {
    const remotes = this.remotes.orderedVisibleRemotes();
    const { place } = this.translate.instant(WORDS_GROUP) as WishWords;
    const asked = readFind(query, this.text('modals.tia.ask.find'), remotes, place);
    const name = asked && without(asked.name, this.text('modals.tia.ask.skip'));
    if (!name) return null;
    return group(
      'nautilus.titles.files',
      this.byPlace(remotes)
        .filter(remote => !asked.remote || remote.name === asked.remote)
        .map(remote => () => this.startFileSearch(remote.name, name))
    );
  }

  /** The remote the user is looking at first. */
  private byPlace(remotes: readonly Remote[]): Remote[] {
    const here = this.navigation.remoteHere();
    return [...remotes].sort((a, b) => Number(b.name === here) - Number(a.name === here));
  }

  private problemGroup(): TiaGroup {
    return group(
      ASKED_GROUPS.failed,
      this.problems.problems().map(problem => () => this.problemResult(problem))
    );
  }

  /** The profiles and Quick Runs a question names, with how their last run went. */
  private namedSetups(isNamed: (name: string) => boolean): TiaGroup[] {
    return [
      group(
        'backup.restore.profiles.title',
        this.remotes.orderedRemotes().flatMap(remote =>
          OPERATION_REGISTRY.flatMap(operation =>
            (remote.status[operation.key].configuredProfiles ?? [])
              .filter(isNamed)
              .map(profile => (): TiaResult => ({
                ...this.profileResult(remote, operation, this.text(operation.typeLabel), profile),
                progress: () =>
                  this.lastRun(
                    this.jobs.getLatestJobForRemote(remote.name, profile, operation.key),
                    operation
                  ),
              }))
          )
        )
      ),
      group(
        'modals.export.categories.quickRuns.label',
        this.quickRuns
          .quickRuns()
          .filter(({ name }) => isNamed(name))
          .map(quickRun => (): TiaResult => ({
            ...this.quickRunResult(quickRun),
            progress: () =>
              this.lastRun(
                this.jobs.getLatestJobForQuickRun(quickRun.id),
                getOperationDef(quickRun.operationType)
              ),
          }))
      ),
    ];
  }

  private lastRun(job: JobInfo | null, operation: OperationDefinition | undefined): string {
    if (!job) return operation?.isSyncType ? this.text('modals.tia.ask.noneLast') : '';
    if (job.status === JOB_STATUS.Running) return this.progress(job);
    return [this.text(ENDED[job.status]), this.plans.relative(job.end_time ?? job.start_time)]
      .filter(Boolean)
      .join(' · ');
  }

  /** Only what runs for the remote that is asked for, if anything does. */
  private runningGroup(named?: string): TiaGroup {
    const own = named ? this.running(named) : [];
    return group(ASKED_GROUPS.running, own.length ? own : this.running());
  }

  private search(query: string): TiaGroup[] {
    const groups = [
      this.rank(query, 'sidebar.remotes', this.remoteCandidates()),
      this.rank(query, 'backup.restore.profiles.title', this.profileCandidates()),
      this.rank(query, 'modals.export.categories.quickRuns.label', this.quickRunCandidates()),
      this.rank(query, 'modals.export.categories.workflows.label', this.workflowCandidates()),
      this.rank(query, 'titlebar.menu.preferences', this.settingCandidates()),
      this.rank(query, 'modals.tia.commands', this.commandCandidates()),
      this.rank(query, 'modals.tia.tips.label', this.tipCandidates()),
      this.wishes(query),
      ...this.dialogs
        .groups(query)
        .map(({ title, candidates }) => this.rank(query, title, candidates)),
    ].sort((a, b) => b.best - a.best);
    // The app does not know the files of a remote: offer to look for them there.
    const files = group(
      'nautilus.titles.files',
      this.byPlace(this.remotes.orderedVisibleRemotes()).map(
        remote => (): TiaResult => this.startFileSearch(remote.name, query)
      )
    );
    return [...groups, { ...files, offer: true as const }].filter(({ total }) => total > 0);
  }

  /** In a remote: what the search there found, or the search to start. */
  findFiles(remote: string, query: string): TiaGroup[] {
    const search = this.files.search();
    if (search?.status === 'done' && search.query === query) {
      if (!search.total) return [];
      const root = this.paths.normalizeRemoteForRclone(remote);
      const canLink = !!this.remoteManagement.getFeaturesSignal(remote)().PublicLink;
      return [
        {
          title: 'nautilus.titles.files',
          total: search.total,
          results: search.files.map(file => this.fileResult(remote, root, file, canLink)),
        },
      ];
    }
    if (!query || search?.query === query) return [];
    const start = this.startFileSearch(remote, query);
    return [{ title: 'nautilus.titles.files', results: [start], total: 1, offer: true }];
  }

  /**
   * Before anything is typed: what failed, what runs, what ended while the user was away, where to
   * begin, the first remotes and sentences to try.
   */
  suggestions(): TiaGroup[] {
    const here = this.remotes.getRemote(this.navigation.remoteHere());
    return [
      this.problemGroup(),
      this.runningGroup(),
      group(
        'modals.tia.away.title',
        this.away.runs().map(run => () => this.awayResult(run))
      ),
      group('modals.rcConsole.suggestions', [
        ...(here ? this.remoteBegins(here) : []),
        ...this.commands.begins().map(command => (): TiaResult => this.commandResult(command)),
      ]),
      group(
        'sidebar.remotes',
        this.remotes
          .orderedVisibleRemotes()
          .filter(({ name }) => name !== here?.name)
          .map(remote => () => this.remoteResult(remote)),
        SUGGESTED_REMOTES
      ),
      // Last, so that they push nothing down that is chosen more often.
      group(
        'modals.tia.plan.examples.title',
        this.plans.examples().map(text => () => this.exampleResult(text))
      ),
    ].filter(({ total }) => total > 0);
  }

  /** A sentence to try: it goes into the box, where it can be changed. */
  private exampleResult(text: string): TiaResult {
    return {
      id: `example:${text}`,
      icon: 'message',
      title: text,
      wish: true,
      leaves: false,
      open: () => this.plans.query.set(text),
    };
  }

  /** What to do with the remote the user is looking at. */
  private remoteBegins(remote: Remote): Build[] {
    const connection = this.dialogs.connectionPage(remote);
    return [
      (): TiaResult => ({
        id: `enter:${remote.name}`,
        icon: 'search',
        title: this.translate.instant('modals.tia.searchFilesIn', { remote: remote.name }),
        leaves: false,
        open: () => this.files.enter(remote.name),
      }),
      ...(connection ? [(): TiaResult => connection] : []),
    ];
  }

  private problemResult(problem: TiaProblem): TiaResult {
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

  private awayResult({ key, name, times, at, failed, details }: AwayRun): TiaResult {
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

  /** What runs now, for one remote or for all, each with its button to stop it. */
  private running(named?: string): Build[] {
    const quickRunIds = this.quickRuns.runningIds();
    return [
      ...this.remotes
        .orderedRemotes()
        .filter(({ name }) => !named || name === named)
        .flatMap(remote =>
          OPERATION_REGISTRY.flatMap(operation =>
            Object.keys(remote.status[operation.key].activeProfiles ?? {}).map(
              profile => () =>
                this.profileResult(remote, operation, this.text(operation.typeLabel), profile)
            )
          )
        ),
      ...this.quickRuns
        .quickRuns()
        .filter(({ id, remoteName }) => quickRunIds.has(id) && (!named || remoteName === named))
        .map(quickRun => () => this.quickRunResult(quickRun)),
      ...this.workflows
        .workflows()
        .filter(({ id }) => !named && this.workflowEngine.isRunning(id))
        .map(workflow => () => this.workflowResult(workflow)),
    ];
  }

  /** What matches the query, the best answer first. */
  private rank(query: string, title: string, candidates: readonly Candidate[]): Ranked {
    const hits = candidates
      .map(({ target, called = '', build }) => ({
        build,
        score: Math.max(scoreSearch(query, target), countMentions(query, called) && CALLED_SCORE),
      }))
      .filter(({ score }) => score > 0)
      .sort((a, b) => b.score - a.score);
    return {
      ...group(
        title,
        hits.map(({ build }) => build)
      ),
      best: hits[0]?.score ?? 0,
      named: (hits[0]?.score ?? 0) >= NAME_SCORE,
    };
  }

  /** What stands below a plan: the other goals the sentence may mean, then the rest. */
  besidePlan(groups: readonly TiaGroup[], goals: readonly WizardGoalId[]): TiaGroup[] {
    const planned = ['goal:add', ...goals.map(goal => `goal:${goal}`)];
    if (goals.length > 1) planned.push('goal:chain');
    const others = (groups.find(({ title }) => title === WIZARD_GROUP)?.results ?? [])
      .filter(({ id }) => !planned.includes(id))
      .slice(0, OTHER_GOALS);
    return [
      ...(others.length
        ? [{ title: 'modals.tia.plan.meant', results: others, total: others.length }]
        : []),
      // "Even if one fails" is a part of the plan, no question about what failed.
      ...groups.filter(({ title, asked }) => title !== WIZARD_GROUP && !asked),
    ];
  }

  /** Once a question is answered, there is nothing to set up and no file to look for. */
  onlyAnswers(groups: readonly TiaGroup[]): readonly TiaGroup[] {
    if (!groups.some(({ asked }) => asked)) return groups;
    return groups.filter(isAnswer);
  }

  /** What the wizard can do, for a sentence that says nothing Tia knows. */
  allGoals(): TiaGroup {
    const results = this.goals().map(goal => (): TiaResult => this.goalResult(goal, false));
    return group(WIZARD_GROUP, results, results.length);
  }

  // --- Remotes and their profiles ---

  private remoteCandidates(): Candidate[] {
    return this.remotes.orderedRemotes().map(remote => ({
      target: { names: [remote.name], others: [remote.type] },
      build: () => this.remoteResult(remote),
    }));
  }

  private remoteResult(remote: Remote): TiaResult {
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

  // --- Files of a remote ---

  private startFileSearch(remote: string, query: string): TiaResult {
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

  private fileResult(remote: string, root: string, file: Entry, canLink: boolean): TiaResult {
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

  private profileCandidates(): Candidate[] {
    return this.remotes.orderedRemotes().flatMap(remote =>
      OPERATION_REGISTRY.flatMap(operation => {
        const label = this.text(operation.typeLabel);
        return (remote.status[operation.key].configuredProfiles ?? []).map(profile => ({
          target: { names: [profile], others: [remote.name, label, operation.key] },
          build: () => this.profileResult(remote, operation, label, profile),
        }));
      })
    );
  }

  private profileResult(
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

  // --- Flow ---

  private quickRunCandidates(): Candidate[] {
    return this.quickRuns.quickRuns().map(quickRun => ({
      target: {
        names: [quickRun.name],
        title: quickRun.name,
        others: [quickRun.description, quickRun.remoteName, quickRun.operationType],
      },
      build: () => this.quickRunResult(quickRun),
    }));
  }

  private quickRunResult({ id, name, remoteName, operationType }: QuickRun): TiaResult {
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

  private workflowCandidates(): Candidate[] {
    return this.workflows.workflows().map(workflow => ({
      target: { names: [workflow.name], title: workflow.name, others: [workflow.description] },
      build: () => this.workflowResult(workflow),
    }));
  }

  private workflowResult(workflow: WorkflowDefinition): TiaResult {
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

  // --- What the wizard can set up ---

  private readonly goals = computed(() =>
    WIZARD_GOALS.map(goal => ({
      goal,
      title: this.text(`modals.wizard.goals.${goal.id}.title`),
      description: this.text(`modals.wizard.goals.${goal.id}.description`),
      phrases: this.text(`modals.tia.wishes.${goal.id}`),
    }))
  );

  /**
   * What the wizard can do for the query, read as a wish: "something like the Google Drive app" has
   * words that speak for a goal and names a cloud. A cloud that is not there yet is added first.
   */
  private wishes(query: string): Ranked {
    const visible = this.remotes.orderedVisibleRemotes();
    const { remote: named, provider } = findPlace(query, visible, this.dialogs.providers());
    const remote = named?.name ?? (provider ? undefined : this.navigation.remoteHere());
    const hits = this.goals()
      .map(({ goal, title, description, phrases }) => {
        const words = countMentions(query, phrases);
        const wish = words && WISH_SCORE + words * WISH_STEP;
        return {
          goal,
          title,
          description,
          wish,
          score: Math.max(scoreSearch(query, { title, others: [description] }), wish),
        };
      })
      .filter(({ score }) => score > 0)
      .sort((a, b) => b.score - a.score);
    const best = hits[0]?.score ?? 0;
    const builds: Build[] = [];
    if (hits[0]?.wish && (provider || !visible.length)) {
      builds.push(() => this.addForGoal(hits[0].goal, provider));
    }
    if (visible.length) {
      builds.push(...hits.map(hit => (): TiaResult => this.goalResult(hit, hit.wish > 0, remote)));
    }
    return { ...group(WIZARD_GROUP, builds), best };
  }

  private goalResult(
    { goal, title, description }: Omit<ReturnType<typeof this.goals>[number], 'phrases'>,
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
      leaves: true,
      open: () => this.modal.openWizard({ goal: goal.id, remoteName: remote ?? undefined }),
    };
  }

  /** Adds the cloud a wish needs, and goes on with the wish in the wizard. */
  private addForGoal(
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

  // --- Preferences ---

  private settingCandidates(): Candidate[] {
    return Object.entries(this.settings.options() ?? {}).flatMap(([fullKey, meta]) => {
      const [category, key] = fullKey.split('.');
      const page = SETTING_PAGES[category];
      if (!page || meta.metadata?.hidden) return [];
      const title = this.text(meta.metadata?.label) || key;
      return {
        target: {
          names: [fullKey, key],
          title,
          others: [this.text(meta.metadata?.description)],
        },
        called: this.called(key),
        build: () => this.settingResult(fullKey, category, title, page, meta),
      };
    });
  }

  private settingResult(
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

  // --- Commands ---

  private commandCandidates(): Candidate[] {
    return this.commands.usable().map(command => {
      const name = this.text(command.label);
      return {
        // As a title too: "add remote" holds words of "Add New Remote", but not its beginning.
        target: { names: [name, this.text(command.alias)], title: name },
        called: this.called(command.id.replace('app.', '')),
        build: (): TiaResult => this.commandResult(command),
      };
    });
  }

  /** How something is done, for the questions a tip answers: "share a link", "encrypt my files". */
  private tipCandidates(): Candidate[] {
    return this.tips.tips().map(tip => ({
      target: {},
      called: this.called(`tip:${tip.id}`),
      build: (): TiaResult => ({
        id: `tip:${tip.id}`,
        icon: tip.icon,
        title: this.translate.instant(tip.text, tip.params),
        detail: this.text(tip.action),
        wish: true,
        leaves: true,
        open: () => this.tips.follow(tip),
      }),
    }));
  }

  private commandResult({ id, icon, label, run }: TiaCommand): TiaResult {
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

  /** What else people say for a command or a setting. */
  private called(id: string): string | undefined {
    return (this.translate.instant(CALLED_GROUP) as Record<string, string>)[id];
  }

  private text(key: string | undefined): string {
    return key ? this.translate.instant(key) : '';
  }
}

/** A list has no score; parts of words in the help of a flag are no answer. */
const isAnswer = ({ offer, title, best = Infinity }: TiaGroup): boolean =>
  !offer && title !== WIZARD_GROUP && best >= WORDS_SCORE;

/** The first of the results under a title, and how many there are. */
function group(title: string, results: readonly Build[], shown = RESULTS_PER_GROUP): TiaGroup {
  return {
    title,
    total: results.length,
    results: results.slice(0, shown).map(build => build()),
  };
}
