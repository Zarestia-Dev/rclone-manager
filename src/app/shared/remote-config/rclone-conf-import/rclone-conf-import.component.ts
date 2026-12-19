import { ChangeDetectionStrategy, Component, computed, input, output, signal } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { TranslatePipe } from '@ngx-translate/core';

import { RemoteType } from '@app/types';
import {
  parseRcloneConfSection,
  RcloneConfRemote,
} from 'src/app/services/remote/utils/rclone-conf-import.util';
import { AlertBannerComponent } from 'src/app/shared/components/alert-banner/alert-banner.component';
import { PillDirective } from 'src/app/shared/directives/pill.directive';

/** What the preview shows: an error to fix, or the remote the form will be filled with. */
type ImportPreview =
  | { error: string; params?: Record<string, unknown> }
  | { remote: RcloneConfRemote; keys: string[]; nameTaken: boolean };

/** Pastes one rclone.conf section and hands the remote to the form, which saves it as usual. */
@Component({
  selector: 'app-rclone-conf-import',
  imports: [
    MatButtonModule,
    MatFormFieldModule,
    MatIconModule,
    MatInputModule,
    TranslatePipe,
    AlertBannerComponent,
    PillDirective,
  ],
  templateUrl: './rclone-conf-import.component.html',
  styleUrl: './rclone-conf-import.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class RcloneConfImportComponent {
  readonly remoteTypes = input<RemoteType[]>([]);
  readonly existingRemotes = input<string[]>([]);
  readonly imported = output<RcloneConfRemote>();

  readonly text = signal('');

  readonly preview = computed<ImportPreview | null>(() => {
    const text = this.text();
    if (!text.trim()) return null;
    const result = parseRcloneConfSection(text);
    if (!result.ok) {
      const { key, ...params } = result.error;
      return { error: `wizards.confImport.errors.${key}`, params };
    }
    const { remote } = result;
    if (!this.remoteTypes().some(type => type.value === remote.type)) {
      return { error: 'wizards.confImport.errors.unknownType', params: { type: remote.type } };
    }
    return {
      remote,
      // Values stay out of the preview: they are credentials, and the form shows them next.
      keys: Object.keys(remote.options),
      nameTaken: this.existingRemotes().includes(remote.name),
    };
  });

  readonly canApply = computed(() => {
    const preview = this.preview();
    return !!preview && 'remote' in preview;
  });

  apply(): void {
    const preview = this.preview();
    if (preview && 'remote' in preview) this.imported.emit(preview.remote);
  }
}
