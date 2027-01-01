import { computed, inject, Injectable, resource, signal } from '@angular/core';
import { TranslateService } from '@ngx-translate/core';
import {
  ALL_PRIMARY_ACTIONS,
  Automation,
  getOperationDef,
  OPERATION_REGISTRY,
  Remote,
} from '@app/types';
import { RemoteFacadeService } from 'src/app/services/facade/remote-facade.service';
import { QuickRunService } from 'src/app/services/flow/quick-run.service';
import { WorkflowEngineService } from 'src/app/services/flow/workflow-engine.service';
import { WorkflowStorageService } from 'src/app/services/flow/workflow-storage.service';
import { fold, scoreSearch, SearchTarget } from 'src/app/services/remote/utils/remote-config.utils';
import { AppSettingsService } from 'src/app/services/settings/app-settings.service';
import { AppNavigationService } from 'src/app/services/ui/app-navigation.service';
import { ModalService } from 'src/app/services/ui/modal.service';
import { TiaAwayService } from 'src/app/services/ui/tia-away.service';
import { TiaProblemsService } from 'src/app/services/ui/tia-problems.service';
import { TiaTipsService } from 'src/app/services/ui/tia-tips.service';
import { AutomationService } from 'src/app/services/operations/automation.service';
import { JobManagementService } from 'src/app/services/operations/job-management.service';
import { isServerMode } from 'src/app/services/infrastructure/platform/api-client.service';
import { PathService } from 'src/app/services/infrastructure/platform/path.service';
import { BackendService } from 'src/app/services/infrastructure/system/backend.service';
import { RemoteManagementService } from 'src/app/services/remote/remote-management.service';
import { WIZARD_GOALS, WizardGoalId } from 'src/app/shared/utils/wizard.util';
import { isRcloneBinary, tokenize, VERB_MAP } from 'src/app/shared/utils/cli-parser.util';
import { BackendTranslationService } from 'src/app/services/i18n/backend-translation.service';
import { TiaCommandsService } from './tia-commands.service';
import { TiaDialogSearchService } from './tia-dialog-search.service';
import { TiaDisksService } from './tia-disks.service';
import { TiaFileSearchService } from './tia-file-search.service';
import { TiaPlanService, WORDS_GROUP } from './tia-plan.service';
import {
  countMentions,
  findPlace,
  mentions,
  readFind,
  without,
  withoutPlaces,
  WishWords,
} from './tia-wish.util';
import { completed, isBeginning, vocabularyOf } from './tia-typing.util';
import { TiaResult, TiaResultsService } from './tia-results.service';

export interface TiaGroup {
  /** Translation key. */
  readonly title: string;
  /** Shown in place of the title: the name of a rclone on another machine. */
  readonly name?: string;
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
  disk: 'modals.wizard.places.thisDevice',
  space: 'detailShared.diskUsage.title',
  logs: 'home.options.viewLogs',
  trash: 'home.options.emptyTrash',
  edit: 'dashboard.generalDetail.remoteConfiguration',
  settings: 'dashboard.generalDetail.remoteConfiguration',
};
type Asked = keyof typeof ASKED_GROUPS;
/** Asked about a job by its name, how its last run ended is an answer too. */
const ABOUT_RUNS: readonly Asked[] = ['failed', 'running', 'last'];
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
const FLAGS_GROUP = 'modals.tia.globalFlags';
const RECIPES_GROUP = 'flow.workflow.toolbar.presets';

/** What a wish scores for one word that speaks for a goal, and for each further one. */
const WISH_SCORE = 20;
const WISH_STEP = 15;
/** What it scores for the very word for a goal: more than a name that only holds it. */
const WISH_WORD_SCORE = NAME_SCORE + 1;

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
  private readonly results = inject(TiaResultsService);
  private readonly translate = inject(TranslateService);
  private readonly remotes = inject(RemoteFacadeService);
  private readonly quickRuns = inject(QuickRunService);
  private readonly workflows = inject(WorkflowStorageService);
  private readonly workflowEngine = inject(WorkflowEngineService);
  private readonly settings = inject(AppSettingsService);
  private readonly navigation = inject(AppNavigationService);
  private readonly modal = inject(ModalService);
  private readonly files = inject(TiaFileSearchService);
  private readonly paths = inject(PathService);
  private readonly remoteManagement = inject(RemoteManagementService);
  private readonly tips = inject(TiaTipsService);
  private readonly problems = inject(TiaProblemsService);
  private readonly away = inject(TiaAwayService);
  private readonly automations = inject(AutomationService);
  private readonly commands = inject(TiaCommandsService);
  private readonly dialogs = inject(TiaDialogSearchService);
  private readonly plans = inject(TiaPlanService);
  private readonly jobs = inject(JobManagementService);
  private readonly backendTranslation = inject(BackendTranslationService);
  private readonly backend = inject(BackendService);
  private readonly disksReader = inject(TiaDisksService);
  /** The text whose files are looked for once a remote is picked. */
  private readonly picksRemoteFor = signal<string | null>(null);

  private readonly asksDisks = computed(() => {
    const query = this.plans.query();
    return this.asksDisk(query) || this.asksDisk(completed(query, this.vocabulary()));
  });
  /** Read once they are asked about, and again when another rclone takes over. */
  private readonly disks = resource({
    params: () => (this.asksDisks() ? this.backend.activeBackend() : undefined),
    loader: () => this.disksReader.read(),
  });

  /**
   * What answers the query, the group with the best answer first. A question that finds nothing as
   * it is, or only parts of its words ("how do I change the theme", "start holiday"), is looked for
   * by the words that carry its meaning.
   */
  find(query: string): TiaGroup[] {
    const found = this.findWritten(query);
    if (this.isAnswered(query, found)) return found;
    const meant = completed(query, this.vocabulary());
    if (meant === fold(query.trim())) return found;
    const better = this.findWritten(meant);
    if (!this.isAnswered(meant, better) && bestOf(better) <= bestOf(found)) return found;
    return [
      ...better.filter(({ offer }) => !offer).map(one => ({ searched: meant, ...one })),
      // A file is looked for by the name that was typed.
      ...found.filter(({ offer }) => offer),
    ];
  }

  private isAnswered(query: string, found: readonly TiaGroup[]): boolean {
    return (
      bestOf(found) >= WORDS_SCORE ||
      found.some(({ asked, named }) => asked || named) ||
      !!this.replyTo(query)
    );
  }

  /** What people say for the things in the app, and the names of these. */
  private readonly vocabulary = computed(() =>
    vocabularyOf(
      [
        ...Object.keys(ASKED_GROUPS).map(about => this.text(`modals.tia.ask.${about}`)),
        ...this.goals().map(({ phrases }) => phrases),
      ],
      Object.values(this.translate.instant(CALLED_GROUP) as Record<string, string>),
      [...this.settingCandidates(), ...this.commandCandidates(), ...this.remoteCandidates()].map(
        ({ target }) => target.title ?? target.names?.[0] ?? ''
      )
    )
  );

  private findWritten(query: string): TiaGroup[] {
    const command = this.pastedCommand(query);
    if (command) return [command];
    const asked = this.askedJobs(query);
    const found = this.search(query).filter(({ title }) => !asked.some(one => one.title === title));
    const file = this.askedFile(query);
    if (file) return [...asked, ...found.filter(({ offer }) => !offer), file];
    if (asked.length) return [...asked, ...found];
    const scoped = this.scoped(query);
    if (scoped.length) {
      const listed = ['titlebar.menu.preferences', FLAGS_GROUP];
      return [...scoped, ...found.filter(({ title }) => !listed.includes(title))];
    }
    if (found.every(({ offer }) => offer) && this.asks(query, 'thanks')) return [];

    const plain = without(query, this.text('modals.tia.ask.skip'));
    if (plain === query.trim()) return found;
    if (bestOf(found) >= WORDS_SCORE) {
      if (!/\s/.test(query.trim())) return found;
      // The help of an option holds the small words of a question by chance: "how do I start".
      return found.filter(one => one.offer || one.title === WIZARD_GROUP || isAnswer(one));
    }
    if (!plain) return found;
    const search = (searched: string): TiaGroup[] =>
      this.search(searched).map(group => ({ ...group, searched }));
    const words = search(plain);
    // "Temayı", "тему": the names in the app are written without the ending.
    const stems = search(plain.replace(ENDING, ''));
    const plainer = bestOf(stems) > bestOf(words) ? stems : words;
    return bestOf(found) && bestOf(plainer) <= bestOf(found) ? found : plainer;
  }

  /**
   * "gdrive speed": an option for a remote can be set in three places, and each counts for
   * something else. They are listed apart, the widest first.
   */
  private scoped(query: string): TiaGroup[] {
    const remotes = this.remotes.orderedVisibleRemotes();
    const providers = this.dialogs.providers();
    const { remote } = findPlace(query, remotes, providers);
    const own = remote && this.remotes.getRemote(remote.name);
    if (!own) return [];
    const { place } = this.translate.instant(WORDS_GROUP) as WishWords;
    const asked = without(
      withoutPlaces(query, remotes, providers, place),
      this.text('modals.tia.ask.skip')
    );
    const list = (words: string): TiaGroup[] => {
      const lists = [
        this.rank(
          words,
          'modals.tia.scopes.all',
          [...this.settingCandidates(), ...this.dialogs.flagsByText()],
          WORDS_SCORE
        ),
        this.rank(
          words,
          'modals.tia.scopes.remote',
          this.dialogs.connectionOptionsOf(own),
          WORDS_SCORE
        ),
        this.rank(
          words,
          'modals.tia.scopes.profile',
          this.dialogs.profileOptionsOf(own),
          WORDS_SCORE
        ),
      ].filter(({ best }) => best > 0);
      // What only counts for everything is no answer about this remote.
      return lists.some(({ title }) => title !== 'modals.tia.scopes.all')
        ? lists.map(found => ({ ...found, searched: words }))
        : [];
    };
    if (!asked) return [];
    const found = list(asked);
    return found.length ? found : list(asked.replace(ENDING, ''));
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
      failed: () => this.brokenGroup(),
      running: () => this.runningGroup(this.namedRemote(query)),
      next: () => group(ASKED_GROUPS.next, this.nextRuns(query)),
      last: () =>
        group(
          ASKED_GROUPS.last,
          this.away.lastRuns().map(run => () => this.results.awayResult(run))
        ),
      disk: () => this.diskGroup(),
      space: () => group(ASKED_GROUPS.space, this.spaceLeft(query)),
      logs: () => group(ASKED_GROUPS.logs, this.logs(query)),
      trash: () => group(ASKED_GROUPS.trash, this.trash(query)),
      edit: () => group(ASKED_GROUPS.edit, this.connection(query)),
      settings: () =>
        group(
          ASKED_GROUPS.settings,
          this.askedRemotes(query).flatMap(remote => this.connectionOf(remote))
        ),
    };
    const about = (Object.keys(groups) as Asked[]).filter(topic => {
      if (topic === 'disk') return this.asksDisk(query);
      if (topic === 'space') return this.asksClouds(query);
      return this.asks(query, topic);
    });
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
    return (
      this.replyTo(query) ??
      (this.isAnswered(query, found) ? null : this.replyTo(completed(query, this.vocabulary())))
    );
  }

  private replyTo(query: string): string | null {
    const asked = (Object.keys(NOTHING) as (keyof typeof NOTHING)[]).find(about =>
      this.asks(query, about)
    );
    // Whether a remote has a trash is asked from rclone the first time.
    const isChecking = ({ name }: Remote): boolean =>
      !!this.remoteManagement.getFeaturesSignal(name)().loading;
    if (asked === 'trash' && this.askedRemotes(query).some(isChecking)) {
      return 'modals.about.checking';
    }
    // Before there is a cloud, "free up space" is not about its trash.
    if (asked === 'trash' && !this.remotes.orderedVisibleRemotes().length) return null;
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
        const result = this.results.automationResult(automation);
        return result ? [(): TiaResult => result] : [];
      });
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
    return remote ? this.connectionOf(remote) : [];
  }

  private connectionOf(remote: Remote): Build[] {
    const page = this.dialogs.connectionPage(remote);
    return page ? [(): TiaResult => ({ ...page, wish: true })] : [];
  }

  /** Out of space, or how much there is on this machine. A cloud that is named is meant itself. */
  private asksDisk(query: string): boolean {
    if (this.namedRemote(query)) return false;
    if (this.isAboutMachine(query)) return this.asks(query, 'disk') || this.asks(query, 'space');
    return this.asks(query, 'disk') && !countMentions(query, this.text('modals.tia.words.cloud'));
  }

  private asksClouds(query: string): boolean {
    if (this.asksDisk(query)) return this.asks(query, 'space') && !this.isAboutMachine(query);
    return this.asks(query, 'space') || (this.asks(query, 'disk') && !!this.namedRemote(query));
  }

  /** "Space on my laptop", or on the other machine by the name its rclone has in the app. */
  private isAboutMachine(query: string): boolean {
    const words = [this.text('modals.tia.ask.space'), this.text('modals.tia.words.cloud')].reduce(
      without,
      query
    );
    return (
      countMentions(words, this.text('modals.tia.ask.machine')) > 0 ||
      (!this.backend.isLocalBackend() && mentions(words, this.backend.activeBackend()))
    );
  }

  /** How full the disks are of the machine rclone runs on, under the name of that machine. */
  private diskGroup(): TiaGroup {
    const isLocal = this.backend.isLocalBackend();
    const title = isLocal && !isServerMode() ? ASKED_GROUPS.disk : 'modals.wizard.places.server';
    const disks = this.disks.hasValue() ? this.disks.value() : [];
    const loading = this.disks.isLoading();
    const waiting = (): TiaResult => ({
      id: 'disks',
      icon: 'hard-drive',
      title: this.text('nautilus.titles.localDisk'),
      detail: this.results.spaceText(loading ? { loading } : { error: true }),
      wish: true,
      leaves: false,
      open: () => this.disks.reload(),
    });
    return {
      ...group(
        title,
        disks.length ? disks.map(disk => () => this.results.diskResult(disk)) : [waiting]
      ),
      ...(!isLocal && { name: this.backend.activeBackend() }),
    };
  }

  /** How full the clouds are. */
  private spaceLeft(query: string): Build[] {
    return this.askedRemotes(query).map(remote => (): TiaResult => {
      const detail = this.results.spaceText(remote.status.diskUsage);
      return { ...this.results.remoteResult(remote), detail, wish: true };
    });
  }

  private logs(query: string): Build[] {
    return this.askedRemotes(query).map(remote => (): TiaResult => ({
      ...this.results.remoteResult(remote),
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
        ...this.results.remoteResult(remote),
        id: `trash:${remote.name}`,
        wish: true,
        open: () => this.remotes.emptyTrash(remote),
      }));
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
        .map(remote => () => this.results.startFileSearch(remote.name, name))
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
      this.problems.problems().map(problem => () => this.results.problemResult(problem))
    );
  }

  /** Asked what is wrong, a cloud that cannot be reached counts too. */
  private brokenGroup(): TiaGroup {
    const known = this.problems.problems();
    const unreachable = this.remotes
      .orderedVisibleRemotes()
      .filter(
        ({ name, status }) =>
          status.diskUsage?.error && !known.some(problem => mentions(problem.name, name))
      );
    return group(ASKED_GROUPS.failed, [
      ...known.map(problem => () => this.results.problemResult(problem)),
      ...unreachable.map(remote => (): TiaResult => ({
        ...this.results.remoteResult(remote),
        id: `unreachable:${remote.name}`,
        tone: 'warn',
        detail: this.backendTranslation.translateBackendMessage(
          remote.status.diskUsage.errorMessage
        ),
        wish: true,
        open: () =>
          this.modal.openRemoteConfig({
            remoteName: remote.name,
            remoteType: remote.type,
            editTarget: 'remote',
          }),
      })),
    ]);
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
                ...this.results.profileResult(
                  remote,
                  operation,
                  this.text(operation.typeLabel),
                  profile
                ),
                progress: () =>
                  this.results.lastRun(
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
            ...this.results.quickRunResult(quickRun),
            progress: () =>
              this.results.lastRun(
                this.jobs.getLatestJobForQuickRun(quickRun.id),
                getOperationDef(quickRun.operationType)
              ),
          }))
      ),
    ];
  }

  /** Only what runs for the remote that is asked for, if anything does. */
  private runningGroup(named?: string): TiaGroup {
    const own = named ? this.running(named) : [];
    return group(ASKED_GROUPS.running, own.length ? own : this.running());
  }

  private search(query: string): TiaGroup[] {
    const wishes = this.wishes(query);
    // The wizard does in one step what a recipe is a workflow for.
    const order = ({ title, best }: Ranked): number =>
      title === RECIPES_GROUP && wishes.best ? Math.min(best, wishes.best) : best;
    const groups = [
      this.rank(query, 'sidebar.remotes', this.remoteCandidates()),
      this.rank(query, 'backup.restore.profiles.title', this.profileCandidates()),
      this.rank(query, 'modals.export.categories.quickRuns.label', this.quickRunCandidates()),
      this.rank(query, 'modals.export.categories.workflows.label', this.workflowCandidates()),
      this.rank(query, 'titlebar.menu.preferences', this.settingCandidates()),
      this.rank(query, 'modals.tia.commands', this.commandCandidates()),
      this.rank(query, 'modals.tia.tips.label', this.tipCandidates()),
      wishes,
      ...this.dialogs
        .groups(query)
        // Two letters are in most of rclone's flags.
        .filter(({ title }) => title !== FLAGS_GROUP || query.trim().length > 2)
        .map(({ title, candidates }) => this.rank(query, title, candidates)),
    ].sort((a, b) => order(b) - order(a));
    const files = group('nautilus.titles.files', this.fileOffers(query));
    return [...groups, { ...files, offer: true as const }].filter(({ total }) => total > 0);
  }

  /**
   * The app does not know the files of a remote, so it offers to look for them: in the one that is
   * meant, or in one the user picks next.
   */
  private fileOffers(query: string): Build[] {
    const remotes = this.byPlace(this.remotes.orderedVisibleRemotes());
    const meant = this.namedRemote(query) ?? this.navigation.remoteHere();
    const one = remotes.length === 1 ? remotes[0] : remotes.find(({ name }) => name === meant);
    const start =
      ({ name }: Remote): Build =>
      () =>
        this.results.startFileSearch(name, query);
    if (one) return [start(one)];
    if (this.picksRemoteFor() === query) return remotes.map(start);
    return remotes.length
      ? [
          (): TiaResult => ({
            id: 'files',
            icon: 'search',
            title: this.text('modals.tia.searchFiles'),
            leaves: false,
            open: () => this.picksRemoteFor.set(query),
          }),
        ]
      : [];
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
          results: search.files.map(file => this.results.fileResult(remote, root, file, canLink)),
        },
      ];
    }
    if (!query || search?.query === query) return [];
    const start = this.results.startFileSearch(remote, query);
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
        this.away.runs().map(run => () => this.results.awayResult(run))
      ),
      group('modals.rcConsole.suggestions', [
        ...(here ? this.remoteBegins(here) : []),
        ...this.commands
          .begins()
          .map(command => (): TiaResult => this.results.commandResult(command)),
      ]),
      group(
        'sidebar.remotes',
        this.remotes
          .orderedVisibleRemotes()
          .filter(({ name }) => name !== here?.name)
          .map(remote => () => this.results.remoteResult(remote)),
        SUGGESTED_REMOTES
      ),
      // Last, so that they push nothing down that is chosen more often.
      group(
        'modals.tia.plan.examples.title',
        this.plans.examples().map(text => () => this.results.exampleResult(text))
      ),
    ].filter(({ total }) => total > 0);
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
                this.results.profileResult(
                  remote,
                  operation,
                  this.text(operation.typeLabel),
                  profile
                )
            )
          )
        ),
      ...this.quickRuns
        .quickRuns()
        .filter(({ id, remoteName }) => quickRunIds.has(id) && (!named || remoteName === named))
        .map(quickRun => () => this.results.quickRunResult(quickRun)),
      ...this.workflows
        .workflows()
        .filter(({ id }) => !named && this.workflowEngine.isRunning(id))
        .map(workflow => () => this.results.workflowResult(workflow)),
    ];
  }

  /** What matches the query, the best answer first. */
  private rank(query: string, title: string, candidates: readonly Candidate[], least = 1): Ranked {
    const hits = candidates
      .map(({ target, called = '', build }) => ({
        build,
        score: Math.max(scoreSearch(query, target), countMentions(query, called) && CALLED_SCORE),
      }))
      .filter(({ score }) => score >= least)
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
      ...groups.filter(({ title, asked, offer }) => title !== WIZARD_GROUP && !asked && !offer),
    ];
  }

  /** Once a question is answered, there is nothing to set up and no file to look for. */
  onlyAnswers(groups: readonly TiaGroup[]): readonly TiaGroup[] {
    if (!groups.some(({ asked }) => asked)) return groups;
    return groups.filter(isAnswer);
  }

  /** What the wizard can do, for a sentence that says nothing Tia knows. */
  allGoals(): TiaGroup {
    const results = this.goals().map(goal => (): TiaResult => this.results.goalResult(goal, false));
    return group(WIZARD_GROUP, results, results.length);
  }

  // --- Remotes and their profiles ---

  private remoteCandidates(): Candidate[] {
    return this.remotes.orderedRemotes().map(remote => ({
      target: { names: [remote.name], others: [remote.type] },
      build: () => this.results.remoteResult(remote),
    }));
  }

  // --- Files of a remote ---

  private profileCandidates(): Candidate[] {
    return this.remotes.orderedRemotes().flatMap(remote =>
      OPERATION_REGISTRY.flatMap(operation => {
        const label = this.text(operation.typeLabel);
        return (remote.status[operation.key].configuredProfiles ?? []).map(profile => ({
          target: { names: [profile], others: [remote.name, label, operation.key] },
          build: () => this.results.profileResult(remote, operation, label, profile),
        }));
      })
    );
  }

  // --- Flow ---

  private quickRunCandidates(): Candidate[] {
    return this.quickRuns.quickRuns().map(quickRun => ({
      target: {
        names: [quickRun.name],
        title: quickRun.name,
        others: [quickRun.description, quickRun.remoteName, quickRun.operationType],
      },
      build: () => this.results.quickRunResult(quickRun),
    }));
  }

  private workflowCandidates(): Candidate[] {
    return this.workflows.workflows().map(workflow => ({
      target: { names: [workflow.name], title: workflow.name, others: [workflow.description] },
      build: () => this.results.workflowResult(workflow),
    }));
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
    // A cloud called "webdav" says nothing about sharing over WebDAV.
    const { place } = this.translate.instant(WORDS_GROUP) as WishWords;
    const said = withoutPlaces(query, visible, [], place);
    const hits = this.goals()
      .map(({ goal, title, description, phrases }) => {
        const words = countMentions(said, phrases);
        const wish = isBeginning(said, phrases)
          ? WISH_WORD_SCORE
          : words && WISH_SCORE + words * WISH_STEP;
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
      builds.push(() => this.results.addForGoal(hits[0].goal, provider));
    }
    if (visible.length) {
      builds.push(
        ...hits.map(hit => (): TiaResult => this.results.goalResult(hit, hit.wish > 0, remote))
      );
    }
    return { ...group(WIZARD_GROUP, builds), best };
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
        build: () => this.results.settingResult(fullKey, category, title, page, meta),
      };
    });
  }

  // --- Commands ---

  private commandCandidates(): Candidate[] {
    return this.commands.usable().map(command => {
      const name = this.text(command.label);
      return {
        // As a title too: "add remote" holds words of "Add New Remote", but not its beginning.
        target: { names: [name, this.text(command.alias)], title: name },
        called: this.called(command.id.replace('app.', '')),
        build: (): TiaResult => this.results.commandResult(command),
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

  /** What else people say for a command or a setting. */
  private called(id: string): string | undefined {
    return (this.translate.instant(CALLED_GROUP) as Record<string, string>)[id];
  }

  private text(key: string | undefined): string {
    return key ? this.translate.instant(key) : '';
  }
}

const bestOf = (groups: readonly TiaGroup[]): number =>
  Math.max(0, ...groups.map(({ best = 0 }) => best));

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
