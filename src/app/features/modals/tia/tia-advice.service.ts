import { computed, effect, inject, Injectable, signal } from '@angular/core';
import { WizardService } from 'src/app/services/flow/wizard.service';
import { fsPath, planAdvice, WizardFacts } from 'src/app/shared/utils/wizard.util';
import { ReadySetup, TiaPlanService } from './tia-plan.service';

/** Measuring reads the whole folder, so it waits until the sentence stays as it is. */
const MEASURE_PAUSE_MS = 800;

/** Measures whether what a sentence asks for fits, while its card is still being read. */
@Injectable()
export class TiaAdviceService {
  private readonly plans = inject(TiaPlanService);
  private readonly wizard = inject(WizardService);

  private readonly sizes = new Map<string, Promise<number | undefined>>();
  private readonly facts = signal<ReadonlyMap<string, WizardFacts>>(new Map());
  /** Whether it fits, once both sides are measured. */
  readonly advice = computed(() => {
    const ready = this.plans.ready();
    const facts = ready && this.facts().get(placeKey(ready));
    return facts ? planAdvice(ready.plan, facts) : null;
  });

  constructor() {
    effect(onCleanup => {
      const ready = this.plans.ready();
      if (!ready || this.facts().has(placeKey(ready))) return;
      const timer = setTimeout(() => void this.measure(ready), MEASURE_PAUSE_MS);
      onCleanup(() => clearTimeout(timer));
    });
  }

  /** A folder is counted once while the panel is open: the card and the full setup show the same. */
  async folderSize(fs: string): Promise<number | undefined> {
    const known = this.sizes.get(fs);
    if (known) return known;
    const size = this.wizard.folderSize(fs);
    this.sizes.set(fs, size);
    // What could not be read is asked again.
    if ((await size) === undefined) this.sizes.delete(fs);
    return size;
  }

  private async measure(ready: ReadySetup): Promise<void> {
    const { localPath, remoteName, remotePath } = ready.targets;
    let facts: WizardFacts = {};
    if (ready.plan.flow === 'upload') {
      const [localFolderSize, { free: cloudFree }] = await Promise.all([
        this.folderSize(localPath),
        this.wizard.cloudUsage(remoteName),
      ]);
      facts = { localFolderSize, cloudFree };
    } else if (ready.plan.flow === 'download') {
      const [remoteFolderSize, localFree] = await Promise.all([
        this.folderSize(fsPath(remoteName, remotePath)),
        this.wizard.localFree(localPath),
      ]);
      facts = { remoteFolderSize, localFree };
    }
    this.facts.update(known => new Map(known).set(placeKey(ready), facts));
  }
}

const placeKey = ({ plan, targets }: ReadySetup): string =>
  JSON.stringify([plan.flow, targets.localPath, targets.remoteName, targets.remotePath]);
