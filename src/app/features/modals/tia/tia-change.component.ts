import { ChangeDetectionStrategy, Component, ElementRef, inject, input } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { TranslatePipe } from '@ngx-translate/core';
import { PillDirective } from 'src/app/shared/directives/pill.directive';
import { TiaChange, TiaChangeService } from './tia-change.service';

/** The card for a change: what it is now, what it becomes, and the way back once it is made. */
@Component({
  selector: 'app-tia-change',
  imports: [MatButtonModule, MatIconModule, TranslatePipe, PillDirective],
  templateUrl: './tia-change.component.html',
  styleUrls: ['./tia-plan.component.scss', './tia-change.component.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class TiaChangeComponent {
  protected readonly changes = inject(TiaChangeService);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);

  readonly change = input.required<TiaChange>();

  /** What Enter does in the search box: nothing is changed without a press of its button. */
  goOn(): void {
    this.host.nativeElement
      .querySelector<HTMLElement>(this.change().save ? 'footer button' : '.choices button')
      ?.focus();
  }
}
