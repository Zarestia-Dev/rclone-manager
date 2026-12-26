import { CdkMenuModule } from '@angular/cdk/menu';
import { ChangeDetectionStrategy, Component, computed, inject, input } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatDividerModule } from '@angular/material/divider';
import { MatIconModule } from '@angular/material/icon';
import { TranslatePipe } from '@ngx-translate/core';
import { firstValueFrom } from 'rxjs';

import { ExportType, isEnvironmentRemote, Remote } from '@app/types';
import { RemoteFacadeService } from 'src/app/services/facade/remote-facade.service';
import { RemoteDiskUsageService } from 'src/app/services/remote/remote-disk-usage.service';
import { ModalService } from 'src/app/services/ui/modal.service';
import { NotificationService } from 'src/app/services/ui/notification.service';
import { UiStateService } from 'src/app/services/ui/state/ui-state.service';
import { KeyboardHintDirective } from 'src/app/shared/directives/keyboard-hint.directive';
import { quoteToken } from 'src/app/shared/utils/rc/rc-console.util';

/** The ⋮ button of an open remote and its menu, the same in the main view and in Quick Run. */
@Component({
  selector: 'app-remote-menu',
  imports: [
    CdkMenuModule,
    MatButtonModule,
    MatDividerModule,
    MatIconModule,
    TranslatePipe,
    KeyboardHintDirective,
  ],
  templateUrl: './remote-menu.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class RemoteMenuComponent {
  readonly remote = input.required<Remote>();

  private readonly facade = inject(RemoteFacadeService);
  private readonly modal = inject(ModalService);
  private readonly uiState = inject(UiStateService);
  private readonly capacity = inject(RemoteDiskUsageService);
  private readonly notifications = inject(NotificationService);

  readonly isTrayAvailable = this.uiState.isTrayAvailable;
  readonly shownOnTray = computed(
    () => !!this.facade.getRemoteSettings(this.remote().name)['showOnTray']
  );
  /** rclone reads such a remote from the environment, so the app cannot change or copy it. */
  readonly fromEnvironment = computed(() => isEnvironmentRemote(this.remote().config));
  readonly canSignInAgain = computed(() => this.facade.canSignInAgain(this.remote()));
  readonly canEmptyTrash = computed(() => this.facade.canEmptyTrash(this.remote()));

  toggleTray(): void {
    void this.facade.updateRemoteSettings(this.remote().name, { showOnTray: !this.shownOnTray() });
  }

  openAbout(): void {
    this.modal.openRemoteAbout(this.remote());
  }

  async signInAgain(): Promise<void> {
    const { name } = this.remote();
    await this.facade.signInAgain(name);
    await this.capacity.load(name, { force: true });
  }

  openLogs(): void {
    this.modal.openLogs(this.remote().name);
  }

  openRcConsole(): void {
    this.modal.openRcConsole(`operations/fsinfo fs=${quoteToken(`${this.remote().name}:`)}`);
  }

  clone(): void {
    const { name, type } = this.remote();
    this.modal.openRemoteConfig({ cloneFrom: name, remoteType: type });
  }

  openExport(): void {
    this.modal.openExport({
      remoteName: this.remote().name,
      defaultExportType: ExportType.SpecificRemote,
    });
  }

  emptyTrash(): void {
    void this.facade.emptyTrash(this.remote());
  }

  resetSettings(): void {
    void this.facade.resetSettings(this.remote().name);
  }

  async deleteRemote(): Promise<void> {
    const { name } = this.remote();
    const confirmed = await firstValueFrom(
      this.modal.openDeleteRemote<boolean>(name).afterClosed()
    );
    if (!confirmed) return;
    try {
      await this.facade.deleteRemote(name);
      if (this.facade.selectedRemote()?.name === name) this.uiState.resetSelectedRemote();
    } catch (error) {
      console.error('Delete remote failed:', error);
      this.notifications.showError(error);
    }
  }
}
