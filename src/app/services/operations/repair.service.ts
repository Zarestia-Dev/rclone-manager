import { inject, Injectable } from '@angular/core';
import { TauriBaseService } from '../infrastructure/platform/tauri-base.service';
import { InstallationService } from '../settings/installation.service';
import { RepairData } from '@app/types';

import { RepairUiItem, REPAIR_UI_CONFIG } from './repair-ui.config';

/** The repairs the repair sheet offers, their texts and the port checks they need. */
@Injectable({
  providedIn: 'root',
})
export class RepairService extends TauriBaseService {
  private readonly installationService = inject(InstallationService);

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

  /** Repairs what needs no input; the repair sheet handles the password and the port itself. */
  async executeRepair(type: RepairData['type']): Promise<unknown> {
    switch (type) {
      case 'rclone_binary':
      case 'rclone_version':
        return this.installationService.installRclone();
      case 'mount_plugin':
        return this.installationService.installMountPlugin();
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
