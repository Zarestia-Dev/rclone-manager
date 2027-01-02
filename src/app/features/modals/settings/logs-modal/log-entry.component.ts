import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  Injector,
  afterNextRender,
  computed,
  inject,
  input,
  signal,
} from '@angular/core';
import { MatIconModule } from '@angular/material/icon';
import { TranslatePipe } from '@ngx-translate/core';
import { RemoteLogEntry } from '@app/types';
import { AnsiToHtmlPipe, FormatDatePipe } from '@app/pipes';
import { BackendTranslationService } from 'src/app/services/i18n/backend-translation.service';
import { CopyToClipboardDirective } from '../../../../shared/directives/copy-to-clipboard.directive';
import { stripAnsi } from '../../../../shared/utils/ansi.util';
import { extractCommandOutput } from './log-output';

/** One entry of a remote's log: a line that opens to the command output and raw details. */
@Component({
  selector: 'app-log-entry',
  imports: [MatIconModule, TranslatePipe, AnsiToHtmlPipe, FormatDatePipe, CopyToClipboardDirective],
  templateUrl: './log-entry.component.html',
  styleUrl: './log-entry.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    '[attr.data-tone]': 'isError() ? "warn" : null',
    '[class.expanded]': 'expanded()',
    '[class.expandable]': '!!entry().context',
  },
})
export class LogEntryComponent {
  private readonly injector = inject(Injector);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly backendTranslation = inject(BackendTranslationService);

  readonly entry = input.required<RemoteLogEntry>();

  protected readonly expanded = signal(false);
  protected readonly isError = computed(() => this.entry().level === 'error');
  protected readonly message = computed(() =>
    this.backendTranslation.translateBackendMessage(this.entry().message)
  );
  protected readonly output = computed(() => extractCommandOutput(this.entry().context));
  protected readonly details = computed(() => {
    const context = this.entry().context;
    return context ? JSON.stringify(context, null, 2) : null;
  });
  protected readonly copyText = (): string => {
    const { timestamp, level } = this.entry();
    const output = this.output();
    const details = this.details();
    return [
      `[${timestamp}] [${level.toUpperCase()}] ${this.message()}`,
      output && `Output:\n${stripAnsi(output)}`,
      details && `Details:\n${details}`,
    ]
      .filter(Boolean)
      .join('\n\n');
  };

  protected toggle(): void {
    this.expanded.update(open => !open);
    if (this.expanded()) {
      // The last entry would open below the edge of the window.
      afterNextRender(() => this.host.nativeElement.scrollIntoView?.({ block: 'nearest' }), {
        injector: this.injector,
      });
    }
  }
}
