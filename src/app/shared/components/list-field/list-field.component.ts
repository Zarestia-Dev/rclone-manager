import { ChangeDetectionStrategy, Component, input, output } from '@angular/core';
import { FormControl, ReactiveFormsModule } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { TranslatePipe } from '@ngx-translate/core';

/**
 * The items of a list setting, one field each, with a button to remove an item and one to add. The
 * list itself (a `FormArray`) belongs to the caller, who adds and removes what it is told to.
 */
@Component({
  selector: 'app-list-field',
  imports: [
    ReactiveFormsModule,
    MatButtonModule,
    MatFormFieldModule,
    MatIconModule,
    MatInputModule,
    TranslatePipe,
  ],
  templateUrl: './list-field.component.html',
  styleUrl: './list-field.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ListFieldComponent {
  readonly controls = input.required<readonly FormControl[]>();
  /** The name of the setting, for the names screen readers give the fields and the buttons. */
  readonly label = input.required<string>();
  /** The items are secrets: they are masked and cannot be copied out. */
  readonly sensitive = input(false);
  readonly disabled = input(false);

  readonly add = output<void>();
  readonly remove = output<number>();
  /** An item was left: the caller can save the list. */
  readonly commit = output<void>();

  protected keepSecret(event: ClipboardEvent): void {
    if (this.sensitive()) event.preventDefault();
  }
}
