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
import { firstValueFrom } from 'rxjs';
import { MatDrawerMode, MatSidenavModule } from '@angular/material/sidenav';
import { MatCardModule } from '@angular/material/card';
import { MatDividerModule } from '@angular/material/divider';
import { MatChipsModule } from '@angular/material/chips';
import { MatIconModule } from '@angular/material/icon';
import { MatButtonModule } from '@angular/material/button';
import { MatToolbarModule } from '@angular/material/toolbar';
import { MatCheckboxModule } from '@angular/material/checkbox';
import { CdkMenuModule } from '@angular/cdk/menu';
import { MascotComponent } from '../shared/components/mascot/mascot.component';
import { TranslatePipe } from '@ngx-translate/core';

import {
  OperationTab,
  PrimaryActionType,
  JobActionType,
  Remote,
  RemoteSettings,
  SyncOperationType,
  SYNC_TYPES,
  isEnvironmentRemote,
} from '@app/types';

import { RemoteFacadeService } from '../services/facade/remote-facade.service';
import { SidebarComponent } from '../layout/sidebar/sidebar.component';
import { GeneralDetailComponent } from '../features/components/dashboard/general-detail/general-detail.component';
import { GeneralOverviewComponent } from '../features/components/dashboard/general-overview/general-overview.component';
import { AppDetailComponent } from '../features/components/dashboard/app-detail/app-detail.component';
import { AppOverviewComponent } from '../features/components/dashboard/app-overview/app-overview.component';
import { NotificationService } from 'src/app/services/ui/notification.service';
import { UiStateService } from 'src/app/services/ui/state/ui-state.service';
import { ModalService } from 'src/app/services/ui/modal.service';
import { AppSettingsService } from 'src/app/services/settings/app-settings.service';
import { BackendService } from 'src/app/services/infrastructure/system/backend.service';
import { RcloneStatusService } from 'src/app/services/infrastructure/maintenance/rclone-status.service';
import { LocalStorageService } from 'src/app/services/ui/state/local-storage.service';
import { syncResponsiveSidebar } from 'src/app/shared/utils';
import { quoteToken } from '../shared/utils/rc/rc-console.util';
import { KeyboardHintDirective } from 'src/app/shared/directives/keyboard-hint.directive';

@Component({
  selector: 'app-home',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    MatSidenavModule,
    MatDividerModule,
    MatChipsModule,
    MatCardModule,
    MatCheckboxModule,
    MatIconModule,
    MatButtonModule,
    KeyboardHintDirective,
    MatToolbarModule,
    CdkMenuModule,
    SidebarComponent,
    GeneralDetailComponent,
    GeneralOverviewComponent,
    AppDetailComponent,
    AppOverviewComponent,
    MascotComponent,
    TranslatePipe,
  ],
  templateUrl: './home.component.html',
  styleUrls: ['./home.component.scss'],
})
export class HomeComponent {
  private readonly capacity = inject(RemoteDiskUsageService);
  private readonly modalService = inject(ModalService);
  private readonly uiStateService = inject(UiStateService);
  private readonly notificationService = inject(NotificationService);
  private readonly remoteFacadeService = inject(RemoteFacadeService);
  private readonly backendService = inject(BackendService);
  private readonly rcloneStatusService = inject(RcloneStatusService);
  private readonly destroyRef = inject(DestroyRef);
  private readonly appSettings = inject(AppSettingsService);

  readonly activeBackend = this.backendService.activeBackend;
  readonly isTrayAvailable = this.uiStateService.isTrayAvailable;
  readonly showMascot = computed(
    () => this.appSettings.options()?.['wizard.show_mascot']?.value === true
  );
  readonly currentTab = this.uiStateService.currentTab;
  readonly remotes = this.remoteFacadeService.orderedRemotes;
  readonly jobs = this.remoteFacadeService.jobs;
  readonly runningServes = this.remoteFacadeService.runningServes;

  readonly backendStatusClass = computed(() =>
    this.rcloneStatusService.rcloneStatus() === 'active' ? 'connected' : 'disconnected'
  );

  /** The dot's meaning in words, for screen readers. */
  readonly backendStatusLabel = computed(() =>
    this.backendStatusClass() === 'connected'
      ? 'modals.backend.status.connected'
      : 'modals.backend.status.engineOffline'
  );

  readonly selectedRemote = this.remoteFacadeService.selectedRemote;
  protected readonly isEnvironmentRemote = isEnvironmentRemote;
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

  async deleteRemote(remoteName: string): Promise<void> {
    if (!remoteName) return;

    const dialogRef = this.modalService.openDeleteRemote<boolean>(remoteName);
    const confirmed = await firstValueFrom(dialogRef.afterClosed());
    if (!confirmed) return;

    try {
      await this.remoteFacadeService.deleteRemote(remoteName);
      if (this.selectedRemote()?.name === remoteName) {
        this.uiStateService.resetSelectedRemote();
      }
    } catch (error) {
      console.error('Delete remote failed:', error);
      this.notificationService.showError(error);
    }
  }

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

  openRemoteAbout(remote: Remote): void {
    this.modalService.openRemoteAbout(remote);
  }

  openRcConsole(remoteName: string): void {
    this.modalService.openRcConsole(`operations/fsinfo fs=${quoteToken(`${remoteName}:`)}`);
  }

  hasCleanUpFeature(remote: Remote): boolean {
    return this.remoteFacadeService.canEmptyTrash(remote);
  }

  async emptyTrash(remote: Remote): Promise<void> {
    await this.remoteFacadeService.emptyTrash(remote, 'dashboard');
  }

  // --- Settings ---

  getRemoteSettingValue(
    remoteName: string,
    key: keyof RemoteSettings
  ): RemoteSettings[keyof RemoteSettings] {
    return this.remoteFacadeService.getRemoteSettings(remoteName)?.[key];
  }

  async saveRemoteSettings(remoteName: string, settings: Partial<RemoteSettings>): Promise<void> {
    await this.remoteFacadeService.updateRemoteSettings(remoteName, settings);
  }

  async resetRemoteSettings(remoteName: string): Promise<void> {
    await this.remoteFacadeService.resetSettings(remoteName);
  }

  // --- Modals ---

  openQuickAddRemoteModal(): void {
    // Note: Remote creation emits REMOTE_CACHE_CHANGED, automatically updating
    // RemoteFacadeService.orderedRemotes without requiring manual refreshAll().
    this.modalService.openQuickAddRemote();
  }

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

  openLogsModal(remoteName: string): void {
    this.modalService.openLogs(remoteName);
  }

  async cloneRemote(remoteName: string): Promise<void> {
    const remote = this.remoteFacadeService.getRemote(remoteName);
    if (!remote) return;
    // Note: Cloned remote creation emits REMOTE_CACHE_CHANGED which updates RemoteFacadeService.
    this.modalService.openRemoteConfig({
      cloneFrom: remoteName,
      remoteType: remote.type,
    });
  }

  openExportModal(remoteName: string): void {
    this.modalService.openExport({ remoteName, defaultExportType: 'SpecificRemote' });
  }

  openBackendModal(): void {
    this.modalService.openBackend();
  }
}
