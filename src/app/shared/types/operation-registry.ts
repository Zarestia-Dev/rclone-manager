import type { PillTone } from './pill';

export interface OperationDefinition {
  /** The operation key (e.g., 'sync', 'check', 'mount') */
  readonly key: string;

  // ── Classification flags ──────────────────────────────────
  /** Is this a sync-family operation? (sync, copy, move, bisync, check, etc.) */
  readonly isSyncType: boolean;
  /** Can it be used as a PrimaryAction on the dashboard? Always true for sync types + mount + serve */
  readonly isPrimary: boolean;
  /** Can it appear in the file browser? */
  readonly isBrowsable: boolean;
  /** Does it have linked profiles (own config section)? */
  readonly hasLinkedProfiles: boolean;
  /** Is it a flag type with dedicated flag definitions? */
  readonly isFlagType: boolean;
  /** Works on its sources alone, without a destination (delete, index). */
  readonly sourceOnly?: boolean;
  /** A folder watcher can start it (local backend only). */
  readonly watchable?: boolean;
  /** A profile can list several sources. */
  readonly multiSource?: boolean;
  /** A source can be a single file as well as a folder. */
  readonly fileSource?: boolean;
  /** It runs with a backend profile, which supplies its `DryRun` and similar settings. */
  readonly backendProfile?: boolean;
  /** It runs through its own rclone command instead of the sync family's form. */
  readonly coreCommand?: boolean;

  // ── Visual metadata ───────────────────────────────────────
  readonly icon: string;
  /** Capitalized label for rclone API calls */
  readonly apiLabel: string;
  /** Colour role of the operation (bisync purple, serve accent, ...); see the tone scope in custom-theme.scss. */
  readonly tone: PillTone;
  /** Animation class when active */
  readonly animationClass: string;

  // ── i18n keys ─────────────────────────────────────────────
  /** e.g., 'actions.check' */
  readonly actionLabel: string;
  /** Active tooltip i18n key */
  readonly activeTooltip: string;
  /** Inactive tooltip i18n key */
  readonly inactiveTooltip: string;

  // ── Dashboard / card metadata ─────────────────────────────
  readonly startIcon: string;
  readonly stopIcon: string;
  readonly startTooltip: string;
  readonly stopTooltip: string;

  // ── Settings panel metadata ───────────────────────────────
  readonly settingsLabel?: string;
  readonly settingsDescription?: string;
  readonly typeLabel?: string;
  readonly supportsVfs?: boolean;
  readonly supportsProfiles?: boolean;

  // ── Config key ────────────────────────────────────────────
  /** Key in RemoteConfigSections, e.g., 'checkConfigs' */
  readonly configKey?: string;
}

// Note: `satisfies readonly OperationDefinition[]` is used so that the keys
// are inferred as exact string literals, allowing union type extraction in other files.
export const OPERATION_REGISTRY = [
  {
    key: 'mount',
    isSyncType: false,
    isPrimary: true,
    isBrowsable: true,
    hasLinkedProfiles: true,
    isFlagType: true,
    icon: 'mount',
    apiLabel: 'Mount',
    tone: 'accent',
    animationClass: 'animate-breathing',
    actionLabel: 'actions.mount',
    activeTooltip: 'mount.mounted',
    inactiveTooltip: 'mount.toggleAction',
    startIcon: 'mount',
    stopIcon: 'eject',
    startTooltip: 'overviews.remoteCard.actions.mount',
    stopTooltip: 'overviews.remoteCard.actions.unmount',
    settingsLabel: 'dashboard.appDetail.mountSettings',
    settingsDescription: 'dashboard.appDetail.mountBehave',
    typeLabel: 'notification.jobTypes.mount',
    supportsVfs: true,
    supportsProfiles: true,
    configKey: 'mountConfigs',
  },
  {
    key: 'sync',
    isSyncType: true,
    isPrimary: true,
    isBrowsable: true,
    hasLinkedProfiles: true,
    isFlagType: true,
    watchable: true,
    multiSource: true,
    backendProfile: true,
    icon: 'refresh',
    apiLabel: 'Sync',
    tone: 'primary',
    animationClass: 'animate-spin',
    actionLabel: 'actions.sync',
    activeTooltip: 'operations.syncing',
    inactiveTooltip: 'operations.toggleSync',
    startIcon: 'refresh',
    stopIcon: 'stop',
    startTooltip: 'overviews.remoteCard.actions.startSync',
    stopTooltip: 'overviews.remoteCard.actions.stopSync',
    settingsLabel: 'dashboard.appDetail.syncSettings',
    settingsDescription: 'dashboard.appDetail.syncDesc',
    typeLabel: 'notification.jobTypes.sync',
    supportsVfs: false,
    supportsProfiles: true,
    configKey: 'syncConfigs',
  },
  {
    key: 'copy',
    isSyncType: true,
    isPrimary: true,
    isBrowsable: true,
    hasLinkedProfiles: true,
    isFlagType: true,
    watchable: true,
    multiSource: true,
    fileSource: true,
    backendProfile: true,
    icon: 'copy',
    apiLabel: 'Copy',
    tone: 'yellow',
    animationClass: 'animate-copy',
    actionLabel: 'actions.copy',
    activeTooltip: 'operations.copying',
    inactiveTooltip: 'operations.toggleCopy',
    startIcon: 'copy',
    stopIcon: 'stop',
    startTooltip: 'overviews.remoteCard.actions.startCopy',
    stopTooltip: 'overviews.remoteCard.actions.stopCopy',
    settingsLabel: 'dashboard.appDetail.copySettings',
    settingsDescription: 'dashboard.appDetail.copyDesc',
    typeLabel: 'notification.jobTypes.copy',
    supportsVfs: false,
    supportsProfiles: true,
    configKey: 'copyConfigs',
  },
  {
    key: 'move',
    isSyncType: true,
    isPrimary: true,
    isBrowsable: true,
    hasLinkedProfiles: true,
    isFlagType: true,
    watchable: true,
    multiSource: true,
    fileSource: true,
    backendProfile: true,
    icon: 'move',
    apiLabel: 'Move',
    tone: 'orange',
    animationClass: 'animate-move',
    actionLabel: 'actions.move',
    activeTooltip: 'operations.moving',
    inactiveTooltip: 'operations.toggleMove',
    startIcon: 'move',
    stopIcon: 'stop',
    startTooltip: 'overviews.remoteCard.actions.startMove',
    stopTooltip: 'overviews.remoteCard.actions.stopMove',
    settingsLabel: 'dashboard.appDetail.moveSettings',
    settingsDescription: 'dashboard.appDetail.moveDesc',
    typeLabel: 'notification.jobTypes.move',
    supportsVfs: false,
    supportsProfiles: true,
    configKey: 'moveConfigs',
  },
  {
    key: 'bisync',
    isSyncType: true,
    isPrimary: true,
    isBrowsable: true,
    hasLinkedProfiles: true,
    isFlagType: true,
    watchable: true,
    icon: 'right-left',
    apiLabel: 'Bisync',
    tone: 'purple',
    animationClass: 'animate-breathing',
    actionLabel: 'actions.bisync',
    activeTooltip: 'operations.bisyncActive',
    inactiveTooltip: 'operations.toggleBisync',
    startIcon: 'right-left',
    stopIcon: 'stop',
    startTooltip: 'overviews.remoteCard.actions.startBisync',
    stopTooltip: 'overviews.remoteCard.actions.stopBisync',
    settingsLabel: 'dashboard.appDetail.bisyncSettings',
    settingsDescription: 'dashboard.appDetail.bisyncDesc',
    typeLabel: 'notification.jobTypes.bisync',
    supportsVfs: false,
    supportsProfiles: true,
    configKey: 'bisyncConfigs',
  },
  {
    key: 'serve',
    isSyncType: false,
    isPrimary: true,
    isBrowsable: false,
    hasLinkedProfiles: true,
    isFlagType: true,
    icon: 'serve',
    apiLabel: 'Serve',
    tone: 'accent',
    animationClass: 'animate-ring',
    actionLabel: 'actions.serve',
    activeTooltip: 'serve.serving',
    inactiveTooltip: 'serve.toggleAction',
    startIcon: 'satellite-dish',
    stopIcon: 'stop',
    startTooltip: 'overviews.remoteCard.actions.startServe',
    stopTooltip: 'overviews.remoteCard.actions.stopServe',
    settingsLabel: 'dashboard.appDetail.serveSettings',
    settingsDescription: 'dashboard.appDetail.serveBehave',
    typeLabel: 'notification.jobTypes.serve',
    supportsVfs: true,
    supportsProfiles: true,
    configKey: 'serveConfigs',
  },
  {
    key: 'check',
    isSyncType: true,
    isPrimary: true,
    isBrowsable: true,
    hasLinkedProfiles: true,
    isFlagType: true,
    watchable: true,
    multiSource: true,
    backendProfile: true,
    icon: 'search',
    apiLabel: 'Check',
    tone: 'accent',
    animationClass: 'animate-breathing',
    actionLabel: 'actions.check',
    activeTooltip: 'operations.checkActive',
    inactiveTooltip: 'operations.toggleCheck',
    startIcon: 'search',
    stopIcon: 'stop',
    startTooltip: 'overviews.remoteCard.actions.startCheck',
    stopTooltip: 'overviews.remoteCard.actions.stopCheck',
    settingsLabel: 'dashboard.appDetail.checkSettings',
    settingsDescription: 'dashboard.appDetail.checkDesc',
    typeLabel: 'notification.jobTypes.check',
    supportsVfs: false,
    supportsProfiles: true,
    configKey: 'checkConfigs',
  },
  {
    key: 'delete',
    isSyncType: true,
    isPrimary: true,
    isBrowsable: false,
    hasLinkedProfiles: true,
    isFlagType: true,
    multiSource: true,
    fileSource: true,
    backendProfile: true,
    sourceOnly: true,
    icon: 'trash',
    apiLabel: 'Delete',
    tone: 'warn',
    animationClass: 'animate-breathing',
    actionLabel: 'actions.delete',
    activeTooltip: 'operations.deleteActive',
    inactiveTooltip: 'operations.toggleDelete',
    startIcon: 'trash',
    stopIcon: 'stop',
    startTooltip: 'overviews.remoteCard.actions.startDelete',
    stopTooltip: 'overviews.remoteCard.actions.stopDelete',
    settingsLabel: 'dashboard.appDetail.deleteSettings',
    settingsDescription: 'dashboard.appDetail.deleteDesc',
    typeLabel: 'notification.jobTypes.delete',
    supportsVfs: false,
    supportsProfiles: true,
    configKey: 'deleteConfigs',
  },
  {
    key: 'copyurl',
    isSyncType: true,
    isPrimary: true,
    isBrowsable: false,
    hasLinkedProfiles: true,
    isFlagType: true,
    multiSource: true,
    backendProfile: true,
    icon: 'link',
    apiLabel: 'Copyurl',
    tone: 'accent',
    animationClass: 'animate-breathing',
    actionLabel: 'actions.copyurl',
    activeTooltip: 'operations.copyurlActive',
    inactiveTooltip: 'operations.toggleCopyurl',
    startIcon: 'link',
    stopIcon: 'stop',
    startTooltip: 'overviews.remoteCard.actions.startCopyurl',
    stopTooltip: 'overviews.remoteCard.actions.stopCopyurl',
    settingsLabel: 'dashboard.appDetail.copyUrlSettings',
    settingsDescription: 'dashboard.appDetail.copyUrlDesc',
    typeLabel: 'notification.jobTypes.copyurl',
    supportsVfs: false,
    supportsProfiles: true,
    configKey: 'copyurlConfigs',
  },
  {
    key: 'archivecreate',
    isSyncType: true,
    isPrimary: true,
    isBrowsable: false,
    hasLinkedProfiles: true,
    isFlagType: true,
    fileSource: true,
    backendProfile: true,
    coreCommand: true,
    icon: 'compress',
    apiLabel: 'Archivecreate',
    tone: 'primary',
    animationClass: 'animate-breathing',
    actionLabel: 'actions.archivecreate',
    activeTooltip: 'operations.archivecreating',
    inactiveTooltip: 'operations.toggleArchivecreate',
    startIcon: 'compress',
    stopIcon: 'stop',
    startTooltip: 'overviews.remoteCard.actions.startArchivecreate',
    stopTooltip: 'overviews.remoteCard.actions.stopArchivecreate',
    settingsLabel: 'dashboard.appDetail.archivecreateSettings',
    settingsDescription: 'dashboard.appDetail.archivecreateDesc',
    typeLabel: 'notification.jobTypes.archivecreate',
    supportsVfs: false,
    supportsProfiles: true,
    configKey: 'archivecreateConfigs',
  },
  {
    key: 'cryptcheck',
    isSyncType: true,
    isPrimary: true,
    isBrowsable: true,
    hasLinkedProfiles: true,
    isFlagType: true,
    multiSource: true,
    coreCommand: true,
    icon: 'shield',
    apiLabel: 'Cryptcheck',
    tone: 'accent',
    animationClass: 'animate-breathing',
    actionLabel: 'actions.cryptcheck',
    activeTooltip: 'operations.cryptcheckActive',
    inactiveTooltip: 'operations.toggleCryptcheck',
    startIcon: 'shield',
    stopIcon: 'stop',
    startTooltip: 'overviews.remoteCard.actions.startCryptcheck',
    stopTooltip: 'overviews.remoteCard.actions.stopCryptcheck',
    settingsLabel: 'dashboard.appDetail.cryptcheckSettings',
    settingsDescription: 'dashboard.appDetail.cryptcheckDesc',
    typeLabel: 'notification.jobTypes.cryptcheck',
    supportsVfs: false,
    supportsProfiles: true,
    configKey: 'cryptcheckConfigs',
  },
  {
    key: 'index',
    isSyncType: true,
    isPrimary: true,
    isBrowsable: false,
    hasLinkedProfiles: true,
    isFlagType: true,
    watchable: true,
    multiSource: true,
    backendProfile: true,
    sourceOnly: true,
    icon: 'file-lines',
    apiLabel: 'Index',
    tone: 'orange',
    animationClass: 'animate-breathing',
    actionLabel: 'actions.index',
    activeTooltip: 'operations.indexActive',
    inactiveTooltip: 'operations.toggleIndex',
    startIcon: 'file-lines',
    stopIcon: 'stop',
    startTooltip: 'overviews.remoteCard.actions.startIndex',
    stopTooltip: 'overviews.remoteCard.actions.stopIndex',
    settingsLabel: 'dashboard.appDetail.indexSettings',
    settingsDescription: 'dashboard.appDetail.indexDesc',
    typeLabel: 'notification.jobTypes.index',
    supportsVfs: false,
    supportsProfiles: true,
    configKey: 'indexConfigs',
  },
] as const satisfies readonly OperationDefinition[];

/** Colour role per operation key; the one place that says bisync is purple and serve is accent. */
export const OPERATION_TONE: Readonly<Record<string, PillTone>> = Object.freeze(
  Object.fromEntries(OPERATION_REGISTRY.map(op => [op.key, op.tone]))
);

const OPERATION_BY_KEY: ReadonlyMap<string, OperationDefinition> = new Map(
  OPERATION_REGISTRY.map(op => [op.key, op])
);

/** The yes/no capabilities of an operation, as the registry entries set them. */
export type OperationFlag =
  'sourceOnly' | 'watchable' | 'multiSource' | 'fileSource' | 'backendProfile' | 'coreCommand';

/** Whether the registry entry of `key` sets `flag`; false for a key it does not know. */
export function operationHas(key: string, flag: OperationFlag): boolean {
  return getOperationDef(key)?.[flag] === true;
}

/** Whether an operation works on its sources alone: delete and index have no destination. */
export function isSourceOnlyOperation(key: string): boolean {
  return operationHas(key, 'sourceOnly');
}

/** The registry entry of an operation key; `undefined` for a key the registry does not know. */
export function getOperationDef(key: string): OperationDefinition | undefined {
  return OPERATION_BY_KEY.get(key);
}
