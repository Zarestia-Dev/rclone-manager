import { inject, Injectable } from '@angular/core';
import { TauriBaseService } from '../infrastructure/platform/tauri-base.service';
import { InstallationService } from '../settings/installation.service';
import { BackendService } from '../infrastructure/system/backend.service';
import { RepairData } from '@app/types';

import { RepairUiItem, REPAIR_UI_CONFIG } from './repair-ui.config';

/**
 * Service for handling repair operations
 * Manages various system repair tasks including rclone installation,
 * plugin installation, and API engine restart
 */
@Injectable({
  providedIn: 'root',
})
export class RepairService extends TauriBaseService {
  private readonly installationService = inject(InstallationService);
  private readonly backendService = inject(BackendService);

  readonly rcloneProgress = this.installationService.rcloneProgress;
  readonly mountPluginProgress = this.installationService.mountPluginProgress;

  /** Install or provision rclone binary */
  async repairRclonePath(path?: string | null): Promise<string> {
    return this.installationService.installRclone(path);
  }

  /** Cancel in-progress rclone provisioning */
  async cancelRcloneRepair(): Promise<void> {
    return this.installationService.cancelRcloneInstall();
  }

  /** Install the mount plugin */
  async repairMountPlugin(): Promise<string> {
    return this.installationService.installMountPlugin();
  }

  /** Check if an error represents a user-initiated download cancellation */
  isCancellationError(error: unknown): boolean {
    return this.installationService.isCancellationError(error);
  }

  /** Cancel in-progress mount plugin installation */
  async cancelMountPluginRepair(): Promise<void> {
    return this.installationService.cancelMountPluginInstall();
  }

  /**
   * Suggest the next available local TCP port.
   */
  async findNextAvailablePort(startPort?: number): Promise<number> {
    return this.invokeCommand<number>('find_available_port', { startPort });
  }

  /**
   * Check if a local TCP port is currently free/available.
   */
  async checkPortAvailable(port: number): Promise<boolean> {
    return this.invokeCommand<boolean>('check_port_available', { port });
  }

  /**
   * Update the local backend port and restart the engine.
   */
  async repairRclonePort(newPort: number): Promise<void> {
    return this.backendService.updateLocalBackendPort(newPort);
  }

  /** Repairs what needs no input; the repair sheet handles the password and the port itself. */
  async executeRepair(type: RepairData['type']): Promise<unknown> {
    switch (type) {
      case 'rclone_binary':
      case 'rclone_version':
        return this.repairRclonePath();
      case 'mount_plugin':
        return this.repairMountPlugin();
      case 'rclone_auth':
        return this.invokeCommand('retry_engine_start');
      default:
        throw new Error(`Repair needs input: ${type}`);
    }
  }

  getRepairUi(type: RepairData['type'], isRemote: boolean): RepairUiItem {
    return REPAIR_UI_CONFIG[type === 'rclone_auth' && isRemote ? 'rclone_auth_remote' : type];
  }
}
