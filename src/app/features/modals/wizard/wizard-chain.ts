import { computed, inject, Injectable, signal } from '@angular/core';
import { isChainable, NewJob } from 'src/app/shared/utils/wizard.util';
import { TiaPlanService } from '../tia/tia-plan.service';

/** The jobs that were picked for a workflow, in the order they run. */
@Injectable()
export class WizardChain {
  private readonly plans = inject(TiaPlanService);

  /** The jobs that can be put in a workflow. */
  readonly available = computed(() => this.plans.setups().filter(isChainable));
  /** The jobs that were described in the wizard, for this workflow only. */
  private readonly newJobs = signal<readonly NewJob[]>([]);
  private readonly keys = signal<readonly string[]>([]);
  readonly jobs = computed(() =>
    this.keys().flatMap(
      key => [...this.newJobs(), ...this.available()].find(job => job.key === key) ?? []
    )
  );
  readonly rest = computed(() => this.available().filter(({ key }) => !this.has(key)));
  /** The next job runs even if the one before it failed. */
  readonly goesOn = signal(false);
  readonly notifies = signal(true);
  /** A profile goes into the workflow with its options as they are now. */
  readonly copiesProfile = computed(() => this.jobs().some(({ kind }) => kind === 'profile'));

  has(key: string): boolean {
    return this.keys().includes(key);
  }

  add(key: string): void {
    this.keys.update(keys => [...keys, key]);
  }

  addNew(job: NewJob): void {
    this.newJobs.update(jobs => [...jobs, job]);
    this.add(job.key);
  }

  remove(key: string): void {
    this.keys.update(keys => keys.filter(other => other !== key));
    this.newJobs.update(jobs => jobs.filter(job => job.key !== key));
  }

  /** Puts a job one place earlier. */
  moveUp(index: number): void {
    this.keys.update(keys => {
      const next = [...keys];
      next.splice(index - 1, 0, ...next.splice(index, 1));
      return next;
    });
  }
}
