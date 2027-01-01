import {
  ChangeDetectionStrategy,
  Component,
  computed,
  ElementRef,
  input,
  signal,
  viewChild,
} from '@angular/core';
import { MatIconModule } from '@angular/material/icon';
import { generatePrefixedId } from 'src/app/shared/utils';

/** One part of a setup in a line: what it is about, what it is set to, and its fields once opened. */
@Component({
  selector: 'app-wizard-setup-row',
  imports: [MatIconModule],
  templateUrl: './setup-row.component.html',
  styleUrl: './setup-row.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class WizardSetupRowComponent {
  readonly icon = input.required<string>();
  readonly label = input.required<string>();
  readonly value = input.required<string>();
  /** Something has to be chosen here, so it opens by itself. */
  readonly needed = input(false);

  protected readonly bodyId = generatePrefixedId('setup-row');
  /** Opened or closed by hand; what is being filled in does not close once it is complete. */
  protected readonly chosen = signal<boolean | null>(null);
  protected readonly isOpen = computed(() => this.chosen() ?? this.needed());
  private readonly button = viewChild.required<ElementRef<HTMLElement>>('button');

  /** What was asked is answered: the line says it now, and takes the focus from the fields. */
  close(): void {
    this.chosen.set(null);
    this.button().nativeElement.focus();
  }
}
