import { Component, ChangeDetectionStrategy, inject, computed } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatBadgeModule } from '@angular/material/badge';
import { MatDividerModule } from '@angular/material/divider';
import { MatIconModule } from '@angular/material/icon';
import { CdkMenuModule } from '@angular/cdk/menu';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';

import { ModalService } from 'src/app/services/ui/modal.service';
import { BackupRestoreUiService } from 'src/app/services/settings/backup-restore-ui.service';
import { WindowService } from 'src/app/services/ui/window.service';
import { AppUpdaterService } from 'src/app/services/infrastructure/maintenance/app-updater.service';
import { RcloneUpdateService } from 'src/app/services/infrastructure/maintenance/rclone-update.service';
import { UiStateService } from 'src/app/services/ui/state/ui-state.service';
import { AlertService } from 'src/app/services/alerts/alert.service';
import { AppNavigationService } from 'src/app/services/ui/app-navigation.service';
import { LongPressDirective } from 'src/app/shared/directives/long-press.directive';
import { SlideMenuController } from 'src/app/shared/utils';
import { Theme, MainView } from '@app/types';
import { PersistentMenuItemDirective } from 'src/app/shared/directives/persistent-menu-item.directive';
import { SlidingMenuDirective } from 'src/app/shared/directives/sliding-menu.directive';

@Component({
  selector: 'app-menu',
  standalone: true,
  imports: [
    CdkMenuModule,
    MatDividerModule,
    MatIconModule,
    MatButtonModule,
    MatBadgeModule,
    TranslatePipe,
    LongPressDirective,
    PersistentMenuItemDirective,
    SlidingMenuDirective,
  ],
  templateUrl: './app-menu.component.html',
  styleUrls: ['./app-menu.component.scss', '../../../styles/_slide-menu.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class AppMenuComponent {
  private readonly modalService = inject(ModalService);
  private readonly backupRestoreUiService = inject(BackupRestoreUiService);
  private readonly windowService = inject(WindowService);
  private readonly appUpdaterService = inject(AppUpdaterService);
  private readonly rcloneUpdateService = inject(RcloneUpdateService);
  private readonly translateService = inject(TranslateService);
  private readonly navigation = inject(AppNavigationService);

  readonly uiStateService = inject(UiStateService);
  readonly alertService = inject(AlertService);

  readonly menuCtrl = new SlideMenuController<'main' | 'submenu'>('.app-sliding-container');

  // Signals for update states
  readonly hasUpdates = this.appUpdaterService.hasUpdates;
  readonly rcloneUpdateAvailable = this.rcloneUpdateService.hasUpdates;
  readonly rcloneRestartRequired = this.rcloneUpdateService.readyToRestart;
  readonly readyToRestart = this.appUpdaterService.readyToRestart;

  readonly currentTheme = this.windowService.theme;

  readonly updateTooltip = computed(() => {
    const appRestart = this.readyToRestart();
    const rcloneRestart = this.rcloneRestartRequired();
    const appUpdate = this.hasUpdates();
    const rcloneUpdate = this.rcloneUpdateAvailable();

    if (appRestart || rcloneRestart) {
      return this.translateService.instant('titlebar.updates.restart');
    } else if (appUpdate && rcloneUpdate) {
      return this.translateService.instant('titlebar.updates.all');
    } else if (appUpdate) {
      return this.translateService.instant('titlebar.updates.app');
    } else if (rcloneUpdate) {
      return this.translateService.instant('titlebar.updates.rclone');
    }
    return '';
  });

  readonly themes: { id: Theme; label: string; class: string }[] = [
    { id: 'system', label: 'titlebar.menu.system', class: 'system' },
    { id: 'light', label: 'titlebar.menu.light', class: 'light' },
    { id: 'dark', label: 'titlebar.menu.dark', class: 'dark' },
  ];

  readonly aboutMenuBadge = computed(() => {
    const appRestart = this.readyToRestart();
    const rcloneRestart = this.rcloneRestartRequired();
    const appUpdate = this.hasUpdates();
    const rcloneUpdate = this.rcloneUpdateAvailable();

    if (appRestart || rcloneRestart) return '!';
    if (appUpdate && rcloneUpdate) return '2';
    if (appUpdate || rcloneUpdate) return '!';
    return '';
  });

  async setTheme(theme: Theme, event?: MouseEvent): Promise<void> {
    if (event) {
      event.preventDefault();
      event.stopPropagation();
    }
    await this.windowService.setTheme(theme);
  }

  readonly activeWorkspace = this.uiStateService.activeWorkspace;

  openWorkspace(target: MainView): Promise<void> {
    return this.navigation.openWorkspace(target);
  }

  openTia(): void {
    this.modalService.openTia();
  }

  openPreferencesModal(): void {
    this.modalService.openPreferences();
  }

  openRcloneFlagsModal(): void {
    this.modalService.openRcloneFlags();
  }

  openRcConsoleModal(): void {
    this.modalService.openRcConsole();
  }

  openTemplateManagerModal(): void {
    this.modalService.openTemplateManager({ mode: 'manage' });
  }

  openVaultModal(): void {
    this.modalService.openVault();
  }

  openKeyboardShortcutsModal(): void {
    this.modalService.openKeyboardShortcuts();
  }

  openExportModal(): void {
    this.modalService.openExport();
  }

  restoreSettings(): void {
    this.backupRestoreUiService.launchRestoreFlow();
  }

  private longPressTriggered = false;

  onAboutLongPress(): void {
    this.longPressTriggered = true;
    this.openPowerMenuModal();
    setTimeout(() => {
      this.longPressTriggered = false;
    }, 400);
  }

  onAboutClicked(): void {
    if (this.longPressTriggered) {
      return;
    }
    this.openAboutModal();
  }

  openAboutModal(): void {
    this.modalService.openAbout();
  }

  openPowerMenuModal(): void {
    this.modalService.openPowerMenu();
  }

  openAlertsModal(): void {
    this.modalService.openAlerts();
  }
}
