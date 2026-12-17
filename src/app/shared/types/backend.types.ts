// Backend management types
// These match the Rust backend types for type safety

export type RuntimeStatus =
  | { type: 'unknown' }
  | { type: 'connected' }
  | { type: 'inactive' }
  | { type: 'error'; message: string };

export interface BackendInfo {
  name: string;
  isLocal: boolean;
  /** Runs inside the app through librclone: it has no address or API login, only a config path. */
  isInProcess: boolean;
  isAuthGenerated: boolean;
  host: string;
  port: number;
  isActive: boolean;
  hasAuth: boolean;
  hasConfigPassword: boolean;
  username?: string;
  version?: string;
  os?: string;
  status?: RuntimeStatus;
  configPath?: string;
  /** Actual config path being used by rclone (fetched at runtime) */
  runtimeConfigPath?: string;
}

export interface TestConnectionResult {
  success: boolean;
  /** Localized failure reason; absent on success. */
  message?: string;
  version?: string;
  os?: string;
  config_path?: string;
}

export interface AddBackendArgs {
  name: string;
  host: string;
  port: number;
  username?: string;
  password?: string;
  configPassword?: string;
  configPath?: string;
  copyBackendFrom?: string | null;
  copyRemotesFrom?: string | null;
  copyFlowFrom?: string | null;
}
