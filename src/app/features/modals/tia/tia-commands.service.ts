import { inject, Injectable } from '@angular/core';
import { TranslateService } from '@ngx-translate/core';
import { MainView } from '@app/types';
import { RemoteFacadeService } from 'src/app/services/facade/remote-facade.service';
import { QuickRunService } from 'src/app/services/flow/quick-run.service';
import { WorkflowStorageService } from 'src/app/services/flow/workflow-storage.service';
import { BackendService } from 'src/app/services/infrastructure/system/backend.service';
import { AppSettingsService } from 'src/app/services/settings/app-settings.service';
import { AppCommandsService } from 'src/app/services/ui/app-commands.service';
import { AppNavigationService } from 'src/app/services/ui/app-navigation.service';
import { ModalService } from 'src/app/services/ui/modal.service';
import { NavigationDispatcherService } from 'src/app/services/ui/navigation-dispatcher.service';
import { UiStateService } from 'src/app/services/ui/state/ui-state.service';
import { TiaGuideService } from 'src/app/services/ui/tia-guide.service';
import { TiaTipsService } from 'src/app/services/ui/tia-tips.service';
import { WindowService } from 'src/app/services/ui/window.service';

export interface TiaCommand {
  readonly id: string;
  /** The workspace it shows; no use while the user is there. */
  readonly workspace?: MainView;
  /** Whether it would do anything now; always, where it is left out. */
  readonly usable?: () => boolean;
  readonly icon: string;
  readonly label: string;
  /** Another name for it, a translation key like the label. */
  readonly alias?: string;
  readonly run: () => unknown;
}

/** Where to begin, by the workspace the user is in; the one they are in is left out. */
const BEGIN: Readonly<Record<MainView, readonly string[]>> = {
  main_menu: [
    'wizard',
    'app.createNewRemote',
    'app.toggleFileBrowser',
    'app.toggleFlowOverlay',
    'app.openPreferences',
    'tour',
  ],
  nautilus: ['tour', 'wizard', 'mainMenu', 'app.toggleFlowOverlay', 'filePreferences'],
  flow: ['tour', 'newWorkflow', 'newQuickRun', 'wizard', 'mainMenu', 'app.toggleFileBrowser'],
};

/** What Tia can open or do in the app, for a search and as places to begin. */
@Injectable()
export class TiaCommandsService {
  private readonly translate = inject(TranslateService);
  private readonly remotes = inject(RemoteFacadeService);
  private readonly quickRuns = inject(QuickRunService);
  private readonly workflows = inject(WorkflowStorageService);
  private readonly settings = inject(AppSettingsService);
  private readonly navigation = inject(AppNavigationService);
  private readonly dispatcher = inject(NavigationDispatcherService);
  private readonly modal = inject(ModalService);
  private readonly appCommands = inject(AppCommandsService);
  private readonly tips = inject(TiaTipsService);
  private readonly guide = inject(TiaGuideService);
  private readonly ui = inject(UiStateService);
  private readonly windows = inject(WindowService);
  private readonly backend = inject(BackendService);

  private readonly commands: readonly TiaCommand[] = [
    {
      id: 'wizard',
      icon: 'wand',
      label: 'modals.wizard.title',
      run: () => this.modal.openWizard(this.navigation.wizardContext()),
    },
    this.appCommand('app.createNewRemote', 'plus', 'modals.remoteConfig.title.add'),
    {
      id: 'mainMenu',
      workspace: 'main_menu',
      icon: 'home',
      label: 'settings.general.default_view.options.main_menu',
      run: () => this.navigation.openWorkspace('main_menu'),
    },
    {
      id: 'app.toggleFileBrowser',
      workspace: 'nautilus',
      icon: 'folder',
      label: 'titlebar.menu.fileBrowser',
      alias: 'nautilus.titles.files',
      run: () => this.navigation.openWorkspace('nautilus'),
    },
    {
      id: 'app.toggleFlowOverlay',
      workspace: 'flow',
      icon: 'flow',
      label: 'titlebar.menu.flowWorkspace',
      alias: 'flow.title',
      run: () => this.navigation.openWorkspace('flow'),
    },
    {
      id: 'newWorkflow',
      icon: 'workflow',
      label: 'flow.workflow.toolbar.newWorkflow',
      run: async (): Promise<void> => {
        await this.dispatcher.openBuilder();
        await this.workflows.createAndOpenWorkflow();
      },
    },
    {
      id: 'newQuickRun',
      icon: 'quick-run',
      label: 'flow.quickRun.new',
      run: () => this.quickRuns.openEditor(),
    },
    {
      ...this.appCommand('app.openPreferences', 'gear', 'titlebar.menu.preferences'),
      alias: 'flow.workflow.inspector.tabSettings',
    },
    {
      id: 'filePreferences',
      icon: 'gear',
      label: 'modals.preferences.fileBrowserTitle',
      run: () => this.modal.openPreferences('nautilus'),
    },
    this.appCommand('app.openFlags', 'tune', 'titlebar.menu.flags'),
    this.appCommand('app.openAlerts', 'bell', 'alerts.title'),
    this.appCommand('app.openVault', 'lock', 'titlebar.menu.vault'),
    this.appCommand('app.openTemplateManager', 'note-sticky', 'titlebar.menu.templateManager'),
    this.appCommand('app.openRcConsole', 'terminal', 'titlebar.menu.rcConsole'),
    {
      id: 'restartEngine',
      usable: () => this.backend.canRestartEngine(),
      icon: 'rotate-right',
      label: 'modals.rcConsole.engine.restart',
      // Running jobs end with it, so the user presses the button; Tia points at it.
      run: (): unknown => {
        this.guide.show({
          target: '[data-tia="restart-engine"]',
          text: this.translate.instant('modals.rcConsole.engine.restartHint'),
        });
        return this.appCommands.run('app.openRcConsole');
      },
    },
    this.appCommand('app.openConfigEditor', 'file-lines', 'modals.configEditor.title'),
    {
      id: 'backends',
      icon: 'server',
      label: 'modals.backend.title',
      run: () => this.modal.openBackend(),
    },
    this.appCommand('app.loadConfiguration', 'download', 'titlebar.menu.import'),
    {
      ...this.appCommand('app.chooseConfigFile', 'file-lines', 'home.emptyState.configFile'),
      // With remotes there may be jobs and mounts, which end when rclone changes to another file.
      usable: () => this.backend.isLocalBackend() && !this.remotes.orderedRemotes().length,
    },
    this.appCommand('app.exportConfiguration', 'export', 'titlebar.menu.export'),
    {
      id: 'tour',
      usable: () => !!this.tips.tourPlace(),
      icon: 'eye',
      label: 'modals.tia.guide.show',
      run: () => this.guide.tour(this.ui.activeWorkspace()),
    },
    {
      id: 'tip',
      usable: () => this.settings.isMascotShown() && this.tips.tips().length > 0,
      icon: 'circle-info',
      label: 'modals.tia.tips.show',
      // Tia tells it from its corner of the main view.
      run: async (): Promise<void> => {
        await this.navigation.openWorkspace('main_menu');
        this.tips.next();
      },
    },
    ...(['light', 'dark', 'system'] as const).map(theme => ({
      id: `theme:${theme}`,
      icon: 'eye',
      label: `titlebar.menu.${theme}`,
      run: (): unknown => this.windows.setTheme(theme),
    })),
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

  /** Without the ones that would do nothing here. */
  usable(): TiaCommand[] {
    const here = this.ui.activeWorkspace();
    return this.commands.filter(
      ({ usable, workspace }) => workspace !== here && (usable?.() ?? true)
    );
  }

  /** Where to begin in the workspace the user is in. */
  begins(): TiaCommand[] {
    const commands = this.usable();
    return BEGIN[this.ui.activeWorkspace()].flatMap(
      id => commands.find(command => command.id === id) ?? []
    );
  }

  private appCommand(id: string, icon: string, label: string): TiaCommand {
    return { id, icon, label, run: () => this.appCommands.run(id) };
  }
}
