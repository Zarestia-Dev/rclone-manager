import { computed, inject, Injectable, signal } from '@angular/core';
import { TranslateService } from '@ngx-translate/core';
import {
  GroupedRCloneOptions,
  isEnvironmentRemote,
  OPERATION_METADATA,
  Remote,
  RemoteProvider,
  UserPresetTemplate,
} from '@app/types';
import { AlertService } from 'src/app/services/alerts/alert.service';
import { RemoteFacadeService } from 'src/app/services/facade/remote-facade.service';
import { WorkflowStorageService } from 'src/app/services/flow/workflow-storage.service';
import { translateRcloneOption } from 'src/app/services/i18n/rclone-option-translation';
import { BackendService } from 'src/app/services/infrastructure/system/backend.service';
import { FlagConfigService } from 'src/app/services/remote/flag-config.service';
import { RemoteManagementService } from 'src/app/services/remote/remote-management.service';
import { RemotePresetsService } from 'src/app/services/remote/remote-presets';
import { UserTemplateService } from 'src/app/services/remote/user-template.service';
import {
  getConfigOptionFlags,
  isFlagSearch,
  matchesConfigSearchText,
} from 'src/app/services/remote/utils/remote-config.utils';
import { AppNavigationService } from 'src/app/services/ui/app-navigation.service';
import { IconService } from 'src/app/services/ui/icon.service';
import { ModalService } from 'src/app/services/ui/modal.service';
import { NavigationDispatcherService } from 'src/app/services/ui/navigation-dispatcher.service';
import type { Candidate, TiaResult } from './tia-search.service';

export interface CandidateGroup {
  /** Translation key. */
  readonly title: string;
  readonly candidates: readonly Candidate[];
}

/** The options page of a remote: its connection, an operation or a set of helper options. */
interface RemotePage {
  readonly target: string;
  readonly icon: string;
  readonly label: string;
}

/**
 * What the dialogs of the app hold: alerts, rclone backends, templates, workflow recipes, the
 * pages of a remote's settings, rclone's own options and the kinds of remotes to add. A result
 * opens its dialog there.
 */
@Injectable()
export class TiaDialogSearchService {
  private readonly translate = inject(TranslateService);
  private readonly remotes = inject(RemoteFacadeService);
  private readonly navigation = inject(AppNavigationService);
  private readonly dispatcher = inject(NavigationDispatcherService);
  private readonly remoteManagement = inject(RemoteManagementService);
  private readonly alerts = inject(AlertService);
  private readonly backend = inject(BackendService);
  private readonly templates = inject(UserTemplateService);
  private readonly presets = inject(RemotePresetsService);
  private readonly workflows = inject(WorkflowStorageService);
  private readonly flagConfig = inject(FlagConfigService);
  private readonly icons = inject(IconService);
  private readonly modal = inject(ModalService);

  private readonly flags = signal<GroupedRCloneOptions>({});
  private readonly _providers = signal<readonly RemoteProvider[]>([]);
  /** The kinds of remotes rclone knows; none until they are read. */
  readonly providers = this._providers.asReadonly();

  constructor() {
    // Without them the rest is still found, as while the engine is off.
    const missing = (error: unknown): void => console.warn('[Tia] Not searchable now:', error);
    this.flagConfig
      .getGroupedOptions()
      .then(options => this.flags.set(options ?? {}))
      .catch(missing);
    this.remoteManagement
      .getRemoteTypes()
      .then(types => this._providers.set(types))
      .catch(missing);
    this.workflows.loadPresetTemplates().catch(missing);
  }

  groups(query: string): CandidateGroup[] {
    return [
      { title: 'modals.tia.remoteSettings', candidates: this.remotePageCandidates(query) },
      { title: 'alerts.title', candidates: this.alertCandidates() },
      { title: 'modals.backend.title', candidates: this.backendCandidates() },
      { title: 'templates.title', candidates: this.templateCandidates() },
      { title: 'flow.workflow.toolbar.presets', candidates: this.recipeCandidates() },
      { title: 'modals.remoteConfig.title.add', candidates: this.providerCandidates() },
      {
        title: 'modals.tia.globalFlags',
        candidates: isFlagSearch(query) ? this.flagsByName() : this.flagsByText(),
      },
    ];
  }

  // --- Settings of a remote ---

  private readonly remotePages: readonly RemotePage[] = [
    { target: 'remote', icon: 'gear', label: 'dashboard.generalDetail.remoteConfiguration' },
    ...Object.entries(OPERATION_METADATA).map(([target, { icon, label }]) => ({
      target,
      icon,
      label,
    })),
  ];

  /** The connection of a remote and how it signs in; one from the environment is not edited here. */
  connectionPage(remote: Remote): TiaResult | null {
    if (isEnvironmentRemote(remote.config)) return null;
    return this.remotePageResult(remote, this.remotePages[0]);
  }

  private remotePageCandidates(query: string): Candidate[] {
    const here = this.navigation.remoteHere();
    return [...this.remotes.orderedRemotes()]
      .sort((a, b) => Number(b.name === here) - Number(a.name === here))
      .filter(({ name, type }) => !matchesConfigSearchText(query, [name, type]))
      .flatMap(remote =>
        this.remotePages
          .filter(({ target }) => target !== 'remote' || !isEnvironmentRemote(remote.config))
          .map(page => ({
            target: { title: this.text(page.label), others: [remote.name, page.target] },
            build: () => this.remotePageResult(remote, page),
          }))
      );
  }

  private remotePageResult(remote: Remote, { target, icon, label }: RemotePage): TiaResult {
    return {
      id: `page:${remote.name}:${target}`,
      icon,
      title: this.text(label),
      detail: remote.name,
      leaves: true,
      open: () =>
        this.modal.openRemoteConfig({
          remoteName: remote.name,
          remoteType: remote.type,
          editTarget: target,
        }),
      actions: [],
    };
  }

  // --- Alerts, backends, templates and recipes ---

  private readonly alertCandidates = computed(() => {
    const list = (
      tab: 'rules' | 'actions',
      icon: string,
      items: readonly { readonly id: string; readonly name: string }[]
    ): Candidate[] =>
      items.map(({ id, name }) => ({
        target: { names: [name], others: [this.text(`alerts.${tab}`)] },
        build: (): TiaResult => ({
          id: `alert:${tab}:${id}`,
          icon,
          title: name,
          detail: this.text(`alerts.${tab}`),
          leaves: true,
          open: () => this.modal.openAlerts({ tab }),
          actions: [],
        }),
      }));
    return [
      ...list('rules', 'bell', this.alerts.rules()),
      ...list('actions', 'bolt', this.alerts.actions()),
    ];
  });

  private readonly backendCandidates = computed<Candidate[]>(() =>
    this.backend.backends().map(({ name, host, port, isInProcess }) => {
      const address = isInProcess ? undefined : `${host}:${port}`;
      return {
        target: { names: [name], others: [address] },
        build: (): TiaResult => ({
          id: `backend:${name}`,
          icon: 'server',
          title: name,
          detail: address,
          leaves: true,
          open: () => this.modal.openBackend(),
          actions: [],
        }),
      };
    })
  );

  private readonly templateCandidates = computed<Candidate[]>(() => {
    const own = this.templates
      .userTemplates()
      .map(({ id, name, description }: UserPresetTemplate) => ({ id, name, description }));
    const builtIn = this.presets.getBuiltInTemplates().map(({ key }) => ({
      id: key,
      name: this.text(`templates.builtIn.${key}`),
      description: undefined,
    }));
    return [...own, ...builtIn].map(({ id, name, description }) => ({
      target: { names: [name], others: [description] },
      build: (): TiaResult => ({
        id: `template:${id}`,
        icon: 'note-sticky',
        title: name,
        detail: description,
        leaves: true,
        open: () => this.modal.openTemplateManager({ mode: 'manage', search: name }),
        actions: [],
      }),
    }));
  });

  private readonly recipeCandidates = computed<Candidate[]>(() =>
    this.workflows.presetTemplates().map(recipe => {
      const title = this.text(recipe.nameKey);
      const detail = this.text(recipe.descriptionKey);
      return {
        target: { title, others: [detail] },
        build: (): TiaResult => ({
          id: `recipe:${recipe.id}`,
          icon: recipe.icon,
          title,
          detail,
          leaves: true,
          open: async (): Promise<void> => {
            await this.dispatcher.openBuilder();
            await this.workflows.openTemplate(recipe);
          },
          actions: [],
        }),
      };
    })
  );

  // --- Kinds of remotes and options of rclone ---

  private readonly providerCandidates = computed<Candidate[]>(() =>
    this._providers().map(({ name, description }): Candidate => ({
      // The type is no name here: a remote that is there comes before a new one of its type.
      target: { title: `${name} ${description}` },
      build: () => this.providerResult(name, description),
    }))
  );

  providerResult(name: string, description: string): TiaResult {
    return {
      id: `provider:${name}`,
      icon: this.icons.getIconName(name),
      title: description,
      detail: name,
      leaves: true,
      open: () => this.modal.openRemoteConfig({ remoteType: name }),
      actions: [],
    };
  }

  private readonly flagResults = computed(() => {
    const translate = (key: string): unknown => this.translate.instant(key);
    return Object.entries(this.flags()).flatMap(([service, categories]) =>
      Object.values(categories)
        .flat()
        .map(option => {
          const [flag] = getConfigOptionFlags(option);
          const key = option.TranslationKey || option.Name;
          const title = translateRcloneOption(
            key,
            'title',
            option.FieldName || option.Name,
            translate
          );
          const help = translateRcloneOption(key, 'help', option.Help, translate);
          return {
            names: [option.Name, option.FieldName, flag],
            text: `${title} ${flag ?? ''}`,
            help,
            build: (): TiaResult => ({
              id: `flag:${service}:${option.Name}`,
              icon: 'tune',
              title,
              detail: [flag, help.split('\n', 1)[0]].filter(Boolean).join(' · '),
              leaves: true,
              open: () => this.modal.openRcloneFlags(flag ?? option.Name),
              actions: [],
            }),
          };
        })
    );
  });

  private readonly flagsByName = computed<Candidate[]>(() =>
    this.flagResults().map(({ names, build }) => ({ target: { names }, build }))
  );

  /** Words find an option by its title: `backup` is first of all a wish, then `--backup-dir`. */
  private readonly flagsByText = computed<Candidate[]>(() =>
    this.flagResults().map(({ text, help, build }) => ({
      target: { title: text, others: [help] },
      build,
    }))
  );

  private text(key: string): string {
    return this.translate.instant(key);
  }
}
