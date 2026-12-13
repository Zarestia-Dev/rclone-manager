import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { MAT_DIALOG_DATA, MatDialogRef } from '@angular/material/dialog';
import { MatButtonModule } from '@angular/material/button';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatSelectModule } from '@angular/material/select';
import { TranslatePipe } from '@ngx-translate/core';
import { FILE_COLUMN_LABELS, FILE_COLUMNS, FileColumn, MAX_GRID_CAPTIONS } from '@app/types';
import { EscapeCloseDirective } from 'src/app/shared/directives/escape-close.directive';
import { SettingGroupComponent } from 'src/app/shared/components/setting-group/setting-group.component';
import { SettingRowComponent } from 'src/app/shared/components/setting-row/setting-row.component';

export interface NautilusCaptionsModalData {
  captions: readonly FileColumn[];
  /** How many lines the grid shows at its icon size; the others are kept but not shown. */
  lines: number;
}

/**
 * One choice per line under a name. A line can only be filled once the one above it is, and a
 * column fills one line at most, so what is saved is what is shown.
 */
@Component({
  selector: 'app-nautilus-captions-modal',
  imports: [
    MatButtonModule,
    MatFormFieldModule,
    MatIconModule,
    MatSelectModule,
    SettingGroupComponent,
    SettingRowComponent,
    TranslatePipe,
  ],
  hostDirectives: [EscapeCloseDirective],
  templateUrl: './nautilus-captions-modal.component.html',
  styleUrls: ['./nautilus-captions-modal.component.scss', '../../../styles/_shared-modal.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class NautilusCaptionsModalComponent {
  private readonly dialogRef = inject(MatDialogRef<NautilusCaptionsModalComponent, FileColumn[]>);
  protected readonly data = inject<NautilusCaptionsModalData>(MAT_DIALOG_DATA);

  protected readonly lineLabels = [
    'nautilus.captions.first',
    'nautilus.captions.second',
    'nautilus.captions.third',
  ].slice(0, MAX_GRID_CAPTIONS);
  protected readonly columns = FILE_COLUMNS;
  protected readonly columnLabels = FILE_COLUMN_LABELS;

  protected readonly choices = signal<(FileColumn | null)[]>(
    this.lineLabels.map((_, line) => [...new Set(this.data.captions)][line] ?? null)
  );

  protected choose(line: number, column: FileColumn | null): void {
    this.choices.update(choices =>
      choices.map((current, i) =>
        i === line ? column : column === null && i > line ? null : current
      )
    );
  }

  /** Another line already shows this column. */
  protected isTaken(line: number, column: FileColumn): boolean {
    return this.choices().some((current, i) => i !== line && current === column);
  }

  protected readonly hasChanges = computed(() => {
    const chosen = this.choices().filter((column): column is FileColumn => column !== null);
    return chosen.join() !== this.data.captions.join();
  });

  protected save(): void {
    this.dialogRef.close(this.choices().filter((column): column is FileColumn => column !== null));
  }

  protected cancel(): void {
    this.dialogRef.close();
  }
}
