import { Component, computed, inject, input, output, ChangeDetectionStrategy } from '@angular/core';
import { MatCardModule } from '@angular/material/card';
import { MatIconModule } from '@angular/material/icon';
import { TranslatePipe } from '@ngx-translate/core';
import { MountedRemote, OPERATION_TONE } from '@app/types';
import { formatDate } from 'src/app/services/i18n/locale-format';
import { LocaleService } from 'src/app/services/i18n/locale.service';
import { PathService } from 'src/app/services/infrastructure/platform/path.service';
import { FileSystemService } from 'src/app/services/operations/file-system.service';
import { CopyToClipboardDirective } from '../../directives/copy-to-clipboard.directive';
import { StarterPillComponent } from '../starter-pill/starter-pill.component';
import { PillDirective } from '../../directives/pill.directive';

@Component({
  selector: 'app-mount-card',
  imports: [
    MatCardModule,
    MatIconModule,
    TranslatePipe,
    CopyToClipboardDirective,
    StarterPillComponent,
    PillDirective,
  ],
  templateUrl: './mount-card.component.html',
  styleUrl: './mount-card.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class MountCardComponent {
  private readonly pathService = inject(PathService);
  private readonly fileSystem = inject(FileSystemService);
  private readonly locale = inject(LocaleService);

  readonly mount = input.required<MountedRemote>();

  readonly unmount = output<MountedRemote>();
  readonly openMount = output<MountedRemote>();
  readonly cardClick = output<MountedRemote>();

  protected readonly tone = OPERATION_TONE['mount'];

  protected readonly remoteName = computed(() =>
    this.pathService.getRemoteNameFromFs(this.mount().fs)
  );

  protected readonly openAction = computed(() =>
    this.fileSystem.openAction(this.mount().mount_point)
  );

  protected readonly mountedOn = computed(() =>
    formatDate(this.locale.locale(), this.mount().mounted_on)
  );
}
