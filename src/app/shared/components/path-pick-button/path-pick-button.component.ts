import { ChangeDetectionStrategy, Component, inject, input, output } from '@angular/core';
import { CdkMenuModule } from '@angular/cdk/menu';
import { MatIconModule } from '@angular/material/icon';
import { TranslatePipe } from '@ngx-translate/core';
import { CdkOverlayAutoposDirective } from 'src/app/shared/directives/cdk-overlay-autopos.directive';
import { FileSystemService } from 'src/app/services/operations/file-system.service';

/**
 * A button for a text field that holds a path on the machine rclone runs on: a menu to choose a
 * file or a folder with the picker of that machine (the built-in browser for a remote one).
 */
@Component({
  selector: 'app-path-pick-button',
  imports: [CdkMenuModule, MatIconModule, TranslatePipe, CdkOverlayAutoposDirective],
  templateUrl: './path-pick-button.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class PathPickButtonComponent {
  private readonly fileSystem = inject(FileSystemService);

  /** The path in the field, where the picker opens. */
  readonly current = input('');
  readonly disabled = input(false);
  /** The chosen path. Nothing is emitted when the picker is closed without a choice. */
  readonly picked = output<string>();

  async pick(selection: 'files' | 'folders'): Promise<void> {
    const current = this.current() || undefined;
    try {
      const selected =
        selection === 'files'
          ? await this.fileSystem.selectFile(current)
          : await this.fileSystem.selectFolder(false, current);
      if (selected) this.picked.emit(selected);
    } catch {
      // The picker was closed without a choice.
    }
  }
}
