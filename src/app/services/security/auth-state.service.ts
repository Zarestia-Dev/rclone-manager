import { DestroyRef, inject, Injectable, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { RemoteManagementService } from '../../services/remote/remote-management.service';
import { EventListenersService } from '../infrastructure/system/event-listeners.service';

@Injectable({ providedIn: 'root' })
export class AuthStateService {
  private readonly destroyRef = inject(DestroyRef);
  private readonly remoteManagementService = inject(RemoteManagementService);
  private readonly eventListenersService = inject(EventListenersService);

  private readonly _isAuthInProgress = signal<boolean>(false);
  private readonly _currentRemoteName = signal<string | null>(null);
  private readonly _isAuthCancelled = signal<boolean>(false);
  private readonly _isEditMode = signal<boolean>(false);
  /** The backend the remote is configured on: cancelling cleans up there, even after a switch. */
  private readonly _backendName = signal<string | null>(null);
  private readonly _cleanupInProgress = signal<boolean>(false);
  private readonly _oauthUrl = signal<string | null>(null);

  public readonly isAuthInProgress = this._isAuthInProgress.asReadonly();
  public readonly isAuthCancelled = this._isAuthCancelled.asReadonly();
  public readonly oauthUrl = this._oauthUrl.asReadonly();
  public readonly currentRemoteName = this._currentRemoteName.asReadonly();

  constructor() {
    this.eventListenersService
      .listenToOAuthUrl()
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(payload => {
        if (payload?.url) {
          this._oauthUrl.set(payload.url);
        }
      });
  }

  async startAuth(remoteName: string, isEditMode: boolean, backendName: string): Promise<void> {
    if (this._cleanupInProgress()) return;

    this._isAuthInProgress.set(true);
    this._currentRemoteName.set(remoteName);
    this._isAuthCancelled.set(false);
    this._isEditMode.set(isEditMode);
    this._backendName.set(backendName);
    this._oauthUrl.set(null);

    console.debug('Starting auth for remote:', remoteName, 'in edit mode:', isEditMode);
  }

  async cancelAuth(): Promise<void> {
    if (this._cleanupInProgress()) {
      console.debug('Cleanup already in progress');
      return;
    }

    this._cleanupInProgress.set(true);

    try {
      this._isAuthCancelled.set(true);
      const remoteName = this._currentRemoteName();
      const isEditMode = this._isEditMode();
      const backendName = this._backendName();

      console.debug('Cancelling auth for remote:', remoteName, 'in edit mode:', isEditMode);

      try {
        if (backendName) await this.remoteManagementService.quitOAuth(backendName);
      } catch (error) {
        console.warn('Error quitting OAuth process:', error);
      }

      // Delete remote if it's not in edit mode. The backend refuses when the selection has
      // changed, so a remote of the same name elsewhere is never touched.
      if (remoteName && backendName && !isEditMode) {
        console.debug('Deleting remote:', remoteName);
        try {
          await this.remoteManagementService.deleteRemote(remoteName, backendName);
        } catch (error) {
          console.error('Error deleting remote:', error);
        }
      }
    } finally {
      this.resetAuthState();
      this._cleanupInProgress.set(false);
    }
  }

  /** rclone's sign-in server lives only inside one config call, so its link ends with it. */
  clearOAuthUrl(): void {
    this._oauthUrl.set(null);
  }

  resetAuthState(): void {
    this._isAuthInProgress.set(false);
    this._currentRemoteName.set(null);
    this._isAuthCancelled.set(false);
    this._isEditMode.set(false);
    this._backendName.set(null);
    this._oauthUrl.set(null);
    console.debug('Auth state reset');
  }
}
