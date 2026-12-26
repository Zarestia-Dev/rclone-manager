import { NautilusService } from './nautilus.service';
import { FlowOverlayService } from './flow-overlay.service';
import { MainUiOverlayService } from './main-ui-overlay.service';
import { Injectable, computed, effect, inject, signal, untracked } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { fromEvent } from 'rxjs';
import { WorkflowStateService } from '../flow/workflow-state.service';
import { WorkflowStorageService } from '../flow/workflow-storage.service';
import { MainView } from '@app/types';
import { UiStateService } from './state/ui-state.service';
import { QuickRunService } from '../flow/quick-run.service';
import { RemoteFacadeService } from '../facade/remote-facade.service';
import type { WizardModalOptions } from './modal.service';
import { MainNavigation, NavigationHistoryService } from './navigation-history.service';

/** Connects domain stores to history without making them depend on one another. */
@Injectable({ providedIn: 'root' })
export class AppNavigationService {
  private readonly history = inject(NavigationHistoryService);
  private readonly ui = inject(UiStateService);
  private readonly quickRuns = inject(QuickRunService);
  private readonly remotes = inject(RemoteFacadeService);
  private readonly workflowState = inject(WorkflowStateService);
  private readonly workflowStorage = inject(WorkflowStorageService);
  private readonly pendingWorkflow = signal<string | null>(null);
  private readonly nautilus = inject(NautilusService);
  private readonly flowOverlay = inject(FlowOverlayService);
  private readonly mainOverlay = inject(MainUiOverlayService);
  private readonly started = signal(false);
  /** Whether the base view and the history are set up, so a workspace can be opened on them. */
  readonly ready = this.started.asReadonly();
  /** The remote the user is looking at: its page, the one of a Quick Run, or the one open in the file browser. */
  readonly remoteHere = computed(() => {
    switch (this.ui.activeWorkspace()) {
      case 'nautilus':
        return this.nautilus.shownRemote();
      case 'main_menu':
        return this.ui.selectedRemoteName();
      case 'flow':
        return this.ui.flowSubMode() === 'quick_run'
          ? (this.quickRuns.selected()?.remoteName ?? this.ui.selectedRemoteName())
          : null;
    }
  });
  /** The folder that is open in the file browser, while the user is there. */
  readonly folderHere = computed(() =>
    this.ui.activeWorkspace() === 'nautilus' ? this.nautilus.shownFolder() : null
  );
  /** What the wizard can tell from the place it is opened from. */
  readonly wizardContext = computed<WizardModalOptions>(() => {
    const builder = this.ui.activeWorkspace() === 'flow' && this.ui.flowSubMode() !== 'quick_run';
    return {
      remoteName: this.remoteHere() ?? undefined,
      workflow: builder ? (this.workflowState.currentWorkflow() ? 'open' : 'new') : undefined,
    };
  });
  private readonly restoringWorkspace = signal(false);
  private workspaceRequest = 0;
  private restoreRequest = 0;
  private standaloneView: MainView | null = null;
  private readonly pendingRemote = signal<string | null>(null);

  constructor() {
    this.history.restored$.pipe(takeUntilDestroyed()).subscribe(({ main }) => {
      this.ui.setTab(main.tab);
      this.ui.setFlowSubMode(main.flowMode);
      const remote = this.remotes.getRemote(main.remote);
      this.pendingRemote.set(main.remote && !remote ? main.remote : null);
      this.ui.setSelectedRemote(remote ?? null);
      this.quickRuns.select(main.quickRun);
      this.pendingWorkflow.set(main.workflow);
      if (this.workflowState.currentWorkflow()?.id !== main.workflow)
        this.workflowState.currentWorkflow.set(null);
      // A workspace that is shown already keeps what is behind it.
      if (main.view !== this.ui.activeWorkspace() || this.restoringWorkspace())
        void this.restoreWorkspace(main.view);
    });

    // Sent by MainActivity. Left alone, it puts the app in the background.
    fromEvent(window, 'android-back')
      .pipe(takeUntilDestroyed())
      .subscribe(event => {
        if (this.stepOut()) event.preventDefault();
      });

    effect(() => {
      const name = this.pendingRemote();
      if (!name) return;
      if (this.ui.selectedRemoteName()) {
        this.pendingRemote.set(null);
        return;
      }
      const remote = this.remotes.getRemote(name);
      if (remote) {
        untracked(() => {
          this.ui.setSelectedRemote(remote);
          this.pendingRemote.set(null);
        });
      }
    });

    effect(() => {
      const id = this.pendingWorkflow();
      if (!id) return;
      if (this.workflowState.currentWorkflow()) {
        this.pendingWorkflow.set(null);
        return;
      }
      const workflow = this.workflowStorage.workflows().find(workflow => workflow.id === id);
      if (workflow) {
        untracked(() => {
          if (this.workflowState.currentWorkflow()?.id !== id)
            this.workflowState.loadWorkflow(workflow);
          this.pendingWorkflow.set(null);
        });
      }
    });

    effect(() => {
      if (!this.started() || this.restoringWorkspace()) return;
      const main = this.snapshot();
      untracked(() => this.history.updateMain(main));
    });
  }

  private async restoreWorkspace(view: MainView): Promise<void> {
    const request = ++this.restoreRequest;
    this.restoringWorkspace.set(true);
    try {
      const opening = this.openWorkspace(view);
      // The base view needs no loading, so restoring it finishes in the same turn.
      if (view !== this.baseView()) await opening;
    } catch (error) {
      if (request === this.restoreRequest) {
        this.closeOverlays();
        this.ui.setMainView(view);
        console.error('Failed to restore workspace overlay:', error);
      }
    } finally {
      if (request === this.restoreRequest) this.restoringWorkspace.set(false);
    }
  }

  /**
   * The workspace that fills the window: the default view, or the one a standalone window was
   * opened for. Every other workspace is an overlay on top of it.
   */
  private baseView(): MainView {
    return this.standaloneView ?? this.ui.defaultView();
  }

  /**
   * Changes the workspace that fills the window. When it is the one open as an overlay, that overlay
   * goes without a movement: closing it later would only show the same workspace again.
   */
  changeDefaultView(view: MainView): void {
    this.ui.setDefaultView(view);
    if (view === 'nautilus') this.nautilus.closeBrowserOverlay(false);
    else if (view === 'flow') this.flowOverlay.closeOverlay(false);
    else this.mainOverlay.closeOverlay(false);
  }

  private showBaseView(view: MainView): void {
    this.closeOverlays();
    this.ui.setMainView(view);
  }

  private closeOverlays(): void {
    this.nautilus.closeBrowserOverlay();
    this.flowOverlay.closeOverlay();
    this.mainOverlay.closeOverlay();
  }

  /**
   * The one way to show a workspace, for the menu, for history and for every link that leads to
   * one. The base view is shown by closing the overlays; any other workspace opens as an overlay
   * on the base view and the other overlays close. Replacing the base view instead would make the
   * window open on the wrong workspace until it is reloaded. The last request wins: one that
   * was still loading its overlay when a newer one started drops the rest of its work.
   */
  async openWorkspace(target: MainView): Promise<void> {
    const request = ++this.workspaceRequest;
    if (target === this.baseView()) {
      this.showBaseView(target);
      return;
    }
    // Keep the current workspace visible until the target has finished loading.
    if (target === 'nautilus') await this.nautilus.openBrowserOverlay(null, null);
    else if (target === 'flow') await this.flowOverlay.openOverlay();
    else await this.mainOverlay.openOverlay();
    if (request !== this.workspaceRequest) return;
    if (target !== 'nautilus') this.nautilus.closeBrowserOverlay();
    if (target !== 'flow') this.flowOverlay.closeOverlay();
    if (target !== 'main_menu') this.mainOverlay.closeOverlay();
  }

  /**
   * The back button of a phone. It leaves what is on the screen, from the top down: a dialog, the
   * folder, the open remote or Quick Run, then the workspace. Unlike the back button of a browser it
   * does not return to places the user has left before. False when nothing is left to leave.
   */
  stepOut(): boolean {
    if (this.history.closeTopLayer()) return true;
    const view = this.ui.activeWorkspace();
    if (view === 'nautilus' && this.history.canGoBackInView()) this.history.back();
    else if (view === 'main_menu' && this.ui.selectedRemoteName()) this.ui.resetSelectedRemote();
    else if (
      view === 'flow' &&
      this.ui.flowSubMode() === 'quick_run' &&
      this.quickRuns.selectedId()
    )
      this.quickRuns.select(null);
    else if (this.nautilus.isBrowserOverlayOpen()) this.nautilus.closeBrowserOverlay();
    else if (this.flowOverlay.isOpen()) this.flowOverlay.closeOverlay();
    else if (this.mainOverlay.isOpen()) this.mainOverlay.closeOverlay();
    else return false;
    return true;
  }

  initialize(standalone: MainView | null): void {
    this.standaloneView = standalone;
    if (standalone) this.ui.setMainView(standalone);
    this.history.initialize(this.snapshot(), standalone);
    this.started.set(true);
  }

  private snapshot(): MainNavigation {
    return {
      view: this.ui.activeWorkspace(),
      tab: this.ui.currentTab(),
      remote: this.ui.selectedRemoteName() ?? this.pendingRemote(),
      quickRun: this.quickRuns.selectedId(),
      flowMode: this.ui.flowSubMode(),
      workflow: this.pendingWorkflow() ?? this.workflowState.currentWorkflow()?.id ?? null,
    };
  }
}
