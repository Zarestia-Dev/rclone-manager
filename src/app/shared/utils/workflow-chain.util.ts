import { DEFAULT_PROFILE_NAME, REMOTE_CONFIG_KEYS } from '@app/types';
import type { AppConfig, PrimaryActionType } from '@app/types';
import { PALETTE_ITEMS } from 'src/app/flow/workflow/constants/palette.registry';
import type {
  WorkflowDefinition,
  WorkflowEdge,
  WorkflowNode,
} from 'src/app/flow/workflow/types/workflow.types';
import { findProfileKey } from 'src/app/services/remote/utils/remote-config.utils';
import { getAppCfg, getRcloneCfg } from './profile-config.util';
import { ChainJob, WizardSchedule } from './wizard.util';

export interface ChainPlan {
  readonly name: string;
  readonly jobs: readonly ChainJob[];
  readonly schedule: WizardSchedule;
  /** The next job runs even if the one before it failed. */
  readonly goOn: boolean;
  /** What to tell at the end and when a job fails; null tells nothing. */
  readonly messages: { readonly done: string; readonly failed: string } | null;
}

/**
 * Helper profiles of a remote, the part of a job's options that holds the same inline, and the
 * block of rclone's API for options under their field names (`IncludeRule`, not `include`), as
 * older profiles hold them.
 */
const HELPERS = [
  ['vfsProfile', REMOTE_CONFIG_KEYS.vfs, 'vfs', 'vfsOpt'],
  ['filterProfile', REMOTE_CONFIG_KEYS.filter, 'filter', '_filter'],
  ['backendProfile', REMOTE_CONFIG_KEYS.backend, 'backend', '_config'],
] as const satisfies readonly (readonly [keyof AppConfig, string, string, string])[];

const COLUMN = 300;
const TOP = 200;
const TRIGGER_GAP = 150;
const FAILURE_ROW = 230;

/**
 * The options of a saved profile with its helper profiles written into them: a node of a workflow
 * knows nothing of the profiles of the remote.
 */
export function standaloneProfile(
  settings: Readonly<Record<string, unknown>>,
  operationType: PrimaryActionType,
  name: string
): Record<string, unknown> {
  const map = (key: string): Record<string, unknown> =>
    (settings[key] ?? {}) as Record<string, unknown>;
  const config = map(REMOTE_CONFIG_KEYS[operationType])[name];
  const app = getAppCfg(config);
  const rclone: Record<string, unknown> = { ...getRcloneCfg(config) };
  // Without a reference the backend takes the default profile, if there is one.
  const optionsOf = (section: string, reference?: string): [string, unknown][] => {
    const profiles = map(section);
    const key = findProfileKey(profiles, reference || DEFAULT_PROFILE_NAME);
    return Object.entries((key === undefined ? null : profiles[key]) ?? {});
  };
  for (const [reference, section, inline, block] of HELPERS) {
    // An option that was left empty is not set.
    const options = optionsOf(section, app?.[reference]).filter(
      ([, value]) => value !== null && value !== ''
    );
    const byField = options.filter(([option]) => /^[A-Z]/.test(option));
    const byName = options.filter(([option]) => !/^[A-Z]/.test(option));
    if (byName.length) rclone[inline] = Object.fromEntries(byName);
    if (byField.length) rclone[block] = Object.fromEntries(byField);
  }
  const remotes = optionsOf(REMOTE_CONFIG_KEYS.runtimeRemote, app?.runtimeRemoteProfile);
  if (remotes.length) rclone['remotes'] = Object.fromEntries(remotes);
  return rclone;
}

/** The jobs in a row, as a workflow: what starts it, one node per job and what it tells. */
export function buildChain(
  plan: ChainPlan,
  id: string,
  title: (key: string) => string,
  optionsOf: (job: ChainJob) => Record<string, unknown>
): WorkflowDefinition {
  const nodes: WorkflowNode[] = [];
  const edges: WorkflowEdge[] = [];

  const add = (
    type: string,
    column: number,
    y: number,
    config: Record<string, unknown> = {},
    name?: string
  ): WorkflowNode => {
    const item = PALETTE_ITEMS.find(entry => entry.type === type);
    if (!item) throw new Error(`Unknown workflow node: ${type}`);
    const node: WorkflowNode = {
      id: `node-${nodes.length + 1}`,
      type,
      category: item.category,
      title: name ?? title(item.titleKey),
      titleKey: name ? undefined : item.titleKey,
      x: 80 + column * COLUMN,
      y,
      inputs: item.defaultInputs,
      outputs: item.defaultOutputs,
      config,
    };
    nodes.push(node);
    return node;
  };
  const connect = (source: WorkflowNode, port: string, target: WorkflowNode): void => {
    edges.push({
      id: `edge-${edges.length + 1}`,
      sourceNodeId: source.id,
      sourcePortId: port,
      targetNodeId: target.id,
      targetPortId: 'in',
    });
  };

  const { cron, startup, startupDelay } = plan.schedule;
  const starts: [string, Record<string, unknown>][] = [];
  if (cron) starts.push(['cron', { cronExpression: cron }]);
  if (startup) starts.push(['app_start', { delaySeconds: startupDelay }]);
  if (!starts.length) starts.push(['manual', {}]);
  const triggers = starts.map(([type, config], i) => add(type, 0, TOP + i * TRIGGER_GAP, config));

  const jobs = plan.jobs.map((job, i) =>
    job.kind === 'quick_run'
      ? add('quick_run', i + 1, TOP, { quickRunId: job.id }, job.name)
      : add(
          job.operationType,
          i + 1,
          TOP,
          { remoteName: job.remoteName, config: { app: {}, rclone: optionsOf(job) } },
          job.name
        )
  );
  for (const trigger of triggers) connect(trigger, 'out', jobs[0]);
  jobs.slice(1).forEach((job, i) => {
    connect(jobs[i], 'success', job);
    if (plan.goOn) connect(jobs[i], 'failure', job);
  });

  if (plan.messages) {
    const tell = (y: number, message: string, severity: string): WorkflowNode =>
      add('notification', jobs.length + 1, y, { title: plan.name, message, severity });
    connect(jobs[jobs.length - 1], 'success', tell(TOP, plan.messages.done, 'info'));
    const failed = tell(TOP + FAILURE_ROW, plan.messages.failed, 'critical');
    for (const job of jobs) connect(job, 'failure', failed);
  }

  const now = new Date().toISOString();
  return {
    id,
    name: plan.name,
    description: '',
    showOnTray: false,
    nodes,
    edges,
    viewport: { x: 0, y: 0, zoom: 1 },
    createdAt: now,
    updatedAt: now,
  };
}
