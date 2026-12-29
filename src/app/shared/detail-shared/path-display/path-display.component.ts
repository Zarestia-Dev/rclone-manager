import { ChangeDetectionStrategy, Component, computed, inject, input, output } from '@angular/core';
import { CdkMenuModule } from '@angular/cdk/menu';
import { NgTemplateOutlet } from '@angular/common';
import { MatIconModule } from '@angular/material/icon';
import { TranslatePipe } from '@ngx-translate/core';
import { OpenAction, PathDisplayConfig } from '@app/types';
import { PathService } from 'src/app/services/infrastructure/platform/path.service';
import { FileSystemService } from 'src/app/services/operations/file-system.service';
import { PillDirective } from '../../directives/pill.directive';
import { asPathArray } from '../../utils/path.utils';

interface PathItem extends OpenAction {
  path: string;
  text: string;
}

interface PathEndpoint {
  label?: string;
  labelKey: string;
  /** What a click does: nothing, open the web address, open the path, or list several paths. */
  kind: 'text' | 'link' | 'path' | 'menu';
  items: PathItem[];
  /** The first path cut after each separator, where a long one may wrap. */
  parts: string[];
  tooltip: string;
}

/** Where an operation reads from and writes to, on one surface. */
@Component({
  selector: 'app-path-display',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [CdkMenuModule, NgTemplateOutlet, MatIconModule, TranslatePipe, PillDirective],
  templateUrl: './path-display.component.html',
  styleUrl: './path-display.component.scss',
})
export class PathDisplayComponent {
  readonly config = input.required<PathDisplayConfig>();
  readonly openPath = output<string>();

  private readonly pathService = inject(PathService);
  private readonly fileSystem = inject(FileSystemService);

  protected readonly endpoints = computed<PathEndpoint[]>(() => {
    const config = this.config();
    const source = this.endpoint(
      config.source,
      config.canOpenSource,
      'detailShared.pathDisplay.source',
      config.sourceLabel
    );
    if (!config.destination) return [source];
    return [
      source,
      this.endpoint(
        config.destination,
        config.canOpenDestination,
        'detailShared.pathDisplay.destination',
        config.destinationLabel
      ),
    ];
  });

  private endpoint(
    value: string | string[],
    canOpen: boolean,
    labelKey: string,
    label?: string
  ): PathEndpoint {
    const items = asPathArray(value).map(path => ({
      path,
      text: this.displayPath(path),
      ...this.fileSystem.openAction(path),
    }));
    return {
      label,
      labelKey,
      kind: this.kindOf(items, canOpen),
      items,
      parts: items[0]?.text.match(/[^/\\]+[/\\]*|[/\\]+/g) ?? [],
      tooltip: items.map(item => item.text).join('\n'),
    };
  }

  private kindOf(items: readonly PathItem[], canOpen: boolean): PathEndpoint['kind'] {
    if (!canOpen || !items[0]?.path) return 'text';
    if (items.length > 1) return 'menu';
    return /^https?:\/\//i.test(items[0].path) ? 'link' : 'path';
  }

  private displayPath(path: string): string {
    return this.pathService.enginePathStyle() === 'windows' &&
      this.pathService.isTrulyLocalPath(path)
      ? this.pathService.normalizeForPlatform(path)
      : path;
  }
}
