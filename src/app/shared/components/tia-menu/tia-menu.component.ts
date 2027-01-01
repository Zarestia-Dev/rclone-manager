import { ChangeDetectionStrategy, Component, inject, input, output } from '@angular/core';
import { CdkMenuModule } from '@angular/cdk/menu';
import { MatIconModule } from '@angular/material/icon';
import { TranslatePipe } from '@ngx-translate/core';
import { AppSettingsService } from 'src/app/services/settings/app-settings.service';
import { TiaTipsService } from 'src/app/services/ui/tia-tips.service';

/** What a right click on Tia offers: to have it say less, set it up or hide it. */
@Component({
  selector: 'app-tia-menu',
  imports: [CdkMenuModule, MatIconModule, TranslatePipe],
  templateUrl: './tia-menu.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class TiaMenuComponent {
  /** Tia tells about a problem right now, so less means silence. */
  readonly hasProblem = input(false);
  readonly quieten = output<'problems' | 'nothing'>();

  protected readonly tips = inject(TiaTipsService);
  protected readonly talk = inject(AppSettingsService).mascotTalk;
}
