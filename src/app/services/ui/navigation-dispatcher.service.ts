import { inject, Injectable } from '@angular/core';
import {
  Automation,
  HasStarter,
  ServeListItem,
  AppTab,
  MainView,
  PrimaryActionType,
  profileOf,
  quickRunIdOf,
  tabOfOperation,
  workflowIdOf,
} from '@app/types';
import { UiStateService } from './state/ui-state.service';
import { AppNavigationService } from './app-navigation.service';
import { RemoteFacadeService } from '../facade/remote-facade.service';
import { PathService } from '../infrastructure/platform/path.service';
import { QuickRunService } from '../flow/quick-run.service';
import { WorkflowStorageService } from '../flow/workflow-storage.service';

/**
 * Dispatches centralized UI navigation requests across main views, tabs,
 * remotes, and quick runs from overview panels or global actions.
 */
@Injectable({
  providedIn: 'root',
})
export class NavigationDispatcherService {
  private readonly uiStateService = inject(UiStateService);
  private readonly navigation = inject(AppNavigationService);
  private readonly remoteFacade = inject(RemoteFacadeService);
  private readonly pathService = inject(PathService);
  private readonly quickRunService = inject(QuickRunService);
  private readonly workflowStorage = inject(WorkflowStorageService);

  /**
   * Navigates directly to a workflow on the Flow canvas. Names are not unique, so only the id
   * finds it.
   */
  navigateToWorkflow(workflowId: string): void {
    this.uiStateService.setFlowSubMode('builder');
    const wf = this.workflowStorage.workflows().find(w => w.id === workflowId);
    if (wf) void this.workflowStorage.openWorkflow(wf);
    this.show('flow');
  }

  /** Shows the canvas of the workflow builder. */
  openBuilder(): Promise<void> {
    this.uiStateService.setFlowSubMode('builder');
    return this.navigation.openWorkspace('flow');
  }

  /**
   * Navigate to the serve tab for the remote hosting the given serve instance, or to the Quick Run
   * or workflow that started it.
   */
  navigateToServe(serve: ServeListItem): void {
    this.navigateToOwner(serve, this.pathService.getRemoteNameFromFs(serve.params?.fs), 'serve');
  }

  /**
   * Navigate to the remote, Quick Run, or Workflow corresponding to the given automation.
   */
  navigateToAutomation(automation: Automation): void {
    if (automation.args?.source === 'workflow') {
      this.navigateToWorkflow(automation.id);
      return;
    }

    if (automation.args?.source === 'quickrun') {
      if (this.quickRunService.quickRuns().some(qr => qr.id === automation.id)) {
        this.navigateToQuickRun(automation.id);
      }
      return;
    }

    if (automation.remoteName) {
      const type = automation.automationType;
      this.navigateToRemote(
        automation.remoteName,
        type ? tabOfOperation(type) : 'operations',
        type && automation.profileName
          ? { operationType: type, name: automation.profileName }
          : undefined
      );
    }
  }

  /**
   * Where a running serve or mount is shown: the tab of its remote, or its owner. A Quick Run or
   * a workflow owns what it starts, and the remote's tab lists only what its own profiles
   * started, so that is where it is found. A workflow owns what its Quick Run nodes start, as
   * the origin filter says.
   */
  navigateToOwner(item: HasStarter, remoteName: string | null, tab: AppTab): void {
    const workflowId = workflowIdOf(item);
    if (workflowId) {
      this.navigateToWorkflow(workflowId);
      return;
    }

    const quickRunId = quickRunIdOf(item);
    if (quickRunId) {
      this.navigateToQuickRun(quickRunId);
      return;
    }

    if (!remoteName) return;
    // The profile that started a mount or serve is the card to open on the remote's tab.
    const profile = profileOf(item);
    this.navigateToRemote(
      remoteName,
      tab,
      profile && (tab === 'mount' || tab === 'serve')
        ? { operationType: tab, name: profile }
        : undefined
    );
  }

  /**
   * Helper to navigate directly to a remote and optionally select a tab. With a profile, the
   * remote's page also opens that profile instead of the one it showed last.
   */
  navigateToRemote(
    remoteName: string,
    tab: AppTab = 'general',
    profile?: { operationType: PrimaryActionType; name: string }
  ): void {
    const remote = this.remoteFacade.getRemote(remoteName);

    if (remote) {
      this.uiStateService.setTab(tab);
      if (profile) {
        this.uiStateService.requestProfile({
          remoteName: remote.name,
          operationType: profile.operationType,
          profile: profile.name,
        });
      }
      this.uiStateService.setSelectedRemote(remote);
      this.show('main_menu');
    }
  }

  /**
   * Helper to navigate directly to Flow and select a Quick Run by ID.
   */
  navigateToQuickRun(quickRunId: string): void {
    this.uiStateService.setFlowSubMode('quick_run');
    this.quickRunService.select(quickRunId);
    this.show('flow');
  }

  /** Shows a workspace the way the menu does, so the window's base view stays what it was set to. */
  private show(view: MainView): void {
    this.navigation
      .openWorkspace(view)
      .catch(error => console.error(`[Navigation] Could not open ${view}:`, error));
  }
}
