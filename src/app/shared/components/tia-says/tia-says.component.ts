import { ChangeDetectionStrategy, Component, inject, input } from '@angular/core';
import { AppSettingsService } from 'src/app/services/settings/app-settings.service';
import { MascotComponent, MascotMood } from '../mascot/mascot.component';

/**
 * Tia beside a balloon, in the flow of a dialog: what it says is the content. Without the mascot
 * (`general.show_mascot`) the words stay.
 */
@Component({
  selector: 'app-tia-says',
  imports: [MascotComponent],
  template: `
    <div class="tia-balloon"><ng-content /></div>
    @if (mascotShown()) {
      <app-mascot [mood]="mood()" [topic]="topic()" />
    }
  `,
  styleUrl: './tia-says.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class TiaSaysComponent {
  readonly mood = input<MascotMood>('telling');
  /** What it is about; Tia nods when it goes on to something else. */
  readonly topic = input<string>();

  readonly mascotShown = inject(AppSettingsService).isMascotShown;
}
