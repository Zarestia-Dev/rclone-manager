import { computed, effect, inject, Injectable, signal, untracked } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { TranslateService } from '@ngx-translate/core';
import { fromEvent, merge } from 'rxjs';
import { JOB_STATUS, JobInfo, WorkflowRun, workflowRunOf } from '@app/types';
import { WorkflowEngineService } from '../flow/workflow-engine.service';
import { ANNOUNCED_TYPES, JobManagementService } from '../operations/job-management.service';
import { AppSettingsService } from '../settings/app-settings.service';
import { ModalService } from './modal.service';
import { NavigationDispatcherService } from './navigation-dispatcher.service';
import { LocalStorageService } from './state/local-storage.service';
import { jobTarget, profileTitle } from './tia-problems.service';
import { TiaTip } from './tia-tips.service';

/** Something that ran while the user was away; its runs count as one. */
export interface AwayRun {
  /** Names what ran, as in the problems. */
  readonly key: string;
  readonly name: string;
  readonly times: number;
  /** When it last ended. */
  readonly at: string;
  readonly failed: boolean;
  readonly details: () => unknown;
}

/** Shorter than this the user has only looked at another window. */
const AWAY_MS = 10 * 60_000;
const LEFT_KEY = 'tia.leftAt';
/** Begins the key of work that nothing set up here started, such as a copy in the file browser. */
const AD_HOC = 'job:';

/**
 * What ended while the window was closed or hidden, for Tia to tell in one sentence. A failure of
 * something that is set up here is left to `TiaProblemsService`, which has the way to fix it.
 */
@Injectable({ providedIn: 'root' })
export class TiaAwayService {
  private readonly translate = inject(TranslateService);
  private readonly storage = inject(LocalStorageService);
  private readonly settings = inject(AppSettingsService);
  private readonly jobs = inject(JobManagementService);
  private readonly workflowEngine = inject(WorkflowEngineService);
  private readonly modal = inject(ModalService);
  private readonly dispatcher = inject(NavigationDispatcherService);

  private readonly absence = signal<{ from: number; to: number } | null>(null);
  private readonly told = signal(true);

  /** The last to end comes first. */
  readonly runs = computed<readonly AwayRun[]>(() => {
    const absence = this.absence();
    if (!absence) return [];
    return this.endedIn(absence).filter(({ key, failed }) => !failed || key.startsWith(AD_HOC));
  });

  /** What ended lately, away or not, for as far back as the app remembers. */
  lastRuns(): readonly AwayRun[] {
    return this.endedIn({ from: 0, to: Date.now() });
  }

  private endedIn(span: { readonly from: number; readonly to: number }): AwayRun[] {
    const runs = new Map<string, AwayRun>();
    const ends = new Map<string, number>();
    for (const job of this.jobs.jobs()) {
      const ended = Date.parse(job.end_time ?? '');
      if (!(ended > span.from && ended <= span.to) || !isWork(job)) continue;
      const workflow = workflowRunOf(job);
      const state = workflow && this.workflowEngine.runView(workflow.workflowId)?.state;
      // It goes on, or was stopped.
      if (state && state !== 'completed' && state !== 'failed') continue;
      const run = this.toRun(job, workflow, state === 'failed');
      // Every node of a workflow has a job; the one that ran most says how often it ran.
      const node = `${run.key} ${workflow?.nodeId}`;
      const times = (ends.get(node) ?? 0) + 1;
      ends.set(node, times);
      const known = runs.get(run.key);
      const latest = known && known.at > run.at ? known : run;
      runs.set(run.key, { ...latest, times: Math.max(times, known?.times ?? 0) });
    }
    return [...runs.values()].sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
  }

  readonly current = computed<TiaTip | null>(() => {
    const runs = this.runs();
    if (this.told() || !runs.length) return null;
    if (this.settings.mascotTalk() !== 'all') return null;
    const base = { id: 'away', icon: 'circle-info', action: 'common.viewDetails' };
    if (runs.length === 1) {
      const [{ name, failed, details }] = runs;
      const text = failed ? 'modals.tia.problems.failed' : 'modals.tia.away.one';
      return { ...base, text, params: { name }, open: details };
    }
    const failed = runs.filter(run => run.failed).length;
    const finished = runs.length - failed;
    const open = (): unknown => this.modal.openTia();
    if (!finished) {
      return { ...base, text: 'modals.tia.away.failed', params: { count: failed }, open };
    }
    return {
      ...base,
      text: 'modals.tia.away.finished',
      params: { count: finished },
      reason: failed
        ? this.translate.instant('modals.tia.away.failed', { count: failed })
        : undefined,
      open,
    };
  });

  constructor() {
    if (!document.hidden) this.comeBack();
    merge(fromEvent(document, 'visibilitychange'), fromEvent(window, 'pagehide'))
      .pipe(takeUntilDestroyed())
      .subscribe(event => {
        if (event.type === 'pagehide' || document.hidden) this.leave();
        else this.comeBack();
      });
    // The panel lists it all.
    effect(() => {
      if (this.modal.isTiaOpen()) untracked(() => this.dismiss());
    });
  }

  follow(news: TiaTip): void {
    this.dismiss();
    void news.open();
  }

  dismiss(): void {
    this.told.set(true);
  }

  /** A hidden window that is closed later was left when it was hidden. */
  private leave(): void {
    if (!this.storage.get(LEFT_KEY, 0)) this.storage.set(LEFT_KEY, Date.now());
  }

  private comeBack(): void {
    const left = this.storage.get(LEFT_KEY, 0);
    this.storage.set(LEFT_KEY, 0);
    if (!left) return;
    // A short look at the window does not lose what was not told yet.
    const from = this.told() ? left : (this.absence()?.from ?? left);
    const to = Date.now();
    if (to - from < AWAY_MS) return;
    this.absence.set({ from, to });
    this.told.set(false);
  }

  private toRun(job: JobInfo, workflow: WorkflowRun | undefined, workflowFailed: boolean): AwayRun {
    const run = {
      times: 1,
      at: job.end_time ?? '',
      failed: job.status === JOB_STATUS.Failed,
      details: (): unknown => this.modal.openJobDetail(job),
    };
    if (workflow) {
      const { workflowId, workflowName } = workflow;
      return {
        ...run,
        key: workflowId,
        name: workflowName,
        // A node may fail without failing the workflow.
        failed: workflowFailed,
        details: () => this.dispatcher.navigateToWorkflow(workflowId),
      };
    }
    const { starter, remote_name, job_type } = job;
    const key = jobTarget(job);
    if (key && starter?.kind === 'quick_run') return { ...run, key, name: starter.name };
    if (key && starter?.kind === 'profile') {
      return {
        ...run,
        key,
        name: profileTitle(this.translate, remote_name, job_type, starter.name),
      };
    }
    return {
      ...run,
      key: `${AD_HOC}${job.execute_id}:${job.jobid}`,
      name: `${this.translate.instant(`fileBrowser.operations.types.${job_type}`)} · ${this.jobs.whatOf(job)}`,
    };
  }
}

/** Work that moves or checks files and came to an end by itself. */
function isWork(job: JobInfo): boolean {
  return (
    (job.status === JOB_STATUS.Completed || job.status === JOB_STATUS.Failed) &&
    !job.parent_job_id &&
    !job.dry_run &&
    (ANNOUNCED_TYPES.has(job.job_type) || job.job_type === 'upload' || job.job_type === 'download')
  );
}
