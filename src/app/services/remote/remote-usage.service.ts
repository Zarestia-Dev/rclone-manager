import { Injectable, inject } from '@angular/core';

import { RemoteFacadeService } from '../facade/remote-facade.service';
import { JobManagementService } from '../operations/job-management.service';
import { QuickRunService } from '../flow/quick-run.service';
import { AutomationService } from '../operations/automation.service';
import { MountManagementService } from '../operations/mount-management.service';
import { ServeManagementService } from '../operations/serve-management.service';
import {
  Automation,
  JobInfo,
  MountedRemote,
  OPERATION_REGISTRY,
  PillTone,
  QuickRun,
  RemoteSettings,
  ServeListItem,
} from '@app/types';

export interface ProfileItem {
  type: string;
  name: string;
  icon: string;
  tone: PillTone;
  actionLabel: string;
}

/** What uses a remote, as the delete remote modal and the config editor tell it. */
export interface RemoteUsage {
  mounts: MountedRemote[];
  serves: ServeListItem[];
  jobs: JobInfo[];
  profiles: ProfileItem[];
  quickRuns: QuickRun[];
  automations: Automation[];
}

/**
 * What runs on a remote and what is saved for it. The functions read signals, so a `computed`
 * that calls them follows the mounts, serves and jobs as they come and go. The workflows that
 * use a remote are known to the backend (`WorkflowStorageService.listWorkflowsUsingRemote`).
 */
@Injectable({ providedIn: 'root' })
export class RemoteUsageService {
  private readonly remoteFacade = inject(RemoteFacadeService);
  private readonly jobService = inject(JobManagementService);
  private readonly quickRunService = inject(QuickRunService);
  private readonly automationService = inject(AutomationService);
  private readonly mountService = inject(MountManagementService);
  private readonly serveService = inject(ServeManagementService);

  usage(remoteName: string): RemoteUsage {
    return {
      mounts: this.mountService.getMountsForRemoteProfile(remoteName),
      serves: this.serveService.getServesForRemoteProfile(remoteName),
      // The file browser names the remote as rclone writes it (`drive:`), a profile without the colon.
      jobs: this.jobService
        .jobs()
        .filter(j => j.status === 'Running' && j.remote_name.replace(/:$/, '') === remoteName),
      profiles: this.profiles(remoteName),
      quickRuns: this.quickRunService.quickRuns().filter(qr => qr.remoteName === remoteName),
      automations: this.automationService.automations().filter(a => a.remoteName === remoteName),
    };
  }

  private profiles(remoteName: string): ProfileItem[] {
    const settings = this.remoteFacade.getRemoteSettings(remoteName);
    if (!settings) return [];

    const items: ProfileItem[] = [];
    for (const opDef of OPERATION_REGISTRY) {
      if (!opDef.configKey) continue;
      const configMap = settings[opDef.configKey as keyof RemoteSettings] as
        Record<string, unknown> | undefined;
      if (configMap && typeof configMap === 'object') {
        for (const profileName of Object.keys(configMap)) {
          items.push({
            type: opDef.key,
            name: profileName,
            icon: opDef.icon,
            tone: opDef.tone,
            actionLabel: opDef.actionLabel,
          });
        }
      }
    }
    return items;
  }
}
