import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import { highlightParts } from 'src/app/services/remote/utils/remote-config.utils';

/** A text with the parts a search query matches marked. The text is never read as HTML. */
@Component({
  selector: 'app-highlight',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `@for (part of parts(); track $index) {
    @if (part.hit) {
      <mark>{{ part.text }}</mark>
    } @else {
      <ng-container>{{ part.text }}</ng-container>
    }
  }`,
})
export class HighlightComponent {
  readonly text = input('');
  readonly query = input('');
  protected readonly parts = computed(() => highlightParts(this.text(), this.query()));
}
