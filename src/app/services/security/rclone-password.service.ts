import { Injectable } from '@angular/core';
import { TauriBaseService } from '../infrastructure/platform/tauri-base.service';

@Injectable({
  providedIn: 'root',
})
export class RclonePasswordService extends TauriBaseService {
  /**
   * Check if password is stored
   */
  async hasStoredPassword(): Promise<boolean> {
    return await this.invokeCommand<boolean>('has_stored_password');
  }

  /** Unlocks the config with the stored password; false when none is stored or it is wrong. */
  async unlockWithStoredPassword(): Promise<boolean> {
    return await this.invokeCommand<boolean>('unlock_with_stored_password');
  }

  /**
   * Store password securely
   */
  async storePassword(password: string): Promise<void> {
    await this.invokeWithNotification(
      'store_config_password',
      { password },
      { errorKey: 'backendErrors.security.storeFailed' }
    );
  }

  /**
   * Remove stored password
   */
  async removeStoredPassword(): Promise<void> {
    await this.invokeWithNotification('remove_config_password', undefined, {
      errorKey: 'backendErrors.security.rcloneError',
    });
  }

  /**
   * Set password environment variable for the current session
   */
  async setConfigPasswordEnv(password: string): Promise<boolean> {
    await this.invokeCommand('set_config_password_env', { password });
    return true;
  }

  /**
   * Validate the Rclone config password
   */
  async validatePassword(password: string): Promise<void> {
    await this.invokeWithNotification(
      'validate_rclone_password',
      { password },
      {
        errorKey: 'backendErrors.security.incorrectPassword',
      }
    );
  }

  /**
   * Is config encrypted?
   */
  async isConfigEncrypted(): Promise<boolean> {
    return await this.invokeCommand<boolean>('is_config_encrypted');
  }

  /**
   * Encrypt the Rclone config
   */
  async encryptConfig(password: string): Promise<void> {
    await this.invokeWithNotification(
      'encrypt_config',
      { password },
      {
        errorKey: 'backendErrors.security.encryptFailed',
      }
    );
  }

  /**
   * Unencrypt the Rclone config
   */
  async unencryptConfig(password: string): Promise<void> {
    await this.invokeWithNotification(
      'unencrypt_config',
      { password },
      {
        errorKey: 'backendErrors.security.decryptFailed',
      }
    );
  }

  /**
   * Change the Rclone config password
   */
  async changeConfigPassword(currentPassword: string, newPassword: string): Promise<void> {
    await this.invokeWithNotification(
      'change_config_password',
      {
        oldPassword: currentPassword,
        newPassword,
      },
      {
        successKey: 'backendSuccess.security.passwordChanged',
        errorKey: 'backendErrors.security.changeFailed',
      }
    );
  }
}
