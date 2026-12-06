import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  input,
  output,
  signal,
} from '@angular/core';
import { A11yModule } from '@angular/cdk/a11y';
import { MatButtonModule } from '@angular/material/button';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { TranslatePipe } from '@ngx-translate/core';
import { RemoteManagementService } from '../../../services/remote/remote-management.service';
import { NotificationService } from '../../../services/ui/notification.service';
import { CopyToClipboardDirective } from '../../directives/copy-to-clipboard.directive';
import { AuthStateService } from '../../../services/security/auth-state.service';
import { BackendService } from '../../../services/infrastructure/system/backend.service';
import { isServerMode } from '../../../services/infrastructure/platform/api-client.service';

/**
 * A card over the whole modal while rclone waits for a provider sign-in. From a browser on
 * another device the provider sends the person to an address that cannot load; pasting that
 * address here hands the result to rclone from the machine it runs on. The paste panel starts
 * open in the server app, whose browser is on another device, and closed in the desktop app, which
 * catches the redirect of its own browser itself, also for a remote rclone.
 */
@Component({
  selector: 'app-oauth-helper',
  imports: [
    A11yModule,
    MatButtonModule,
    MatFormFieldModule,
    MatIconModule,
    MatInputModule,
    TranslatePipe,
    CopyToClipboardDirective,
  ],
  templateUrl: './oauth-helper.component.html',
  styleUrl: './oauth-helper.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class OauthHelperComponent {
  private readonly remoteManagementService = inject(RemoteManagementService);
  private readonly notificationService = inject(NotificationService);

  readonly isLocalBackend = inject(BackendService).isLocalBackend;
  readonly remoteName = inject(AuthStateService).currentRemoteName;

  readonly url = input.required<string>();
  readonly cancelAuth = output<void>();

  /**
   * Whether the link opens here. Without the provider's page the link is rclone's own sign-in
   * server (`http://127.0.0.1:53682/auth`), which only a browser on rclone's machine reaches.
   */
  readonly reachable = computed(
    () => this.isLocalBackend() || !this.url().startsWith('http://127.0.0.1:')
  );
  readonly expanded = signal(isServerMode());
  readonly address = signal('');
  readonly submitting = signal(false);
  /** rclone has the result and is finishing the sign-in. */
  readonly sent = signal(false);

  async finish(): Promise<void> {
    const address = this.address().trim();
    if (!address || this.submitting() || this.sent()) return;
    this.submitting.set(true);
    try {
      await this.remoteManagementService.submitOAuthCallback(address);
      this.sent.set(true);
    } catch (error) {
      this.notificationService.showError(error);
    } finally {
      this.submitting.set(false);
    }
  }
}
