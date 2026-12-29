import { ChangeDetectionStrategy, Component, input, output } from '@angular/core';
import { TranslatePipe } from '@ngx-translate/core';

export interface StripTab<T extends string = string> {
  id: T;
  labelKey: string;
  count?: number;
}

/** The row of tabs at the top of a card. The card shows the panel of the selected tab itself. */
@Component({
  selector: 'app-tab-strip',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [TranslatePipe],
  styleUrl: './tab-strip.component.scss',
  template: `
    <div class="tabs hide-scrollbar" role="tablist" [attr.aria-label]="label()">
      @for (tab of tabs(); track tab.id) {
        <button
          type="button"
          role="tab"
          class="tab"
          [class.is-selected]="tab.id === selected()"
          [attr.aria-selected]="tab.id === selected()"
          [attr.tabindex]="tab.id === selected() ? 0 : -1"
          (click)="selectTab.emit(tab.id)"
          (keydown)="onKeydown($event)"
        >
          {{ tab.labelKey | translate: { count: tab.count } }}
        </button>
      }
    </div>
  `,
})
export class TabStripComponent<T extends string> {
  readonly tabs = input.required<readonly StripTab<T>[]>();
  readonly selected = input.required<T>();
  /** Already translated. */
  readonly label = input.required<string>();
  readonly selectTab = output<T>();

  /** Arrow keys, Home and End move between the tabs, as in any tab list. */
  protected onKeydown(event: KeyboardEvent): void {
    const tabs = this.tabs();
    const index = tabs.findIndex(tab => tab.id === this.selected());
    const next = {
      ArrowRight: (index + 1) % tabs.length,
      ArrowLeft: (index - 1 + tabs.length) % tabs.length,
      Home: 0,
      End: tabs.length - 1,
    }[event.key];
    if (next === undefined) return;
    event.preventDefault();
    this.selectTab.emit(tabs[next].id);
    const buttons = (event.currentTarget as HTMLElement).parentElement?.children;
    (buttons?.[next] as HTMLElement | undefined)?.focus();
  }
}
