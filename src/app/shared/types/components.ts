import type { PillTone } from './pill';
import type {
  GlobalStats,
  JobInfo,
  JobReportCounts,
  JobStatus,
  TransferFile,
  CompletedTransfer,
} from './jobs';
import type { JobActionType, PrimaryActionType } from './operations';
import { OPERATION_REGISTRY } from './operation-registry';

// ── Settings Panel ──────────────────────────────────────────────────────────
export interface SettingsSection {
  key: string;
  title: string;
  icon: string;
}

export interface SettingsPanelConfig {
  section: SettingsSection;
  settings: Record<string, unknown>;
  rcloneValueLabels?: ReadonlyMap<string, string>;
  buttonLabel?: string;
  /** Translation key of why the settings cannot be edited; they are shown without the edit buttons. */
  readOnlyNote?: string;
}

export interface SettingEntry {
  key: string;
  display: string;
  tooltip: string;
  isSensitive?: boolean;
}

export interface GroupedSettings {
  category: string;
  entries: SettingEntry[];
}

// ── Path Display ────────────────────────────────────────────────────────────
export interface PathDisplayConfig {
  source: string | string[];
  /** Left out for work that only has a source, such as a delete. */
  destination?: string;
  sourceLabel?: string;
  destinationLabel?: string;
  /** False while the text is not a path that can be opened, such as "Not configured". */
  canOpenSource: boolean;
  canOpenDestination: boolean;
}

// ── Jobs Panel ──────────────────────────────────────────────────────────────
export interface JobsPanelConfig {
  jobs: JobInfo[];
  /** Leaves out the panel's "Jobs" title, for a page that names the list itself. */
  hideTitle?: boolean;
}

// ── Operation Control ───────────────────────────────────────────────────────
/** One profile or Quick Run and the button that starts or stops it. Texts are already translated. */
export interface OperationControlConfig {
  operationType: PrimaryActionType;
  profileName?: string;
  description?: string;
  isActive: boolean;
  isLoading: boolean;
  /** A path it cannot run without is missing. */
  needsSetup?: boolean;
  tone: PillTone;
  pathConfig: PathDisplayConfig;
  actionLabel: string;
  actionIcon: string;
}

// ── Transfer Activity Panel ─────────────────────────────────────────────────
export interface TransferActivityPanelConfig {
  activeTransfers: TransferFile[];
  activeChecks?: string[];
  completedTransfers: CompletedTransfer[];
  remoteName: string;
  showHistory: boolean;
  jobType?: JobActionType;
  /** The finished job whose reports the panel offers as tabs, when it kept any. */
  report?: {
    jobId: number;
    counts: JobReportCounts;
    /** The two paths of a bisync job, which its conflicts are resolved on. */
    path1?: string;
    path2?: string;
    /** Nothing was changed by a dry run, so there is nothing to resolve. */
    dryRun?: boolean;
  };
}

// ── Job Monitor ─────────────────────────────────────────────────────────────
/** Everything the job monitor shows for one job: its header, its figures and its file activity. */
export interface JobMonitorConfig {
  jobType: JobActionType;
  /** Already translated, e.g. "Sync". */
  title: string;
  icon: string;
  jobId?: number;
  status?: JobStatus;
  /** Whether work is going on right now; this is what makes figures live. */
  running: boolean;
  dryRun?: boolean;
  /** Why the job failed, as rclone or the backend reported it; shown translated above the figures. */
  error?: string;
  startTime?: Date | string;
  endTime?: Date | string;
  /** Already formatted. */
  duration?: string;
  stats: GlobalStats;
  activity: TransferActivityPanelConfig;
}

// ── Installation wizard ─────────────────────────────────────────────────────
export type LocationType = 'default' | 'custom' | 'existing';
export type BinaryStatus = 'untested' | 'testing' | 'valid' | 'invalid';

export interface InstallationOptionsData {
  installLocation: LocationType;
  customPath: string;
  existingBinaryPath: string;
  binaryTestResult: BinaryStatus;
}

// ── Remote card display ─────────────────────────────────────────────────────
export type CardDisplayMode = 'compact' | 'detailed';

/**
 * Global mapping of operation types to their corresponding animation classes.
 * These classes are defined in src/animations.scss.
 */
export const ACTION_ANIMATION_CLASS = Object.freeze(
  Object.fromEntries(
    OPERATION_REGISTRY.filter(op => op.isPrimary).map(op => [op.key, op.animationClass])
  )
) as Readonly<Record<PrimaryActionType, string>>;
