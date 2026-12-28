import * as pathUtils from 'src/app/shared/utils/path.utils';
import { computed, inject, Injectable } from '@angular/core';
import { TauriBaseService } from '../infrastructure/platform/tauri-base.service';
import { OperationContext, ServeStartResponse, ServeListItem, profileOf } from '@app/types';
import { deepEqual } from 'src/app/shared/utils';
import { PathService } from '../infrastructure/platform/path.service';
import { groupBy } from '../remote/utils/remote-config.utils';
import { ActivityService } from './activity.service';

/**
 * Service for managing rclone serve instances
 * Handles starting/stopping serves; what runs comes from the activities
 */
@Injectable({
  providedIn: 'root',
})
export class ServeManagementService extends TauriBaseService {
  private readonly pathService = inject(PathService);
  private readonly activityService = inject(ActivityService);

  /** The serves rclone runs; one that is still starting is not among them. */
  public readonly runningServes = computed<ServeListItem[]>(
    () =>
      this.activityService.activities().flatMap(({ state, resource, ...activity }) =>
        state !== 'starting' && resource?.kind === 'serve'
          ? [
              {
                id: resource.id,
                addr: resource.addr,
                starter: activity.starter,
                execute_id: activity.executeId,
                origin: activity.origin,
                params: {
                  ...resource.params,
                  fs: pathUtils.normalizeFs(resource.params.fs),
                },
              },
            ]
          : []
      ),
    { equal: deepEqual }
  );

  public readonly servesByRemote = computed(() =>
    groupBy(this.runningServes(), s => this.pathService.getRemoteNameFromFs(s.params.fs))
  );

  /**
   * Get all supported serve types
   */
  async getServeTypes(): Promise<string[]> {
    return this.invokeCommand<string[]>('get_serve_types');
  }

  /**
   * Start a serve using a named profile
   * Backend resolves all options (serve, vfs, filter, backend) from cached settings
   */
  async startServeProfile(
    remoteName: string,
    profileName: string,
    backendName?: string
  ): Promise<ServeStartResponse> {
    const params = { remoteName, profileName, ...(backendName && { backendName }) };
    return this.invokeWithNotification<ServeStartResponse>(
      'start_serve_profile',
      { params },
      {
        successKey: 'serve.successStart',
        successParams: response => ({
          remote: remoteName,
          profile: profileName,
          addr: response.addr,
        }),
      }
    );
  }

  /**
   * Stop a specific serve instance
   */
  async stopServe(serverId: string, remoteName: string): Promise<void> {
    await this.invokeWithNotification(
      'stop_serve',
      { serverId, remoteName },
      {
        successKey: 'serve.successStop',
        successParams: { id: serverId },
        errorKey: 'serve.failedStop',
        errorParams: { id: serverId },
      }
    );
  }

  /**
   * Stop all running serve instances
   */
  async stopAllServes(context: OperationContext = 'normal'): Promise<void> {
    await this.invokeWithNotification(
      'stop_all_serves',
      { context },
      {
        successKey: 'serve.successStopAll',
        errorKey: 'serve.failedStopAll',
      }
    );
  }

  /**
   * Get serves for a specific remote and profile
   */
  getServesForRemoteProfile(remoteName: string, profile?: string): ServeListItem[] {
    const all = this.servesByRemote()[remoteName] ?? [];
    return profile ? all.filter(serve => profileOf(serve) === profile) : all;
  }
}
