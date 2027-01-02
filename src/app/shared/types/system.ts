export type PrimitiveValue = string | number | boolean | null;
export type ConfigValue = PrimitiveValue | PrimitiveValue[] | { [key: string]: ConfigValue };

// ── Rclone System Info ──────────────────────────────────────────────────────
export interface RcloneInfo {
  version: string;
  decomposed: number[];
  goVersion: string;
  os: string;
  arch: string;
  osVersion?: string | null;
  osKernel?: string | null;
  osArch?: string | null;
  isBeta: boolean;
  isGit: boolean;
  linking: string;
  goTags: string;
  pid: number | null;
}

export interface CheckResult {
  successful: string[];
  failed: Record<string, string>;
  retries_used: Record<string, number>;
}

export interface BandwidthLimitResponse {
  bytesPerSecond: number;
  bytesPerSecondRx: number;
  bytesPerSecondTx: number;
  rate: string;
  loading: boolean;
  error?: string;
}

export interface MemoryStats {
  Alloc: number;
  BuckHashSys: number;
  Frees: number;
  GCSys: number;
  HeapAlloc: number;
  HeapIdle: number;
  HeapInuse: number;
  HeapObjects: number;
  HeapReleased: number;
  HeapSys: number;
  MCacheInuse: number;
  MCacheSys: number;
  MSpanInuse: number;
  MSpanSys: number;
  Mallocs: number;
  OtherSys: number;
  StackInuse: number;
  StackSys: number;
  Sys: number;
  TotalAlloc: number;
}

export type RcloneStatus = 'active' | 'inactive' | 'error';

const SENSITIVE_KEYS = [
  'password',
  'pass',
  'session_id',
  '2fa',
  'secret',
  'endpoint',
  'token',
  'key',
  'credentials',
  'auth',
  'client_secret',
  'client_id',
  'api_key',
  'drive_id',
] as const;

/** Whether an option of this name holds something that is not shown to everyone. */
export const isSecretName = (name: string): boolean =>
  SENSITIVE_KEYS.some(key => name.toLowerCase().includes(key));

export interface AppEventPayload {
  status: string;
  message?: string;
  language?: string;
  data?: unknown; // Replaced any
}

export enum BackendUpdateStatus {
  Downloading = 'downloading',
  ReadyToRestart = 'readyToRestart',
  Available = 'available',
  Installing = 'installing',
}

export interface UpdatePolicy {
  installation:
    | 'macApp'
    | 'nsis'
    | 'msi'
    | 'portable'
    | 'server'
    | 'android'
    | 'appimage'
    | 'pacman'
    | 'deb'
    | 'rpm'
    | 'flatpak'
    | 'container'
    | 'unknown';
  canInstall: boolean;
  reason?: string | null;
  /** The AUR package that owns the executable. */
  package?: string;
  /** A command that updates an externally managed installation. */
  command?: string;
}

/** A release as the backend describes it: an update found, or the installed version. */
export interface UpdateMetadata {
  version: string;
  currentVersion: string;
  updateAvailable: boolean;
  releaseTag?: string;
  releaseNotes?: string;
  releaseDate?: string;
  releaseUrl?: string;
  channel?: string;
  /** The release is a pre-release. */
  prerelease?: boolean;
}

export interface UpdateInfo extends UpdateMetadata {
  status: BackendUpdateStatus;
  download?: DownloadStatus;
  installation?: UpdatePolicy;
}

/** The backend's updater state, complete enough to rebuild the view after a reload. */
export interface UpdaterSnapshot {
  update: UpdateInfo | null;
  checking: boolean;
  /** RFC 3339 time the last check finished. */
  lastCheckedAt?: string | null;
  /** Localized failure of the last check (rclone: or update). */
  error?: string | null;
  /** Localized note that outlives the action that caused it. */
  notice?: string;
}

export enum DownloadStateStatus {
  InProgress = 'inProgress',
  Complete = 'complete',
  Failed = 'failed',
}

export interface DownloadState {
  status: DownloadStateStatus;
  data?: string;
}

export interface DownloadStatus {
  downloadedBytes: number;
  totalBytes: number;
  percentage: number;
  state: DownloadState;
}

export interface UpdateResult {
  success: boolean;
  message?: string;
  manual?: boolean;
}

export interface SettingTab {
  label: string;
  icon: string;
  key: string;
}

export interface RcloneFlagMetadata {
  display_name?: string;
  label?: string;
  help_text?: string;
  description?: string;
  required?: boolean;
  engine_restart?: boolean;
  placeholder?: string;
  /** Kept with the settings but not shown in the preferences window. */
  hidden?: boolean;
  /** The `category.key` of an on/off setting that has to be on for this one to apply. */
  depends_on?: string;
  /** An environment variable sets this setting for this run: it cannot be changed here. */
  env_override?: boolean;
  /** The environment variable that overrides this setting, set or not (absent for secrets). */
  env_var?: string;
}

export interface SettingMetadata<T = ConfigValue> {
  value_type?: 'bool' | 'int' | 'string' | 'select' | 'bandwidth' | 'file' | 'folder' | 'string[]';
  default: T;
  value?: T;
  min?: number;
  max?: number;
  step?: number;
  options?: ConfigValue[];
  metadata?: RcloneFlagMetadata;
  reserved?: string[];
}

export interface SearchResult {
  category: string;
  key: string;
}

export enum RepairSheetType {
  MOUNT_PLUGIN = 'mount_plugin',
  RCLONE_PASSWORD = 'rclone_password',
  RCLONE_BINARY = 'rclone_binary',
  RCLONE_VERSION = 'rclone_version',
  RCLONE_AUTH = 'rclone_auth',
  RCLONE_PORT = 'rclone_port',
}

export interface LocalDiskUsage {
  free: number;
  total: number;
  used: number;
  dir?: string;
}

/** The names other devices can use to reach the machine the backend runs on. */
export interface LocalAddresses {
  hostName?: string | null;
  /** IPv4 addresses, a home or office network first. */
  addresses: string[];
}

export interface PendingChange {
  category: string;
  key: string;
  value: ConfigValue; // Replaced unknown
  metadata: SettingMetadata;
}

export type ViewId =
  | 'details'
  | 'about-app'
  | 'about-rclone'
  | 'app-update-settings'
  | 'rclone-update-settings'
  | 'credits'
  | 'legal'
  | 'release-notes'
  | 'memory'
  | 'debugging';

export interface OverlayView {
  id: ViewId;
}

/**
 * Host system power actions supported by the native power bridge (`execute_system_power`).
 */
export type SystemPowerAction = 'shutdown' | 'sleep' | 'lock' | 'hibernate';
