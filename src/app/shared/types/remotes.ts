import { Origin } from './origin';
import { Starter } from './starter';
import { ALL_PRIMARY_ACTIONS, PrimaryActionType } from './operations';
import { ServeListItem } from './serve';

// ── Remote configuration ────────────────────────────────────────────────────

export interface RemoteConfig {
  name: string;
  type: string;
  [key: string]: unknown;
}

/**
 * A remote defined by `RCLONE_CONFIG_*` environment variables: it has no section in the config
 * file, so rclone gives only its type, and it cannot be edited, cloned, exported or deleted here.
 */
export function isEnvironmentRemote(config: RemoteConfig | null | undefined): boolean {
  return config?.['source'] === 'environment';
}

/** What rclone's own documentation says about a remote type's shared OAuth client ID. */
export interface SharedClientIdNotice {
  /** `warning`: rclone is retiring the shared ID; `info`: its documentation recommends your own. */
  severity: 'warning' | 'info';
  docsUrl: string;
  /** Settings that skip OAuth, so the remote never uses the shared client ID. */
  skipWhen?: readonly string[];
}

const GOOGLE_NO_OAUTH = ['service_account_file', 'service_account_credentials', 'env_auth'];

/** The one place that says which remote types warn about the shared client ID, keyed by type. */
export const SHARED_CLIENT_ID_NOTICES: Readonly<Record<string, SharedClientIdNotice>> = {
  drive: {
    severity: 'warning',
    docsUrl: 'https://rclone.org/drive/#making-your-own-client-id',
    skipWhen: GOOGLE_NO_OAUTH,
  },
  'google photos': {
    severity: 'warning',
    docsUrl: 'https://rclone.org/googlephotos/#making-your-own-client-id',
  },
  // Shares Google Drive's client ID, but rclone only documents how to make one for Drive.
  'google cloud storage': {
    severity: 'info',
    docsUrl: 'https://rclone.org/drive/#making-your-own-client-id',
    skipWhen: [...GOOGLE_NO_OAUTH, 'anonymous'],
  },
  onedrive: {
    severity: 'info',
    docsUrl: 'https://rclone.org/onedrive/#getting-your-own-client-id-and-key',
  },
  huaweidrive: {
    severity: 'info',
    docsUrl: 'https://rclone.org/huaweidrive/#getting-your-own-client-id-and-secret',
  },
  zoho: {
    severity: 'info',
    docsUrl: 'https://rclone.org/zoho/#setting-up-your-own-client-id',
  },
};

/** The notice for a remote that has no client ID of its own and signs in through OAuth. */
export function sharedClientIdNotice(
  config: RemoteConfig | null | undefined
): SharedClientIdNotice | undefined {
  const notice = config && SHARED_CLIENT_ID_NOTICES[config.type];
  if (!notice || config['client_id'] || isEnvironmentRemote(config)) return undefined;
  const skipped = notice.skipWhen?.some(key => !!config[key] && config[key] !== 'false');
  return skipped ? undefined : notice;
}

export interface RemoteProvider {
  name: string;
  description: string;
  overview?: RemoteProviderOverview | null;
}

/** General backend capabilities embedded in rclone, rather than a configured remote's fsinfo. */
export interface RemoteProviderOverview {
  Name?: string;
  Backend?: string;
  Tier?: string;
  Features?: string[] | null;
  Hashes?: string[] | null;
  Virtual?: boolean;
}

export type ConfigRecord = Record<string, unknown>;
export type RemoteSettings = Record<string, unknown>;

export interface RemoteSettingsSection {
  key: string;
  title: string;
  icon: string;
  group?: 'operation' | 'shared';
}

export interface MountedRemote {
  fs: string;
  mount_point: string;
  starter?: Starter;
  execute_id?: string;
  origin?: Origin;
  /** When rclone mounted it (RFC 3339). */
  mounted_on?: string;
  /** The mount type it was started with; unknown for a mount this app did not start. */
  mount_type?: string;
}

/**
 * Unified response returned when starting any operation (mount, serve, sync, etc.)
 */
export interface OperationExecutionResult {
  executeId: string;
  origin: Origin;
  operationType: PrimaryActionType;
  remoteName: string;
  starter?: Starter;
  success: boolean;
  status: 'running' | 'completed' | 'failed' | 'stopped';
  error?: string;
  startTime: string;
  jobId?: number;
  serveId?: string;
  serveAddr?: string;
  mountPoint?: string;
}

// ── Remote runtime state ────────────────────────────────────────────────────

export type DiskUsageSeverity = 'healthy' | 'warning' | 'high' | 'critical';

export interface DiskUsage {
  total?: number;
  used?: number;
  free?: number;
  loading?: boolean;
  error?: boolean;
  errorMessage?: string;
  notSupported?: boolean;
}

export interface RemoteOperationState {
  active: boolean;
  activeProfiles?: Record<string, number | string>;
  configuredProfiles?: string[];
  profileBrowsePaths?: Record<string, string[]>;
}

export interface RemoteServeState {
  active: boolean;
  count: number;
  serves: ServeListItem[];
  activeProfiles?: Record<string, string>;
  configuredProfiles?: string[];
  profileBrowsePaths?: Record<string, string[]>;
}

/** The live state of a remote: one entry per operation of the registry, and serve with its list. */
export type RemoteStatus = { diskUsage: DiskUsage } & Record<
  Exclude<PrimaryActionType, 'serve'>,
  RemoteOperationState
> & { serve: RemoteServeState };

export interface RemoteFeatures {
  IsLocal: boolean;
  About: boolean;
  BucketBased: boolean;
  CleanUp: boolean;
  PublicLink: boolean;
  ChangeNotify: boolean;
  Purge?: boolean;
  Copy?: boolean;
  Move?: boolean;
  DirMove?: boolean;
  UserMetadata?: boolean;
  CanHaveEmptyDirectories?: boolean;
  Hashes: string[];
  Error?: string;
  loading?: boolean;
  [feature: string]: unknown;
}

export function createDefaultRemoteOperationState(): RemoteOperationState {
  return {
    active: false,
  };
}

export function createDefaultRemoteStatus(): RemoteStatus {
  return {
    diskUsage: {},
    ...(Object.fromEntries(
      ALL_PRIMARY_ACTIONS.map(op => [op, createDefaultRemoteOperationState()])
    ) as Record<Exclude<PrimaryActionType, 'serve'>, RemoteOperationState>),
    serve: { active: false, count: 0, serves: [] },
  };
}

export function createDefaultRemoteFeatures(isLocal = false, loading = false): RemoteFeatures {
  return {
    IsLocal: isLocal,
    About: false,
    BucketBased: false,
    CleanUp: false,
    PublicLink: false,
    ChangeNotify: false,
    Hashes: [],
    loading,
  };
}

export interface Remote {
  name: string;
  type: string;
  config: RemoteConfig;
  status: RemoteStatus;
  features: RemoteFeatures;
  primaryActions: PrimaryActionType[];
  syncActions: PrimaryActionType[];
}

// ── Remote layout ───────────────────────────────────────────────────────────

export interface RemotesLayout {
  order: string[];
  hidden: string[];
}

/** Keyed by backend name */
export type BackendsRemotesLayout = Record<string, RemotesLayout>;

export type ProfileConfigMap = Record<string, Record<string, unknown>>;
