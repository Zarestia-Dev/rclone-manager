import { ChangeDetectionStrategy, Component, inject, input, viewChild } from '@angular/core';
import { AppSettingsService } from 'src/app/services/settings/app-settings.service';
import { MascotComponent, MascotLook, MascotMood, MascotSide } from '../mascot/mascot.component';

/**
 * Tia beside a balloon, in the flow of a dialog: what it says is the content. Without the mascot
 * (`general.show_mascot`) the words stay.
 */
@Component({
  selector: 'app-tia-says',
  imports: [MascotComponent],
  template: `
    <div class="tia-balloon" [class.from-left]="side() === 'left'"><ng-content /></div>
    @if (mascotShown()) {
      <!-- On the other side it is a new one, which leaps over from the old one's place. -->
      @for (place of [side()]; track place) {
        <app-mascot
          [class.on-left]="place === 'left'"
          [side]="place"
          [facing]="facing()"
          [mood]="mood()"
          [topic]="topic()"
        />
      }
    }
  `,
  styleUrl: './tia-says.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
  // Closes with an animation, which also leaves Tia the place it leaps back from.
  host: { 'animate.leave': 'tia-says-leave' },
})
export class TiaSaysComponent {
  readonly mood = input<MascotMood>('telling');
  /** What it is about; Tia nods when it goes on to something else. */
  readonly topic = input<string>();
  /** Where Tia stands. */
  readonly side = input<MascotSide>('right');
  /** Where the thing is that Tia tells about, when that is not in the balloon. */
  readonly facing = input<MascotLook>();

  readonly mascotShown = inject(AppSettingsService).isMascotShown;
  readonly mascot = viewChild(MascotComponent);
}
