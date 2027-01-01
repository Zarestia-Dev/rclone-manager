import { computed, inject, Injectable, linkedSignal } from '@angular/core';
import { TranslateService } from '@ngx-translate/core';
import { AppConfig } from '@app/types';
import { WizardService } from 'src/app/services/flow/wizard.service';
import { AppSettingsService } from 'src/app/services/settings/app-settings.service';
import { NotificationService } from 'src/app/services/ui/notification.service';
import {
  ExistingSetup,
  flowOfGoal,
  isChainable,
  MANUAL_SCHEDULE,
} from 'src/app/shared/utils/wizard.util';
import { PlanChoice, TiaPlanService, WORDS_GROUP } from './tia-plan.service';
import { changedCron, countMentions, ReadJob, WishWords } from './tia-wish.util';

/** A change to something that is there, shown before it is made. */
export interface TiaChange {
  readonly icon: string;
  readonly title: string;
  /** What is changed; none for a setting of the app. */
  readonly name?: string;
  /** The jobs the sentence may mean, when there are several. */
  readonly choices: readonly PlanChoice[];
  readonly before: string;
  readonly after: string;
  readonly note?: string;
  /** Makes the change, and gives the way back; missing until a job is chosen. */
  readonly save?: () => Promise<Undo>;
}

type Undo = () => Promise<unknown>;

type ChangeState =
  | { readonly step: 'open' | 'saving' }
  /** The values of the card as they were, because the stores have the new ones now. */
  | { readonly step: 'saved'; readonly change: TiaChange; readonly undo: Undo };

const OPEN: ChangeState = { step: 'open' };

/** Reads a sentence as a change to a job or a setting that is there: "change the backup time to 22:00". */
@Injectable()
export class TiaChangeService {
  private readonly translate = inject(TranslateService);
  private readonly plans = inject(TiaPlanService);
  private readonly wizard = inject(WizardService);
  private readonly settings = inject(AppSettingsService);
  private readonly notifications = inject(NotificationService);

  readonly state = linkedSignal<string, ChangeState>({
    source: () => this.plans.query(),
    computation: () => OPEN,
  });
  private readonly chosen = linkedSignal<string, string | null>({
    source: () => this.plans.query(),
    computation: () => null,
  });

  readonly change = computed<TiaChange | null>(() => {
    const state = this.state();
    return state.step === 'saved' ? state.change : (this.timeChange() ?? this.speedChange());
  });

  async save(): Promise<void> {
    const change = this.change();
    if (!change?.save || this.state().step !== 'open') return;
    await this.attempt(async () => {
      const undo = await change.save?.();
      return undo ? { step: 'saved', change, undo } : OPEN;
    });
  }

  async undo(): Promise<void> {
    const state = this.state();
    if (state.step !== 'saved') return;
    await this.attempt(async () => {
      await state.undo();
      return OPEN;
    });
  }

  private async attempt(run: () => Promise<ChangeState>): Promise<void> {
    const before = this.state();
    const query = this.plans.query();
    this.state.set({ step: 'saving' });
    let after = before;
    try {
      after = await run();
    } catch (error) {
      this.notifications.showError(error);
    }
    // Another sentence has a card of its own.
    if (this.plans.query() === query) this.state.set(after);
  }

  // ── When a job runs ──────────────────────────────────────────────────────

  private readonly timeChange = computed<TiaChange | null>(() => {
    const read = this.plans.read();
    const time = read?.time;
    if (!time?.schedule.cron || read?.jobs.length !== 1) return null;
    const { change } = this.translate.instant(WORDS_GROUP) as WishWords;
    if (!countMentions(this.plans.query(), change)) return null;

    const setups = this.meant(read.jobs[0]);
    if (!setups.length) return null;
    const setup = setups.length === 1 ? setups[0] : setups.find(({ key }) => key === this.chosen());
    const choices = setups.length > 1 ? setups.map(one => this.choice(one, one === setup)) : [];
    const base = { icon: 'clock', title: this.text('modals.tia.change.time'), choices };
    if (!setup) return { ...base, before: '', after: '' };

    const automation = this.plans.automationOf(setup);
    const before = {
      ...MANUAL_SCHEDULE,
      cron: automation?.cronExpression ?? null,
      watch: !!automation?.watchEnabled,
      startup: !!automation?.autoStart,
    };
    const cron = changedCron(before.cron, time);
    return {
      ...base,
      name: setup.name,
      note: read.gaps
        .map(({ said, reason }) => `“${said}”: ${this.text(`modals.tia.plan.gaps.${reason}`)}`)
        .join(' '),
      before: this.plans.scheduleText(before),
      after: this.plans.scheduleText({ ...before, cron }),
      save: async (): Promise<Undo> => {
        const earlier = await this.wizard.changeApp(setup, app => ({
          ...app,
          cronEnabled: true,
          cronExpression: cron,
        }));
        const { cronEnabled, cronExpression } = earlier;
        return () =>
          this.wizard.changeApp(setup, (app): AppConfig => ({
            ...app,
            cronEnabled,
            cronExpression,
          }));
      },
    };
  });

  /** The jobs that do what the sentence speaks of, in the folder and the cloud it names. */
  private meant({ goal, answers, localPath, cloud, target, said }: ReadJob): ExistingSetup[] {
    const flow = flowOfGoal(goal, answers);
    return this.plans
      .setups()
      .filter(
        setup =>
          isChainable(setup) &&
          setup.route.flow === flow &&
          (!said.folder || setup.route.local === localPath) &&
          (!said.cloud || setup.route.cloud.remote === cloud?.remote) &&
          (!said.target || setup.route.target?.remote === target?.remote)
      );
  }

  private choice({ key, name }: ExistingSetup, selected: boolean): PlanChoice {
    return { label: name, selected, choose: () => this.chosen.set(key) };
  }

  // ── How fast everything is ───────────────────────────────────────────────

  private readonly speedChange = computed<TiaChange | null>(() => {
    const speed = this.plans.speed();
    const jobs = this.plans.read()?.jobs ?? [];
    // With a folder or a second cloud it is a wish for a new job, whose plan tells about the speed.
    if (!speed || jobs.some(({ said }) => said.folder || said.target)) return null;
    const before = String(this.settings.options()?.['core.bandwidth_limit']?.value ?? '');
    const save = (rate: string): Promise<void> =>
      this.settings.saveSetting('core', 'bandwidth_limit', rate);
    return {
      icon: 'tune',
      title: this.text('modals.tia.change.speed'),
      choices: [],
      before: before ? this.rateText(before) : this.text('common.unlimited'),
      after: this.rateText(speed.rate),
      note: this.text('modals.tia.change.speedNote'),
      save: async (): Promise<Undo> => {
        await save(speed.rate);
        return () => save(before);
      },
    };
  });

  /** "5M" as "5 MiB/s"; a limit with several parts as it is written. */
  private rateText(rate: string): string {
    return rate.replace(/^([\d.]+)([KMG])$/, '$1 $2iB/s');
  }

  private text(key: string): string {
    return this.translate.instant(key);
  }
}
