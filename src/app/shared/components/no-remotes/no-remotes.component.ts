import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  input,
  linkedSignal,
} from '@angular/core';
import { CdkMenuModule } from '@angular/cdk/menu';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { TranslatePipe } from '@ngx-translate/core';
import { BackendService } from 'src/app/services/infrastructure/system/backend.service';
import { RcloneStatusService } from 'src/app/services/infrastructure/maintenance/rclone-status.service';
import { AppSettingsService } from 'src/app/services/settings/app-settings.service';
import { AppCommandsService } from 'src/app/services/ui/app-commands.service';
import { ModalService } from 'src/app/services/ui/modal.service';
import { TiaTipsService } from 'src/app/services/ui/tia-tips.service';
import { PillDirective } from 'src/app/shared/directives/pill.directive';
import { MascotComponent, MascotMood } from '../mascot/mascot.component';
import { TiaMenuComponent } from '../tia-menu/tia-menu.component';

/**
 * A workspace without any remote: Tia says hello and shows the way to the first one. The cloud over
 * its head is only an outline; it fills in while the button that adds one is pointed at.
 */
@Component({
  selector: 'app-no-remotes',
  imports: [
    CdkMenuModule,
    MatButtonModule,
    MatIconModule,
    TranslatePipe,
    PillDirective,
    MascotComponent,
    TiaMenuComponent,
  ],
  templateUrl: './no-remotes.component.html',
  styleUrl: './no-remotes.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class NoRemotesComponent {
  /** The workspace it stands in for, which decides what Tia says. */
  readonly place = input.required<'main' | 'quickRun'>();

  private readonly modal = inject(ModalService);
  private readonly commands = inject(AppCommandsService);
  protected readonly tips = inject(TiaTipsService);
  private readonly status = inject(RcloneStatusService);
  private readonly backends = inject(BackendService);
  readonly backend = this.backends.activeBackend;
  /** The config file of a remote backend is on its machine. */
  readonly canChooseConfig = this.backends.isLocalBackend;
  readonly mascotShown = inject(AppSettingsService).isMascotShown;

  readonly connected = computed(() => this.status.rcloneStatus() === 'active');

  /** It greets once; after a look at the button it just waits. */
  readonly mood = linkedSignal<MascotMood>(() => {
    if (!this.connected()) return 'lost';
    return this.place() === 'main' ? 'greeting' : 'telling';
  });
  readonly wishing = computed(() => this.mood() === 'attentive');

  /** The button that adds a remote is pointed at, or no longer. */
  onWish(wishing: boolean): void {
    if (this.connected()) this.mood.set(wishing ? 'attentive' : 'idle');
  }

  openTia(): void {
    this.modal.openTia();
  }

  addRemote(): void {
    this.modal.openRemoteConfig();
  }

  importBackup(): void {
    this.commands.run('app.loadConfiguration');
  }

  chooseConfigFile(): void {
    this.commands.run('app.chooseConfigFile');
  }

  manageBackends(): void {
    this.modal.openBackend();
  }
}
