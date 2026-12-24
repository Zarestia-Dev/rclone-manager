import {
  Component,
  ChangeDetectionStrategy,
  signal,
  computed,
  inject,
  DestroyRef,
  afterNextRender,
} from '@angular/core';
import { MatSidenavModule, MatDrawerMode } from '@angular/material/sidenav';
import { MatIconModule } from '@angular/material/icon';
import { MatButtonModule } from '@angular/material/button';
import { CdkMenuModule } from '@angular/cdk/menu';
import { TranslatePipe } from '@ngx-translate/core';

import { TabItem, FlowSubMode } from '@app/types';
import { AppNavigationService } from 'src/app/services/ui/app-navigation.service';
import { ModalService } from 'src/app/services/ui/modal.service';
import { QuickRunService } from 'src/app/services/flow/quick-run.service';
import { UiStateService } from 'src/app/services/ui/state/ui-state.service';
import { RemoteFacadeService } from 'src/app/services/facade/remote-facade.service';
import { LocalStorageService } from 'src/app/services/ui/state/local-storage.service';
import { syncResponsiveSidebar } from 'src/app/shared/utils';

import { TitlebarComponent } from 'src/app/layout/titlebar/titlebar.component';
import { SidebarComponent } from 'src/app/layout/sidebar/sidebar.component';
import { TabsButtonsComponent } from 'src/app/layout/tabs-buttons/tabs-buttons.component';
import { QuickRunWorkspaceComponent } from './quick-run/quick-run-workspace/quick-run-workspace.component';
import { WorkflowWorkspaceComponent } from './workflow/components/workflow-workspace/workflow-workspace.component';
import { WorkflowStateService } from '../services/flow/workflow-state.service';
import { WorkflowStorageService } from '../services/flow/workflow-storage.service';
import { BannerComponent } from '../layout/banners/banner.component';
import { WorkspaceShellComponent } from '../layout/workspace-shell/workspace-shell.component';

@Component({
  selector: 'app-flow-container',
  imports: [
    MatSidenavModule,
    MatIconModule,
    MatButtonModule,
    CdkMenuModule,
    TranslatePipe,
    TitlebarComponent,
    SidebarComponent,
    TabsButtonsComponent,
    QuickRunWorkspaceComponent,
    WorkflowWorkspaceComponent,
    BannerComponent,
    WorkspaceShellComponent,
  ],
  templateUrl: './flow-container.component.html',
  host: { class: 'workspace-container' },
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class FlowContainerComponent {
  readonly quickRunService = inject(QuickRunService);
  private readonly workflowState = inject(WorkflowStateService);
  private readonly workflowStorage = inject(WorkflowStorageService);
  private readonly uiStateService = inject(UiStateService);
  private readonly remoteFacade = inject(RemoteFacadeService);
  private readonly localStorage = inject(LocalStorageService);
  private readonly destroyRef = inject(DestroyRef);
  private readonly modalService = inject(ModalService);
  private readonly navigation = inject(AppNavigationService);

  readonly activeSubMode = this.uiStateService.flowSubMode;

  /** Tab definitions for flow container using TabsButtonsComponent. */
  readonly tabs: TabItem<FlowSubMode>[] = [
    { id: 'quick_run', icon: 'quick-run', label: 'flow.tabs.quickRun' },
    { id: 'builder', icon: 'workflow', label: 'flow.tabs.workflow' },
  ];

  // ── Sidenav state ─────────────────────────────────────────────────────────

  readonly isSidebarOpen = signal(this.localStorage.get('ui.flowSidebarOpen', false));
  readonly sidebarMode = signal<MatDrawerMode>('side');
  readonly isSidebarOver = computed(() => this.sidebarMode() === 'over');
  readonly hasDetailOpen = computed(
    () => !!this.quickRunService.selected() || !!this.remoteFacade.selectedRemote()
  );

  readonly isMobileTabsHidden = computed(() => {
    if (this.isSidebarOver() && this.isSidebarOpen()) {
      return true;
    }
    if (this.activeSubMode() === 'builder') {
      if (this.workflowState.isWorkspaceDrawerOpen()) {
        return true;
      }
      if (this.workflowState.isMobileFocusMode()) {
        return true;
      }
    }
    return false;
  });

  goHome(): void {
    this.quickRunService.deselect();
    this.uiStateService.resetSelectedRemote();
  }

  constructor() {
    afterNextRender(() => {
      syncResponsiveSidebar(768, this.sidebarMode, undefined, this.destroyRef);
    });

    this.uiStateService.registerMobileSidebar({
      view: 'flow',
      isOver: this.isSidebarOver,
      isOpen: this.isSidebarOpen,
      close: () => this.setSidebarOpen(false),
    });

    this.destroyRef.onDestroy(() => {
      this.uiStateService.unregisterMobileSidebar('flow');
      this.workflowState.resetMobileUiState();
    });
  }

  setSidebarOpen(open: boolean): void {
    this.isSidebarOpen.set(open);
    this.localStorage.set('ui.flowSidebarOpen', open);
  }

  private closeSidebarIfOver(): void {
    if (this.sidebarMode() === 'over') {
      this.setSidebarOpen(false);
    }
  }

  setSubMode(mode: FlowSubMode | string): void {
    const resolved = mode === 'builder' ? 'builder' : 'quick_run';
    this.uiStateService.endLayoutEdit();
    if (this.activeSubMode() === 'builder' && resolved !== 'builder') {
      this.workflowState.resetMobileUiState();
    }
    this.uiStateService.setFlowSubMode(resolved);
  }

  /** Open the remote configuration modal to create a new remote only. */
  newRemote(): void {
    this.modalService.openRemoteConfig({ editTarget: 'remote' });
    this.closeSidebarIfOver();
  }

  /** Open the template manager with the list of saved templates. */
  openTemplateManager(): void {
    this.modalService.openTemplateManager({ mode: 'manage' });
    this.closeSidebarIfOver();
  }

  /** The "What do you want to do?" wizard, the same entry as the main menu's add button. */
  openWizard(): void {
    this.modalService.openWizard(this.navigation.wizardContext());
    this.closeSidebarIfOver();
  }

  /** Open the quick-run editor in "create" mode. */
  newQuickRun(): void {
    this.setSubMode('quick_run');
    this.quickRunService.openEditor();
    this.closeSidebarIfOver();
  }

  /** Switch to the Workflow Builder tab and create a fresh workflow. */
  newWorkflow(): void {
    this.setSubMode('builder');
    void this.workflowStorage.createAndOpenWorkflow();
    this.closeSidebarIfOver();
  }

  onQuickRunSelected(): void {
    this.setSubMode('quick_run');
  }

  onWorkflowSelected(): void {
    this.setSubMode('builder');
  }

  onItemSelected(): void {
    this.closeSidebarIfOver();
  }
}
