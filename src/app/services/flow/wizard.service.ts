import { Injectable, Injector, inject } from '@angular/core';
import { toObservable } from '@angular/core/rxjs-interop';
import { filter, firstValueFrom, map, skipWhile, timeout } from 'rxjs';
import {
  AppConfig,
  BATCH_OP_LABELS,
  DEFAULT_PROFILE_NAME,
  JOB_STATUS,
  REMOTE_CONFIG_KEYS,
  JobInfo,
  LocalDrive,
  MountedRemote,
  PrimaryActionType,
  ProfileConfig,
  QuickRun,
  QuickRunInput,
  RepairSheetType,
  SyncOperationType,
  quickRunIdOf,
} from '@app/types';
import { isMobile } from '../infrastructure/platform/api-client.service';
import { TauriBaseService } from '../infrastructure/platform/tauri-base.service';
import { PathService } from '../infrastructure/platform/path.service';
import { RemoteFacadeService } from '../facade/remote-facade.service';
import { PathInspectionService } from '../infrastructure/platform/path-inspection.service';
import { SystemInfoService } from '../infrastructure/system/system-info.service';
import { BackendService } from '../infrastructure/system/backend.service';
import { SystemHealthService } from '../infrastructure/maintenance/system-health.service';
import { AppSettingsService } from '../settings/app-settings.service';
import { FileSystemService } from '../operations/file-system.service';
import { WindowsMountTargetService } from '../operations/windows-mount-target.service';
import { RemoteManagementService } from '../remote/remote-management.service';
import { RemoteDiskUsageService } from '../remote/remote-disk-usage.service';
import { NAMES_ONLY, RemoteFileOperationsService } from '../remote/remote-file-operations.service';
import { RemotePresetsService } from '../remote/remote-presets';
import { JobManagementService } from '../operations/job-management.service';
import { MountManagementService } from '../operations/mount-management.service';
import { VfsService } from '../operations/vfs.service';
import { ServeManagementService } from '../operations/serve-management.service';
import { QuickRunService } from './quick-run.service';
import { WorkflowStorageService } from './workflow-storage.service';
import { findUniqueName } from '../remote/utils/unique-name.util';
import { generatePrefixedId } from 'src/app/shared/utils';
import { getAppCfg } from 'src/app/shared/utils/profile-config.util';
import { buildChain, standaloneProfile } from 'src/app/shared/utils/workflow-chain.util';
import { FILE_REPORT_OPERATIONS } from 'src/app/shared/utils/job-report.util';
import {
  ChainJob,
  ExistingSetup,
  WIZARD_OPERATIONS,
  WizardDestinationSetting,
  WizardGoalId,
  WizardNetwork,
  WizardPlan,
  WizardPresets,
  WizardProfileSave,
  WizardSchedule,
  WizardSetupKind,
  PreviewResult,
  asDryRun,
  buildPlanProfile,
  buildPreview,
  describeSetup,
  fsPath,
  isLoopbackHost,
} from 'src/app/shared/utils/wizard.util';

export interface WizardRemote {
  readonly name: string;
  readonly type: string;
}

/** Where the wizard runs, which decides the words it uses and the options it offers. */
export interface WizardEnvironment {
  readonly remotes: readonly WizardRemote[];
  /** Home folder of the machine rclone runs on, when rclone reports one. */
  readonly home?: string;
  readonly homeFree?: number;
  /** The files live on another machine: the server web UI or a remote rclone backend. */
  readonly isRemoteHost: boolean;
  /** rclone runs on Android, so a mount goes to the Files app. */
  readonly isAndroid: boolean;
  /** A mount can go to a drive letter (Windows with a local rclone). */
  readonly canUseDriveLetter: boolean;
  /** This is the app itself, whose schedules run only while it is open; a server always runs. */
  readonly isApp: boolean;
  readonly isPhone: boolean;
  /** "Start with the computer" (or the phone) exists on this build. */
  readonly canStartOnLogin: boolean;
  readonly startsOnLogin: boolean;
}

/** What the wizard learns from starting what it saved. */
export interface WizardExecution {
  readonly executeId?: string;
  readonly serveAddr?: string;
  readonly mountPoint?: string;
}

export interface WizardSettings {
  /** Opens the wizard when a new cloud has been added. */
  readonly afterRemote: boolean;
  /** Where to keep a setup; `auto` follows the place the wizard was opened from. */
  readonly destination: WizardDestinationSetting;
}

/** What tells one setup from another when asking how it is doing. */
export type SetupIdentity = Pick<ExistingSetup, 'kind' | 'id' | 'name' | 'remoteName'>;

/** What it takes to take a setup back: its name, for a Quick Run its id, for a profile what it changed. */
export interface WizardSetupRef extends Pick<
  WizardProfileSave,
  'replacedDefault' | 'addedHelpers'
> {
  readonly name: string;
  readonly destination?: WizardSetupKind;
  readonly quickRun?: { readonly id: string };
  readonly execution?: WizardExecution | null;
}

export interface WizardApplyResult extends WizardSetupRef {
  readonly destination: WizardSetupKind;
  /** The name of the Quick Run or of the profile that was saved. */
  readonly name: string;
  readonly quickRun?: QuickRun;
  /** Null when it was only saved. */
  readonly execution: WizardExecution | null;
  /** The first two-way run finished and the next runs no longer rebuild the listings. */
  readonly firstRunDone?: boolean;
}

/** A mount stays because files saved in it are not in the cloud yet. */
export class UploadsWaitingError extends Error {
  constructor() {
    super('Files in the mount are still being uploaded');
  }
}

const ORIGIN = 'quickrun';

/** A folder as rclone's file operations take it: the fs and the path in it. */
interface FolderRef {
  readonly root: string;
  readonly relative: string;
}

/** A job that was started shows up in the list within this long, or it is taken as lost. */
const JOB_APPEARS_WITHIN_MS = 30_000;
const HOME_LABEL = 'titlebar.home';

/** The setting of `general` that starts the app together with this device. */
const startSetting = (): string => (isMobile() ? 'start_on_boot' : 'start_on_startup');

/**
 * Real data and actions behind the "What do you want to do?" wizard. Everything it shows comes
 * from rclone or the system; nothing is estimated.
 */
@Injectable({ providedIn: 'root' })
export class WizardService extends TauriBaseService {
  private readonly injector = inject(Injector);
  private readonly remoteManagement = inject(RemoteManagementService);
  private readonly diskUsage = inject(RemoteDiskUsageService);
  private readonly fileOps = inject(RemoteFileOperationsService);
  private readonly presetsService = inject(RemotePresetsService);
  private readonly systemInfo = inject(SystemInfoService);
  private readonly systemHealth = inject(SystemHealthService);
  private readonly backend = inject(BackendService);
  private readonly appSettings = inject(AppSettingsService);
  private readonly remoteFacade = inject(RemoteFacadeService);
  private readonly paths = inject(PathService);
  private readonly pathInspection = inject(PathInspectionService);
  private readonly fileSystem = inject(FileSystemService);
  private readonly windowsMountTarget = inject(WindowsMountTargetService);
  private readonly quickRuns = inject(QuickRunService);
  private readonly workflows = inject(WorkflowStorageService);
  private readonly jobs = inject(JobManagementService);
  private readonly mounts = inject(MountManagementService);
  private readonly serves = inject(ServeManagementService);
  private readonly vfs = inject(VfsService);

  /**
   * Mounting needs FUSE (or WinFsp) and it is not installed. Live, not part of the environment
   * the wizard loads once: installing the plugin from the review clears the warning.
   */
  readonly mountPluginMissing = this.systemHealth.mountPluginMissing;
  /** The user turned the mount plugin check off, so a missing plugin warns but does not block. */
  readonly mountPluginCheckSkipped = this.systemHealth.skipMountPluginCheck;

  async loadEnvironment(): Promise<WizardEnvironment> {
    const [configs, home, startOnLogin] = await Promise.all([
      this.remoteManagement.getAllRemoteConfigs(),
      this.home(),
      this.appSettings.getSettingValue<boolean>(`general.${startSetting()}`),
    ]);
    const remotes = Object.entries(configs).map(([name, config]) => ({
      name,
      type: String((config as { type?: unknown } | null)?.type ?? ''),
    }));
    return {
      remotes,
      home,
      // The drive list leaves the space of a folder that is not a mount point at 0; rclone knows.
      homeFree: home ? await this.localFree(home) : undefined,
      isRemoteHost: this.isRemoteHost(),
      isAndroid: this.backend.isAndroid(),
      canUseDriveLetter: this.fileSystem.canSelectDriveLetter(),
      isApp: this.isTauri,
      isPhone: isMobile(),
      canStartOnLogin: startOnLogin !== undefined,
      startsOnLogin: startOnLogin === true,
    };
  }

  /** Home folder of the machine rclone runs on, when rclone reports one. */
  async home(): Promise<string | undefined> {
    const drives = await this.remoteManagement.getLocalDrives().catch((): LocalDrive[] => []);
    return (drives.find(d => d.label === HOME_LABEL) ?? drives[0])?.name || undefined;
  }

  /** The files live on another machine: the server web UI or a remote rclone backend. */
  isRemoteHost(): boolean {
    return !this.isTauri || !this.backend.isLocalBackend();
  }

  /** Used and free bytes on the remote; empty when the backend does not report them. */
  async cloudUsage(remoteName: string): Promise<{ used?: number; free?: number }> {
    try {
      const usage = await this.diskUsage.load(remoteName);
      return { used: usage?.used, free: usage?.free };
    } catch {
      return {};
    }
  }

  /** Free bytes on the disk that holds `dir`, or on its closest existing parent. */
  async localFree(dir: string): Promise<number | undefined> {
    let current = dir;
    for (let depth = 0; current && depth < 32; depth++) {
      const free = (await this.localUsage(current))?.free;
      if (free !== undefined) {
        return free;
      }
      const parent = this.paths.getParentPath(current);
      if (!parent || parent === current) {
        return undefined;
      }
      current = parent;
    }
    return undefined;
  }

  /**
   * The file manager's own way first (`operations/about` on the local path), `core/du` second.
   * A folder that does not exist yet fails both, which is why `localFree` walks up to its parent.
   */
  async localUsage(dir: string): Promise<{ free: number; total?: number } | undefined> {
    const { root, relative } = this.paths.splitLocalForStat(dir);
    let aboutError: unknown;
    try {
      const { free, total } = await this.fileOps.getDiskUsage(root, relative, ORIGIN);
      if (typeof free === 'number') return { free, total };
    } catch (error) {
      aboutError = error;
    }
    try {
      const { free, total } = await this.systemInfo.getLocalDiskUsage(dir);
      if (typeof free === 'number') return { free, total };
    } catch (error) {
      console.debug('[Wizard] No free space for', dir, { about: aboutError, du: error });
    }
    return undefined;
  }

  /** Total bytes under an rclone path, local or remote; undefined when it cannot be measured. */
  async folderSize(fs: string): Promise<number | undefined> {
    try {
      return (await this.fileOps.getSize(fs, undefined, ORIGIN)).bytes;
    } catch {
      return undefined;
    }
  }

  /** Names of the visible folders right under a local folder. */
  async localFolders(dir: string): Promise<string[]> {
    const { root, relative } = this.paths.splitLocalForStat(dir);
    return this.listFolders(root, relative);
  }

  /** Whether a local folder is known not to exist; false when that cannot be told. */
  async isLocalFolderMissing(dir: string): Promise<boolean> {
    const { root, relative } = this.paths.splitLocalForStat(dir.trim());
    if (!relative) return false;
    try {
      return (await this.fileOps.getStat(root, relative, NAMES_ONLY, ORIGIN)).item === null;
    } catch {
      return false;
    }
  }

  /** Reads the top folder of a cloud; throws what rclone says when it cannot. */
  async checkConnection(remoteName: string): Promise<void> {
    await this.fileOps.getRemotePaths(fsPath(remoteName, ''), '', NAMES_ONLY, ORIGIN);
  }

  private async listFolders(root: string, relative: string): Promise<string[]> {
    try {
      const { list } = await this.fileOps.getRemotePaths(
        root,
        relative,
        { ...NAMES_ONLY, dirsOnly: true },
        ORIGIN
      );
      return (list ?? [])
        .filter(entry => entry.IsDir && !entry.Name.startsWith('.'))
        .map(entry => entry.Name)
        .sort((a, b) => a.localeCompare(b));
    } catch {
      return [];
    }
  }

  /**
   * Where a new mount or download of this remote goes by default: a free drive letter for a
   * mount on Windows, otherwise the folder the app's settings choose.
   */
  async defaultLocalPath(remoteName: string, kind: 'mount' | 'copy'): Promise<string> {
    try {
      if (kind === 'mount') {
        const letter = await this.windowsMountTarget.defaultDriveLetter(remoteName);
        if (letter) return letter;
      }
      return await this.pathInspection.resolveDefaultPath(remoteName, kind);
    } catch {
      return '';
    }
  }

  /**
   * Where a phone finds the share. When rclone runs here, the addresses of this machine. For a
   * remote backend those would be the wrong ones and rclone reports none of its own, so it is the
   * address the app connects to it with, unless that one only works from this machine (an SSH
   * tunnel to `localhost`).
   */
  async network(): Promise<WizardNetwork | null> {
    if (!this.backend.isLocalBackend()) {
      const active = this.backend.backends().find(b => b.name === this.backend.activeBackend());
      const host = active?.host.trim();
      return host && !isLoopbackHost(host) ? { addresses: [host], viaBackend: true } : null;
    }
    try {
      const { hostName, addresses } = await this.systemInfo.getLocalAddresses();
      return { hostName, addresses };
    } catch (error) {
      console.debug('[Wizard] No network addresses:', error);
      return null;
    }
  }

  /**
   * Whether a port on the machine rclone runs on is free to listen on. `null` when that is not
   * known: rclone runs elsewhere, or this build has no such check (rclone built into the app).
   */
  async portFree(port: number): Promise<boolean | null> {
    if (!this.backend.isLocalBackend()) return null;
    try {
      return await this.invokeCommand<boolean>('check_port_available', { port });
    } catch {
      return null;
    }
  }

  /** The first free port from `from` upward, for a port that is taken; `null` when unknown. */
  async nextFreePort(from: number): Promise<number | null> {
    if (!this.backend.isLocalBackend()) return null;
    try {
      return await this.invokeCommand<number>('find_available_port', { startPort: from });
    } catch {
      return null;
    }
  }

  /** Presets a new remote of this type gets on this system: VFS cache, mount type and options. */
  presets(remoteType: string): WizardPresets {
    const { vfs, mount } = this.presetsService.resolvePresets(remoteType);
    return { vfs, mount };
  }

  canInstallFor(error: unknown): boolean {
    const text = error instanceof Error ? error.message : String(error);
    return this.systemHealth.canInstallFor(this.backendTranslation.parseLocalizedError(text)?.key);
  }

  installMountPlugin(): void {
    void this.systemHealth.showRepairSheet({ type: RepairSheetType.MOUNT_PLUGIN });
  }

  /**
   * Runs the operation once as a dry run and reports what it would change. The temporary Quick
   * Run is removed afterwards, whatever the outcome.
   */
  async preview(
    input: QuickRunInput,
    previewName: string,
    onStarted?: (executeId: string) => void
  ): Promise<PreviewResult | null> {
    const runnable = await this.previewable(input);
    const saved = await this.quickRuns.save({ ...asDryRun(runnable), name: previewName });
    if (!saved) return null;
    try {
      const execution = await this.quickRuns.start(saved.id);
      if (!execution) return null;
      onStarted?.(execution.executeId);
      const job = await this.waitForJob(execution.executeId);
      if (job.status === JOB_STATUS.Failed) throw new Error(job.error || job.stats.lastError);
      // A sync, copy or move keeps a report of every file; the report is gone with the job.
      const report = FILE_REPORT_OPERATIONS.has(runnable.operationType)
        ? await this.jobs.getJobReport(job.jobid).catch(() => null)
        : null;
      // The job list carries a finished job without its file rows.
      const stats = await this.jobs.getJobStats(job.jobid, job.execute_id).catch(() => null);
      return buildPreview(runnable.operationType, { ...job.stats, ...stats }, report);
    } finally {
      await this.quickRuns.remove(saved.id);
    }
  }

  /**
   * Bisync cannot run, not even dry, while one of its folders does not exist. Its first run then
   * only fills the new folder, so the dry run is a copy from the folder that is there.
   */
  private async previewable(input: QuickRunInput): Promise<QuickRunInput> {
    if (input.operationType !== 'bisync') return input;
    const { path1, path2 } = input.config.rclone as { path1?: string; path2?: string };
    if (!path1 || !path2) return input;
    const [localMissing, cloudMissing] = await Promise.all([
      this.isMissing(this.paths.splitLocalForStat(path1)),
      this.isMissing(this.cloudFolder(path2)),
    ]);
    if (localMissing === cloudMissing) return input;
    const [srcFs, dstFs] = cloudMissing ? [path1, path2] : [path2, path1];
    return {
      ...input,
      operationType: 'copy',
      config: { ...input.config, rclone: { srcFs, dstFs } },
    };
  }

  /** The folder is known not to exist; a remote that cannot tell counts as having it. */
  private async isMissing({ root, relative }: FolderRef): Promise<boolean> {
    if (!relative) return false;
    try {
      return (await this.fileOps.getStat(root, relative, undefined, ORIGIN)).item === null;
    } catch {
      return false;
    }
  }

  private cloudFolder(fs: string): FolderRef {
    const { remote, path } = this.paths.splitFsPath(fs);
    return { root: this.paths.normalizeRemoteForRclone(remote), relative: path };
  }

  /** The first run of a two-way copy fails when its cloud folder does not exist yet. */
  private async createCloudFolder(input: QuickRunInput): Promise<void> {
    if (input.operationType !== 'bisync') return;
    const { root, relative } = this.cloudFolder(String(input.config.rclone['path2'] ?? ''));
    if (relative) await this.fileOps.makeDirectory(root, relative, ORIGIN);
  }

  /** A name that says what a setup does, for which cloud and for which folder. */
  suggestName(goal: WizardGoalId, remote: string, folder: string): string {
    const title = this.translate.instant(`modals.wizard.runNames.${goal}`, { remote });
    return this.quickRuns.generateUniqueQuickRunName(folder ? `${title} (${folder})` : title);
  }

  /** The wizard's own settings. */
  async settings(): Promise<WizardSettings> {
    const [afterRemote, destination] = await Promise.all([
      this.appSettings.getSettingValue<boolean>('wizard.after_remote'),
      this.appSettings.getSettingValue<string>('wizard.destination'),
    ]).catch(() => [undefined, undefined]);
    return {
      afterRemote: afterRemote !== false,
      destination: destination === 'quick_run' || destination === 'profile' ? destination : 'auto',
    };
  }

  saveAfterRemote(value: boolean): Promise<void> {
    return this.appSettings.saveSetting('wizard', 'after_remote', value);
  }

  /**
   * Saves the operation as a Quick Run or as a profile of the remote and, unless `start` is
   * false, starts it. A profile that cannot start is taken back, so that trying again does not
   * leave one more each time.
   */
  async apply(
    input: QuickRunInput,
    wizardPlan: WizardPlan,
    options: {
      destination?: WizardSetupKind;
      start?: boolean;
      startWithDevice?: boolean;
      onStarted?: (executeId: string) => void;
    } = {}
  ): Promise<WizardApplyResult | null> {
    await this.pathInspection
      .createRequiredDirectoriesForOperation(input.operationType, input.config.rclone)
      .catch(error => console.warn('[Wizard] Could not prepare the folders:', error));

    const { destination, start = true, onStarted } = options;
    const saved =
      destination === 'profile' ? await this.saveProfile(input) : await this.saveQuickRun(input);
    if (!saved) return null;
    if (options.startWithDevice) await this.startWithDevice();
    if (!start) return saved;
    await this.createCloudFolder(input).catch(error =>
      console.warn('[Wizard] Could not create the cloud folder:', error)
    );
    try {
      return await this.run(input, wizardPlan, saved, onStarted);
    } catch (error) {
      await this.undo(saved, input.remoteName, input.operationType).catch(undoError =>
        console.error('[Wizard] Could not take back what did not start:', undoError)
      );
      throw error;
    }
  }

  /**
   * Starts what was saved. The first run of a two-way copy is a part of setting it up, so this
   * waits until it has ended.
   */
  async run(
    { remoteName, operationType }: Pick<QuickRunInput, 'remoteName' | 'operationType'>,
    wizardPlan: WizardPlan,
    saved: WizardApplyResult,
    onStarted?: (executeId: string) => void
  ): Promise<WizardApplyResult> {
    const execution = saved.quickRun
      ? await this.quickRuns.start(saved.quickRun.id)
      : await this.startProfile(remoteName, operationType, saved.name);
    const result = { ...saved, execution };
    const executeId = execution?.executeId;
    if (executeId) onStarted?.(executeId);
    if (!executeId || !wizardPlan.firstRunResync) return result;
    // A job that is lost counts as a first run that did not finish.
    const job = await this.waitForJob(executeId).catch(() => undefined);
    return { ...result, firstRunDone: job?.status === JOB_STATUS.Completed };
  }

  /** Turns on the setting that starts the app together with the computer or the phone. */
  async startWithDevice(): Promise<void> {
    await this.appSettings
      .saveSetting('general', startSetting(), true)
      .catch(error => console.warn('[Wizard] Could not turn on start with the system:', error));
  }

  private async saveQuickRun(input: QuickRunInput): Promise<WizardApplyResult | null> {
    const quickRun = await this.quickRuns.save(input);
    return quickRun && { destination: 'quick_run', name: quickRun.name, quickRun, execution: null };
  }

  /**
   * The profile the wizard would save for this operation, against the profiles the remote has now
   * (so that its name is free), without saving it. Null for an operation with no profiles.
   */
  async planProfile(input: QuickRunInput): Promise<WizardProfileSave | null> {
    return buildPlanProfile(input, await this.remoteSettings(input.remoteName));
  }

  /** The remote's settings as the settings file holds them now. */
  private async remoteSettings(remoteName: string): Promise<Record<string, unknown>> {
    const all = await this.appSettings.getRemoteSettings();
    return all[remoteName] ?? {};
  }

  private async saveProfile(input: QuickRunInput): Promise<WizardApplyResult | null> {
    const profile = await this.planProfile(input);
    if (!profile) return null;
    const { settings, ...saved } = profile;
    await this.appSettings.saveRemoteSettings(input.remoteName, settings);
    return { destination: 'profile', ...saved, execution: null };
  }

  private async startProfile(
    remoteName: string,
    operationType: PrimaryActionType,
    profileName: string
  ): Promise<WizardExecution> {
    if (operationType === 'mount') {
      await this.mounts.mountRemoteProfile(remoteName, profileName, 'dashboard');
      return {};
    }
    if (operationType === 'serve') {
      const { addr } = await this.serves.startServeProfile(remoteName, profileName);
      return { serveAddr: addr };
    }
    const jobid = await this.jobs.startProfileBatch(
      BATCH_OP_LABELS[operationType as SyncOperationType],
      { remoteName, profileName, source: 'dashboard' }
    );
    return { executeId: (await this.waitForJobId(jobid))?.execute_id };
  }

  /**
   * Takes back what `apply` set up: stops what runs from it, then deletes the Quick Run or the
   * profile and puts back the Default profile it replaced. The files in the cloud and on this
   * computer are never touched, so a mount goes only once the files saved in it are uploaded.
   */
  async undo(
    result: WizardSetupRef,
    remoteName: string,
    operationType: PrimaryActionType
  ): Promise<void> {
    const { quickRun } = result;
    await this.finishUploads(
      quickRun
        ? this.mounts.mountedRemotes().filter(mount => quickRunIdOf(mount) === quickRun.id)
        : this.mounts.getMountsForRemoteProfile(remoteName, result.name)
    );
    if (quickRun) {
      await this.quickRuns.stop(quickRun.id);
      await this.quickRuns.remove(quickRun.id);
      if (this.quickRuns.quickRuns().some(q => q.id === quickRun.id)) {
        throw new Error('The Quick Run could not be removed');
      }
      return;
    }
    for (const mount of this.mounts.getMountsForRemoteProfile(remoteName, result.name)) {
      await this.mounts.unmountRemote(mount.mount_point, remoteName);
    }
    for (const serve of this.serves.getServesForRemoteProfile(remoteName, result.name)) {
      await this.serves.stopServe(serve.id, remoteName);
    }
    if (result.execution?.executeId) await this.cancel(result.execution.executeId);
    const configKey = REMOTE_CONFIG_KEYS[operationType];
    const settings = await this.remoteSettings(remoteName);
    const profiles = { ...(settings[configKey] as Record<string, unknown> | undefined) };
    delete profiles[result.name];
    if (result.replacedDefault) profiles[DEFAULT_PROFILE_NAME] = result.replacedDefault;
    const changed: Record<string, unknown> = { [configKey]: profiles };
    for (const [key, name] of Object.entries(result.addedHelpers ?? {})) {
      const helpers = { ...(settings[key] as Record<string, unknown> | undefined) };
      delete helpers[name];
      changed[key] = helpers;
    }
    await this.appSettings.saveRemoteSettings(remoteName, changed);
  }

  private async finishUploads(mounts: readonly MountedRemote[]): Promise<void> {
    const done = await Promise.all(mounts.map(({ fs }) => this.vfs.finishUploads(fs)));
    if (done.includes(false)) {
      throw new UploadsWaitingError();
    }
  }

  /**
   * Every Quick Run and profile the wizard can describe, in its own words. Profiles are read from
   * the settings of all remotes; the ones it could not have made are left out.
   */
  async loadSetups(remoteNames: readonly string[]): Promise<ExistingSetup[]> {
    await this.quickRuns.refresh();
    const all = this.remoteFacade.remoteSettings();
    const setups: ExistingSetup[] = [];
    for (const qr of this.quickRuns.quickRuns()) {
      const setup = describeSetup(
        {
          kind: 'quick_run',
          id: qr.id,
          name: qr.name,
          remoteName: qr.remoteName,
          operationType: qr.operationType,
          config: qr.config,
        },
        remoteNames
      );
      if (setup) setups.push(setup);
    }
    for (const [remoteName, settings] of Object.entries(all)) {
      for (const operationType of WIZARD_OPERATIONS) {
        const profiles = settings[REMOTE_CONFIG_KEYS[operationType]] as
          Record<string, unknown> | undefined;
        for (const [name, config] of Object.entries(profiles ?? {})) {
          const filterName = getAppCfg(config)?.filterProfile ?? DEFAULT_PROFILE_NAME;
          const filters = settings[REMOTE_CONFIG_KEYS.filter] as
            Record<string, unknown> | undefined;
          const setup = describeSetup(
            {
              kind: 'profile',
              name,
              remoteName,
              operationType,
              config,
              filter: filters?.[filterName],
            },
            remoteNames
          );
          if (setup) setups.push(setup);
        }
      }
    }
    return setups;
  }

  /**
   * Changes the schedule of something that is set up, and nothing else in it. Gives what it was,
   * so that the change can be taken back.
   */
  async changeApp(setup: ExistingSetup, change: (app: AppConfig) => AppConfig): Promise<AppConfig> {
    const { kind, id, name, remoteName, operationType } = setup;
    if (kind === 'quick_run') {
      const quickRun = this.quickRuns.quickRuns().find(one => one.id === id);
      if (!quickRun) throw new Error(`The Quick Run "${name}" is gone`);
      const { app } = quickRun.config;
      const saved = await this.quickRuns.save({
        ...quickRun,
        config: { ...quickRun.config, app: change(app) },
      });
      if (!saved) throw new Error(`The Quick Run "${name}" could not be saved`);
      return app;
    }
    const configKey = REMOTE_CONFIG_KEYS[operationType];
    const profiles = (await this.remoteSettings(remoteName))[configKey] as
      Record<string, ProfileConfig> | undefined;
    const profile = profiles?.[name];
    if (!profile) throw new Error(`The profile "${name}" is gone`);
    const app = profile.app ?? {};
    await this.appSettings.saveRemoteSettings(remoteName, {
      [configKey]: { ...profiles, [name]: { ...profile, app: change(app) } },
    });
    return app;
  }

  /** Saves the jobs as a workflow that runs them one after another, and gives its id. */
  async createChain(
    jobs: readonly ChainJob[],
    schedule: WizardSchedule,
    goOn: boolean,
    notify: boolean
  ): Promise<string> {
    const name = findUniqueName(
      jobs.map(job => job.name).join(' → '),
      this.workflows.workflows().map(workflow => workflow.name)
    );
    const text = (key: string): string => this.translate.instant(key, { name });
    const settings = this.remoteFacade.remoteSettings();
    const workflow = buildChain(
      {
        name,
        jobs,
        schedule,
        goOn,
        messages: notify
          ? {
              done: text('modals.wizard.chain.doneMessage'),
              failed: text('modals.wizard.chain.failedMessage'),
            }
          : null,
      },
      generatePrefixedId('wf'),
      text,
      job =>
        job.kind === 'new'
          ? job.options
          : standaloneProfile(settings[job.remoteName], job.operationType, job.name)
    );
    await this.workflows.saveWorkflow(workflow);
    return workflow.id;
  }

  /** The live job of an execution, for showing its progress. */
  job(executeId: string): JobInfo | undefined {
    return this.jobs.jobs().find(job => job.execute_id === executeId);
  }

  /** Stops the job of an execution, for a preview the user no longer wants to wait for. */
  async cancel(executeId: string): Promise<void> {
    const job = this.job(executeId);
    if (job && job.status === JOB_STATUS.Running) await this.jobs.stopJob(job.jobid);
  }

  /** Stops a dry run, whose job may not be in the list yet. */
  async cancelPreview(executeId: string): Promise<void> {
    try {
      await firstValueFrom(
        toObservable(this.jobs.jobs, { injector: this.injector }).pipe(
          filter(list => list.some(job => job.execute_id === executeId)),
          timeout(JOB_APPEARS_WITHIN_MS)
        )
      );
      await this.cancel(executeId);
    } catch (error) {
      console.warn('[Wizard] Could not stop the dry run:', error);
    }
  }

  /** The system folder picker, for the folder a Windows mount is made in. */
  pickFolder(initialPath?: string): Promise<string | null> {
    return this.fileSystem.selectFolder(false, initialPath);
  }

  /** Opens a local folder the way the rest of the app does: the system file manager, or our own browser. */
  openFolder(path: string): Promise<void> {
    return this.fileSystem.openInFiles(path);
  }

  /** The job with this id, once the list has it. */
  private waitForJobId(jobid: number): Promise<JobInfo | undefined> {
    return firstValueFrom(
      toObservable(this.jobs.jobs, { injector: this.injector }).pipe(
        map(list => list.find(job => job.jobid === jobid)),
        filter((job): job is JobInfo => !!job),
        timeout(10_000)
      )
    ).catch(() => undefined);
  }

  /**
   * Resolves once the job of this execution has stopped running. It fails when the job never shows
   * up in the list or leaves it before it stopped, so that the screen waiting for it does not hang
   * and the caller's cleanup runs.
   */
  private waitForJob(executeId: string): Promise<JobInfo> {
    return firstValueFrom(
      toObservable(this.jobs.jobs, { injector: this.injector }).pipe(
        map(list => list.find(job => job.execute_id === executeId)),
        skipWhile(job => !job),
        timeout({ first: JOB_APPEARS_WITHIN_MS }),
        map(job => {
          if (!job) throw new Error('The job left the list before it stopped.');
          return job;
        }),
        filter(job => job.status !== JOB_STATUS.Running)
      )
    );
  }
}
