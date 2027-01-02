import type { PillTone } from './pill';
import { OPERATION_REGISTRY } from './operation-registry';
import { PrimaryActionType } from './operations';
import { ConfigValue } from './system';
import { RemoteProviderOverview } from './remotes';

// Dynamic extraction of FlagTypes based on registry
export type FlagType =
  | Extract<(typeof OPERATION_REGISTRY)[number], { isFlagType: true }>['key']
  | 'filter'
  | 'vfs'
  | 'backend';

// List is frozen
export const FLAG_TYPES = Object.freeze([
  ...OPERATION_REGISTRY.filter(op => op.isFlagType).map(op => op.key),
  'filter',
  'vfs',
  'backend',
]) as readonly FlagType[];

export type EditTarget = FlagType | 'remote' | 'runtimeRemote' | null;
export type SharedProfileType = FlagType | 'runtimeRemote';

export const LINKED_PROFILE_TYPES: ReadonlySet<string> = new Set<string>(
  OPERATION_REGISTRY.filter(op => op.hasLinkedProfiles).map(op => op.key)
);

export const PROFILE_ICONS: Readonly<Record<SharedProfileType, string>> = Object.freeze({
  ...Object.fromEntries(OPERATION_REGISTRY.map(op => [op.key, op.icon])),
  vfs: 'vfs',
  filter: 'filter',
  backend: 'database',
  runtimeRemote: 'gear',
} as Record<SharedProfileType, string>);

export const INTERACTIVE_REMOTES: ReadonlySet<string> = new Set([
  'jottacloud',
  'onedrive',
  'zoho',
  'seafile',
  'sugarsync',
  'iclouddrive',
  'internxt',
]);

// ─── Command Option types ───────────────────────────────────────────────────

export interface CommandOption {
  key: string;
  value: boolean | string | number | string[];
  label?: string;
  description?: string;
}

export const PREDEFINED_OPTIONS: readonly CommandOption[] = Object.freeze([
  {
    key: 'obscure',
    label: 'wizards.remoteConfig.predefinedOptions.obscure.label',
    description: 'wizards.remoteConfig.predefinedOptions.obscure.description',
    value: true,
  },
  {
    key: 'noObscure',
    label: 'wizards.remoteConfig.predefinedOptions.noObscure.label',
    description: 'wizards.remoteConfig.predefinedOptions.noObscure.description',
    value: true,
  },
  {
    key: 'nonInteractive',
    label: 'wizards.remoteConfig.predefinedOptions.nonInteractive.label',
    description: 'wizards.remoteConfig.predefinedOptions.nonInteractive.description',
    value: true,
  },
  {
    key: 'all',
    label: 'wizards.remoteConfig.predefinedOptions.all.label',
    description: 'wizards.remoteConfig.predefinedOptions.all.description',
    value: true,
  },
  {
    key: 'noOutput',
    label: 'wizards.remoteConfig.predefinedOptions.noOutput.label',
    description: 'wizards.remoteConfig.predefinedOptions.noOutput.description',
    value: true,
  },
]);

export interface RemoteConfigKeysRecord {
  mount: 'mountConfigs';
  sync: 'syncConfigs';
  copy: 'copyConfigs';
  bisync: 'bisyncConfigs';
  move: 'moveConfigs';
  serve: 'serveConfigs';
  check: 'checkConfigs';
  delete: 'deleteConfigs';
  copyurl: 'copyurlConfigs';
  archivecreate: 'archivecreateConfigs';
  cryptcheck: 'cryptcheckConfigs';
  index: 'indexConfigs';
  filter: 'filterConfigs';
  vfs: 'vfsConfigs';
  backend: 'backendConfigs';
  runtimeRemote: 'runtimeRemoteConfigs';
}

export const REMOTE_CONFIG_KEYS = Object.freeze({
  ...Object.fromEntries(
    OPERATION_REGISTRY.filter(op => op.configKey).map(op => [op.key, op.configKey])
  ),
  filter: 'filterConfigs',
  vfs: 'vfsConfigs',
  backend: 'backendConfigs',
  runtimeRemote: 'runtimeRemoteConfigs',
}) as unknown as Readonly<RemoteConfigKeysRecord>;

/**
 * A profile that was made but not saved, for a dialog to open with: it joins the profiles of the
 * remote as a new one, filled in and selected, and is saved with the dialog's own Save.
 */
export interface PendingProfile {
  /** The operation the profile belongs to (`mount`, `sync`…). */
  readonly type: string;
  readonly name: string;
  /** The settings to add, by config key (`mountConfigs`, `vfsConfigs`…), as the settings file keeps them. */
  readonly settings: Readonly<Record<string, Readonly<Record<string, unknown>>>>;
  /** Its remote has a Default profile of this operation that nobody set up; this one replaces it. */
  readonly replacesDefault?: boolean;
}

export interface UIOperationMetadata {
  label: string;
  icon: string;
  tone: PillTone;
  description?: string;
  typeLabel?: string;
  supportsVfs?: boolean;
  supportsProfiles?: boolean;
}

export const OPERATION_METADATA: Readonly<Record<string, UIOperationMetadata>> = Object.freeze({
  ...Object.fromEntries(
    OPERATION_REGISTRY.map(op => [
      op.key,
      {
        label: op.settingsLabel,
        icon: op.icon,
        tone: op.tone,
        description: op.settingsDescription,
        typeLabel: op.typeLabel,
        supportsVfs: op.supportsVfs,
        supportsProfiles: op.supportsProfiles,
      },
    ])
  ),
  vfs: {
    label: 'dashboard.appDetail.vfsOptions',
    icon: 'vfs',
    tone: 'accent',
    supportsProfiles: true,
  },
  filter: {
    label: 'dashboard.appDetail.filterOptions',
    icon: 'filter',
    tone: 'accent',
    supportsProfiles: true,
  },
  backend: {
    label: 'dashboard.appDetail.backendConfig',
    icon: 'server',
    tone: 'accent',
    supportsProfiles: true,
  },
  runtimeRemote: {
    label: 'dashboard.appDetail.runtimeRemoteOptions',
    icon: 'gear',
    tone: 'accent',
    supportsProfiles: true,
  },
});

export interface RemoteType {
  value: string;
  label: string;
  overview?: RemoteProviderOverview | null;
}

export interface RemoteConfigStepVisibility {
  type?: boolean;
  name?: boolean;
  advanced?: boolean;
  commands?: boolean;
}

export interface AppConfig {
  /** Read the local Windows source from a shadow copy. */
  useVss?: boolean;
  autoStart?: boolean;
  /** Seconds to wait after startup before the profile auto-starts. */
  autoStartDelay?: number;
  cronEnabled?: boolean;
  cronExpression?: string | null;
  watchEnabled?: boolean;
  watchDelay?: number;
  /** Seconds after the first change at which the job runs in any case; 0 for no limit. */
  watchMaxWait?: number;
  watchChangedOnly?: boolean;
  vfsProfile?: string;
  filterProfile?: string;
  backendProfile?: string;
  runtimeRemoteProfile?: string;
}

export const DEFAULT_PROFILE_NAME = 'Default';

/** Form keys of the Windows mount display options (an option's name or its Go field name). */
export const MOUNT_NETWORK_MODE_KEYS: readonly string[] = [
  'network_mode',
  'NetworkMode',
  'network-mode',
];
export const MOUNT_VOLUME_NAME_KEYS: readonly string[] = ['volname', 'VolName', 'VolumeName'];

export const APP_CONFIG_DEFAULTS: Readonly<Required<AppConfig>> = Object.freeze({
  useVss: false,
  autoStart: false,
  autoStartDelay: 0,
  cronEnabled: false,
  cronExpression: null,
  watchEnabled: false,
  watchDelay: 5,
  watchMaxWait: 0,
  watchChangedOnly: false,
  vfsProfile: DEFAULT_PROFILE_NAME,
  filterProfile: DEFAULT_PROFILE_NAME,
  backendProfile: DEFAULT_PROFILE_NAME,
  runtimeRemoteProfile: DEFAULT_PROFILE_NAME,
});

export interface ProfileConfig {
  app?: AppConfig;
  rclone?: {
    srcFs?: string | string[];
    dstFs?: string;
    path1?: string;
    path2?: string;
    fs?: string;
    mountPoint?: string;
    type?: string;
    addr?: string;
    [key: string]: ConfigValue | undefined;
  };
}

export interface MountConfig {
  app: AppConfig;
  rclone: {
    fs?: string;
    mountPoint?: string;
    mountType?: string;
    [key: string]: ConfigValue | undefined;
  };
}

export interface CopyConfig {
  app: AppConfig;
  rclone: {
    srcFs?: string | string[];
    dstFs?: string;
    createEmptySrcDirs?: boolean;
    [key: string]: ConfigValue | undefined;
  };
}

export interface SyncConfig {
  app: AppConfig;
  rclone: {
    srcFs?: string | string[];
    dstFs?: string;
    createEmptySrcDirs?: boolean;
    [key: string]: ConfigValue | undefined;
  };
}

// Replaced Record<string, any>
export type FilterConfig = Record<string, ConfigValue>;
export type VfsConfig = Record<string, ConfigValue>;
export type BackendConfig = Record<string, ConfigValue>;
export type RuntimeRemoteConfig = Record<string, ConfigValue>;

export interface MoveConfig {
  app: AppConfig;
  rclone: {
    srcFs?: string | string[];
    dstFs?: string;
    createEmptySrcDirs?: boolean;
    deleteEmptySrcDirs?: boolean;
    [key: string]: ConfigValue | undefined;
  };
}

export interface BisyncConfig {
  app: AppConfig;
  rclone: {
    path1?: string;
    path2?: string;
    dryRun?: boolean;
    resync?: boolean;
    resyncMode?: string;
    checkAccess?: boolean;
    checkFilename?: string;
    maxDelete?: number;
    maxDeleteRenamesAware?: boolean;
    force?: boolean;
    checkSync?: boolean | 'only';
    compare?: string;
    conflictLoser?: string;
    conflictResolve?: string;
    conflictSuffix?: string;
    createEmptySrcDirs?: boolean;
    removeEmptyDirs?: boolean;
    downloadHash?: boolean;
    filtersFile?: string;
    ignoreListingChecksum?: boolean;
    maxLock?: string;
    noSlowHash?: boolean;
    slowHashSyncOnly?: boolean;
    recover?: boolean;
    resilient?: boolean;
    workdir?: string;
    backupDir1?: string;
    backupDir2?: string;
    noCleanup?: boolean;
    [key: string]: ConfigValue | undefined;
  };
}

export interface ServeConfig {
  app: AppConfig;
  rclone: {
    fs?: string;
    type?: string;
    [key: string]: ConfigValue | undefined;
  };
}

export interface CheckConfig {
  app: AppConfig;
  rclone: {
    srcFs?: string | string[];
    dstFs?: string;
    download?: boolean;
    checkFileHash?: string;
    checkFileFs?: string;
    [key: string]: ConfigValue | undefined;
  };
}

export interface DeleteConfig {
  app: AppConfig;
  rclone: {
    srcFs?: string | string[];
    [key: string]: ConfigValue | undefined;
  };
}

export interface CopyurlConfig {
  app: AppConfig;
  rclone: {
    srcFs?: string | string[];
    dstFs?: string;
    autoFilename?: boolean;
    filenames?: string[];
    [key: string]: ConfigValue | undefined;
  };
}

export interface ArchivecreateConfig {
  app: AppConfig;
  rclone: {
    srcFs?: string | string[];
    dstFs?: string;
    format?: string;
    prefix?: string;
    fullPath?: boolean;
    [key: string]: ConfigValue | undefined;
  };
}

export interface CryptcheckConfig {
  app: AppConfig;
  rclone: {
    srcFs?: string | string[];
    dstFs?: string;
    [key: string]: ConfigValue | undefined;
  };
}

export interface IndexConfig {
  app: AppConfig;
  rclone: {
    /** The folders that get listings. */
    srcFs?: string | string[];
    output?: string[];
    maxDepth?: number;
    IncludeRule?: string[];
    ExcludeRule?: string[];
    dirTime?: string;
    noModTime?: boolean;
    linkIndex?: boolean;
    UseServerModTime?: boolean;
    rewrite?: boolean;
    [key: string]: ConfigValue | undefined;
  };
}

// A single remote's settings broken into sections used by the UI
export interface RemoteConfigSections {
  [remoteName: string]: unknown;

  mountConfigs?: Record<string, MountConfig>;
  copyConfigs?: Record<string, CopyConfig>;
  syncConfigs?: Record<string, SyncConfig>;
  moveConfigs?: Record<string, MoveConfig>;
  bisyncConfigs?: Record<string, BisyncConfig>;
  serveConfigs?: Record<string, ServeConfig>;
  checkConfigs?: Record<string, CheckConfig>;
  deleteConfigs?: Record<string, DeleteConfig>;
  copyurlConfigs?: Record<string, CopyurlConfig>;
  archivecreateConfigs?: Record<string, ArchivecreateConfig>;
  cryptcheckConfigs?: Record<string, CryptcheckConfig>;
  indexConfigs?: Record<string, IndexConfig>;

  filterConfigs?: Record<string, FilterConfig>;
  backendConfigs?: Record<string, BackendConfig>;
  vfsConfigs?: Record<string, VfsConfig>;
  runtimeRemoteConfigs?: Record<string, RuntimeRemoteConfig>;

  showOnTray: boolean;
}

export const REMOTE_NAME_REGEX = /^[A-Za-z0-9_\-.+@ ]+$/;

export interface RcConfigExample {
  Value: string;
  Help: string;
  /** A translation key: a second line under the label in a list of choices. */
  Description?: string;
  Provider?: string;
}

export interface RcConfigOption {
  Name: string;
  FieldName: string;
  /** Translation key base when `Name` collides with an unrelated option (e.g. `bisync_max_delete`). */
  TranslationKey?: string;
  Help: string;
  Provider?: string;
  Groups?: string;
  Default?: ConfigValue;
  Value?: ConfigValue;
  Examples?: RcConfigExample[];
  Hide?: number;
  Required?: boolean;
  IsPassword?: boolean;
  NoPrefix?: boolean;
  Advanced?: boolean;
  Exclusive?: boolean;
  Sensitive?: boolean;
  /** The value is a program rclone runs on the machine it runs on. */
  Exec?: boolean;
  /** The value is a path on the machine rclone runs on, which it reads or writes. */
  IsPath?: boolean;
  DefaultStr: string;
  ValueStr?: string;
  Type: string;
}

export interface RcConfigQuestionResponse {
  State: string;
  Option: RcConfigOption | null;
  Error: string;
  Result?: string;
}

export interface InteractiveFlowState {
  isActive: boolean;
  question: RcConfigQuestionResponse | null;
  answer: string | boolean | number | null;
  isProcessing: boolean;
}

export interface Entry {
  IsBucket?: boolean;
  ID: string;
  IsDir: boolean;
  MimeType: string;
  ModTime: string;
  Name: string;
  Path: string;
  Size: number;
  Starred?: boolean;
  Metadata?: Record<string, string>;
}

export function createMinimalEntry(path: string, name?: string, size = 0): Entry {
  return {
    ID: '',
    IsDir: false,
    MimeType: '',
    ModTime: '',
    Name: name ?? path.split('/').filter(Boolean).pop() ?? path,
    Path: path,
    Size: size,
  };
}

export interface LocalDrive {
  id: string;
  name: string; // The path used for rclone
  label: string;
  total_space: number;
  file_system: string;
}

export interface ExplorerRoot {
  name: string;
  label: string;
  type: string; // Icon name
  isLocal: boolean;
  totalSpace?: number;
  fileSystem?: string;
}

export const RCLONE_PATH_KEYS = [
  'dstFs',
  'path2',
  'mountPoint',
  'dest',
  'srcFs',
  'path1',
  'fs',
  'source',
  'path',
] as const;

export interface JobProfile {
  autoStart?: boolean;
  srcFs?: string | string[];
  dstFs?: string;
  path1?: string;
  path2?: string;
  fs?: string;
  mountPoint?: string;
}

export type JobMap = Record<string, JobProfile>;

export interface PendingRemoteData {
  name: string;
  type: string;
  [key: string]: unknown;
}

// `OperationType` was previously a hand-maintained 11-literal union duplicating
// `PrimaryActionType` from `operations.ts`. Now aliased to it so adding a new
// operation to `OPERATION_REGISTRY` automatically extends this type.
export type OperationType = PrimaryActionType;
