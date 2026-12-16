import { Injectable, inject } from '@angular/core';
import { TauriBaseService } from '../infrastructure/platform/tauri-base.service';
import { BackendService } from '../infrastructure/system/backend.service';

export interface BootSyncProfile {
  remote: string;
  profile: string;
  backend: string;
}

export interface BootSyncStatus {
  supported: boolean;
  prepared: boolean;
  taskPath: string | null;
  taskResult: number | null;
  taskState: 'missing' | 'matching' | 'mismatch' | 'disabled' | 'unavailable' | null;
  taskDetails: {
    accountSid: string;
    command: string;
    arguments: string;
    bootDelaySecs: number;
  } | null;
  approvalState: 'current' | 'reapprovalRequired' | 'invalid' | null;
}

@Injectable({ providedIn: 'root' })
export class WindowsBootSyncService extends TauriBaseService {
  private readonly backend = inject(BackendService);
  readonly backendName = this.backend.activeBackend;
  readonly canConfigure = this.isTauri || globalThis.location?.protocol === 'https:';

  status(profile: BootSyncProfile): Promise<BootSyncStatus> {
    return this.invokeCommand('get_boot_sync_status', { ...profile });
  }

  prepare(profile: BootSyncProfile, configPath: string, configPassword: string): Promise<string> {
    return this.invokeWithNotification('prepare_boot_sync', {
      request: { ...profile, configPath, configPassword },
    });
  }

  forget(profile: BootSyncProfile): Promise<void> {
    return this.invokeWithNotification('forget_boot_sync', { ...profile });
  }

  reapprove(profile: BootSyncProfile): Promise<void> {
    return this.invokeWithNotification('reapprove_boot_sync', { ...profile });
  }
}
