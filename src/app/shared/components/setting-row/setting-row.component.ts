import { ChangeDetectionStrategy, Component, input, model, output } from '@angular/core';
import { MatIconModule } from '@angular/material/icon';
import { TranslatePipe } from '@ngx-translate/core';
import { LineBreaksPipe } from '../../pipes/linebreaks.pipe';
import { HighlightComponent } from '../highlight/highlight.component';

/**
 * How the control sits in the row. `inline` stays beside the text (a switch), `compact` and
 * `field` sit beside it while the row is wide and drop below it, full width, when it is not,
 * `block` is always below (a list, a path).
 */
export type SettingRowLayout = 'inline' | 'compact' | 'field' | 'block';

/**
 * One setting: a title and a line of explanation, the control (the content), a reset button once
 * the value is not the default, an error, and optional details. The row decides by its own width,
 * not the window's, where the control goes, so it fits a dialog and a phone alike.
 */
@Component({
  selector: 'app-setting-row',
  imports: [HighlightComponent, LineBreaksPipe, MatIconModule, TranslatePipe],
  templateUrl: './setting-row.component.html',
  styleUrl: './setting-row.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '[attr.data-layout]': 'layout()' },
})
export class SettingRowComponent {
  readonly title = input.required<string>();
  /** Markdown, as rclone writes its help; with details it shows two lines, the rest is in the details. */
  readonly subtitle = input('');
  readonly layout = input<SettingRowLayout>('field');
  readonly required = input(false);
  /** Shows the reset button. */
  readonly modified = input(false);
  /** Disables the reset button. */
  readonly disabled = input(false);
  readonly error = input('');
  /** A search query: the parts of the title and subtitle it matches are marked. */
  readonly highlight = input('');
  /** Offers the details (content marked `details`) behind a toggle. */
  readonly hasDetails = input(false);
  readonly expanded = model(false);
  /** A click on the text acts as a click on the control, as on a switch. */
  readonly activatable = input(false);

  readonly valueReset = output<void>();
  readonly activate = output<void>();
}
