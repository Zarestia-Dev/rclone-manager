import { inject, Injectable } from '@angular/core';
import { TranslateService } from '@ngx-translate/core';
import { MountManagementService } from '../operations/mount-management.service';
import { ServeManagementService } from '../operations/serve-management.service';
import { BackupRestoreUiService } from '../settings/backup-restore-ui.service';
import { AppNavigationService } from './app-navigation.service';
import { FlowOverlayService } from './flow-overlay.service';
import { ModalService } from './modal.service';
import { NautilusService } from './nautilus.service';
import { NotificationService } from './notification.service';
import { UiStateService } from './state/ui-state.service';
import { WindowService } from './window.service';

/** What the app-wide commands do, by the action id of their shortcut (see MAIN_SHORTCUTS). */
@Injectable({ providedIn: 'root' })
export class AppCommandsService {
  private readonly translate = inject(TranslateService);
  private readonly modalService = inject(ModalService);
  private readonly notificationService = inject(NotificationService);
  private readonly windowService = inject(WindowService);
  private readonly mountManagementService = inject(MountManagementService);
  private readonly serveManagementService = inject(ServeManagementService);
  private readonly nautilusService = inject(NautilusService);
  private readonly backupRestoreUiService = inject(BackupRestoreUiService);
  private readonly flowOverlayService = inject(FlowOverlayService);
  private readonly navigation = inject(AppNavigationService);
  private readonly uiStateService = inject(UiStateService);

  private readonly actionMap: Record<string, () => void | Promise<void>> = {
    'app.quit': () => this.quitApplication(),
    'app.toggleFileBrowser': () => this.toggleFileBrowser(),
    'app.showShortcuts': () => this.showKeyboardShortcuts(),
    'app.forceRefreshMountedRemotes': () => this.forceRefreshMountedRemotes(),
    'app.forceRefreshServes': () => this.forceRefreshServes(),
    'app.createNewRemote': () => {
      this.modalService.openRemoteConfig();
    },
    'app.loadConfiguration': () => this.loadConfiguration(),
    'app.exportConfiguration': () => this.exportConfiguration(),
    'app.openPreferences': () => this.openPreferences(),
    'app.openFlags': () => this.openRcloneFlags(),
    'app.openRcConsole': () => this.openRcConsole(),
    'app.openTemplateManager': () => this.openTemplateManager(),
    'app.openVault': () => this.openVault(),
    'app.openAlerts': () => this.openAlerts(),
    'app.openConfigEditor': () => {
      this.modalService.openConfigEditor();
    },
    'app.toggleFlowOverlay': () => this.toggleFlowOverlay(),
    'app.openTia': () => this.modalService.openTia(),
  };

  /** Runs a command; false when no command has this id. */
  run(actionId: string): boolean {
    const action = this.actionMap[actionId];
    if (!action) return false;
    void action();
    return true;
  }

  private async quitApplication(): Promise<void> {
    try {
      await this.windowService.quitApplication();
    } catch (error) {
      this.notificationService.showError(this.translate.instant('shortcuts.quitError', { error }));
    }
  }

  private toggleFileBrowser(): void {
    this.nautilusService.toggleNautilusOverlay();
  }

  private async forceRefreshMountedRemotes(): Promise<void> {
    try {
      await this.mountManagementService.forceCheckMountedRemotes();
      this.notificationService.showSuccess(
        this.translate.instant('shortcuts.mountsRefreshSuccess')
      );
    } catch (error) {
      this.notificationService.showError(
        this.translate.instant('shortcuts.mountsRefreshError', { error })
      );
    }
  }

  private async forceRefreshServes(): Promise<void> {
    try {
      await this.serveManagementService.forceCheckServes();
      this.notificationService.showSuccess(
        this.translate.instant('shortcuts.servesRefreshSuccess')
      );
    } catch (error) {
      this.notificationService.showError(
        this.translate.instant('shortcuts.servesRefreshError', { error })
      );
    }
  }

  private showKeyboardShortcuts(): void {
    if (this.flowOverlayService.isOpen()) {
      this.modalService.openKeyboardShortcuts({ context: 'flow' });
    } else if (this.nautilusService.isBrowserOverlayOpen()) {
      this.modalService.openKeyboardShortcuts({ context: 'nautilus' });
    } else {
      this.modalService.openKeyboardShortcuts({ context: 'main' });
    }
  }

  private loadConfiguration(): void {
    this.backupRestoreUiService.launchRestoreFlow();
  }

  private exportConfiguration(): void {
    this.modalService.openExport();
  }

  private openPreferences(): void {
    this.modalService.openPreferences();
  }

  private openRcloneFlags(): void {
    this.modalService.openRcloneFlags();
  }

  private openRcConsole(): void {
    this.modalService.openRcConsole();
  }

  private openTemplateManager(): void {
    this.modalService.openTemplateManager({ mode: 'manage' });
  }

  private openVault(): void {
    this.modalService.openVault();
  }

  private openAlerts(): void {
    this.modalService.openAlerts();
  }

  private toggleFlowOverlay(): void {
    if (this.flowOverlayService.isOpen()) this.flowOverlayService.closeOverlay();
    // A window that is Flow itself has no overlay to open or close.
    else if (this.uiStateService.activeWorkspace() !== 'flow')
      void this.navigation.openWorkspace('flow');
  }
}
