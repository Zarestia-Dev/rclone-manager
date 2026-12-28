import { computed, inject, Injectable } from '@angular/core';
import { TauriBaseService } from '../infrastructure/platform/tauri-base.service';
import { MountedRemote, OperationContext, Origin, profileOf } from '@app/types';
import { deepEqual } from 'src/app/shared/utils';
import { PathService } from '../infrastructure/platform/path.service';
import { groupBy } from '../remote/utils/remote-config.utils';
import { ActivityService } from './activity.service';

@Injectable({
  providedIn: 'root',
})
export class MountManagementService extends TauriBaseService {
  private readonly pathService = inject(PathService);
  private readonly activityService = inject(ActivityService);

  /** The mounts rclone runs; one that is still starting is not among them. */
  public readonly mountedRemotes = computed<MountedRemote[]>(
    () =>
      this.activityService.activities().flatMap(({ state, resource, ...activity }) =>
        state !== 'starting' && resource?.kind === 'mount'
          ? [
              {
                fs: activity.fs,
                mount_point: resource.mountPoint,
                starter: activity.starter,
                execute_id: activity.executeId,
                origin: activity.origin,
                mounted_on: resource.mountedOn ?? undefined,
                mount_type: resource.mountType ?? undefined,
              },
            ]
          : []
      ),
    { equal: deepEqual }
  );

  public readonly mountsByRemote = computed(() =>
    groupBy(this.mountedRemotes(), m => this.pathService.getRemoteNameFromFs(m.fs))
  );

  async mountRemoteProfile(
    remoteName: string,
    profileName: string,
    source?: Origin,
    noCache?: boolean,
    backendName?: string
  ): Promise<void> {
    const params = {
      remoteName,
      profileName,
      source,
      noCache,
      ...(backendName && { backendName }),
    };

    await this.invokeWithNotification(
      'mount_remote_profile',
      { params },
      {
        successKey: 'mount.successMount',
        successParams: { remote: remoteName, profile: profileName },
        errorKey: 'mount.failedMount',
        errorParams: { remote: remoteName },
      }
    );
  }

  async unmountRemote(mountPoint: string, remoteName: string): Promise<void> {
    await this.invokeWithNotification(
      'unmount_remote',
      { mountPoint, remoteName },
      {
        successKey: 'mount.successUnmount',
        successParams: { remote: remoteName },
        errorKey: 'mount.failedUnmount',
        errorParams: { remote: remoteName },
      }
    );
  }

  async unmountAllRemotes(context: OperationContext = 'normal'): Promise<void> {
    await this.invokeCommand('unmount_all_remotes', { context });
  }

  async getMountTypes(): Promise<string[]> {
    return this.invokeCommand<string[]>('get_mount_types');
  }

  getMountsForRemoteProfile(remoteName: string, profile?: string): MountedRemote[] {
    const all = this.mountsByRemote()[remoteName] ?? [];
    return profile ? all.filter(m => profileOf(m) === profile) : all;
  }
}
