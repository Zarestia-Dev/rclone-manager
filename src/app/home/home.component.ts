import { RemoteDiskUsageService } from 'src/app/services/remote/remote-disk-usage.service';
import {
  Component,
  afterNextRender,
  inject,
  signal,
  computed,
  DestroyRef,
  linkedSignal,
  ChangeDetectionStrategy,
  ElementRef,
  effect,
  untracked,
  viewChild,
} from '@angular/core';
import { MatDrawerMode, MatSidenavModule } from '@angular/material/sidenav';
import { MatCardModule } from '@angular/material/card';
import { MatChipsModule } from '@angular/material/chips';
import { MatIconModule } from '@angular/material/icon';
import { MatButtonModule } from '@angular/material/button';
import { MatToolbarModule } from '@angular/material/toolbar';
import { NoRemotesComponent } from '../shared/components/no-remotes/no-remotes.component';
import { RemoteMenuComponent } from '../shared/components/remote-menu/remote-menu.component';
import { TiaCornerComponent } from '../features/components/tia-corner/tia-corner.component';
import { TranslatePipe } from '@ngx-translate/core';

import {
  OperationTab,
  PrimaryActionType,
  JobActionType,
  Remote,
  SyncOperationType,
  SYNC_TYPES,
} from '@app/types';

import { RemoteFacadeService } from '../services/facade/remote-facade.service';
import { SidebarComponent } from '../layout/sidebar/sidebar.component';
import { GeneralDetailComponent } from '../features/components/dashboard/general-detail/general-detail.component';
import { GeneralOverviewComponent } from '../features/components/dashboard/general-overview/general-overview.component';
import { AppDetailComponent } from '../features/components/dashboard/app-detail/app-detail.component';
import { AppOverviewComponent } from '../features/components/dashboard/app-overview/app-overview.component';
import { UiStateService } from 'src/app/services/ui/state/ui-state.service';
import { ModalService } from 'src/app/services/ui/modal.service';
import { AppSettingsService } from 'src/app/services/settings/app-settings.service';
import { LocalStorageService } from 'src/app/services/ui/state/local-storage.service';
import { syncResponsiveSidebar } from 'src/app/shared/utils';
import { KeyboardHintDirective } from 'src/app/shared/directives/keyboard-hint.directive';

@Component({
  selector: 'app-home',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    MatSidenavModule,
    MatChipsModule,
    MatCardModule,
    MatIconModule,
    MatButtonModule,
    KeyboardHintDirective,
    MatToolbarModule,
    SidebarComponent,
    GeneralDetailComponent,
    GeneralOverviewComponent,
    AppDetailComponent,
    AppOverviewComponent,
    NoRemotesComponent,
    RemoteMenuComponent,
    TiaCornerComponent,
    TranslatePipe,
  ],
  templateUrl: './home.component.html',
})
export class HomeComponent {
  private readonly capacity = inject(RemoteDiskUsageService);
  private readonly modalService = inject(ModalService);
  private readonly uiStateService = inject(UiStateService);
  private readonly remoteFacadeService = inject(RemoteFacadeService);
  private readonly destroyRef = inject(DestroyRef);
  readonly mascotShown = inject(AppSettingsService).isMascotShown;

  readonly currentTab = this.uiStateService.currentTab;
  readonly remotes = this.remoteFacadeService.orderedRemotes;
  readonly jobs = this.remoteFacadeService.jobs;
  readonly runningServes = this.remoteFacadeService.runningServes;

  readonly selectedRemote = this.remoteFacadeService.selectedRemote;
  private readonly selectedRemoteName = computed(() => this.selectedRemote()?.name);
  private readonly mainContent = viewChild<ElementRef<HTMLElement>>('mainContent');

  readonly selectedRemoteSettings = computed(() => {
    const remote = this.selectedRemote();
    return remote ? this.remoteFacadeService.getRemoteSettings(remote.name) : {};
  });

  readonly mainOperationType = computed<OperationTab>(() => {
    const tab = this.currentTab();
    return tab === 'general' ? 'mount' : tab;
  });

  private readonly localStorage = inject(LocalStorageService);
  readonly isSidebarOpen = signal(this.localStorage.get('ui.sidebarOpen', false));
  readonly sidebarMode = signal<MatDrawerMode>('side');
  readonly isSidebarOver = computed(() => this.sidebarMode() === 'over');
  readonly selectedSyncOperation = linkedSignal<SyncOperationType>(() => {
    const remote = this.selectedRemote();
    if (!remote) return 'sync';
    const val = this.localStorage.getScoped<SyncOperationType>(
      `remote.${remote.name}`,
      'selectedSyncOperation',
      'sync'
    );
    return SYNC_TYPES.includes(val) ? val : 'sync';
  });

  readonly isLoading = this.remoteFacadeService.loading;

  constructor() {
    // The overview and a remote share one scroll area: a remote opened from a panel far down the
    // overview must not open scrolled by as much.
    effect(() => {
      this.selectedRemoteName();
      untracked(() => {
        const area = this.mainContent()?.nativeElement;
        if (area) area.scrollTop = 0;
      });
    });

    afterNextRender(() => {
      syncResponsiveSidebar(768, this.sidebarMode, undefined, this.destroyRef);
    });

    this.uiStateService.registerMobileSidebar({
      view: 'main_menu',
      isOver: this.isSidebarOver,
      isOpen: this.isSidebarOpen,
      close: () => this.setSidebarOpen(false),
    });

    this.destroyRef.onDestroy(() => {
      this.uiStateService.unregisterMobileSidebar('main_menu');
    });
  }

  // --- Layout ---

  setSidebarOpen(open: boolean): void {
    this.isSidebarOpen.set(open);
    this.localStorage.set('ui.sidebarOpen', open);
  }

  // --- Remote Selection ---

  selectRemote(remote: Remote): void {
    this.uiStateService.setSelectedRemote(remote);
  }

  // --- Sync Operation ---

  onSyncOperationChange(operation: SyncOperationType): void {
    this.selectedSyncOperation.set(operation);
    const remote = this.selectedRemote();
    if (remote?.name) {
      this.localStorage.setScoped(`remote.${remote.name}`, 'selectedSyncOperation', operation);
    }
  }
  // --- Jobs ---

  async startJob(
    operationType: PrimaryActionType,
    remoteName: string,
    profileName: string
  ): Promise<void> {
    try {
      await this.remoteFacadeService.startJob(remoteName, operationType, profileName, 'dashboard');
    } catch (error) {
      console.error('Start job failed:', error);
    }
  }

  async stopJob(
    type: JobActionType,
    remoteName: string,
    serveId: string | undefined,
    profileName: string | undefined
  ): Promise<void> {
    try {
      await this.remoteFacadeService.stopJob(remoteName, type, serveId, profileName);
    } catch (error) {
      console.error('Stop job failed:', error);
    }
  }

  async deleteJob(jobId: number): Promise<void> {
    try {
      await this.remoteFacadeService.deleteJob(jobId);
    } catch (error) {
      console.error('Delete job failed:', error);
    }
  }

  // --- Remote Operations ---

  async openRemoteInFiles(
    remoteName: string,
    pathOrOperation?: string | PrimaryActionType,
    profileName?: string,
    operationType?: PrimaryActionType
  ): Promise<void> {
    try {
      await this.remoteFacadeService.openRemoteInFiles(
        remoteName,
        pathOrOperation,
        profileName,
        operationType
      );
    } catch (error) {
      console.error('Open remote failed:', error);
    }
  }

  async handleRetryDiskUsage(remoteName: string): Promise<void> {
    await this.capacity.load(remoteName, { force: true });
  }

  // --- Modals ---

  openRemoteConfigModal(
    editTarget?: string,
    initialSection?: string,
    targetProfile?: string,
    remoteType?: string,
    autoAddProfile?: boolean
  ): void {
    // Note: Config changes emit REMOTE_CACHE_CHANGED / REMOTE_SETTINGS_CHANGED,
    // which automatically updates RemoteFacadeService reactively.
    this.modalService.openRemoteConfig({
      remoteName: this.selectedRemote()?.name,
      remoteType,
      editTarget,
      initialSection,
      targetProfile,
      autoAddProfile,
    });
  }

  openBackendModal(): void {
    this.modalService.openBackend();
  }
}
