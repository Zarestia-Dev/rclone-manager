import { computed, inject, Injectable, signal } from '@angular/core';
import { TranslateService } from '@ngx-translate/core';
import type { CronValidationResponse } from '@app/types';
import { describeCron } from 'src/app/services/i18n/cron-locale.mapper';
import {
  DAILY_CRON,
  DEFAULT_STARTUP_DELAY,
  DEFAULT_WATCH_DELAY,
  WizardSchedule,
} from 'src/app/shared/utils/wizard.util';

/** When a setup runs, as the user changes it. */
@Injectable()
export class WizardWhen {
  private readonly translate = inject(TranslateService);

  readonly startup = signal(false);
  readonly watch = signal(false);
  readonly cronOn = signal(false);
  /** What the field holds, also while the schedule is off. */
  readonly cron = signal(DAILY_CRON);
  private readonly cronValid = signal(true);
  readonly watchDelay = signal(DEFAULT_WATCH_DELAY);
  readonly startupDelay = signal(DEFAULT_STARTUP_DELAY);

  readonly schedule = computed<WizardSchedule>(() => ({
    startup: this.startup(),
    watch: this.watch(),
    cron: this.cronOn() ? this.cron().trim() || null : null,
    watchDelay: this.watchDelay(),
    startupDelay: this.startupDelay(),
  }));
  readonly valid = computed(() => !this.cronOn() || (this.cronValid() && !!this.cron().trim()));
  /** The schedule in words, in the language of the interface. */
  readonly cronText = computed(
    () => describeCron(this.cron().trim(), this.translate.currentLang()).text
  );

  reset(schedule: WizardSchedule): void {
    this.startup.set(schedule.startup);
    this.watch.set(schedule.watch);
    this.cronOn.set(!!schedule.cron);
    this.cron.set(schedule.cron ?? DAILY_CRON);
    this.cronValid.set(true);
    this.watchDelay.set(schedule.watchDelay);
    this.startupDelay.set(schedule.startupDelay);
  }

  /** Switches one way to start the operation on or off. */
  toggle(option: 'watch' | 'cron' | 'startup'): void {
    const flag = { watch: this.watch, cron: this.cronOn, startup: this.startup }[option];
    flag.update(on => !on);
  }

  /** A delay is whole seconds, zero or more; anything else keeps the value it had. */
  setDelay(target: 'watch' | 'startup', value: unknown): void {
    const seconds = Number(value);
    if (!Number.isFinite(seconds) || seconds < 0) return;
    (target === 'watch' ? this.watchDelay : this.startupDelay).set(Math.floor(seconds));
  }

  onCronChange(cron: string | null): void {
    this.cron.set(cron ?? '');
  }

  onCronValidation(result: CronValidationResponse): void {
    this.cronValid.set(result.isValid);
  }
}
