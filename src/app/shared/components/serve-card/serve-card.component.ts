import { Component, inject, input, output, computed, ChangeDetectionStrategy } from '@angular/core';
import { UpperCasePipe } from '@angular/common';
import { MatCardModule } from '@angular/material/card';
import { MatIconModule } from '@angular/material/icon';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import { ServeListItem, TYPE_INFO, DEFAULT_ICON, isSecretName } from '@app/types';
import { AppSettingsService } from 'src/app/services/settings/app-settings.service';
import { PathService } from 'src/app/services/infrastructure/platform/path.service';
import { BackendService } from 'src/app/services/infrastructure/system/backend.service';
import { serveUrl } from '../../utils/serve-url.util';
import { CopyToClipboardDirective } from '../../directives/copy-to-clipboard.directive';

import { PillDirective } from '../../directives/pill.directive';
import { StarterPillComponent } from '../starter-pill/starter-pill.component';
@Component({
  selector: 'app-serve-card',
  imports: [
    UpperCasePipe,
    MatCardModule,
    MatIconModule,
    TranslatePipe,
    CopyToClipboardDirective,
    PillDirective,
    StarterPillComponent,
  ],
  templateUrl: './serve-card.component.html',
  styleUrl: './serve-card.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ServeCardComponent {
  private readonly pathService = inject(PathService);
  private readonly backend = inject(BackendService);

  private readonly translate = inject(TranslateService);
  private readonly restrictMode = inject(AppSettingsService).restrictMode;

  serve = input.required<ServeListItem>();
  showRemoteName = input(false);

  stopServe = output<ServeListItem>();
  cardClick = output<ServeListItem>();

  serveIcon = computed<string>(() => {
    const type = this.serve().params.type.toLowerCase();
    return TYPE_INFO[type]?.icon ?? DEFAULT_ICON;
  });

  serveUrl = computed<string | null>(() => serveUrl(this.serve(), this.backend.rcloneHost()));

  /** The URL a browser can open: only `serve http` is a web page. */
  browserUrl = computed<string | null>(() =>
    this.serve().params.type.toLowerCase() === 'http' ? this.serveUrl() : null
  );

  /** The options the serve was started with; `fs` and `type` are what it serves, not options. */
  optionsData = computed<{ keys: string[]; tooltip: string }>(() => {
    const params = this.serve().params;
    const keys = Object.keys(params).filter(key => key !== 'fs' && key !== 'type');

    const hidden = this.translate.instant('detailShared.settings.restricted');
    const tooltip = keys
      .map(key => {
        const value = params[key as keyof typeof params];
        if (typeof value === 'object' && value !== null && !Array.isArray(value)) {
          const nested = Object.entries(value)
            .map(([k, v]) => `  ${k}: ${this.isHidden(k) ? hidden : v}`)
            .join('\n');
          return `${key}:\n${nested}`;
        }
        return `${key}: ${this.isHidden(key) ? hidden : JSON.stringify(value)}`;
      })
      .join('\n');

    return { keys, tooltip };
  });

  /** Hidden where the settings panel hides it: a serve is started with its password. */
  private isHidden(key: string): boolean {
    return this.restrictMode() && isSecretName(key);
  }

  remoteName = computed<string>(() => this.pathService.getRemoteNameFromFs(this.serve().params.fs));
}
