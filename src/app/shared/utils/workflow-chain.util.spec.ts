import { describe, expect, it } from 'vitest';
import type { WorkflowDefinition } from 'src/app/flow/workflow/types/workflow.types';
import { buildChain, ChainPlan, standaloneProfile } from './workflow-chain.util';
import { DAILY_CRON, ExistingSetup, MANUAL_SCHEDULE } from './wizard.util';

const copy: ExistingSetup = {
  key: 'quick_run:q1',
  kind: 'quick_run',
  id: 'q1',
  name: 'Photos',
  remoteName: 'drive',
  operationType: 'copy',
  signature: '',
  files: '',
  route: {
    flow: 'upload',
    local: '/home/me',
    cloud: { remote: 'drive', path: '' },
    target: null,
    kind: '',
  },
};
const sync: ExistingSetup = {
  ...copy,
  key: 'profile:nas:sync:Music',
  kind: 'profile',
  id: undefined,
  name: 'Music',
  remoteName: 'nas',
  operationType: 'sync',
};

const build = (plan: Partial<ChainPlan> = {}): WorkflowDefinition =>
  buildChain(
    {
      name: 'Photos → Music',
      jobs: [copy, sync],
      schedule: MANUAL_SCHEDULE,
      goOn: false,
      messages: null,
      ...plan,
    },
    'wf-1',
    key => key,
    job => ({ srcFs: job.name })
  );
/** The edges by the titles of their nodes. */
const wires = ({ nodes, edges }: WorkflowDefinition): string[] => {
  const label = (id: string): string => {
    const node = nodes.find(entry => entry.id === id);
    return node?.type === 'notification' ? `tell ${node.config['severity']}` : (node?.type ?? '');
  };
  return edges.map(e => `${label(e.sourceNodeId)} ${e.sourcePortId} > ${label(e.targetNodeId)}`);
};

describe('buildChain', () => {
  it('starts by hand and runs the next job only when the one before it worked', () => {
    const workflow = build();
    expect(workflow).toMatchObject({ id: 'wf-1', name: 'Photos → Music' });
    expect(wires(workflow)).toEqual(['manual out > quick_run', 'quick_run success > sync']);
  });

  it('refers to a Quick Run and holds the options of a profile', () => {
    const [, quickRun, profile] = build().nodes;
    expect(quickRun).toMatchObject({ title: 'Photos', config: { quickRunId: 'q1' } });
    expect(profile).toMatchObject({
      type: 'sync',
      title: 'Music',
      config: { remoteName: 'nas', config: { app: {}, rclone: { srcFs: 'Music' } } },
    });
  });

  it('goes on after a failure when asked to', () => {
    expect(wires(build({ goOn: true }))).toContain('quick_run failure > sync');
  });

  it('starts on a schedule and with the app, both at the first job', () => {
    const workflow = build({
      schedule: { ...MANUAL_SCHEDULE, cron: DAILY_CRON, startup: true, startupDelay: 30 },
    });
    expect(workflow.nodes[0].config).toEqual({ cronExpression: DAILY_CRON });
    expect(workflow.nodes[1].config).toEqual({ delaySeconds: 30 });
    expect(wires(workflow).slice(0, 2)).toEqual([
      'cron out > quick_run',
      'app_start out > quick_run',
    ]);
  });

  it('tells when all is done, and when any job failed', () => {
    const workflow = build({ messages: { done: 'Done.', failed: 'Failed.' } });
    expect(wires(workflow).slice(2)).toEqual([
      'sync success > tell info',
      'quick_run failure > tell critical',
      'sync failure > tell critical',
    ]);
  });

  it('uses the ports that its nodes have, and gives every node a place of its own', () => {
    const { nodes, edges } = build({
      goOn: true,
      schedule: { ...MANUAL_SCHEDULE, cron: DAILY_CRON, startup: true },
      messages: { done: 'Done.', failed: 'Failed.' },
    });
    const node = (id: string): (typeof nodes)[number] | undefined => nodes.find(n => n.id === id);
    for (const edge of edges) {
      const out = node(edge.sourceNodeId)?.outputs.map(({ id }) => id);
      const into = node(edge.targetNodeId)?.inputs.map(({ id }) => id);
      expect(out).toContain(edge.sourcePortId);
      expect(into).toContain(edge.targetPortId);
    }
    expect(new Set(nodes.map(({ x, y }) => `${x},${y}`)).size).toBe(nodes.length);
    expect(new Set(edges.map(({ id }) => id)).size).toBe(edges.length);
  });
});

describe('standaloneProfile', () => {
  const settings = {
    syncConfigs: {
      Music: { app: { filterProfile: 'Audio' }, rclone: { srcFs: '/music', dstFs: 'nas:' } },
      Plain: { rclone: { srcFs: '/a', dstFs: 'nas:a' } },
    },
    filterConfigs: { Audio: { include: ['*.mp3'] }, Default: { max_size: '1G' } },
    backendConfigs: { Default: { transfers: 8, bwlimit: '' }, Fast: { transfers: 32 } },
    vfsConfigs: { Default: {} },
    runtimeRemoteConfigs: { Default: { nas: { chunk_size: '64M' } } },
  };

  it('writes the helper profiles it refers to into the options, and the default ones', () => {
    expect(standaloneProfile(settings, 'sync', 'Music')).toEqual({
      srcFs: '/music',
      dstFs: 'nas:',
      filter: { include: ['*.mp3'] },
      backend: { transfers: 8 },
      remotes: { nas: { chunk_size: '64M' } },
    });
    expect(standaloneProfile(settings, 'sync', 'Plain')['filter']).toEqual({ max_size: '1G' });
  });

  it('keeps options under their field names in the block that rclone reads them from', () => {
    const old = {
      ...settings,
      filterConfigs: { Audio: { IncludeRule: ['*.mp3'], max_size: '1G' } },
    };
    expect(standaloneProfile(old, 'sync', 'Music')).toMatchObject({
      filter: { max_size: '1G' },
      _filter: { IncludeRule: ['*.mp3'] },
    });
  });

  it('leaves the saved profile as it is', () => {
    const before = structuredClone(settings);
    standaloneProfile(settings, 'sync', 'Music');
    expect(settings).toEqual(before);
  });
});
