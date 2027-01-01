import { computed, DestroyRef, inject, Injectable, signal } from '@angular/core';
import { TranslateService } from '@ngx-translate/core';
import type { PillTone, QuickRunInput } from '@app/types';
import { WizardService } from 'src/app/services/flow/wizard.service';
import { PreviewKind, PreviewResult } from 'src/app/shared/utils/wizard.util';

type DryRunState =
  | { readonly state: 'idle' }
  | { readonly state: 'running'; readonly executeId?: string }
  | { readonly state: 'done'; readonly result: PreviewResult }
  | { readonly state: 'failed' };

/** A status, not an operation, so these roles are not read from the operation registry. */
const STYLE: Readonly<Record<PreviewKind, { tone: PillTone; icon: string }>> = {
  delete: { tone: 'warn', icon: 'trash' },
  add: { tone: 'accent', icon: 'plus' },
  replace: { tone: 'orange', icon: 'pen' },
  copy: { tone: 'accent', icon: 'copy' },
  error: { tone: 'warn', icon: 'circle-exclamation' },
  untouched: { tone: 'dim', icon: 'shield' },
};

/** Files of the delete list shown before the rest are only counted. */
const LISTED_FILES = 50;

/** Tries a setup without changing a file, and tells what it would do. */
@Injectable()
export class WizardDryRun {
  private readonly service = inject(WizardService);
  private readonly translate = inject(TranslateService);

  readonly state = signal<DryRunState>({ state: 'idle' });
  /** Tells the dry run on the screen from one that was given up but still reports. */
  private current = 0;
  readonly style = STYLE;
  readonly result = computed(() => {
    const now = this.state();
    return now.state === 'done' ? now.result : null;
  });
  /** Files a sync would delete: the one outcome the user must see before going on. */
  readonly deleted = computed(() => {
    const group = this.result()?.groups.find(({ kind }) => kind === 'delete');
    return group
      ? {
          files: group.files.slice(0, LISTED_FILES),
          more: Math.max(group.files.length - LISTED_FILES, 0),
        }
      : null;
  });
  readonly job = computed(() => {
    const now = this.state();
    return now.state === 'running' && now.executeId ? this.service.job(now.executeId) : undefined;
  });

  constructor() {
    inject(DestroyRef).onDestroy(() => this.cancel());
  }

  async run(input: QuickRunInput): Promise<void> {
    this.cancel();
    const run = this.current;
    this.state.set({ state: 'running' });
    try {
      const result = await this.service.preview(
        input,
        this.translate.instant('modals.wizard.preview.runName', { name: input.name }),
        executeId => {
          if (run === this.current) this.state.set({ state: 'running', executeId });
          else void this.service.cancelPreview(executeId);
        }
      );
      if (run === this.current) {
        this.state.set(result ? { state: 'done', result } : { state: 'failed' });
      }
    } catch (error) {
      if (run !== this.current) return;
      console.error('[Wizard] The dry run failed:', error);
      this.state.set({ state: 'failed' });
    }
  }

  /** Gives up the dry run, also one that has yet to start: it is stopped as soon as it does. */
  cancel(): void {
    const now = this.state();
    this.current++;
    this.state.set({ state: 'idle' });
    if (now.state === 'running' && now.executeId) void this.service.cancelPreview(now.executeId);
  }
}
