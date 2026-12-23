import { RemoteDiskUsageService } from 'src/app/services/remote/remote-disk-usage.service';
import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { MatDividerModule } from '@angular/material/divider';
import { MatCheckboxModule } from '@angular/material/checkbox';
import { CdkMenuModule } from '@angular/cdk/menu';
import { TranslatePipe } from '@ngx-translate/core';

import {
  OpenInFilesEvent,
  QuickRun,
  isShownOnTray,
  Remote,
  StartJobEvent,
  StopJobEvent,
  ExportType,
} from '@app/types';
import { QuickRunService } from 'src/app/services/flow/quick-run.service';
import { RemoteFacadeService } from 'src/app/services/facade/remote-facade.service';
import { AppSettingsService } from 'src/app/services/settings/app-settings.service';
import { UiStateService } from 'src/app/services/ui/state/ui-state.service';
import { ModalService } from 'src/app/services/ui/modal.service';
import { NotificationService } from 'src/app/services/ui/notification.service';
import { AppDetailComponent } from 'src/app/features/components/dashboard/app-detail/app-detail.component';
import { GeneralDetailComponent } from 'src/app/features/components/dashboard/general-detail/general-detail.component';
import { TiaCornerComponent } from 'src/app/features/components/tia-corner/tia-corner.component';
import { NoRemotesComponent } from 'src/app/shared/components/no-remotes/no-remotes.component';
import { QuickRunOverviewComponent } from '../quick-run-overview/quick-run-overview.component';

/**
 * Main detail / editor panel view for the Quick Run feature in Flow.
 */
@Component({
  selector: 'app-quick-run-workspace',
  imports: [
    MatIconModule,
    MatButtonModule,
    MatDividerModule,
    MatCheckboxModule,
    CdkMenuModule,
    TranslatePipe,
    AppDetailComponent,
    GeneralDetailComponent,
    QuickRunOverviewComponent,
    NoRemotesComponent,
    TiaCornerComponent,
  ],
  templateUrl: './quick-run-workspace.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class QuickRunWorkspaceComponent {
  private readonly quickRunService = inject(QuickRunService);
  private readonly remoteFacade = inject(RemoteFacadeService);
  private readonly uiStateService = inject(UiStateService);
  private readonly capacity = inject(RemoteDiskUsageService);
  private readonly modalService = inject(ModalService);
  private readonly notificationService = inject(NotificationService);

  readonly quickRuns = this.quickRunService.quickRuns;
  readonly selected = this.quickRunService.selected;
  readonly selectedRemote = this.remoteFacade.selectedRemote;
  readonly mascotShown = inject(AppSettingsService).isMascotShown;
  readonly isTrayAvailable = this.uiStateService.isTrayAvailable;
  /** Quick Runs whose remote is gone still show in the overview. */
  readonly hasNoRemotes = computed(
    () =>
      !this.remoteFacade.loading() &&
      !this.remoteFacade.orderedRemotes().length &&
      !this.quickRuns().length
  );

  isShowOnTray(qr: QuickRun): boolean {
    return isShownOnTray(qr.config);
  }

  async toggleShowOnTray(qr: QuickRun, checked: boolean): Promise<void> {
    await this.quickRunService.save({
      ...qr,
      config: { ...qr.config, app: { ...qr.config.app, showOnTray: checked } },
    });
  }

  editQuickRun(id: string): void {
    const qr = this.quickRuns().find(q => q.id === id);
    if (qr) this.quickRunService.openEditor(qr);
  }

  openLogsModal(remoteName: string): void {
    this.modalService.openLogs(remoteName);
  }

  openBackendModal(): void {
    this.modalService.openBackend();
  }

  openRemoteDetail(remoteName: string): void {
    const remote = this.remoteFacade.getRemote(remoteName);
    if (remote) {
      this.quickRunService.select(null);
      this.uiStateService.setSelectedRemote(remote);
    }
  }

  onSelectQuickRun(qr: QuickRun): void {
    this.uiStateService.resetSelectedRemote();
    this.quickRunService.select(qr.id);
  }

  startQuickRun(id: string): void {
    void this.quickRunService.start(id);
  }

  stopQuickRun(id: string): void {
    void this.quickRunService.stop(id);
  }

  duplicateQuickRun(id: string): void {
    this.quickRunService.duplicate(id);
  }

  removeQuickRun(id: string): void {
    void this.quickRunService.remove(id);
  }

  async openInFiles(event: OpenInFilesEvent): Promise<void> {
    try {
      await this.remoteFacade.openRemoteInFiles(
        event.remoteName,
        event.path,
        event.profileName,
        event.operationType
      );
    } catch (error) {
      console.error('Failed to open path in files:', error);
    }
  }

  onStartRemoteJob(event: StartJobEvent): void {
    void this.remoteFacade.startJob(event.remoteName, event.type, event.profileName, 'dashboard');
  }

  onStopRemoteJob(event: StopJobEvent): void {
    void this.remoteFacade.stopJob(event.remoteName, event.type, event.serveId, event.profileName);
  }

  onDeleteRemoteJob(jobId: number): void {
    void this.remoteFacade.deleteJob(jobId);
  }

  onRetryDiskUsage(): void {
    const remote = this.selectedRemote();
    if (remote) {
      void this.capacity.load(remote.name, { force: true });
    }
  }

  onOpenRemoteConfig(editTarget?: string): void {
    const remote = this.selectedRemote();
    this.modalService.openRemoteConfig({
      remoteName: remote?.name,
      editTarget,
    });
  }

  // ── Remote action helpers ──────────────────────────────────────────────────
  getTargetRemote(remoteName: string): Remote | undefined {
    return this.remoteFacade.getRemote(remoteName);
  }

  openRemoteAbout(remote: Remote): void {
    this.modalService.openRemoteAbout(remote);
  }

  canEmptyTrash(remote: Remote): boolean {
    return this.remoteFacade.canEmptyTrash(remote);
  }

  canSignInAgain(remote: Remote): boolean {
    return this.remoteFacade.canSignInAgain(remote);
  }

  async signInAgain(remoteName: string): Promise<void> {
    await this.remoteFacade.signInAgain(remoteName);
    this.onRetryDiskUsage();
  }

  async emptyTrash(remote: Remote): Promise<void> {
    await this.remoteFacade.emptyTrash(remote);
  }

  async cloneRemote(remoteName: string): Promise<void> {
    if (!remoteName) return;
    const remote = this.remoteFacade.getRemote(remoteName);
    if (!remote) return;
    this.modalService.openRemoteConfig({
      cloneFrom: remoteName,
      remoteType: remote.type,
    });
  }

  openExportModal(remoteName: string): void {
    this.modalService.openExport({ remoteName, defaultExportType: ExportType.SpecificRemote });
  }

  async resetRemoteSettings(remoteName: string): Promise<void> {
    await this.remoteFacade.resetSettings(remoteName);
  }

  async deleteRemote(remoteName: string): Promise<void> {
    if (!remoteName) return;
    const dialogRef = this.modalService.openDeleteRemote<boolean>(remoteName);
    const confirmed = await firstValueFrom(dialogRef.afterClosed());
    if (!confirmed) return;
    try {
      await this.remoteFacade.deleteRemote(remoteName);
      if (this.selectedRemote()?.name === remoteName) {
        this.uiStateService.resetSelectedRemote();
      }
    } catch (error) {
      console.error('Delete remote failed:', error);
      this.notificationService.showError(error);
    }
  }
}
