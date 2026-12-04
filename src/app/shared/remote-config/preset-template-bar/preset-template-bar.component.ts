import { Component, ChangeDetectionStrategy, inject, input, output } from '@angular/core';
import { MatIconModule } from '@angular/material/icon';
import { MatListModule } from '@angular/material/list';
import { TranslatePipe } from '@ngx-translate/core';

import { UserPresetTemplate, TemplateCategory } from '@app/types';
import { ModalService } from 'src/app/services/ui/modal.service';

export type ConfigValues = Partial<Record<TemplateCategory, Record<string, unknown>>>;
export type ConfigValuesSource = ConfigValues | (() => ConfigValues);

export interface ApplyTemplateEvent {
  sourceName: string;
  values: Partial<Record<TemplateCategory, Record<string, unknown>>>;
}

/**
 * The sidebar entry of an editor that templates can fill in. It opens the template manager
 * next to the editor's values; a template picked there is applied through the apply dialog.
 */
@Component({
  selector: 'app-preset-template-bar',
  imports: [MatIconModule, MatListModule, TranslatePipe],
  templateUrl: './preset-template-bar.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class PresetTemplateBarComponent {
  private readonly modalService = inject(ModalService);

  readonly applicableCategories = input<readonly TemplateCategory[]>();
  readonly currentValues = input<ConfigValuesSource>({});
  /** What the editor edits (the remote's name, say), shown above the template list. */
  readonly contextName = input<string>();

  readonly applyTemplate = output<ApplyTemplateEvent>();

  private snapshotValues(): ConfigValues {
    const values = this.currentValues();
    return typeof values === 'function' ? values() : values;
  }

  openTemplates(): void {
    const currentValues = this.snapshotValues();
    this.modalService
      .openTemplateManager({
        mode: 'manage',
        currentValues,
        applicableCategories: this.applicableCategories(),
        contextName: this.contextName(),
      })
      .afterClosed()
      .subscribe(result => {
        if (result?.template) this.openApplyModal(result.template, currentValues);
      });
  }

  private openApplyModal(template: UserPresetTemplate, currentValues: ConfigValues): void {
    this.modalService
      .openApplyTemplate({
        template,
        currentValues,
        applicableCategories: this.applicableCategories(),
      })
      .afterClosed()
      .subscribe(result => {
        if (result?.applied && result.values) {
          this.applyTemplate.emit({ sourceName: template.name, values: result.values });
        }
      });
  }
}
