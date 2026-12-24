import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { TranslateService } from '@ngx-translate/core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { WorkflowEngineService } from '../flow/workflow-engine.service';
import { JobManagementService } from '../operations/job-management.service';
import { AppSettingsService, MascotTalk } from '../settings/app-settings.service';
import { ModalService } from './modal.service';
import { NavigationDispatcherService } from './navigation-dispatcher.service';
import { LocalStorageService } from './state/local-storage.service';
import { TiaAwayService } from './tia-away.service';

const MINUTE = 60_000;
const NOW = Date.UTC(2026, 11, 23, 12);
const ago = (minutes: number): string => new Date(NOW - minutes * MINUTE).toISOString();

describe('TiaAwayService', () => {
  const jobs = signal<unknown[]>([]);
  const workflowRuns = signal<Record<string, { state: string }>>({});
  const mascotTalk = signal<MascotTalk>('all');
  const isTiaOpen = signal(false);
  const openTia = vi.fn();
  const openJobDetail = vi.fn();
  const navigateToWorkflow = vi.fn();
  let stored: Map<string, unknown>;
  let hidden: boolean;
  let service: TiaAwayService;

  /** A new page: the service starts again from what is stored. */
  const start = (): void => {
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      providers: [
        { provide: TranslateService, useValue: { instant: (key: string): string => `t:${key}` } },
        { provide: AppSettingsService, useValue: { mascotTalk } },
        { provide: JobManagementService, useValue: { jobs, whatOf: (): string => 'a.txt' } },
        {
          provide: WorkflowEngineService,
          useValue: { runView: (key: string): unknown => workflowRuns()[key] },
        },
        { provide: ModalService, useValue: { isTiaOpen, openTia, openJobDetail } },
        { provide: NavigationDispatcherService, useValue: { navigateToWorkflow } },
        {
          provide: LocalStorageService,
          useValue: {
            get: (key: string, fallback: unknown): unknown => stored.get(key) ?? fallback,
            set: (key: string, value: unknown): unknown => stored.set(key, value),
          },
        },
      ],
    });
    service = TestBed.inject(TiaAwayService);
    TestBed.tick();
  };
  const setHidden = (value: boolean): void => {
    hidden = value;
    document.dispatchEvent(new Event('visibilitychange'));
  };
  /** Hides the window for that long, up to now. */
  const wasAway = (minutes: number): void => {
    vi.setSystemTime(NOW - minutes * MINUTE);
    setHidden(true);
    vi.setSystemTime(NOW);
    setHidden(false);
  };

  let id = 0;
  const job = (minutes: number, name: string, more: object = {}): unknown => ({
    jobid: ++id,
    remote_name: 'gdrive',
    job_type: 'sync',
    starter: { kind: 'profile', name },
    end_time: ago(minutes),
    status: 'Completed',
    ...more,
  });
  const adHoc = { starter: undefined, origin: 'filemanager', job_type: 'copy' };

  beforeEach(() => {
    vi.clearAllMocks();
    vi.useFakeTimers({ now: NOW });
    hidden = false;
    vi.spyOn(document, 'hidden', 'get').mockImplementation(() => hidden);
    stored = new Map();
    jobs.set([]);
    workflowRuns.set({});
    mascotTalk.set('all');
    isTiaOpen.set(false);
    start();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  it('says nothing when nothing ended, or the user was away only for a moment', () => {
    wasAway(60);
    expect(service.current()).toBeNull();
    jobs.set([job(3, 'photos')]);
    expect(service.runs()).toHaveLength(1);
    start();
    wasAway(9);
    expect(service.current()).toBeNull();
    expect(service.runs()).toEqual([]);
  });

  it('names the one thing that ended and leads to it', () => {
    jobs.set([job(90, 'before'), job(30, 'photos')]);
    wasAway(60);
    expect(service.current()).toMatchObject({
      text: 'modals.tia.away.one',
      params: { name: 'gdrive · photos' },
    });
    void service.current()?.open();
    expect(openJobDetail).toHaveBeenCalledExactlyOnceWith(jobs()[1]);
  });

  it('knows what ended last whether the user was away or not, failures too', () => {
    const workflow = { workflowId: 'w1', workflowName: 'Weekend', nodeId: 'n1', ancestors: [] };
    workflowRuns.set({ w1: { state: 'failed' } });
    jobs.set([
      job(30, 'photos'),
      job(5, 'music', { status: 'Failed' }),
      job(2, 'stopped', { status: 'Stopped' }),
      job(9, '', { starter: { kind: 'quick_run', id: 'qr', name: 'Step', workflow } }),
    ]);
    expect(service.runs()).toEqual([]);
    expect(service.lastRuns().map(({ name, failed }) => [name, failed])).toEqual([
      ['gdrive · music', true],
      ['Weekend', true],
      ['gdrive · photos', false],
    ]);
  });

  it('opens the news once and falls silent', () => {
    jobs.set([job(5, 'photos')]);
    wasAway(60);
    const news = service.current();
    if (!news) throw new Error('no news');
    service.follow(news);
    expect(openJobDetail).toHaveBeenCalledOnce();
    expect(service.current()).toBeNull();
  });

  it('counts what ran again and again as one, with its last end', () => {
    jobs.set([job(40, 'photos'), job(10, 'photos'), job(20, 'photos'), job(5, 'music')]);
    wasAway(60);
    expect(service.runs()).toMatchObject([
      { name: 'gdrive · music', times: 1 },
      { name: 'gdrive · photos', times: 3, at: ago(10) },
    ]);
    const news = service.current();
    expect(news).toMatchObject({ text: 'modals.tia.away.finished', params: { count: 2 } });
    expect(news?.reason).toBeUndefined();
    void news?.open();
    expect(openTia).toHaveBeenCalledOnce();
  });

  it('names a Quick Run and a workflow as the user did', () => {
    const workflow = { workflowId: 'w1', workflowName: 'Weekend', nodeId: 'n1', ancestors: [] };
    jobs.set([
      job(20, '', { starter: { kind: 'quick_run', id: 'qr', name: 'Nightly' } }),
      job(10, '', { starter: { kind: 'quick_run', id: 'qr2', name: 'Step', workflow } }),
    ]);
    wasAway(60);
    expect(service.runs().map(({ name }) => name)).toEqual(['Weekend', 'Nightly']);
    service.runs()[0].details();
    expect(navigateToWorkflow).toHaveBeenCalledExactlyOnceWith('w1');
  });

  it('counts the runs of a workflow, not its nodes, once it has ended', () => {
    const node = (minutes: number, nodeId: string, status = 'Completed'): unknown =>
      job(minutes, '', {
        status,
        starter: {
          kind: 'workflow',
          workflowId: 'w1',
          workflowName: 'Weekend',
          nodeId,
          ancestors: [],
        },
      });
    jobs.set([node(5, 'n3', 'Failed'), node(6, 'n2'), node(7, 'n1'), node(30, 'n1')]);
    workflowRuns.set({ w1: { state: 'completed' } });
    wasAway(60);
    expect(service.runs()).toMatchObject([{ name: 'Weekend', times: 2, failed: false }]);
    for (const state of ['running', 'failed']) {
      workflowRuns.set({ w1: { state } });
      expect(service.runs()).toEqual([]);
    }
  });

  it('leaves a failure to the problems when they tell it, and tells the others', () => {
    jobs.set([
      job(30, 'photos', { status: 'Failed' }),
      job(20, 'music'),
      job(10, '', { ...adHoc, status: 'Failed' }),
      job(5, '', { ...adHoc }),
    ]);
    wasAway(60);
    expect(service.current()).toMatchObject({
      text: 'modals.tia.away.finished',
      params: { count: 2 },
      reason: 't:modals.tia.away.failed',
    });
    jobs.set([job(10, '', { ...adHoc, status: 'Failed' })]);
    expect(service.current()).toMatchObject({
      text: 'modals.tia.problems.failed',
      params: { name: 't:fileBrowser.operations.types.copy · a.txt' },
    });
    jobs.set([1, 2].map(minutes => job(minutes, '', { ...adHoc, status: 'Failed' })));
    expect(service.current()).toMatchObject({
      text: 'modals.tia.away.failed',
      params: { count: 2 },
    });
  });

  it('leaves out what is no news: a stopped or simulated run, a step, a mount', () => {
    jobs.set([
      job(5, 'stopped', { status: 'Stopped' }),
      job(5, 'simulated', { dry_run: true }),
      job(5, 'step', { parent_job_id: 1 }),
      job(5, 'mount', { job_type: 'mount' }),
      job(5, 'running', { status: 'Running', end_time: undefined }),
    ]);
    wasAway(60);
    expect(service.runs()).toEqual([]);
  });

  it('still knows when the window was closed after a restart', () => {
    vi.setSystemTime(NOW - 60 * MINUTE);
    window.dispatchEvent(new Event('pagehide'));
    vi.setSystemTime(NOW);
    jobs.set([job(30, 'photos')]);
    start();
    expect(service.current()?.text).toBe('modals.tia.away.one');
    // Loading the page again brings nothing new.
    start();
    expect(service.current()).toBeNull();
  });

  it('keeps what was not told yet through a short look at the window', () => {
    jobs.set([job(30, 'photos')]);
    wasAway(60);
    wasAway(1);
    expect(service.current()).not.toBeNull();
    service.dismiss();
    expect(service.current()).toBeNull();
    wasAway(1);
    expect(service.current()).toBeNull();
  });

  it('is quiet once the panel has listed it, or when tips are off', () => {
    jobs.set([job(30, 'photos')]);
    wasAway(60);
    mascotTalk.set('problems');
    expect(service.current()).toBeNull();
    mascotTalk.set('all');
    isTiaOpen.set(true);
    TestBed.tick();
    expect(service.current()).toBeNull();
    expect(service.runs()).toHaveLength(1);
  });
});
