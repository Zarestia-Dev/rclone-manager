import { inject, Injectable } from '@angular/core';
import { TranslateService } from '@ngx-translate/core';
import {
  getOperationDef,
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
import { AppCommandsService } from 'src/app/services/ui/app-commands.service';
import { AppNavigationService } from 'src/app/services/ui/app-navigation.service';
import { IconService } from 'src/app/services/ui/icon.service';
import { ModalService } from 'src/app/services/ui/modal.service';
import { NautilusService } from 'src/app/services/ui/nautilus.service';
import { NavigationDispatcherService } from 'src/app/services/ui/navigation-dispatcher.service';
import { AwayRun, TiaAwayService } from 'src/app/services/ui/tia-away.service';
import { TiaProblem, TiaProblemsService } from 'src/app/services/ui/tia-problems.service';
import { TiaTipsService } from 'src/app/services/ui/tia-tips.service';
import { DownloadService } from 'src/app/services/operations/download.service';
import { isMobile } from 'src/app/services/infrastructure/platform/api-client.service';
import { PathService } from 'src/app/services/infrastructure/platform/path.service';
import { RemoteManagementService } from 'src/app/services/remote/remote-management.service';
import { FileViewerService } from 'src/app/services/ui/file-viewer.service';
import { relativeTimeLabel } from 'src/app/shared/utils/relative-time.util';
import { goalTone, WIZARD_GOALS } from 'src/app/shared/utils/wizard.util';
import { MAIN_SHORTCUTS } from 'src/app/shared/models/shortcut-definitions';
import { TiaFileSearchService } from './tia-file-search.service';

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
  /** The keys that do the same from anywhere; none on a phone. */
  readonly shortcut?: string;
  readonly actions: readonly TiaAction[];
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
}

interface Command {
  readonly id: string;
  readonly icon: string;
  readonly label: string;
  readonly run: () => unknown;
}

/** Builds a result; only the ones that are shown are built. */
type Build = () => TiaResult;

interface Candidate {
  readonly target: SearchTarget;
  readonly build: Build;
}

const RESULTS_PER_GROUP = 6;
const SUGGESTED_REMOTES = 4;

/** The preference pages a setting can be shown on, with their names. */
const SETTING_PAGES: Readonly<Record<string, string>> = {
  general: 'modals.preferences.tabs.general',
  core: 'modals.preferences.tabs.core',
  developer: 'modals.preferences.tabs.developer',
  nautilus: 'modals.preferences.fileBrowserTitle',
};

/**
 * Finds things in the app for Tia: remotes, their profiles, Quick Runs, workflows, preferences and
 * commands, and what a file search found. Everything is read from the live stores, so called from a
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
  private readonly appCommands = inject(AppCommandsService);
  private readonly files = inject(TiaFileSearchService);
  private readonly fileViewer = inject(FileViewerService);
  private readonly downloads = inject(DownloadService);
  private readonly paths = inject(PathService);
  private readonly remoteManagement = inject(RemoteManagementService);
  private readonly tips = inject(TiaTipsService);
  private readonly problems = inject(TiaProblemsService);
  private readonly away = inject(TiaAwayService);

  private readonly commands: readonly Command[] = [
    {
      id: 'wizard',
      icon: 'wand',
      label: 'modals.wizard.title',
      run: () => this.modal.openWizard(),
    },
    this.appCommand('app.createNewRemote', 'plus', 'modals.remoteConfig.title.add'),
    {
      id: 'app.toggleFileBrowser',
      icon: 'folder',
      label: 'titlebar.menu.fileBrowser',
      run: () => this.navigation.openWorkspace('nautilus'),
    },
    {
      id: 'app.toggleFlowOverlay',
      icon: 'flow',
      label: 'titlebar.menu.flowWorkspace',
      run: () => this.navigation.openWorkspace('flow'),
    },
    this.appCommand('app.openPreferences', 'gear', 'titlebar.menu.preferences'),
    this.appCommand('app.openFlags', 'tune', 'titlebar.menu.flags'),
    this.appCommand('app.openAlerts', 'bell', 'alerts.title'),
    this.appCommand('app.openVault', 'lock', 'titlebar.menu.vault'),
    this.appCommand('app.openTemplateManager', 'note-sticky', 'titlebar.menu.templateManager'),
    this.appCommand('app.openRcConsole', 'terminal', 'titlebar.menu.rcConsole'),
    this.appCommand('app.openConfigEditor', 'file-lines', 'modals.configEditor.title'),
    {
      id: 'backends',
      icon: 'server',
      label: 'modals.backend.title',
      run: () => this.modal.openBackend(),
    },
    this.appCommand('app.loadConfiguration', 'download', 'titlebar.menu.import'),
    this.appCommand('app.exportConfiguration', 'export', 'titlebar.menu.export'),
    {
      id: 'tip',
      icon: 'circle-info',
      label: 'modals.tia.tips.show',
      // Tia tells it from its corner of the main view.
      run: async (): Promise<void> => {
        await this.navigation.openWorkspace('main_menu');
        this.tips.next();
      },
    },
    this.appCommand('app.showShortcuts', 'bolt', 'titlebar.menu.shortcuts'),
    this.appCommand('app.forceRefreshMountedRemotes', 'mount', 'shortcuts.actions.forceCheck'),
    this.appCommand('app.forceRefreshServes', 'serve', 'shortcuts.actions.forceCheckServes'),
    {
      id: 'about',
      icon: 'info',
      label: 'titlebar.menu.about',
      run: () => this.modal.openAbout(),
    },
    this.appCommand('app.quit', 'power-off', 'shortcuts.actions.quit'),
  ];

  /** What answers the query, the group with the best answer first. */
  find(query: string): TiaGroup[] {
    const groups = [
      this.rank(query, 'sidebar.remotes', this.remoteCandidates()),
      this.rank(query, 'backup.restore.profiles.title', this.profileCandidates()),
      this.rank(query, 'modals.export.categories.quickRuns.label', this.quickRunCandidates()),
      this.rank(query, 'modals.export.categories.workflows.label', this.workflowCandidates()),
      this.rank(query, 'titlebar.menu.preferences', this.settingCandidates()),
      this.rank(query, 'modals.tia.commands', this.commandCandidates()),
      this.rank(query, 'modals.wizard.title', this.goalCandidates()),
    ].sort((a, b) => b.best - a.best);
    // The app does not know the files of a remote: offer to look for them there.
    const files = group(
      'nautilus.titles.files',
      this.remotes
        .orderedVisibleRemotes()
        .map(remote => (): TiaResult => this.startFileSearch(remote.name, query))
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
   * begin and the first remotes.
   */
  suggestions(): TiaGroup[] {
    return [
      group(
        'modals.tia.problems.title',
        this.problems.problems().map(problem => () => this.problemResult(problem))
      ),
      group('fileBrowser.operations.running', this.running()),
      group(
        'modals.tia.away.title',
        this.away.runs().map(run => () => this.awayResult(run))
      ),
      group(
        'modals.rcConsole.suggestions',
        this.commands.slice(0, 5).map(command => () => this.commandResult(command))
      ),
      group(
        'sidebar.remotes',
        this.remotes.orderedVisibleRemotes().map(remote => () => this.remoteResult(remote)),
        SUGGESTED_REMOTES
      ),
    ].filter(({ total }) => total > 0);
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
    const ago = relativeTimeLabel(at);
    return {
      id: `away:${key}`,
      icon: failed ? 'circle-exclamation' : 'check-circle',
      tone: failed ? 'warn' : 'primary',
      title: name,
      detail: [ago && this.translate.instant(ago.key, ago.params), times > 1 && `×${times}`]
        .filter(Boolean)
        .join(' · '),
      leaves: true,
      open: details,
      actions: [],
    };
  }

  /** What runs now, each with its button to stop it. */
  private running(): Build[] {
    const quickRunIds = this.quickRuns.runningIds();
    return [
      ...this.remotes
        .orderedRemotes()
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
        .filter(({ id }) => quickRunIds.has(id))
        .map(quickRun => () => this.quickRunResult(quickRun)),
      ...this.workflows
        .workflows()
        .filter(({ id }) => this.workflowEngine.isRunning(id))
        .map(workflow => () => this.workflowResult(workflow)),
    ];
  }

  /** What matches the query, the best answer first. */
  private rank(
    query: string,
    title: string,
    candidates: readonly Candidate[]
  ): TiaGroup & { readonly best: number } {
    const hits = candidates
      .map(({ target, build }) => ({ build, score: scoreSearch(query, target) }))
      .filter(({ score }) => score > 0)
      .sort((a, b) => b.score - a.score);
    const builds = hits.map(({ build }) => build);
    return { ...group(title, builds), best: hits[0]?.score ?? 0 };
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
        {
          icon: 'folder-open',
          label: this.text('overviews.remoteCard.browse'),
          leaves: true,
          run: () => this.nautilus.newNautilusWindow(remote.name, null),
        },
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
      actions: [],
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
      leaves: true,
      open: () => this.dispatcher.navigateToQuickRun(id),
      actions: missing
        ? []
        : [
            this.runAction(operation, running, id in this.quickRuns.actionInProgress(), () =>
              running ? this.quickRuns.stop(id) : this.quickRuns.start(id)
            ),
          ],
    };
  }

  private workflowCandidates(): Candidate[] {
    return this.workflows.workflows().map(workflow => ({
      target: { names: [workflow.name], others: [workflow.description] },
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

  private goalCandidates(): Candidate[] {
    if (!this.remotes.orderedVisibleRemotes().length) return [];
    return WIZARD_GOALS.map(goal => {
      const title = this.text(`modals.wizard.goals.${goal.id}.title`);
      const description = this.text(`modals.wizard.goals.${goal.id}.description`);
      return {
        target: { names: [], title, others: [goal.id, description] },
        build: () => ({
          id: `goal:${goal.id}`,
          icon: goal.icon,
          tone: goalTone(goal),
          title,
          detail: description,
          leaves: true,
          open: () => this.modal.openWizard({ goal: goal.id }),
          actions: [],
        }),
      };
    });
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
      actions: [],
    };
  }

  // --- Commands ---

  private appCommand(id: string, icon: string, label: string): Command {
    return { id, icon, label, run: () => this.appCommands.run(id) };
  }

  private commandCandidates(): Candidate[] {
    const hasTips = this.settings.isMascotShown() && this.tips.tips().length > 0;
    return this.commands
      .filter(({ id }) => id !== 'tip' || hasTips)
      .map(command => ({
        target: { names: [this.text(command.label)] },
        build: () => this.commandResult(command),
      }));
  }

  private commandResult({ id, icon, label, run }: Command): TiaResult {
    return {
      id: `command:${id}`,
      icon,
      title: this.text(label),
      shortcut: isMobile()
        ? undefined
        : MAIN_SHORTCUTS.find(shortcut => shortcut.actionId === id)?.keys,
      leaves: true,
      open: run,
      actions: [],
    };
  }

  private text(key: string | undefined): string {
    return key ? this.translate.instant(key) : '';
  }
}

/** The first of the results under a title, and how many there are. */
function group(title: string, results: readonly Build[], shown = RESULTS_PER_GROUP): TiaGroup {
  return {
    title,
    total: results.length,
    results: results.slice(0, shown).map(build => build()),
  };
}
