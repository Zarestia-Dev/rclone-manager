import { inject, Injectable } from '@angular/core';
import { Observable, from, fromEvent, filter, map, Subject, share } from 'rxjs';
import { listen } from '@tauri-apps/api/event';
import { SseClientService } from '../platform/sse-client.service';
import {
  AppEventPayload,
  MOUNT_STATE_CHANGED,
  REMOTE_CACHE_CHANGED,
  JOB_CACHE_CHANGED,
  JOB_STATS_UPDATED,
  MOUNT_PLUGIN_INSTALLED,
  APP_EVENT,
  APP_EVENT_STATUS,
  APP_SHUTTING_DOWN,
  UPDATER_STATE_CHANGED,
  UpdaterStateChanged,
  APP_EXIT_REQUESTED,
  NETWORK_STATUS_CHANGED,
  BANDWIDTH_LIMIT_CHANGED,
  BandwidthLimitResponse,
  SERVE_STATE_CHANGED,
  SYSTEM_STATUS,
  RCLONE_ENGINE_STATUS_CHANGED,
  BACKEND_SWITCHED,
  EngineStatus,
  BROWSE,
  SYSTEM_SETTINGS_CHANGED,
  SYSTEM_THEME_CHANGED,
  WINDOW_BUTTON_LAYOUT_CHANGED,
  SYSTEM_ACCENT_COLOR_CHANGED,
  AUTOMATIONS_CACHE_CHANGED,
  REMOTE_SETTINGS_CHANGED,
  SettingsChangeEvent,
  RCLONE_OAUTH_URL,
  OAuthUrlEvent,
  JobChangeEvent,
  JobStatsUpdatedEvent,
  SystemStatusPayload,
  UpdateInfo,
  DownloadStatus,
  EngineErrorType,
  ActiveOperationsSummary,
  PROVISION_PROGRESS,
  ProvisionProgressPayload,
  ALERT_FIRED,
  ALERTS_CACHE_CHANGED,
  AlertRecord,
  WORKFLOW_NODE_STATE_CHANGED,
  WORKFLOW_EXECUTION_STATE_CHANGED,
  WorkflowNodeStatePayload,
  WorkflowExecutionStatePayload,
  VAULT_STATE_CHANGED,
  VaultStatePayload,
} from '@app/types';
import { TauriBaseService } from '../platform/tauri-base.service';

@Injectable({ providedIn: 'root' })
export class EventListenersService extends TauriBaseService {
  private readonly sseClient = inject(SseClientService);
  private readonly tauriEventStreams = new Map<string, Observable<unknown>>();
  private appExitListenerReady: Promise<void> = Promise.resolve();

  private listenToEvent<T>(eventName: string): Observable<T> {
    let stream = this.tauriEventStreams.get(eventName);
    if (!stream) {
      if (!this.isTauri) {
        stream = this.sseClient.listen<T>(eventName).pipe(share()) as Observable<unknown>;
      } else {
        const subject = new Subject<T>();
        const registration = listen<T>(eventName, event => subject.next(event.payload));
        if (eventName === APP_EXIT_REQUESTED) {
          this.appExitListenerReady = registration.then(() => undefined);
        }
        stream = subject.asObservable().pipe(share()) as Observable<unknown>;
      }
      this.tauriEventStreams.set(eventName, stream);
    }
    return stream as Observable<T>;
  }

  listenToWindowResize(): Observable<unknown> {
    if (!this.isTauri) {
      return fromEvent(window, 'resize');
    }
    return this.listenToEvent<unknown>('tauri://resize');
  }

  listenToEngineStatus(): Observable<EngineStatus> {
    return this.listenToEvent<EngineStatus>(RCLONE_ENGINE_STATUS_CHANGED);
  }

  listenToRcloneEngineReady(): Observable<void> {
    return this.listenToEngineStatus().pipe(
      filter(event => event.status === 'ready'),
      map(() => undefined)
    );
  }

  listenToEngineRestarted(reason?: string): Observable<{ reason: string }> {
    return this.listenToEngineStatus().pipe(
      filter(event => event.status === 'restarted'),
      map(event => event.payload as { reason: string }),
      filter(payload => !reason || payload.reason === reason)
    );
  }

  listenToRcloneEnginePathError(): Observable<void> {
    return this.listenToEngineStatus().pipe(
      filter(event => event.status === 'pathError'),
      map(() => undefined)
    );
  }

  listenToRcloneEngineVersionError(): Observable<{ version: string; required: string }> {
    return this.listenToEngineStatus().pipe(
      filter(event => event.status === 'versionError'),
      map(event => event.payload as { version: string; required: string })
    );
  }

  listenToRcloneEnginePasswordError(): Observable<void> {
    return this.listenToEngineStatus().pipe(
      filter(event => event.status === 'passwordError'),
      map(() => undefined)
    );
  }

  listenToRcloneEngineAuthError(): Observable<{ message: string }> {
    return this.listenToEngineStatus().pipe(
      filter(
        (event): event is { status: 'authError'; payload: { message: string } } =>
          event.status === 'authError'
      ),
      map(event => event.payload)
    );
  }

  listenToRcloneEnginePortError(): Observable<{ port: number; message: string }> {
    return this.listenToEngineStatus().pipe(
      filter(
        (event): event is { status: 'portError'; payload: { port: number; message: string } } =>
          event.status === 'portError'
      ),
      map(event => event.payload)
    );
  }

  listenToEngineErrorState(): Observable<EngineErrorType> {
    return this.listenToEngineStatus().pipe(
      map(state => {
        switch (state.status) {
          case 'passwordError':
            return 'password' as const;
          case 'authError':
            return 'auth' as const;
          case 'pathError':
            return 'path' as const;
          case 'versionError':
            return 'version' as const;
          case 'portError':
            return 'port' as const;
          case 'error':
            return 'generic' as const;
          default:
            return null;
        }
      })
    );
  }

  listenToUpdaterStateChanged(): Observable<UpdaterStateChanged> {
    return this.listenToEvent<UpdaterStateChanged>(UPDATER_STATE_CHANGED);
  }

  listenToAppUpdateFound(): Observable<UpdateInfo> {
    return this.listenToAppEvents().pipe(
      filter(event => event.status === APP_EVENT_STATUS.updateFound && !!event.data),
      map(event => event.data as UpdateInfo)
    );
  }

  listenToAppDownloadProgress(): Observable<DownloadStatus> {
    return this.listenToAppEvents().pipe(
      filter(event => event.status === APP_EVENT_STATUS.downloadProgress && !!event.data),
      map(event => event.data as DownloadStatus)
    );
  }

  listenToRcloneUpdateFound(): Observable<UpdateInfo> {
    return this.listenToAppEvents().pipe(
      filter(event => event.status === APP_EVENT_STATUS.rcloneUpdateFound && !!event.data),
      map(event => event.data as UpdateInfo)
    );
  }

  listenToAppShuttingDown(): Observable<void> {
    return this.listenToEvent<void>(APP_SHUTTING_DOWN);
  }

  listenToLanguageChanged(): Observable<string> {
    return this.listenToAppEvents().pipe(
      filter(event => event.status === 'language_changed' && !!event.language),
      map(event => event.language as string)
    );
  }

  listenToMountCacheUpdated(): Observable<string> {
    return this.listenToEvent<string>(MOUNT_STATE_CHANGED);
  }

  listenToRemoteCacheUpdated(): Observable<string | undefined> {
    return this.listenToEvent<string | undefined>(REMOTE_CACHE_CHANGED);
  }

  listenToServeStateChanged(): Observable<string> {
    return this.listenToEvent<string>(SERVE_STATE_CHANGED);
  }

  listenToJobCacheChanged(): Observable<JobChangeEvent> {
    return this.listenToEvent<JobChangeEvent>(JOB_CACHE_CHANGED);
  }

  listenToJobStatsUpdated(): Observable<JobStatsUpdatedEvent> {
    return this.listenToEvent<JobStatsUpdatedEvent>(JOB_STATS_UPDATED);
  }

  listenToMountPluginInstalled(): Observable<void> {
    return this.listenToEvent<void>(MOUNT_PLUGIN_INSTALLED);
  }

  listenToAppEvents(): Observable<AppEventPayload> {
    return this.listenToEvent<AppEventPayload>(APP_EVENT);
  }

  listenToNetworkStatusChanged(): Observable<{ isMetered: boolean }> {
    return this.listenToEvent<{ isMetered: boolean }>(NETWORK_STATUS_CHANGED);
  }

  listenToBandwidthLimitChanged(): Observable<BandwidthLimitResponse> {
    return this.listenToEvent<BandwidthLimitResponse>(BANDWIDTH_LIMIT_CHANGED);
  }

  listenToBrowse(): Observable<string> {
    return this.listenToEvent<string>(BROWSE);
  }

  listenToSystemSettingsChanged(): Observable<SettingsChangeEvent> {
    return this.listenToEvent<SettingsChangeEvent>(SYSTEM_SETTINGS_CHANGED);
  }

  listenToSettingsCategory(category: string): Observable<SettingsChangeEvent> {
    return this.listenToSystemSettingsChanged().pipe(
      filter(event => event.category === '*' || event.category === category)
    );
  }

  listenToSystemThemeChanged(): Observable<boolean> {
    return this.listenToEvent<boolean>(SYSTEM_THEME_CHANGED);
  }

  /** Linux desktop only; the server has no window buttons and never receives it. */
  listenToWindowButtonLayoutChanged(): Observable<string | null> {
    return this.listenToEvent<string | null>(WINDOW_BUTTON_LAYOUT_CHANGED);
  }

  /** Linux desktop only, like the button layout. */
  listenToSystemAccentColorChanged(): Observable<string | null> {
    return this.listenToEvent<string | null>(SYSTEM_ACCENT_COLOR_CHANGED);
  }

  listenToAutomationsCacheChanged(): Observable<string> {
    return this.listenToEvent<string>(AUTOMATIONS_CACHE_CHANGED);
  }

  listenToRemoteSettingsChanged(): Observable<string> {
    return this.listenToEvent<string>(REMOTE_SETTINGS_CHANGED);
  }

  listenToOAuthUrl(): Observable<OAuthUrlEvent> {
    return this.listenToEvent<OAuthUrlEvent>(RCLONE_OAUTH_URL);
  }

  listenToSystemStatus(): Observable<SystemStatusPayload> {
    return this.listenToEvent<SystemStatusPayload>(SYSTEM_STATUS);
  }

  listenToBackendSwitched(): Observable<string> {
    return this.listenToEvent<string>(BACKEND_SWITCHED);
  }

  listenToAppExitRequested(): Observable<ActiveOperationsSummary> {
    return this.listenToEvent<ActiveOperationsSummary>(APP_EXIT_REQUESTED);
  }

  whenAppExitListenerReady(): Observable<void> {
    return from(this.appExitListenerReady);
  }

  listenToProvisionProgress(): Observable<ProvisionProgressPayload> {
    return this.listenToEvent<ProvisionProgressPayload>(PROVISION_PROGRESS);
  }

  listenToAlertFired(): Observable<AlertRecord> {
    return this.listenToEvent<AlertRecord>(ALERT_FIRED);
  }

  listenToAlertsCacheChanged(): Observable<string> {
    return this.listenToEvent<string>(ALERTS_CACHE_CHANGED);
  }

  listenToWorkflowNodeStateChanged(): Observable<WorkflowNodeStatePayload> {
    return this.listenToEvent<WorkflowNodeStatePayload>(WORKFLOW_NODE_STATE_CHANGED);
  }

  listenToWorkflowExecutionStateChanged(): Observable<WorkflowExecutionStatePayload> {
    return this.listenToEvent<WorkflowExecutionStatePayload>(WORKFLOW_EXECUTION_STATE_CHANGED);
  }

  listenToServerConnection(): Observable<void> {
    return this.sseClient.connected$;
  }

  listenToVaultState(): Observable<VaultStatePayload> {
    return this.listenToEvent<VaultStatePayload>(VAULT_STATE_CHANGED);
  }
}
