import type { PillTone } from '../../../shared/types/pill';
import { PALETTE_ITEMS } from '../../../flow/workflow/constants/palette.registry';
import { TemplateNode, WorkflowTemplate } from '../../../flow/workflow/types/workflow.types';

const COLUMN = 320;
const ROW = 190;

/** A node of a recipe: its id, its type, the column and row it stands in and its settings. */
type RecipeNode = [
  id: string,
  type: string,
  column: number,
  row: number,
  config?: Record<string, unknown>,
];

/** A wire, from a port of a node to the input (`in` if not said) of another. */
type RecipeWire = [source: string, port: string, target: string, input?: string];

/**
 * A recipe from nodes as the palette makes them, so each has all its ports and no folder or remote
 * is made up: those stay empty for the user to choose.
 */
function recipe(
  id: string,
  key: string,
  look: { icon: string; tone: PillTone },
  nodes: RecipeNode[],
  wires: RecipeWire[]
): WorkflowTemplate {
  return {
    id,
    nameKey: `flow.workflow.recipes.${key}.name`,
    descriptionKey: `flow.workflow.recipes.${key}.description`,
    ...look,
    definition: {
      viewport: { x: 0, y: 0, zoom: 1 },
      nodes: nodes.map(([nodeId, type, column, row, config]): TemplateNode => {
        const item = PALETTE_ITEMS.find(entry => entry.type === type);
        if (!item) throw new Error(`Unknown workflow node: ${type}`);
        return {
          id: nodeId,
          type,
          category: item.category,
          titleKey: item.titleKey,
          x: column * COLUMN,
          y: row * ROW,
          inputs: item.defaultInputs,
          outputs: item.defaultOutputs,
          config: { ...item.defaultConfig, ...config },
        };
      }),
      edges: wires.map(([sourceNodeId, sourcePortId, targetNodeId, targetPortId = 'in'], i) => ({
        id: `edge-${i + 1}`,
        sourceNodeId,
        sourcePortId,
        targetNodeId,
        targetPortId,
      })),
    },
  };
}

/** The settings of a notification: its title is a text of the recipe, its message too unless given. */
function notice(
  key: string,
  nodeId: string,
  severity: string,
  message = `flow.workflow.recipes.${key}.nodes.${nodeId}.message`
): Record<string, unknown> {
  return { title: `flow.workflow.recipes.${key}.nodes.${nodeId}.title`, message, severity };
}

export const BUILTIN_WORKFLOW_TEMPLATES: WorkflowTemplate[] = [
  recipe(
    'tpl-daily-backup-notify',
    'dailyBackup',
    { icon: 'cloud-arrow-up', tone: 'primary' },
    [
      ['node-trigger-cron', 'cron', 0, 0, { cronExpression: '0 18 * * *' }],
      ['node-task-sync', 'sync', 1, 0],
      [
        'node-action-notify-success',
        'notification',
        2,
        0,
        notice('dailyBackup', 'node-action-notify-success', 'info'),
      ],
      [
        'node-action-notify-fail',
        'notification',
        2,
        1,
        notice('dailyBackup', 'node-action-notify-fail', 'critical'),
      ],
    ],
    [
      ['node-trigger-cron', 'out', 'node-task-sync'],
      ['node-task-sync', 'success', 'node-action-notify-success'],
      ['node-task-sync', 'failure', 'node-action-notify-fail'],
    ]
  ),
  recipe(
    'tpl-watch-auto-upload',
    'watchUpload',
    { icon: 'eye', tone: 'orange' },
    [
      ['node-trigger-watcher', 'watcher', 0, 0],
      ['node-task-copy', 'copy', 1, 0],
      [
        'node-action-notify',
        'notification',
        2,
        0,
        notice('watchUpload', 'node-action-notify', 'info'),
      ],
      [
        'node-notify-fail',
        'notification',
        2,
        1,
        notice('watchUpload', 'node-notify-fail', 'critical', '{{prev.error}}'),
      ],
    ],
    [
      ['node-trigger-watcher', 'out', 'node-task-copy'],
      ['node-task-copy', 'success', 'node-action-notify'],
      ['node-task-copy', 'failure', 'node-notify-fail'],
    ]
  ),
  recipe(
    'tpl-parallel-mirror',
    'parallelMirror',
    { icon: 'flow', tone: 'accent' },
    [
      ['node-manual', 'manual', 0, 0.5],
      ['node-fork', 'parallel_fork', 1, 0.5],
      ['node-sync-a', 'sync', 2, 0],
      ['node-sync-b', 'sync', 2, 1],
      ['node-join', 'join', 3, 0],
      [
        'node-notify-done',
        'notification',
        4,
        0,
        notice('parallelMirror', 'node-notify-done', 'info'),
      ],
      [
        'node-notify-fail',
        'notification',
        3,
        1,
        notice('parallelMirror', 'node-notify-fail', 'critical'),
      ],
    ],
    [
      ['node-manual', 'out', 'node-fork'],
      ['node-fork', 'branch1', 'node-sync-a'],
      ['node-fork', 'branch2', 'node-sync-b'],
      ['node-sync-a', 'success', 'node-join', 'in1'],
      ['node-sync-b', 'success', 'node-join', 'in2'],
      ['node-join', 'out', 'node-notify-done'],
      ['node-sync-a', 'failure', 'node-notify-fail'],
      ['node-sync-b', 'failure', 'node-notify-fail'],
    ]
  ),
  recipe(
    'tpl-integrity-audit',
    'integrityAudit',
    { icon: 'shield', tone: 'purple' },
    [
      ['node-trigger-cron', 'cron', 0, 0, { cronExpression: '0 18 * * 0' }],
      ['node-task-check', 'check', 1, 0],
      [
        'node-notify-clean',
        'notification',
        2,
        0,
        notice('integrityAudit', 'node-notify-clean', 'info'),
      ],
      [
        'node-condition',
        'condition',
        2,
        1,
        {
          operator: 'equals',
          leftValue: '{{prev.hasDifferences}}',
          rightValue: 'true',
          targetNodeId: 'prev',
          field: 'hasDifferences',
        },
      ],
      [
        'node-notify-drift',
        'notification',
        3,
        1,
        // After the condition `prev` is the condition, so the check is named.
        notice(
          'integrityAudit',
          'node-notify-drift',
          'warning',
          '{{nodes.node-task-check.summary}}\n\n{{nodes.node-task-check.report}}'
        ),
      ],
      [
        'node-notify-audit-failed',
        'notification',
        3,
        2,
        notice('integrityAudit', 'node-notify-audit-failed', 'critical'),
      ],
    ],
    [
      ['node-trigger-cron', 'out', 'node-task-check'],
      // rclone check succeeds only when nothing differs. It fails when files differ, but also when
      // it could not run: the condition tells which.
      ['node-task-check', 'success', 'node-notify-clean'],
      ['node-task-check', 'failure', 'node-condition'],
      ['node-condition', 'true', 'node-notify-drift'],
      ['node-condition', 'false', 'node-notify-audit-failed'],
    ]
  ),
  recipe(
    'tpl-mount-work',
    'mountOnDemand',
    { icon: 'mount', tone: 'accent' },
    [
      ['node-manual', 'manual', 0, 0],
      ['node-mount', 'mount', 1, 0],
      ['node-notify', 'notification', 2, 0, notice('mountOnDemand', 'node-notify', 'info')],
      [
        'node-notify-fail',
        'notification',
        2,
        1,
        notice('mountOnDemand', 'node-notify-fail', 'critical', '{{prev.error}}'),
      ],
    ],
    [
      ['node-manual', 'out', 'node-mount'],
      ['node-mount', 'success', 'node-notify'],
      ['node-mount', 'failure', 'node-notify-fail'],
    ]
  ),
  recipe(
    'tpl-rc-vfs-refresh',
    'vfsRefresh',
    { icon: 'refresh', tone: 'yellow' },
    [
      ['node-manual', 'manual', 0, 0],
      [
        'node-task-rc',
        'rc_command',
        1,
        0,
        {
          command: 'vfs/refresh',
          // rclone reads `recursive` as a string and refuses a boolean.
          params: { recursive: 'true' },
          sampleOutput: { result: { '': 'OK' } },
        },
      ],
      [
        'node-notify-success',
        'notification',
        2,
        0,
        notice('vfsRefresh', 'node-notify-success', 'info'),
      ],
      [
        'node-notify-fail',
        'notification',
        2,
        1,
        notice('vfsRefresh', 'node-notify-fail', 'critical'),
      ],
    ],
    [
      ['node-manual', 'out', 'node-task-rc'],
      ['node-task-rc', 'success', 'node-notify-success'],
      ['node-task-rc', 'failure', 'node-notify-fail'],
    ]
  ),
];
