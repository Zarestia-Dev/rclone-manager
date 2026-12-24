import { inject, Injectable, signal } from '@angular/core';
import { TranslateService } from '@ngx-translate/core';
import { MainView } from '@app/types';
import { isMobile } from '../infrastructure/platform/api-client.service';

/** Something on the screen that Tia points at. */
export interface GuideStep {
  /** CSS selector of the element. */
  readonly target: string;
  /** What Tia says about it, already translated. */
  readonly text: string;
  /** Of several elements, the one whose field holds the end of this path. */
  readonly path?: string;
}

/**
 * What Tia shows in each workspace: the selector and the key of its words. A side panel that is
 * closed has its button instead.
 */
const TOURS: Readonly<Record<MainView, readonly (readonly [string, string])[]>> = {
  main_menu: [
    ['app-sidebar, [data-tia="sidebar"]', 'main.remotes'],
    ['app-tabs', 'main.tabs'],
    ['app-titlebar app-menu', 'main.menu'],
  ],
  nautilus: [
    ['app-nautilus-sidebar, [data-tia="sidebar"]', 'files.places'],
    ['[data-tia="path-options"]', 'files.folder'],
    ['[data-tia="view-options"]', 'files.view'],
    ['app-nautilus-view-pane [data-item-key]', 'files.items'],
  ],
  flow: [
    ['.palette-open-trigger', 'flow.library'],
    ['app-workflow-palette', 'flow.nodes'],
    ['app-workflow-canvas .output-handle', 'flow.connect'],
    ['app-workflow-inspector, .inspector-open-trigger', 'flow.settings'],
    ['[data-tia="dry-run"]', 'flow.dryRun'],
  ],
};

/**
 * Lets Tia come along to where the user goes and point at what matters there: the field that needs
 * a change, or one thing after the other on a walk through a workspace. `TiaGuideComponent` draws it.
 */
@Injectable({ providedIn: 'root' })
export class TiaGuideService {
  private readonly translate = inject(TranslateService);
  private readonly current = signal<readonly GuideStep[]>([]);
  /** What to point at, in this order; empty when there is nothing. */
  readonly steps = this.current.asReadonly();

  /** The target may still have to load. What never shows up is left out. */
  show(...steps: readonly GuideStep[]): void {
    this.current.set(steps);
  }

  /** Walks through the workspace that is open. */
  tour(place: MainView): void {
    // A phone has no right button.
    const stops = TOURS[place].filter(([, key]) => key !== 'files.items' || !isMobile());
    this.show(
      ...stops.map(([target, key]) => ({
        target,
        text: this.translate.instant(`modals.tia.guide.${key}`, {
          split: this.translate.instant('nautilus.contextMenu.toggleSplit'),
        }),
      }))
    );
  }

  close(): void {
    this.current.set([]);
  }
}
