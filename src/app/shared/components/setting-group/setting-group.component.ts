import { ChangeDetectionStrategy, Component, input } from '@angular/core';

/** A titled card of settings; its rows are `app-setting-row`s, which draw the lines between them. */
@Component({
  selector: 'app-setting-group',
  templateUrl: './setting-group.component.html',
  styleUrl: './setting-group.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { role: 'group', '[attr.aria-label]': 'title() || null' },
})
export class SettingGroupComponent {
  readonly title = input('');
}
