import {
  Injectable,
  DestroyRef,
  computed,
  inject,
  signal,
  Signal,
  WritableSignal,
  linkedSignal,
  effect,
  untracked,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { Clipboard } from '@angular/cdk/clipboard';
import { firstValueFrom, merge } from 'rxjs';
import * as pathUtils from 'src/app/shared/utils/path.utils';
import { VaultService } from '../security/vault.service';
import {
  areJobListsEqual,
  JobManagementService,
  profileKey,
} from '../operations/job-management.service';
import { ActivityService } from '../operations/activity.service';
import { MountManagementService } from '../operations/mount-management.service';
import { ServeManagementService } from '../operations/serve-management.service';
import { RemoteDiskUsageService } from '../remote/remote-disk-usage.service';
import { RemoteManagementService } from '../remote/remote-management.service';
import { RemoteFileOperationsService } from '../remote/remote-file-operations.service';
import { AppSettingsService } from '../settings/app-settings.service';
import { EventListenersService } from '../infrastructure/system/event-listeners.service';
import { FileSystemService } from '../operations/file-system.service';
import { NautilusService } from '../ui/nautilus.service';
import { BackendService } from '../infrastructure/system/backend.service';
import { UiStateService } from '../ui/state/ui-state.service';
import { PathService } from '../infrastructure/platform/path.service';
import { RcloneStatusService } from '../infrastructure/maintenance/rclone-status.service';
import { NotificationService } from '../ui/notification.service';
import { ModalService } from '../ui/modal.service';
import { TranslateService } from '@ngx-translate/core';
import { BackendTranslationService } from '../i18n/backend-translation.service';
import { findCloneName } from '../remote/utils/unique-name.util';
import { retargetProfilesRemote } from '../remote/utils/profile-mapper.utils';
import {
  ConfigValue,
  Remote,
  JobActionType,
  RemoteSettings,
  SyncOperationType,
  ActionState,
  RemoteAction,
  Origin,
  RemoteConfig,
  PrimaryActionType,
  ProfileConfigMap,
  REMOTE_CONFIG_KEYS,
  BackendsRemotesLayout,
  RemotesLayout,
  BATCH_OP_LABELS,
  OPERATION_TYPE_KEYS,
  MountPathCollision,
  isProfileScoped,
  isEnvironmentRemote,
} from '@app/types';
import {
  buildRemoteProfileStatus,
  readRemoteProfiles,
} from '../remote/utils/remote-profile-state.util';
import {
  deepEqual,
  extractProfileDest,
  extractProfileSource,
  getRcloneCfg,
} from 'src/app/shared/utils';
import { CoalescedTask } from 'src/app/shared/utils/coalesced-task.util';
import { abortableRequest, isAbortError } from 'src/app/shared/utils/abortable-request.util';

interface RemoteState {
  config: WritableSignal<RemoteConfig>;
  settings: WritableSignal<RemoteSettings>;
  remote: Signal<Remote>;
}

/** Time for an engine to start before its empty list of remotes is taken at its word. */
const ENGINE_START_MS = 5000;

@Injectable({ providedIn: 'root' })
export class RemoteFacadeService {
  private readonly jobService = inject(JobManagementService);
  private readonly activityService = inject(ActivityService);
  private readonly mountService = inject(MountManagementService);
  private readonly serveService = inject(ServeManagementService);
  private readonly remoteService = inject(RemoteManagementService);
  private readonly diskUsage = inject(RemoteDiskUsageService);
  private readonly remoteOpsService = inject(RemoteFileOperationsService);
  private readonly appSettingsService = inject(AppSettingsService);
  private readonly eventListeners = inject(EventListenersService);
  private readonly fileSystemService = inject(FileSystemService);
  private readonly nautilusService = inject(NautilusService);
  private readonly backendService = inject(BackendService);
  private readonly uiStateService = inject(UiStateService);
  private readonly pathService = inject(PathService);
  private readonly statusService = inject(RcloneStatusService);
  private readonly notificationService = inject(NotificationService);
  private readonly modalService = inject(ModalService);
  private readonly translate = inject(TranslateService);
  private readonly clipboard = inject(Clipboard);
  private readonly backendTranslation = inject(BackendTranslationService);

  private readonly vault = inject(VaultService);
  private readonly canLoad = this.vault.isAccessible;

  readonly jobs = this.jobService.jobs;
  readonly mountedRemotes = this.mountService.mountedRemotes;
  readonly runningServes = this.serveService.runningServes;

  private readonly remoteNames = signal<string[]>([], { equal: deepEqual });
  private readonly activeNames = computed(() => new Set(this.remoteNames()));
  /** The settings of every remote as the UI holds them; the facade refreshes them on change events. */
  readonly remoteSettings = computed<Record<string, RemoteSettings>>(() =>
    Object.fromEntries(
      this.remoteNames().map(name => [name, this.remoteStates.get(name)?.settings() ?? {}])
    )
  );

  private readonly isLoading = signal(false);
  /**
   * What is known of the catalogue: nothing yet, the last answer, or an answer that no engine start
   * will change any more.
   */
  private readonly catalogue = signal<'unread' | 'read' | 'settled'>('unread');
  private settleTimer: ReturnType<typeof setTimeout> | undefined;
  private scope = new AbortController();

  private readonly remoteStates = new Map<string, RemoteState>();

  /** The requests of this page that are not answered yet. */
  private readonly requests = signal<Record<string, ActionState[]>>({});
  /** Those, and everything the backend is starting or stopping, whoever asked for it. */
  readonly actionInProgress = computed(() => {
    const merged: Record<string, ActionState[]> = { ...this.requests() };
    for (const [remote, actions] of Object.entries(this.activityService.actionsByRemote())) {
      merged[remote] = [...(merged[remote] ?? []), ...actions];
    }
    return merged;
  });

  /**
   * The remotes are not known yet. Reading them again later changes nothing on screen until it is
   * done, so it does not count. An engine that is still starting, as after the vault is unlocked,
   * lists none yet: that counts as none only once the engine runs or had time to start.
   */
  readonly loading = computed(() => {
    if (!this.vault.isStatusKnown() || this.catalogue() === 'unread') return true;
    if (this.catalogue() === 'settled' || this.remoteNames().length) return false;
    return this.statusService.rcloneStatus() !== 'active';
  });

  readonly activeRemotes = computed(() =>
    this.remoteNames()
      .map(name => this.remoteStates.get(name)?.remote())
      .filter((r): r is Remote => !!r)
  );

  isRemoteActive(name?: string | null): boolean {
    return !!this.findRemoteState(name);
  }

  /** A named remote that is not in the loaded catalogue; never true while it is still loading. */
  isRemoteMissing(name?: string | null): boolean {
    return !!name && !this.loading() && !this.isLoading() && !this.isRemoteActive(name);
  }

  private findRemoteState(name?: string | null): RemoteState | undefined {
    const clean = name?.replace(/:$/, '');
    return clean && this.activeNames().has(clean) ? this.remoteStates.get(clean) : undefined;
  }

  readonly selectedRemote = computed(() =>
    this.getRemote(this.uiStateService.selectedRemoteName())
  );

  // --- Layout ---
  private readonly _remoteLayout = linkedSignal<RemotesLayout>(() => {
    const options = this.appSettingsService.options();
    const backend = this.backendService.activeBackend();
    if (!options) return { order: [], hidden: [] };

    const allLayouts =
      (options['runtime.remote_layouts']?.value as unknown as BackendsRemotesLayout) || {};
    let layout = allLayouts[backend] || { order: [], hidden: [] };

    if (Array.isArray(layout)) layout = { order: [], hidden: [] };

    return layout;
  });

  private readonly hiddenSet = computed(() => new Set(this._remoteLayout().hidden));

  private readonly orderedNames = computed(() => {
    const names = this.remoteNames();
    const active = this.activeNames();
    const ordered = [...new Set(this._remoteLayout().order)].filter(name => active.has(name));
    const seen = new Set(ordered);
    return [...ordered, ...names.filter(name => !seen.has(name))];
  });

  /** Lightweight catalogue for filters and icons; never reads status, disk or features. */
  readonly remoteSummaries = computed(() =>
    this.orderedNames().flatMap(name => {
      const summary = this.getRemoteSummary(name);
      return summary ? [summary] : [];
    })
  );

  readonly orderedRemotes = computed(() =>
    this.orderedNames().flatMap(name => {
      const remote = this.remoteStates.get(name)?.remote();
      return remote ? [remote] : [];
    })
  );

  getRemoteSummary(name?: string | null): Pick<Remote, 'name' | 'type'> | undefined {
    const config = this.findRemoteState(name)?.config();
    return config ? { name: config.name, type: config.type } : undefined;
  }

  getRemote(name?: string | null): Remote | undefined {
    return this.findRemoteState(name)?.remote();
  }

  readonly orderedVisibleRemotes = computed(() =>
    this.orderedRemotes().filter(r => !this.hiddenSet().has(r.name))
  );

  readonly hiddenRemoteNames = computed(() => [...this.hiddenSet()]);

  private readonly catalogueRefresh = new CoalescedTask(() => this.fetchRemotes());
  private readonly fullRefresh = new CoalescedTask(() => this.fetchAll());

  constructor() {
    inject(DestroyRef).onDestroy(() => {
      this.scope.abort();
      clearTimeout(this.settleTimer);
    });
    // The status, activity and job services load themselves when they are created.
    void this.loadRemotes();

    this.eventListeners
      .listenToVaultState()
      .pipe(takeUntilDestroyed())
      .subscribe(payload => {
        if (payload.isLocked) this.resetCatalogue();
      });

    // Primary trigger: engine ready event (fires after caches are populated). The status,
    // mount, serve and job services reload themselves on it, so only the remotes are left.
    this.eventListeners
      .listenToRcloneEngineReady()
      .pipe(takeUntilDestroyed())
      .subscribe(() => void this.loadRemotes());

    // Secondary trigger: status changes (handles reconnection after disconnects). The first
    // reading is not a reconnection: it comes from the startup refresh itself.
    let wasAccessible = this.canLoad();
    let previousStatus = this.statusService.rcloneStatus();
    let statusRead = false;
    let wasLocked = false;
    effect(() => {
      wasLocked ||= this.vault.isVaultLocked();
      const accessible = this.canLoad();
      const status = this.statusService.rcloneStatus();
      const reconnected = statusRead && status === 'active' && previousStatus !== 'active';
      if (accessible && (reconnected || (!wasAccessible && wasLocked))) {
        wasLocked = false;
        untracked(() => void this.refreshAll());
      } else if (accessible && !wasAccessible) {
        // The vault turned out not to be locked: the activities and jobs were read already.
        untracked(() => {
          void this.loadRemotes();
          void this.statusService.refreshStatus();
        });
      }
      wasAccessible = accessible;
      previousStatus = status;
      statusRead ||= !untracked(this.statusService.isLoading);
    });

    // Event-driven reactive store updates:
    // REMOTE_CACHE_CHANGED (remotes created/edited/deleted),
    // REMOTE_SETTINGS_CHANGED (profiles/settings modified/reset), and
    // BACKEND_SWITCHED (active backend changed).
    merge(
      this.eventListeners.listenToRemoteCacheUpdated(),
      this.eventListeners.listenToRemoteSettingsChanged()
    )
      .pipe(takeUntilDestroyed())
      .subscribe(() => void this.loadRemotes());

    this.eventListeners
      .listenToBackendSwitched()
      .pipe(takeUntilDestroyed())
      .subscribe(() => {
        this.resetCatalogue();
        void this.loadRemotes();
      });

    this.eventListeners
      .listenToSystemSettingsChanged()
      .pipe(takeUntilDestroyed())
      .subscribe(payload => {
        if (payload.category === '*') {
          void this.refreshAll();
        }
      });
  }

  private resetCatalogue(): void {
    this.scope.abort();
    this.scope = new AbortController();
    clearTimeout(this.settleTimer);
    this.catalogue.set('unread');
    this.remoteNames.set([]);
    this.remoteStates.clear();
    this.requests.set({});
  }

  // --- Settings & Path Collisions ---

  getRemoteSettings(remoteName: string): RemoteSettings {
    return this.findRemoteState(remoteName)?.settings() ?? {};
  }

  checkMountPathCollision(
    proposedPath: string,
    currentRemoteName: string,
    currentProfileName?: string
  ): MountPathCollision[] {
    return this.pathService.checkMountPathCollision(
      proposedPath,
      currentRemoteName,
      this.remoteSettings(),
      currentProfileName
    );
  }

  async updateRemoteSettings(remoteName: string, updates: Partial<RemoteSettings>): Promise<void> {
    try {
      await this.appSettingsService.saveRemoteSettings(remoteName, updates);
    } catch (error) {
      this.notificationService.showError(
        this.translate.instant('settings.remoteSaveFailed', {
          remote: remoteName,
          error: String(error),
        })
      );
      throw error;
    }
  }

  // --- Data Loading ---

  loadRemotes(): Promise<void> {
    return this.canLoad() ? this.catalogueRefresh.run() : Promise.resolve();
  }

  private async fetchRemotes(): Promise<void> {
    if (!this.canLoad()) return;
    const scope = this.scope;
    this.isLoading.set(true);
    try {
      const [configs, settings] = await abortableRequest(scope.signal, () =>
        Promise.all([
          this.remoteService.getAllRemoteConfigs(),
          this.appSettingsService.getRemoteSettings(),
        ])
      );
      if (!this.canLoad() || scope.signal.aborted) return;
      const incomingNames = Object.keys(configs);
      const currentNames = Array.from(this.remoteStates.keys());
      const incoming = new Set(incomingNames);

      for (const name of currentNames) {
        if (!incoming.has(name)) {
          this.remoteStates.delete(name);
          this.remoteService.clearCache(name);
          this.diskUsage.clear(name);
        }
      }

      for (const name of incomingNames) {
        const config = { ...(configs[name] as Record<string, unknown>), name } as RemoteConfig;
        const state = this.remoteStates.get(name);

        if (state) {
          const prevConfig = state.config();
          if (!deepEqual(prevConfig, config)) {
            this.remoteService.clearCache(name);
            this.diskUsage.clear(name);
            state.config.set(config);
          }
          state.settings.set(settings[name] ?? {});
        } else {
          this.createRemoteState(config, settings[name] ?? {});
        }
      }

      this.remoteNames.set(incomingNames);
      this.diskUsage.prefetch(incomingNames);
    } catch (error) {
      if (!isAbortError(error))
        console.error('[RemoteFacadeService] Error loading remotes:', error);
    } finally {
      this.isLoading.set(false);
      if (!scope.signal.aborted && this.catalogue() === 'unread') {
        this.catalogue.set('read');
        this.settleTimer = setTimeout(() => this.catalogue.set('settled'), ENGINE_START_MS);
      }
    }
  }

  // --- Layout Operations ---

  async saveCurrentLayout(backendName: string, newNames: string[]): Promise<void> {
    const activeNames = new Set(this.remoteNames());
    await this.persistLayout(backendName, {
      order: newNames,
      hidden: this._remoteLayout().hidden.filter(name => activeNames.has(name)),
    });
  }

  async toggleRemoteVisibility(backendName: string, remoteName: string): Promise<void> {
    const currentLayout = this._remoteLayout();
    const hiddenSet = new Set(currentLayout.hidden);

    if (hiddenSet.has(remoteName)) {
      hiddenSet.delete(remoteName);
    } else {
      hiddenSet.add(remoteName);
    }

    const activeNames = new Set(this.remoteNames());
    await this.persistLayout(backendName, {
      order: this.orderedNames(),
      hidden: Array.from(hiddenSet).filter(name => activeNames.has(name)),
    });
  }

  private async persistLayout(backendName: string, layout: RemotesLayout): Promise<void> {
    const options = this.appSettingsService.options();
    const allLayouts =
      (options?.['runtime.remote_layouts']?.value as unknown as BackendsRemotesLayout) || {};
    this._remoteLayout.set(layout);
    await this.appSettingsService.saveSetting('runtime', 'remote_layouts', {
      ...allLayouts,
      [backendName]: layout,
    });
  }

  refreshAll(): Promise<void> {
    return this.canLoad() ? this.fullRefresh.run() : Promise.resolve();
  }

  private async fetchAll(): Promise<void> {
    if (!this.canLoad()) return;
    const scope = this.scope;
    try {
      const results = await abortableRequest(scope.signal, () =>
        Promise.allSettled([
          this.loadRemotes(),
          this.statusService.refreshStatus(),
          this.activityService.refresh(),
          this.jobService.refreshJobs(),
        ])
      );
      if (!this.canLoad() || scope.signal.aborted) return;
      for (const result of results) {
        if (result.status === 'rejected' && !isAbortError(result.reason)) {
          console.error('[RemoteFacadeService] Failed to refresh remote data:', result.reason);
        }
      }
    } catch (error) {
      if (!isAbortError(error)) throw error;
    }
  }

  // --- Action State ---

  canEmptyTrash(remote: { name: string; type?: string }): boolean {
    return this.remoteService.hasFeature(remote.name, 'CleanUp');
  }

  async emptyTrash(
    remote: { name: string; type?: string; isLocal?: boolean },
    origin: Origin = 'dashboard'
  ): Promise<boolean> {
    const scope = this.scope;
    const confirmed = await this.notificationService.confirmModal(
      this.translate.instant('nautilus.modals.emptyTrash.title'),
      this.translate.instant('nautilus.modals.emptyTrash.message', { remote: remote.name }),
      'common.delete',
      'common.cancel',
      { icon: 'trash', color: 'warn' }
    );
    if (!confirmed || scope.signal.aborted) return false;

    try {
      await this.remoteOpsService.cleanup(this.rootOf(remote), undefined, origin);
      this.notificationService.showInfo(
        this.translate.instant('nautilus.notifications.trashEmptied')
      );
      return true;
    } catch (e) {
      this.notificationService.showError(
        this.translate.instant('nautilus.errors.emptyTrashFailed', {
          remote: remote.name,
          error: this.backendTranslation.translateBackendMessage(e),
        })
      );
      return false;
    }
  }

  /** The remote an error asks to sign in to again; null when it asks for none that is set up here. */
  remoteToSignIn(error: string | null | undefined): string | null {
    const { key, params } = this.backendTranslation.parseLocalizedError(error) ?? {};
    if (key !== 'backendErrors.remote.authExpired') return null;
    const remote = this.getRemote(params?.['remote'] ?? '');
    return remote && !isEnvironmentRemote(remote.config) ? remote.name : null;
  }

  /** The remote signs in on a page of its provider, and has done so before. */
  canSignInAgain(remote: Remote): boolean {
    return !!remote.config['token'] && !isEnvironmentRemote(remote.config);
  }

  /** Signs in to a remote again; the answer comes when the dialog has closed. */
  async signInAgain(remoteName: string): Promise<void> {
    await firstValueFrom(
      this.modalService
        .openRemoteConfig({
          remoteName,
          remoteType: this.getRemote(remoteName)?.type,
          editTarget: 'remote',
          signIn: true,
        })
        .afterClosed(),
      { defaultValue: undefined }
    );
  }

  /** Creates the public link of `path` in `root` (a remote with its colon) and copies it. */
  async copyPublicLink(root: string, path: string): Promise<void> {
    try {
      const { url } = await this.remoteOpsService.getPublicLink(root, path);
      if (!url) throw new Error('No link was returned');
      if (this.clipboard.copy(url)) {
        this.notificationService.showSuccess(this.translate.instant('common.copied'));
      } else {
        this.notificationService.showError(this.translate.instant('common.copyFailed'));
      }
    } catch (error) {
      console.error('Failed to get public link:', error);
      this.notificationService.showError(
        this.translate.instant('fileBrowser.properties.failGetLink')
      );
    }
  }

  /** The root rclone knows a remote by: a local path as it is, a remote with its colon. */
  private rootOf(remote: { name: string; isLocal?: boolean }): string {
    return remote.isLocal ? remote.name : this.pathService.normalizeRemoteForRclone(remote.name);
  }

  /**
   * Asks how to list `path` of `root` (a local path, or a remote with its colon) and writes the
   * listings. Returns true once they are written.
   */
  async generateIndex(root: string, path: string, origin: Origin): Promise<boolean> {
    const scope = this.scope;
    const ref = this.modalService.openIndexCreate<Record<string, ConfigValue>>({
      target: pathUtils.joinPath(root, path),
    });
    const options = await firstValueFrom(ref.afterClosed());
    // The backend that was shown when the dialog opened is not the one to write to anymore.
    if (!options || scope.signal.aborted) return false;

    try {
      await this.remoteOpsService.generateIndex(root, path, options, origin);
      return true;
    } catch (e) {
      this.notificationService.showError(
        this.translate.instant('nautilus.errors.indexFailed', {
          error: this.backendTranslation.translateBackendMessage(e),
        })
      );
      return false;
    }
  }

  /** Asks for confirmation, then deletes the saved settings (profiles, automations) of a remote. */
  async resetSettings(remoteName: string): Promise<void> {
    if (!remoteName) return;
    const confirmed = await this.notificationService.confirmModal(
      this.translate.instant('home.resetRemote.title'),
      this.translate.instant('home.resetRemote.message', { name: remoteName }),
      'common.yes',
      'common.no',
      { icon: 'rotate-right', color: 'warn' }
    );
    if (!confirmed) return;
    try {
      // The backend unschedules the automations and emits the change events this facade and the
      // automation store listen to; AppSettingsService shows the success toast.
      await this.appSettingsService.resetRemoteSettings(remoteName);
    } catch (error) {
      // The settings service has already told the user.
      console.error('Reset settings failed:', error);
    }
  }

  async executeAction<T>(
    remoteName: string,
    action: RemoteAction,
    operation: () => Promise<T>,
    profileName?: string,
    operationType?: PrimaryActionType
  ): Promise<T> {
    const entry = { type: action, profileName, operationType };
    this.addAction(remoteName, entry);
    try {
      return await operation();
    } finally {
      this.removeAction(remoteName, entry);
    }
  }

  private addAction(remoteName: string, entry: ActionState): void {
    this.requests.update(state => ({
      ...state,
      [remoteName]: [...(state[remoteName] ?? []), entry],
    }));
  }

  private removeAction(remoteName: string, entry: ActionState): void {
    this.requests.update(state => {
      const actions = state[remoteName];
      if (!actions?.includes(entry)) return state;
      const next = { ...state };
      const remaining = actions.filter(action => action !== entry);
      if (remaining.length) next[remoteName] = remaining;
      else delete next[remoteName];
      return next;
    });
  }

  // --- Operations ---

  async startJob(
    remoteName: string,
    opType: SyncOperationType | 'mount' | 'serve',
    profileName: string,
    source: Origin = 'dashboard',
    noCache?: boolean
  ): Promise<void> {
    if (!profileName) {
      throw new Error(
        `Cannot start ${opType} on ${remoteName}: no profile specified. Pick a profile first.`
      );
    }
    const settings = this.getRemoteSettings(remoteName);
    const configKey = REMOTE_CONFIG_KEYS[
      opType as keyof typeof REMOTE_CONFIG_KEYS
    ] as keyof RemoteSettings;
    const profiles = settings[configKey] as Record<string, Record<string, unknown>> | undefined;

    if (!profiles?.[profileName]) {
      throw new Error(
        `Configuration for ${opType} profile '${profileName}' not found on ${remoteName}.`
      );
    }

    await this.executeAction(
      remoteName,
      opType as RemoteAction,
      () =>
        this.jobService.trackStart(profileKey(remoteName, opType, profileName), () =>
          this.dispatchJobStart(opType, remoteName, profileName, source, noCache)
        ),
      profileName,
      opType
    );
  }

  private dispatchJobStart(
    opType: SyncOperationType | 'mount' | 'serve',
    remoteName: string,
    profile: string,
    source: Origin,
    noCache?: boolean
  ): Promise<unknown> {
    if (opType === 'mount') {
      return this.mountService.mountRemoteProfile(remoteName, profile, source, noCache);
    }
    if (opType === 'serve') {
      return this.serveService.startServeProfile(remoteName, profile);
    }

    const label = BATCH_OP_LABELS[opType];
    if (!label) throw new Error(`Unsupported operation: ${opType}`);

    return this.jobService.startProfileBatch(label, {
      remoteName,
      profileName: profile,
      source,
      noCache,
    });
  }

  async stopJob(
    remoteName: string,
    type: JobActionType,
    serveId: string | undefined,
    profileName: string | undefined
  ): Promise<void> {
    // A mount or serve that no profile started (one that came back through the file manager) is
    // stopped without a name; a job type without a profile would stop every group of it.
    if (!profileName && !serveId && type !== 'mount' && type !== 'serve') {
      throw new Error(
        `Cannot stop ${type} on ${remoteName}: no profile specified. Pick a profile first.`
      );
    }
    const trackerOpType = OPERATION_TYPE_KEYS.has(type) ? (type as PrimaryActionType) : undefined;
    await this.executeAction(
      remoteName,
      'stop',
      () => this.dispatchJobStop(remoteName, type, serveId, profileName),
      profileName,
      trackerOpType
    );
  }

  private async dispatchJobStop(
    remoteName: string,
    type: JobActionType,
    serveId?: string,
    profileName?: string
  ): Promise<void> {
    if (type === 'serve') {
      const idToStop =
        serveId ??
        this.serveService.getServesForRemoteProfile(remoteName, profileName).find(isProfileScoped)
          ?.id;
      if (!idToStop) throw new Error('Serve ID required to stop serve');
      await this.serveService.stopServe(idToStop, remoteName);
      return;
    }

    if (type === 'mount') {
      const mountPoint = this.mountService
        .getMountsForRemoteProfile(remoteName, profileName)
        .find(isProfileScoped)?.mount_point;
      if (!mountPoint) throw new Error(`Active mount not found for ${remoteName}`);
      await this.mountService.unmountRemote(mountPoint, remoteName);
      return;
    }

    const groups = new Set(
      this.jobService
        .getActiveJobsForRemote(remoteName, profileName)
        .filter(job => job.job_type === type && isProfileScoped(job))
        .map(job => job.group)
        .filter((group): group is string => !!group)
    );
    await Promise.all([...groups].map(group => this.jobService.stopJobsByGroup(group)));
  }

  async deleteRemote(remoteName: string): Promise<void> {
    const backendName = this.backendService.activeBackend();
    await this.executeAction(remoteName, 'delete', async () => {
      await this.remoteService.deleteRemote(remoteName, backendName);
      await this.loadRemotes();
    });
  }

  async openRemoteInFiles(
    remoteName: string,
    pathOrOperation?: string,
    profileName?: string,
    operationType?: PrimaryActionType
  ): Promise<void> {
    let path = pathOrOperation ?? '';

    if (OPERATION_TYPE_KEYS.has(path)) {
      const settings = this.getRemoteSettings(remoteName);
      const configKey = REMOTE_CONFIG_KEYS[path as keyof typeof REMOTE_CONFIG_KEYS];
      const profiles = settings[configKey as keyof RemoteSettings] as ProfileConfigMap | undefined;
      const profile = profileName ? profiles?.[profileName] : Object.values(profiles ?? {})[0];
      const rclone = getRcloneCfg(profile) ?? profile;
      const destination = extractProfileDest(rclone) ?? extractProfileSource(rclone);
      path = typeof destination === 'string' ? destination : '';
    }

    if (this.pathService.isLocalPath(path) || path.startsWith('saf://')) {
      await this.executeAction(
        remoteName,
        'open',
        () => this.fileSystemService.openInFiles(path),
        profileName,
        operationType
      );
    } else {
      await this.executeAction(
        remoteName,
        'open',
        async () => {
          const { remote: targetRemoteName, path: relativePath } =
            this.pathService.splitFsPath(path);
          await this.nautilusService.newNautilusWindow(
            targetRemoteName || remoteName,
            relativePath
          );
        },
        profileName,
        operationType
      );
    }
  }

  async cloneRemote(remoteName: string): Promise<RemoteSettings | null> {
    const base = this.remoteStates.get(remoteName)?.config();
    if (!base) return null;

    const newName = findCloneName(base.name, this.remoteStates.keys());
    const settings = structuredClone(this.getRemoteSettings(remoteName)) as RemoteSettings;
    const retargetedSettings = retargetProfilesRemote(settings, remoteName, newName);

    return {
      ...retargetedSettings,
      config: { ...base, name: newName },
      name: newName,
    };
  }

  async deleteJob(jobId: number): Promise<void> {
    await this.jobService.deleteJob(jobId);
  }

  private createRemoteState(config: RemoteConfig, settings: RemoteSettings): void {
    const name = config.name;
    const configState = signal(config);
    const settingsState = signal(settings ?? {}, { equal: deepEqual });
    const state: RemoteState = {
      config: configState,
      settings: settingsState,
      remote: this.createRemoteSignal(name, configState, settingsState),
    };
    this.remoteStates.set(name, state);
  }

  private createRemoteSignal(
    name: string,
    configState: Signal<RemoteConfig>,
    settingsState: Signal<RemoteSettings>
  ): Signal<Remote> {
    // Group stores emit for all remotes. Preserve unchanged per-remote inputs across polls.
    const jobs = computed(() => this.jobService.jobsByRemote()[name] ?? [], {
      equal: areJobListsEqual,
    });
    const mounts = computed(() => this.mountService.mountsByRemote()[name] ?? [], {
      equal: deepEqual,
    });
    const serves = computed(() => this.serveService.servesByRemote()[name] ?? [], {
      equal: deepEqual,
    });
    const profiles = computed(() => readRemoteProfiles(settingsState()));
    const status = computed(() =>
      buildRemoteProfileStatus({
        profiles: profiles(),
        jobs: jobs(),
        mounts: mounts(),
        serves: serves(),
      })
    );
    return computed(() => ({
      name,
      type: configState().type,
      config: configState(),
      primaryActions: profiles().primaryActions,
      syncActions: profiles().syncActions,
      status: { ...status(), diskUsage: this.diskUsage.usage(name)() },
      features: this.remoteService.getFeaturesSignal(name)(),
    }));
  }
}
